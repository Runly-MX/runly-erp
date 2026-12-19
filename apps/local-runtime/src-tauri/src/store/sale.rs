//! F02-C: turning a prepared cart into a confirmed sale. ONE SQLite transaction writes the folio, permanent identity,
//! sale, payment, stock consumption, cash movement, receipt snapshot, cart finalization, attempt result, journal row
//! and outbox row. Before it commits nothing is visible; after it commits all of it is (WAL + synchronous=FULL).
//!
//! Idempotency lives in persistent rows, not in the UI: a charge attempt is written (STARTED) before the cashier
//! takes money; confirming the same attempt again returns the original sale; one cart, attempt, folio and journal op
//! can each belong to at most one sale (UNIQUE constraints). Same attempt id with different content = conflict.
use super::cart::{aad as cart_aad, sha_hex, Who};
use super::journal::{Actor, Op};
use super::{db_err, Store};
use crate::money::{cash_cents, cents, fmt_minor};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::cell::RefCell;

thread_local! { static FAULT: RefCell<Option<String>> = const { RefCell::new(None) }; }
/// Test hook (debug builds only): fail or abort the process at a named point of the charge transaction.
pub fn set_fault(point: Option<&str>) { FAULT.with(|f| *f.borrow_mut() = point.map(String::from)); }
pub(crate) fn fault(point: &str) -> Result<(), String> {
    if !cfg!(debug_assertions) { return Ok(()); }
    let f = FAULT.with(|f| f.borrow().clone()).or_else(|| std::env::var("RUNLY_LR_FAULT").ok());
    match f.as_deref() {
        Some(x) if x == point => Err(format!("FAULT_INJECTED:{point}")),
        Some(x) if x.strip_suffix(":abort") == Some(point) => std::process::abort(), // a real crash: no unwinding, no rollback code runs
        _ => Ok(()),
    }
}
pub const FAULT_POINTS: [&str; 10] = ["start", "validated", "folio", "sale", "payment", "stock", "cash", "journal", "precommit", "postcommit"];

fn aad(kind: &str, company: &str, id: &str) -> String { format!("{kind}|{company}|{id}") }
fn sync_state(outbox: &str) -> &'static str {
    match outbox { "ACKNOWLEDGED" => "SYNCED", "CONFLICT" => "ATTENTION", "RECONCILIATION_REQUIRED" => "IN_RECONCILIATION", _ => "PENDING_SYNC" }
}

impl Store {
    fn sale_result(&self, conn: &rusqlite::Connection, company: &str, sale_id: &str, replayed: bool) -> Result<Value, String> {
        let (folio, b, m, hash, state): (String, Vec<u8>, String, String, String) = conn
            .query_row("SELECT s.folio_text,s.receipt,s.receipt_mac,s.receipt_hash,o.state FROM sale s JOIN outbox o ON o.op_id=s.op_id WHERE s.sale_id=?1 AND s.company_id=?2", [sale_id, company], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))
            .map_err(db_err)?;
        let receipt = self.open_json(&aad("receipt", company, sale_id), &b, &m)?;
        let mut body = receipt.clone();
        if let Some(o) = body.as_object_mut() { o.remove("integrity"); }
        let intact = sha_hex(&body) == hash && receipt["integrity"]["payloadHash"] == json!(hash);
        // Latest print job of this sale (F02-D), if any: the UI shows it; it never changes the sale.
        let print = conn.query_row("SELECT job_id,state,origin,copy FROM print_job WHERE company_id=?1 AND doc_id=?2 ORDER BY created_at DESC, rowid DESC LIMIT 1", [company, sale_id],
            |r| Ok(json!({ "jobId": r.get::<_, String>(0)?, "state": r.get::<_, String>(1)?, "origin": r.get::<_, String>(2)?, "copy": r.get::<_, i64>(3)? == 1 }))).optional().map_err(db_err)?;
        let refund_state = Store::sale_refund_state(conn, sale_id, &receipt)?;
        let voided: Option<(String, Option<String>)> = conn.query_row("SELECT code,reason FROM sale_void WHERE sale_id=?1", [sale_id], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(db_err)?;
        // Under an Edge the sale is an intent until the Edge's verified ack; VOIDED = the Edge refused it, nothing was sold.
        // F03-D: a contingency sale was confirmed locally (money taken): consolidated once the Edge acks it, never voided by a refusal.
        let contingent: bool = conn.query_row("SELECT COUNT(*) FROM contingency_sale WHERE sale_id=?1", [sale_id], |r| r.get::<_, i64>(0)).map_err(db_err)? > 0;
        let none = Value::Null;
        let cash = receipt["payments"].as_array().and_then(|p| p.iter().find(|x| x["method"] == "CASH")).unwrap_or(&none);
        let sale_state = if voided.is_some() { "VOIDED" } else if contingent { match state.as_str() { "ACKNOWLEDGED" => "CONFIRMED_EDGE", "CONFLICT" | "RECONCILIATION_REQUIRED" => "IN_RECONCILIATION", _ => "CONFIRMED_LOCAL" } } else if super::edge_mode() { if state == "ACKNOWLEDGED" { "CONFIRMED_EDGE" } else { "PENDING_EDGE" } } else { "CONFIRMED_LOCAL" };
        Ok(json!({ "ok": true, "replayed": replayed, "saleId": sale_id, "folio": folio, "state": sale_state, "voided": voided.map(|v| json!({ "code": v.0, "reason": v.1 })), "sync": sync_state(&state), "refundState": refund_state, "receipt": receipt, "receiptIntact": intact,
            "total": receipt["totals"]["totalAmount"], "tendered": cash["tendered"].as_str().unwrap_or("0.00"), "change": cash["change"].as_str().unwrap_or("0.00"), "payments": receipt["payments"],
            "effects": { "print": print.unwrap_or(json!("NONE")), "drawer": "NOT_CONFIGURED" } }))
    }

    /// Persists the attempt BEFORE money changes hands. One live attempt per cart: a second begin adopts the first.
    pub fn charge_begin(&mut self, who: &Who, attempt_id: &str, cart_id: &str, prepared_hash: &str, now: i64) -> Result<Value, String> {
        let tx = self.begin()?;
        if let Some((cart, state, sale)) = tx.query_row("SELECT cart_id,state,sale_id FROM charge_attempt WHERE attempt_id=?1 AND company_id=?2", [attempt_id, who.company], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<String>>(2)?))).optional().map_err(db_err)? {
            if cart != cart_id { return Err("ATTEMPT_CONFLICT".into()); }
            drop(tx);
            self.attempts_this_run.push(attempt_id.into());
            return Ok(json!({ "ok": true, "attemptId": attempt_id, "state": state, "saleId": sale }));
        }
        if let Some(sale) = tx.query_row("SELECT sale_id FROM sale WHERE cart_id=?1 AND company_id=?2", [cart_id, who.company], |r| r.get::<_, String>(0)).optional().map_err(db_err)? {
            return Ok(json!({ "ok": false, "reason": "ALREADY_CHARGED", "saleId": sale }));
        }
        if let Some(live) = tx.query_row("SELECT attempt_id FROM charge_attempt WHERE cart_id=?1 AND company_id=?2 AND state='STARTED'", [cart_id, who.company], |r| r.get::<_, String>(0)).optional().map_err(db_err)? {
            drop(tx);
            self.attempts_this_run.push(live.clone());
            return Ok(json!({ "ok": true, "attemptId": live, "state": "STARTED", "adopted": true }));
        }
        let (state, _, owner, body) = self.cart_row(&tx, who, cart_id)?;
        if state != "READY_FOR_PAYMENT" { return Err("NOT_PREPARED".into()); }
        if owner != who.user { return Err("CART_OWNED_BY_OTHER".into()); }
        if body["preparedHash"].as_str() != Some(prepared_hash) || sha_hex(&body["prepared"]) != prepared_hash { return Err("PREPARED_CHANGED".into()); }
        let (_, st, _) = self.live_session(&tx, who)?.ok_or("NO_OPEN_SESSION")?;
        if st != "OPEN" { return Err("SESSION_CLOSING".into()); }
        tx.execute("INSERT INTO charge_attempt(attempt_id,company_id,terminal_id,cart_id,prepared_hash,operator_id,state,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,?6,'STARTED',?7,?7)",
            params![attempt_id, who.company, who.terminal, cart_id, prepared_hash, who.user, now]).map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        self.attempts_this_run.push(attempt_id.into());
        Ok(json!({ "ok": true, "attemptId": attempt_id, "state": "STARTED" }))
    }

    /// The atomic commit. `payments` = [{ "method": "CASH", "tendered": "200.00" }]. Returns the confirmed sale.
    #[allow(clippy::too_many_arguments)]
    pub fn charge_confirm(&mut self, who: &Who, actor: &Actor, attempt_id: &str, payments: &Value, labels: &Value, policy_version: i64, now: i64) -> Result<Value, String> {
        fault("start")?;
        // `payments` holds at most the cash entry; cards are the tenders already recorded on the attempt (AirFlow D2).
        let list = payments.as_array().ok_or("INVALID_PAYMENT")?;
        if list.len() > 1 { return Err("INVALID_PAYMENT".into()); }
        if let Some(method) = list.first().map(|p| p["method"].as_str().unwrap_or("")).filter(|m| *m != "CASH") {
            // Transfers offline would mean recording money nobody verified (no bank simulation, no PAN). Cards go through charge_tender.
            return Err(if method == "TRANSFER" { "PAYMENT_METHOD_UNAVAILABLE_OFFLINE".into() } else { "INVALID_PAYMENT".into() });
        }
        let tendered = match list.first() { Some(p) => Some(cash_cents(p["tendered"].as_str().ok_or("INVALID_PAYMENT")?)?), None => None };
        let tx = self.begin()?;
        let att: Option<(String, String, String, Option<String>, Option<String>)> = tx
            .query_row("SELECT cart_id,prepared_hash,state,request_hash,sale_id FROM charge_attempt WHERE attempt_id=?1 AND company_id=?2 AND terminal_id=?3", [attempt_id, who.company, who.terminal], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))
            .optional().map_err(db_err)?;
        let (cart_id, prepared_hash, astate, areq, asale) = att.ok_or("ATTEMPT_UNKNOWN")?;
        let tenders = self.tenders_of(&tx, who.company, attempt_id)?;
        // Cash-only requests hash exactly as before D2, so a replay after an upgrade still matches.
        let request = if tenders.is_empty() { sha_hex(&json!({ "attemptId": attempt_id, "cartId": cart_id, "preparedHash": prepared_hash, "method": "CASH", "tendered": fmt_minor(tendered.unwrap_or(-1)) })) }
            else { sha_hex(&json!({ "attemptId": attempt_id, "cartId": cart_id, "preparedHash": prepared_hash, "tenders": tenders.iter().map(|t| &t.0).collect::<Vec<_>>(), "cash": tendered.map(fmt_minor) })) };
        match astate.as_str() {
            "CONFIRMED" => {
                // Double click, double Enter, lost IPC reply, restart after commit: the original outcome, never a second sale.
                return if areq.as_deref() == Some(request.as_str()) { self.sale_result(&tx, who.company, asale.as_deref().unwrap_or(""), true) } else { Err("ATTEMPT_CONFLICT".into()) };
            }
            "ABANDONED" => return Err("ATTEMPT_ABANDONED".into()),
            _ => {}
        }
        let (state, version, owner, mut body) = self.cart_row(&tx, who, &cart_id)?;
        if state == "PAID" { return Err("ALREADY_CHARGED".into()); }
        if state != "READY_FOR_PAYMENT" { return Err("NOT_PREPARED".into()); }
        if owner != who.user { return Err("CART_OWNED_BY_OTHER".into()); }
        let prepared = body["prepared"].clone();
        if body["preparedHash"].as_str() != Some(prepared_hash.as_str()) || sha_hex(&prepared) != prepared_hash { return Err("PREPARED_CHANGED".into()); }
        if prepared["companyId"] != json!(who.company) || prepared["terminalId"] != json!(who.terminal) { return Err("PREPARED_CHANGED".into()); }
        // The catalog may have changed since preparing: never charge yesterday's price silently, never apply today's either.
        if self.review_of(&tx, who.company, &body)?.as_array().is_some_and(|r| !r.is_empty()) { return Err("REVIEW_REQUIRED".into()); }
        let mut check = json!({ "lines": prepared["lines"].clone() });
        Self::recalc(&mut check)?;
        if check["totals"] != prepared["totals"] { return Err("SNAPSHOT_MISMATCH".into()); }
        let (session, sstate, sbody) = self.live_session(&tx, who)?.ok_or("NO_OPEN_SESSION")?;
        if sstate != "OPEN" { return Err("SESSION_CLOSING".into()); }
        if sbody["currency"] != prepared["currency"] { return Err("CURRENCY_MISMATCH".into()); }
        let total = cents(prepared["totals"]["totalAmount"].as_str().ok_or("CART_CORRUPT")?)?;
        let tendered_total: i128 = tenders.iter().map(|t| t.1).sum();
        if tendered_total > total { return Err("CARD_EXCEEDS_DUE".into()); }
        let card: i128 = tenders.iter().filter(|t| t.2["method"] == "CARD").map(|t| t.1).sum();
        // Credit and points are the account of the cart's customer: a customer changed after the hold is refused.
        if tenders.iter().any(|t| matches!(t.2["method"].as_str(), Some("CREDIT" | "POINTS")) && t.2["contactId"] != prepared["customer"]["id"]) { return Err("CUSTOMER_CHANGED".into()); }
        let cash_due = total - tendered_total; // I1: tenders + cash applied == total
        let (tendered, change) = match tendered {
            Some(t) if cash_due == 0 && t > 0 => return Err("INVALID_PAYMENT".into()), // nothing left to pay in cash
            Some(t) if t < cash_due => return Err("INSUFFICIENT_CASH".into()),
            Some(t) => (t, t - cash_due), // I2: only cash gives change
            None if cash_due > 0 => return Err("INSUFFICIENT_CASH".into()),
            None => (0, 0),
        };
        // Stock: the reservation must still be exactly what was prepared, and the quota must still cover it.
        let held: Vec<(String, i64)> = {
            let mut q = tx.prepare("SELECT item_id,qty FROM cart_reserve WHERE cart_id=?1 ORDER BY item_id").map_err(db_err)?;
            let r = q.query_map([&cart_id], |r| Ok((r.get(0)?, r.get(1)?))).map_err(db_err)?;
            r.collect::<Result<_, _>>().map_err(db_err)?
        };
        let wanted: Vec<(String, i64)> = prepared["reservations"].as_array().into_iter().flatten().map(|r| (r["itemId"].as_str().unwrap_or("").to_string(), r["qtyMilli"].as_i64().or_else(|| r["qty"].as_i64().map(|q| q * 1000)).unwrap_or(0))).collect(); // sealed before F05-C0: whole pieces
        if held != wanted { return Err("RESERVATION_LOST".into()); }
        for (item, qty) in &held {
            match Self::quota_free(&tx, who.company, item, &cart_id, now)? {
                None => return Err(format!("NO_VALID_QUOTA:{item}")),
                Some(free) if free < *qty => return Err(format!("QUOTA_EXCEEDED:{item}")),
                _ => {}
            }
        }
        fault("validated")?;
        // Folio: inside this transaction, so a rollback leaves no number consumed.
        let series: String = tx.query_row("SELECT series_id FROM folio_series WHERE company_id=?1 AND terminal_id=?2 AND status='ACTIVE' ORDER BY generation DESC LIMIT 1", [who.company, who.terminal], |r| r.get(0)).optional().map_err(db_err)?.ok_or("SERIES_UNKNOWN")?;
        let (sale_id, op_id) = (crate::runtime::uuid_v4()?, crate::runtime::uuid_v4()?);
        let epoch = self.restore_epoch()?;
        let folio = Self::folio_take(&tx, who.company, &series, &op_id, "SALE", epoch, now)?;
        fault("folio")?;
        let lines: Vec<Value> = prepared["lines"].as_array().into_iter().flatten().map(|l| json!({
            "lineId": l["lineId"], "quantity": super::cart::line_milli(l).map(super::cart::qty_text).unwrap_or_default(), "discountAmount": l["discount"]["amount"].as_str().unwrap_or("0"), "ruleDiscount": l["ruleDiscount"].as_str().unwrap_or("0.00"), "pricing": l["pricing"],
            "snapshot": { "itemId": l["itemId"], "productId": l["productId"], "variantId": l["variantId"], "sku": l["sku"], "name": l["name"], "variantLabel": l["variantLabel"], "currency": l["currency"],
                "unitPrice": l["unitPrice"], "priceVersion": l["priceVersion"], "tax": { "rate": l["taxRate"], "included": l["taxIncluded"] } },
            "unit": l["unit"].as_str().unwrap_or("PIECE"),
            "netBase": l["netBase"], "taxAmount": l["taxAmount"], "totalAmount": l["totalAmount"] })).collect();
        let measured: std::collections::BTreeSet<String> = prepared["lines"].as_array().into_iter().flatten().filter(|l| l["unit"].as_str().is_some_and(|u| u != "PIECE")).filter_map(|l| l["itemId"].as_str().map(str::to_string)).collect();
        // AirFlow closure: credit, points and transfers travel with the central id only (hold or confirmed request).
        let mut pays: Vec<Value> = tenders.iter().map(|(_, a, b)| if b["method"] == "CARD" { json!({ "method": "CARD", "applied": fmt_minor(*a), "reference": { "authCode": b["authCode"], "last4": b["last4"] }, "processedBy": "EXTERNAL_TERMINAL" }) }
            else { json!({ "method": b["method"], "applied": fmt_minor(*a), "reference": { "centralId": b["centralId"] }, "processedBy": "RUNLY_CENTRAL" }) }).collect();
        if cash_due > 0 { pays.push(json!({ "method": "CASH", "applied": fmt_minor(cash_due), "tendered": fmt_minor(tendered), "change": fmt_minor(change), "processedBy": "RUNLY_LOCAL_CASH" })); }
        let totals = json!({ "netBase": prepared["totals"]["netBase"], "taxAmount": prepared["totals"]["taxAmount"], "totalAmount": prepared["totals"]["totalAmount"] });
        // F02-D snapshot v2: the receipt profile and local wall-clock time in force NOW are copied in, so a later
        // profile change or reprint never alters what this sale's document says.
        let (header, mut presentation, profile_version) = self.doc_header(&tx, who.company)?;
        presentation["template"] = self.template_ref(&tx, who.company, "SALE")?; // F05-B: the version this document prints with, forever
        let mut receipt = json!({ "contract": "runly.receipt-snapshot/v2", "schemaVersion": 2, "saleId": sale_id, "folio": { "series": folio.code, "number": folio.number, "text": folio.text },
            "companyId": who.company, "outletId": who.outlet, "terminalId": who.terminal, "cashier": { "id": who.user, "name": labels["cashierName"] }, "issuedAt": now, "localTime": crate::localtime::local_text(now),
            "currency": prepared["currency"], "header": header, "presentation": presentation, "profileVersion": profile_version,
            "lines": lines, "totals": totals, "payments": pays, "authorizations": prepared["authorizations"], "notice": "Comprobante de venta. No es un CFDI." });
        if prepared["quote"]["number"].is_number() { receipt["quote"] = json!({ "number": prepared["quote"]["number"] }); }
        if prepared["customer"]["id"].is_string() { receipt["customer"] = json!({ "id": prepared["customer"]["id"], "name": prepared["customer"]["name"] }); }
        let receipt_hash = sha_hex(&receipt);
        receipt["integrity"] = json!({ "alg": "sha256-canonical-json/v1", "payloadHash": receipt_hash });
        let seq: i64 = tx.query_row("SELECT COALESCE(MAX(seq),0)+1 FROM journal", [], |r| r.get(0)).map_err(db_err)?;
        let mut env = json!({ "contractVersion": 2, "kind": "SALE", "opId": op_id, "saleId": sale_id, "deviceId": actor.device_id, "companyId": who.company, "outletId": who.outlet, "terminalId": who.terminal,
            "operatorId": who.user, "seriesId": series, "leaseId": folio.lease_id, "seq": seq, "grantSerial": actor.grant_serial, "policyVersion": policy_version, "restoreEpoch": epoch,
            "folio": { "series": folio.code, "number": folio.number, "text": folio.text }, "seriesGeneration": folio.generation, "localAt": now, "clockHighWater": actor.clock_high_water,
            "dependsOn": [session], "sessionId": session, "cartId": cart_id, "attemptId": attempt_id, "snapshotRef": prepared["snapshotRef"], "lines": lines, "totals": totals, "payments": pays,
            "consumption": wanted.iter().map(|(i, q)| consumption_entry(i, *q, measured.contains(i))).collect::<Vec<_>>(), "receiptHash": receipt_hash });
        if prepared["quote"]["id"].is_string() { env["quote"] = json!({ "id": prepared["quote"]["id"] }); }
        if prepared["customer"]["id"].is_string() { env["customer"] = json!({ "id": prepared["customer"]["id"], "priceGroup": prepared["customer"]["priceGroup"] }); }
        if !measured.is_empty() { env["quantityContract"] = json!("exact-v1"); } // only a sale with measured lines needs a consumer that reads decimals
        // F03-D: under a supervised contingency the sale names it and its parent session (the Edge imports it against the
        // register's contingency quota, never the shared ledger directly).
        let contingency: Option<Value> = if super::contingency() { self.meta("contingency")?.and_then(|m| serde_json::from_str::<Value>(&m).ok()) } else { None };
        if super::contingency() && contingency.as_ref().and_then(|c| c["contingencyId"].as_str()).is_none() { return Err("CONTINGENCY_STATE_MISSING".into()); }
        if let Some(c) = &contingency { env["contingency"] = json!({ "contingencyId": c["contingencyId"], "parentSessionId": session }); }
        let env_hash = sha_hex(&env);
        env["integrity"] = json!({ "alg": "sha256-canonical-json/v1", "payloadHash": env_hash });
        tx.execute("INSERT INTO commercial_identity(company_id,kind,id,op_id,payload_hash,folio_text,created_at) VALUES(?1,'SALE',?2,?3,?4,?5,?6)", params![who.company, sale_id, op_id, env_hash, folio.text, now]).map_err(db_err)?;
        let (rb, rm) = self.seal_json(&aad("receipt", who.company, &sale_id), &receipt)?;
        tx.execute("INSERT INTO sale(sale_id,company_id,outlet_id,terminal_id,session_id,operator_id,cart_id,attempt_id,op_id,series_id,folio_number,folio_text,created_at,receipt,receipt_hash,receipt_mac) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16)",
            params![sale_id, who.company, who.outlet, who.terminal, session, who.user, cart_id, attempt_id, op_id, series, folio.number, folio.text, now, rb, receipt_hash, rm]).map_err(db_err)?;
        fault("sale")?;
        for pay in &pays {
            let pid = crate::runtime::uuid_v4()?;
            let (pb, pm) = self.seal_json(&aad("payment", who.company, &pid), pay)?;
            tx.execute("INSERT INTO sale_payment(payment_id,sale_id,company_id,method,body,body_mac) VALUES(?1,?2,?3,?4,?5,?6)", params![pid, sale_id, who.company, pay["method"].as_str().unwrap_or("CASH"), pb, pm]).map_err(db_err)?;
        }
        fault("payment")?;
        // Under an Edge (not in contingency) the sale consumes the Edge ledger, never a terminal quota.
        for (item, qty) in wanted.iter().filter(|_| !super::edge_mode()) {
            tx.execute("INSERT INTO stock_consumption(sale_id,company_id,item_id,qty) VALUES(?1,?2,?3,?4)", params![sale_id, who.company, item, qty]).map_err(db_err)?;
        }
        if let Some(c) = &contingency { tx.execute("INSERT INTO contingency_sale(sale_id,company_id,contingency_id,parent_session_id,created_at) VALUES(?1,?2,?3,?4,?5)", params![sale_id, who.company, c["contingencyId"].as_str().unwrap_or(""), session, now]).map_err(db_err)?; }
        tx.execute("DELETE FROM cart_reserve WHERE cart_id=?1", [&cart_id]).map_err(db_err)?; // reservation became consumption
        fault("stock")?;
        // Cash: the drawer gains the cash part of the sale; the change handed back never counts as income, and a card
        // amount is reported apart, never as cash (I3).
        let mut mv = json!({ "amount": fmt_minor(cash_due), "tendered": fmt_minor(tendered), "change": fmt_minor(change), "saleId": sale_id, "folio": folio.text, "by": who.user });
        if card > 0 { mv["card"] = json!(fmt_minor(card)); }
        self.add_movement(&tx, who.company, &session, "SALE", &op_id, &mv, now)?;
        fault("cash")?;
        body["saleId"] = json!(sale_id);
        body["folio"] = json!(folio.text);
        self.cart_save(&tx, who, &cart_id, "PAID", &owner, version + 1, &body, now)?;
        tx.execute("UPDATE charge_attempt SET state='CONFIRMED', request_hash=?2, sale_id=?3, updated_at=?4 WHERE attempt_id=?1 AND state='STARTED'", params![attempt_id, request, sale_id, now]).map_err(db_err)?;
        fault("journal")?;
        let got = self.journal_append(&tx, actor, &Op { op_id: &op_id, op_type: "commerce.sale.commit", contract_version: 2, payload: env }, now)?;
        if got != seq { return Err("SEQ_MISMATCH".into()); }
        // F02-D: the auto-print INTENT commits with the sale (recoverable after a crash); printing happens afterwards.
        // Under an Edge nothing is printed before the Edge confirms (edge_resolve inserts the job then).
        if !super::edge_mode() { self.auto_jobs(&tx, who, "SALE", "SALE", &sale_id, now)?; }
        // F04-B: the drawer pulse is an INTENT too. Under an Edge it waits for the Edge's confirmation (edge_resolve), except in a
        // contingency, where the local session is the authority for the cash it takes.
        if !super::edge_mode() || contingency.is_some() { self.drawer_intent(&tx, who, "SALE", &sale_id, now)?; }
        fault("precommit")?;
        tx.commit().map_err(db_err)?;
        fault("postcommit")?;
        let mut out = self.sale_result(&self.conn, who.company, &sale_id, false)?;
        out["folioRemaining"] = json!(folio.remaining);
        out["folioLow"] = json!(folio.remaining < 100);
        Ok(out)
    }

    /// F03-B2: what the Edge decided about a sale of this terminal, from the VERIFIED ack already stored (commerce_ack).
    /// APPLIED/DUPLICATE -> CONFIRMED_EDGE (and the automatic print intent is created now, once). A refusal (RECONCILE or
    /// REJECTED_*) -> the sale is voided locally (append-only) and the drawer no longer counts it. Anything else (no ack,
    /// waiting for a dependency, network) -> PENDING_VERIFICATION: nothing changes, the same operation is resent unchanged.
    pub fn edge_resolve(&mut self, who: &Who, sale_id: &str, now: i64) -> Result<Value, String> {
        let tx = self.begin()?;
        let row: Option<(String, String, String)> = tx.query_row("SELECT s.op_id,o.state,s.folio_text FROM sale s JOIN outbox o ON o.op_id=s.op_id WHERE s.sale_id=?1 AND s.company_id=?2 AND s.terminal_id=?3", [sale_id, who.company, who.terminal],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).optional().map_err(db_err)?;
        let (op_id, ostate, folio) = row.ok_or("SALE_NOT_FOUND")?;
        let ack: Option<(String, Option<String>, Option<String>)> = tx.query_row("SELECT state,reason_code,reason FROM commerce_ack WHERE op_id=?1", [&op_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).optional().map_err(db_err)?;
        let voided: bool = tx.query_row("SELECT COUNT(*) FROM sale_void WHERE sale_id=?1", [sale_id], |r| r.get::<_, i64>(0)).map_err(db_err)? > 0;
        let out = if voided { json!({ "state": "VOIDED" }) } else if ostate == "ACKNOWLEDGED" {
            let has: i64 = tx.query_row("SELECT COUNT(*) FROM print_job WHERE doc_id=?1 AND origin='AUTO'", [sale_id], |r| r.get(0)).map_err(db_err)?;
            if has == 0 { self.auto_jobs(&tx, who, "SALE", "SALE", sale_id, now)?; }
            self.drawer_intent(&tx, who, "SALE", sale_id, now)?;
            json!({ "state": "CONFIRMED_EDGE" })
        } else if let Some((st, code, reason)) = ack.clone().filter(|a| a.0 != "APPLIED" && a.0 != "DUPLICATE" && a.0 != "WAITING_DEPENDENCY") .filter(|_| tx.query_row("SELECT COUNT(*) FROM contingency_sale WHERE sale_id=?1", [sale_id], |r| r.get::<_, i64>(0)).unwrap_or(0) > 0) {
            // F03-D: a contingency sale's money was taken: the Edge's refusal sends it to reconciliation, never voids it.
            json!({ "state": "IN_RECONCILIATION", "code": code.unwrap_or(st), "reason": reason })
        } else if let Some((st, code, reason)) = ack.filter(|a| a.0 != "APPLIED" && a.0 != "DUPLICATE" && a.0 != "WAITING_DEPENDENCY") {
            let code = code.unwrap_or_else(|| st.clone());
            tx.execute("INSERT INTO sale_void(sale_id,company_id,op_id,code,reason,created_at) VALUES(?1,?2,?3,?4,?5,?6)", params![sale_id, who.company, op_id, code, reason, now]).map_err(db_err)?;
            // Final for the outbox: nothing is resent (the Edge answered), the incident stays visible in the history.
            tx.execute("UPDATE outbox SET state='CONFLICT', last_error=?2, updated_at=?3 WHERE op_id=?1 AND state<>'ACKNOWLEDGED'", params![op_id, format!("VOIDED_BY_EDGE:{code}"), now]).map_err(db_err)?;
            json!({ "state": "VOIDED", "code": code, "reason": reason })
        } else { json!({ "state": "PENDING_VERIFICATION", "outbox": ostate }) };
        tx.commit().map_err(db_err)?;
        let mut v = out;
        v["ok"] = json!(true); v["saleId"] = json!(sale_id); v["folio"] = json!(folio);
        if v["state"] == "CONFIRMED_EDGE" { v["sale"] = self.sale_result(&self.conn, who.company, sale_id, true)?; }
        Ok(v)
    }

    /// Stops an attempt that did not commit. An attempt interrupted by a crash needs a reason (the cashier may have
    /// physically received cash): it becomes an auditable incident. Never marks anything as paid.
    pub fn charge_abandon(&mut self, who: &Who, attempt_id: &str, reason: Option<&str>, now: i64) -> Result<Value, String> {
        let interrupted = !self.attempts_this_run.iter().any(|a| a == attempt_id);
        let reason = reason.map(str::trim).filter(|r| !r.is_empty() && r.len() <= 200);
        if interrupted && reason.is_none() { return Err("REASON_REQUIRED".into()); }
        let tx = self.begin()?;
        let st: String = tx.query_row("SELECT state FROM charge_attempt WHERE attempt_id=?1 AND company_id=?2 AND terminal_id=?3", [attempt_id, who.company, who.terminal], |r| r.get(0)).optional().map_err(db_err)?.ok_or("ATTEMPT_UNKNOWN")?;
        if st == "CONFIRMED" { return Err("ALREADY_CHARGED".into()); }
        if st == "ABANDONED" { return Ok(json!({ "ok": true, "attemptId": attempt_id, "state": "ABANDONED", "replayed": true })); }
        // I6: a card the bank terminal approved stays recorded; dropping the sale needs a supervisor and leaves an incident
        // (the card must be reversed on the bank terminal, Runly cannot do it).
        // Money already received (a card, a confirmed transfer) needs a supervisor; a credit or points hold charged nobody
        // and is released at the central by the next sync round (online_hold_intent).
        let cards: Vec<Value> = self.tenders_json(&tx, who.company, attempt_id)?.into_iter().filter(|t| !matches!(t["method"].as_str(), Some("CREDIT" | "POINTS"))).collect();
        if !cards.is_empty() && !who.is_supervisor { return Err("SUPERVISOR_REQUIRED".into()); }
        tx.execute("UPDATE charge_attempt SET state='ABANDONED', updated_at=?2 WHERE attempt_id=?1 AND state='STARTED'", params![attempt_id, now]).map_err(db_err)?;
        if !cards.is_empty() {
            let sid = self.live_session(&tx, who)?.map(|s| s.0);
            self.add_incident(&tx, who.company, sid.as_deref(), "CHARGE_ABANDONED_WITH_CARD", Some(attempt_id), who.user, &json!({ "reason": reason, "tenders": cards }), now)?;
        }
        if interrupted {
            let sid = self.live_session(&tx, who)?.map(|s| s.0);
            self.add_incident(&tx, who.company, sid.as_deref(), "CHARGE_INTERRUPTED_ABANDONED", Some(attempt_id), who.user, &json!({ "reason": reason }), now)?;
        }
        tx.commit().map_err(db_err)?;
        Ok(json!({ "ok": true, "attemptId": attempt_id, "state": "ABANDONED", "incident": interrupted }))
    }

    /// Outcome of an attempt, for a UI that lost the reply: NOT_REGISTERED / CONFIRMED (with the sale) / ABANDONED.
    pub fn charge_status(&self, who: &Who, attempt_id: &str) -> Result<Value, String> {
        let r: Option<(String, Option<String>, String)> = self.conn.query_row("SELECT state,sale_id,cart_id FROM charge_attempt WHERE attempt_id=?1 AND company_id=?2 AND terminal_id=?3", [attempt_id, who.company, who.terminal], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).optional().map_err(db_err)?;
        match r {
            None => Ok(json!({ "ok": true, "attemptId": attempt_id, "state": "NOT_REGISTERED" })),
            Some((s, Some(sale), _)) if s == "CONFIRMED" => self.sale_result(&self.conn, who.company, &sale, true).map(|mut v| { v["attemptState"] = json!("CONFIRMED"); v }),
            Some((s, _, cart)) => Ok(json!({ "ok": true, "attemptId": attempt_id, "state": s, "cartId": cart, "interrupted": s == "STARTED" && !self.attempts_this_run.iter().any(|a| a == attempt_id) })),
        }
    }

    /// STARTED attempts of this terminal: after a restart these are "result unknown" until a person resolves them.
    pub fn charge_pending(&self, who: &Who) -> Result<Value, String> {
        let mut st = self.conn.prepare("SELECT attempt_id,cart_id,operator_id,created_at FROM charge_attempt WHERE company_id=?1 AND terminal_id=?2 AND state='STARTED' ORDER BY created_at").map_err(db_err)?;
        let rows = st.query_map([who.company, who.terminal], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)?))).map_err(db_err)?;
        let mut out = vec![];
        for r in rows {
            let (a, c, o, at) = r.map_err(db_err)?;
            let tenders = self.tenders_json(&self.conn, who.company, &a)?;
            out.push(json!({ "attemptId": a, "cartId": c, "operatorId": o, "at": at, "interrupted": !self.attempts_this_run.iter().any(|x| *x == a), "tenders": tenders }));
        }
        Ok(json!({ "ok": true, "attempts": out }))
    }

    /// Local sales history, newest first, keyset-paginated (`after`: {at, saleId} from the previous `next`).
    /// Filters: folio (contains), saleId, from/to (ms), operatorId, sessionId, sync state, print state, min/max total.
    /// Totals are sealed, so the amount filter runs after decryption over a bounded scan (`scanned` is reported).
    pub fn sales_list(&self, who: &Who, f: &Value) -> Result<Value, String> {
        const SCAN_CAP: usize = 5000;
        let limit = f["limit"].as_i64().unwrap_or(100).clamp(1, 500) as usize;
        let (min, max) = (f["minTotal"].as_str().map(cents).transpose()?, f["maxTotal"].as_str().map(cents).transpose()?);
        let (mut after_at, mut after_id) = (f["after"]["at"].as_i64(), f["after"]["saleId"].as_str().map(String::from));
        let mut st = self.conn.prepare_cached("SELECT s.sale_id,s.folio_text,s.operator_id,s.session_id,s.created_at,s.receipt,s.receipt_mac,o.state, \
            (SELECT p.state FROM print_job p WHERE p.company_id=s.company_id AND p.doc_id=s.sale_id ORDER BY p.created_at DESC, p.rowid DESC LIMIT 1) \
            FROM sale s JOIN outbox o ON o.op_id=s.op_id \
            WHERE s.company_id=?1 AND s.terminal_id=?2 AND (?3 IS NULL OR s.folio_text LIKE '%'||?3||'%') AND (?4 IS NULL OR s.sale_id=?4) AND (?5 IS NULL OR s.created_at>=?5) AND (?6 IS NULL OR s.created_at<?6) \
            AND (?7 IS NULL OR s.operator_id=?7) AND (?8 IS NULL OR s.session_id=?8) AND (?9 IS NULL OR s.created_at<?9 OR (s.created_at=?9 AND s.sale_id<?10)) \
            ORDER BY s.created_at DESC, s.sale_id DESC LIMIT ?11").map_err(db_err)?;
        let (mut out, mut scanned, mut exhausted) = (vec![], 0usize, false);
        while out.len() < limit && scanned < SCAN_CAP {
            let batch = (limit - out.len()).max(50).min(SCAN_CAP - scanned);
            let rows: Vec<(String, String, String, String, i64, Vec<u8>, String, String, Option<String>)> = st.query_map(params![who.company, who.terminal, f["folio"].as_str(), f["saleId"].as_str(), f["from"].as_i64(), f["to"].as_i64(), f["operatorId"].as_str(), f["sessionId"].as_str(), after_at, after_id, batch as i64],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?))).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
            if rows.len() < batch { exhausted = true; }
            for (id, folio, op, sess, at, b, m, ob, print) in rows {
                scanned += 1;
                (after_at, after_id) = (Some(at), Some(id.clone()));
                let sync = sync_state(&ob);
                if f["sync"].as_str().is_some_and(|w| w != sync) { continue; }
                let print = print.unwrap_or_else(|| "NONE".into());
                if f["print"].as_str().is_some_and(|w| w != print) { continue; }
                let rc = self.open_json(&aad("receipt", who.company, &id), &b, &m)?;
                let total = rc["totals"]["totalAmount"].as_str().map(cents).transpose()?.unwrap_or(0);
                if min.is_some_and(|x| total < x) || max.is_some_and(|x| total > x) { continue; }
                out.push(json!({ "saleId": id, "folio": folio, "operatorId": op, "operatorName": rc["cashier"]["name"], "sessionId": sess, "at": at, "localTime": rc["localTime"], "total": rc["totals"]["totalAmount"],
                    "lines": rc["lines"].as_array().map_or(0, |l| l.len()), "state": "CONFIRMED_LOCAL", "sync": sync, "print": print, "refundState": Store::sale_refund_state(&self.conn, &id, &rc)? }));
                if out.len() == limit { break; }
            }
            if exhausted { break; }
        }
        let next = if exhausted && out.len() < limit { Value::Null } else { json!({ "at": after_at, "saleId": after_id }) };
        Ok(json!({ "ok": true, "sales": out, "next": next, "scanned": scanned, "scanCapped": scanned >= SCAN_CAP && !exhausted }))
    }

    pub fn sale_get(&self, who: &Who, sale_id: Option<&str>, folio: Option<&str>) -> Result<Value, String> {
        let id: String = match (sale_id, folio) {
            (Some(s), _) => s.to_string(),
            (None, Some(f)) => self.conn.query_row("SELECT sale_id FROM sale WHERE company_id=?1 AND folio_text=?2", [who.company, f], |r| r.get(0)).optional().map_err(db_err)?.ok_or("SALE_NOT_FOUND")?,
            _ => return Err("INVALID_ARG:saleId".into()),
        };
        let terminal: Option<String> = self.conn.query_row("SELECT terminal_id FROM sale WHERE sale_id=?1 AND company_id=?2", [&id, who.company], |r| r.get(0)).optional().map_err(db_err)?;
        if terminal.as_deref() != Some(who.terminal) { return Err("SALE_NOT_FOUND".into()); }
        self.sale_result(&self.conn, who.company, &id, true)
    }

    /// Carts that were never paid, for the supervised export: clearly drafts, never sales.
    pub fn draft_export(&self, company: &str) -> Result<Vec<Value>, String> {
        let mut st = self.conn.prepare("SELECT cart_id,company_id,terminal_id,operator_id,state,updated_at,body FROM cart WHERE state IN ('DRAFT','SUSPENDED','READY_FOR_PAYMENT') AND company_id=?1 ORDER BY updated_at").map_err(db_err)?;
        let rows = st.query_map([company], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?, r.get::<_, i64>(5)?, r.get::<_, Vec<u8>>(6)?))).map_err(db_err)?;
        let mut out = vec![];
        for r in rows {
            let (id, co, t, op, state, at, sealed) = r.map_err(db_err)?;
            let body: Value = serde_json::from_slice(&self.keys.open(&cart_aad(&co, &id), &sealed)?).unwrap_or(Value::Null);
            out.push(json!({ "kind": "UNPAID_DRAFT", "cartId": id, "companyId": co, "terminalId": t, "operatorId": op, "state": state, "updatedAt": at, "lines": body["lines"], "totals": body["totals"], "paid": false }));
        }
        Ok(out)
    }
}

/// Consumption of one item in the signed sale: whole pieces stay the plain number older consumers read; a measured item carries its exact
/// decimal as text.
fn consumption_entry(item: &str, milli: i64, measured: bool) -> Value {
    if measured || milli % 1000 != 0 { json!({ "itemId": item, "qty": super::cart::qty_text(milli) }) } else { json!({ "itemId": item, "qty": milli / 1000 }) }
}
