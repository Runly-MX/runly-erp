//! F02-E2: cash refunds of THIS terminal's own sales. A refund never edits the sale: it is a compensating document with
//! its own folio, permanent identity and journal operation, linked to the sale. ONE SQLite transaction writes folio,
//! identity, refund, returned lines (cumulative limit enforced by a trigger), REFUND_OUT cash movement, sealed refund
//! receipt, attempt result, journal row, outbox row and the auto-print intent.
//!
//! Authority (spec P0): a sale is refundable here only while this terminal holds exclusive authority over it, i.e. it
//! issued the sale and never released it. The instance refuses refunds of such sales from anywhere else until the
//! release operation (journaled after every refund of the sale) reaches it. Amounts come from the sale snapshot only
//! (money::refund_line, shared vectors with JS and the instance); today's catalog price is never consulted.
use super::cart::{sha_hex, Who};
use super::journal::{Actor, Op};
use super::sale::fault;
use super::{db_err, Store};
use crate::money::{cents, fmt_minor, refund_line};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::collections::HashMap;

pub const DISPOSITIONS: [&str; 6] = ["RESALABLE", "DAMAGED", "DEFECTIVE", "INSPECTION", "NOT_RECEIVED", "WRITE_OFF"];
pub const REASONS: [(&str, &str); 7] = [("WRONG_PRODUCT", "Producto incorrecto"), ("DEFECT", "Defecto"), ("DAMAGED", "Producto danado"), ("CAPTURE_ERROR", "Error de captura"),
    ("DUPLICATE_PURCHASE", "Compra duplicada"), ("DISSATISFIED", "Insatisfaccion"), ("OTHER", "Otro motivo documentado")];
pub const REFUND_FAULT_POINTS: [&str; 7] = ["refund_validated", "refund_folio", "refund_row", "refund_lines", "refund_cash", "refund_journal", "refund_precommit"];
const DAY_MS: i64 = 86_400_000;
const NOTICE: &str = "Comprobante de devolucion. No es un CFDI ni una nota de credito fiscal.";

fn aad(kind: &str, company: &str, id: &str) -> String { format!("{kind}|{company}|{id}") }
/// Thousandths of a sold line quantity (F05-C0). CP4: a measured or fractional line is refunded in exact thousandths too (kg, L, m); piece lines stay whole.
fn qty_of(v: &Value) -> Result<i64, String> { v.as_str().and_then(crate::quantity::parse_milli).ok_or_else(|| "RECORD_CORRUPT".to_string()) }
pub(crate) fn whole_piece_line(l: &Value, milli: i64) -> bool { milli % 1000 == 0 && l["unit"].as_str().unwrap_or("PIECE") == "PIECE" }
/// Canonical quantity text of a refund line: a piece line keeps its bare integer ("2"), a measured line shows thousandths ("0.300").
pub(crate) fn qty_text_of(milli: i64, measured: bool) -> String { if measured { crate::quantity::format_milli(milli) } else { (milli / 1000).to_string() } }
/// A requested refund quantity: a JSON integer is whole units, a string is an exact decimal ("0.300"); a float is never accepted.
pub(crate) fn requested_milli(v: &Value) -> Result<i64, String> {
    if let Some(n) = v.as_i64() { return n.checked_mul(1000).filter(|m| *m > 0 && *m <= crate::quantity::MAX_MILLI).ok_or_else(|| "INVALID_QTY".to_string()); }
    v.as_str().and_then(crate::quantity::parse_milli).ok_or_else(|| "INVALID_QTY".to_string())
}

struct SaleView { receipt: Value, folio: String, created_at: i64, sync: String, released: bool }

impl Store {
    fn refund_sale(&self, conn: &Connection, who: &Who, sale_id: &str) -> Result<SaleView, String> {
        let row: Option<(String, String, i64, Vec<u8>, String, String)> = conn.query_row(
            "SELECT s.terminal_id,s.folio_text,s.created_at,s.receipt,s.receipt_mac,o.state FROM sale s JOIN outbox o ON o.op_id=s.op_id WHERE s.sale_id=?1 AND s.company_id=?2",
            [sale_id, who.company], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?))).optional().map_err(db_err)?;
        // A sale of another terminal is not visible here: its refund needs the central authority (online).
        let (terminal, folio, at, b, m, sync) = row.filter(|r| r.0 == who.terminal).ok_or("SALE_NOT_FOUND")?;
        let _ = terminal;
        let released: i64 = conn.query_row("SELECT COUNT(*) FROM refund_release WHERE sale_id=?1", [sale_id], |r| r.get(0)).map_err(db_err)?;
        Ok(SaleView { receipt: self.open_json(&aad("receipt", who.company, sale_id), &b, &m)?, folio, created_at: at, sync, released: released > 0 })
    }
    fn returned_of(conn: &Connection, sale_id: &str) -> Result<HashMap<String, i64>, String> {
        let mut st = conn.prepare_cached("SELECT line_id, SUM(qty) FROM refund_line WHERE sale_id=?1 GROUP BY line_id").map_err(db_err)?;
        let rows = st.query_map([sale_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }
    /// Refunds already made of a sale (sealed receipts opened), oldest first.
    fn refunds_of(&self, conn: &Connection, company: &str, sale_id: &str) -> Result<Vec<Value>, String> {
        let mut st = conn.prepare_cached("SELECT r.refund_id,r.folio_text,r.created_at,r.receipt,r.receipt_mac,o.state,h.outcome FROM refund r JOIN outbox o ON o.op_id=r.op_id LEFT JOIN refund_handover h ON h.refund_id=r.refund_id WHERE r.sale_id=?1 ORDER BY r.created_at, r.refund_id").map_err(db_err)?;
        let rows: Vec<(String, String, i64, Vec<u8>, String, String, Option<String>)> = st.query_map([sale_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?))).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
        rows.into_iter().map(|(id, folio, at, b, m, sync, handover)| {
            let rc = self.open_json(&aad("refund", company, &id), &b, &m)?;
            Ok(json!({ "refundId": id, "folio": folio, "at": at, "total": rc["totals"]["totalAmount"], "sync": sync, "handover": handover }))
        }).collect()
    }
    fn policy_check(policy: &Value) -> Result<(), String> {
        if !policy["version"].is_i64() || policy["maxAmount"].as_str().is_none() || !policy["windowDays"].is_i64() { return Err("REFUND_POLICY_MISSING".into()); }
        Ok(())
    }

    /// (cash, card) minor units of a payments list; `key` is "applied" for a sale and "amount" for a refund.
    pub(crate) fn by_method(pays: Option<&Vec<Value>>, key: &str) -> Result<(i128, i128), String> {
        let mut out = (0, 0);
        for p in pays.into_iter().flatten() {
            let a = cents(p[key].as_str().ok_or("RECORD_CORRUPT")?)?;
            match p["method"].as_str() { Some("CASH") => out.0 += a, Some("CARD") => out.1 += a, Some("CREDIT" | "POINTS" | "TRANSFER") => return Err("REFUND_AT_INSTANCE".into()), _ => return Err("RECORD_CORRUPT".into()) } // the account or the bank movement is returned centrally
        }
        Ok(out)
    }
    /// What earlier refunds of a sale already gave back, per method.
    fn refunded_by_method(&self, conn: &Connection, company: &str, sale_id: &str) -> Result<(i128, i128), String> {
        let mut q = conn.prepare("SELECT refund_id,receipt,receipt_mac FROM refund WHERE sale_id=?1 AND company_id=?2").map_err(db_err)?;
        let rows: Vec<(String, Vec<u8>, String)> = q.query_map([sale_id, company], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
        let mut out = (0, 0);
        for (id, b, m) in rows { let r = self.open_json(&aad("refund", company, &id), &b, &m)?; let x = Self::by_method(r["payments"].as_array(), "amount")?; out.0 += x.0; out.1 += x.1; }
        Ok(out)
    }

    /// What can still be returned of a sale, per line, from its snapshot; and whether this terminal may refund it now.
    pub fn refund_quote(&self, who: &Who, sale_id: Option<&str>, folio: Option<&str>, policy: &Value, now: i64) -> Result<Value, String> {
        let id: String = match (sale_id, folio) {
            (Some(s), _) => s.to_string(),
            (None, Some(f)) => self.conn.query_row("SELECT sale_id FROM sale WHERE company_id=?1 AND terminal_id=?2 AND folio_text=?3", [who.company, who.terminal, f], |r| r.get(0)).optional().map_err(db_err)?.ok_or("SALE_NOT_FOUND")?,
            _ => return Err("INVALID_ARG:saleId".into()),
        };
        let s = self.refund_sale(&self.conn, who, &id)?;
        let returned = Self::returned_of(&self.conn, &id)?;
        let refunds = self.refunds_of(&self.conn, who.company, &id)?;
        let blocked_ids: Vec<&str> = policy["nonReturnableProductIds"].as_array().map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
        let mut lines = vec![];
        for l in s.receipt["lines"].as_array().into_iter().flatten() {
            let line_id = l["lineId"].as_str().unwrap_or("").to_string();
            let sold_m = qty_of(&l["quantity"])?;
            let measured = !whole_piece_line(l, sold_m);
            let back_m = *returned.get(&line_id).unwrap_or(&0);
            let rem_m = (sold_m - back_m).max(0);
            let (q, t, x) = (l["quantity"].as_str().unwrap_or("0"), l["totalAmount"].as_str().unwrap_or("0"), l["taxAmount"].as_str().unwrap_or("0"));
            let available = if rem_m > 0 { refund_line(q, t, x, &crate::quantity::format_milli(back_m), &crate::quantity::format_milli(rem_m))?.0 } else { 0 };
            let shown = |m: i64| if measured { json!(crate::quantity::format_milli(m)) } else { json!(m / 1000) };
            let non_returnable = l["snapshot"]["productId"].as_str().is_some_and(|p| blocked_ids.contains(&p));
            lines.push(json!({ "lineId": line_id, "itemId": l["snapshot"]["itemId"], "name": l["snapshot"]["name"], "variantLabel": l["snapshot"]["variantLabel"], "sku": l["snapshot"]["sku"],
                "unitPrice": l["snapshot"]["unitPrice"], "discountAmount": l["discountAmount"], "taxRate": l["snapshot"]["tax"]["rate"], "taxIncluded": l["snapshot"]["tax"]["included"],
                "unit": l["unit"].as_str().unwrap_or("PIECE"), "measured": measured, "soldQty": shown(sold_m), "returnedQty": shown(back_m), "availableQty": shown(rem_m), "availableQtyMilli": rem_m, "lineTotal": t,
                "availableAmount": fmt_minor(available), "returnable": !non_returnable && rem_m > 0,
                "reason": if non_returnable { Some("NON_RETURNABLE") } else { None } }));
        }
        let window_ends = policy["windowDays"].as_i64().map(|d| s.created_at + d * DAY_MS);
        let blocked = if Self::policy_check(policy).is_err() { Some("REFUND_POLICY_MISSING") } else if s.released { Some("REFUND_AUTHORITY_RELEASED") } else if s.sync == "CONFLICT" { Some("SALE_IN_CONFLICT") }
            else if window_ends.is_some_and(|e| now > e) { Some("REFUND_WINDOW_EXPIRED") }
            // Credit, points or a verified transfer are returned to the account or by the bank, through the instance.
            else if s.receipt["payments"].as_array().is_some_and(|p| p.iter().any(|x| matches!(x["method"].as_str(), Some("CREDIT" | "POINTS" | "TRANSFER")))) { Some("REFUND_AT_INSTANCE") } else { None };
        Ok(json!({ "ok": true, "saleId": id, "folio": s.folio, "at": s.created_at, "localTime": s.receipt["localTime"], "currency": s.receipt["currency"], "cashier": s.receipt["cashier"]["name"],
            "totals": s.receipt["totals"], "payments": s.receipt["payments"], "lines": lines, "refunds": refunds,
            "authority": { "holder": if s.released { "INSTANCE" } else { "THIS_TERMINAL" }, "exclusive": !s.released, "saleSync": s.sync },
            "policy": { "version": policy["version"], "windowDays": policy["windowDays"], "windowEndsAt": window_ends, "maxAmount": policy["maxAmount"], "supervisor": "ALWAYS" },
            "refundable": blocked.is_none(), "blocked": blocked }))
    }

    /// Persists the refund attempt before cash moves. A second begin for the same sale adopts the live attempt.
    pub fn refund_begin(&mut self, who: &Who, attempt_id: &str, sale_id: &str, now: i64) -> Result<Value, String> {
        let tx = self.begin()?;
        if let Some((sale, state, refund)) = tx.query_row("SELECT sale_id,state,refund_id FROM refund_attempt WHERE attempt_id=?1 AND company_id=?2", [attempt_id, who.company], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<String>>(2)?))).optional().map_err(db_err)? {
            if sale != sale_id { return Err("ATTEMPT_CONFLICT".into()); }
            drop(tx);
            self.attempts_this_run.push(attempt_id.into());
            return Ok(json!({ "ok": true, "attemptId": attempt_id, "state": state, "refundId": refund }));
        }
        self.refund_sale(&tx, who, sale_id)?;
        if let Some(live) = tx.query_row("SELECT attempt_id FROM refund_attempt WHERE sale_id=?1 AND company_id=?2 AND state='STARTED'", [sale_id, who.company], |r| r.get::<_, String>(0)).optional().map_err(db_err)? {
            drop(tx);
            self.attempts_this_run.push(live.clone());
            return Ok(json!({ "ok": true, "attemptId": live, "state": "STARTED", "adopted": true }));
        }
        let (_, st, _) = self.live_session(&tx, who)?.ok_or("NO_OPEN_SESSION")?;
        if st != "OPEN" { return Err("SESSION_CLOSING".into()); }
        tx.execute("INSERT INTO refund_attempt(attempt_id,company_id,terminal_id,sale_id,operator_id,state,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,'STARTED',?6,?6)",
            params![attempt_id, who.company, who.terminal, sale_id, who.user, now]).map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        self.attempts_this_run.push(attempt_id.into());
        Ok(json!({ "ok": true, "attemptId": attempt_id, "state": "STARTED" }))
    }

    fn refund_result(&self, conn: &Connection, company: &str, refund_id: &str, replayed: bool) -> Result<Value, String> {
        let (folio, b, m, hash, state, handover): (String, Vec<u8>, String, String, String, Option<String>) = conn.query_row(
            "SELECT r.folio_text,r.receipt,r.receipt_mac,r.receipt_hash,o.state,h.outcome FROM refund r JOIN outbox o ON o.op_id=r.op_id LEFT JOIN refund_handover h ON h.refund_id=r.refund_id WHERE r.refund_id=?1 AND r.company_id=?2",
            [refund_id, company], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?))).map_err(db_err)?;
        let receipt = self.open_json(&aad("refund", company, refund_id), &b, &m)?;
        let mut body = receipt.clone();
        if let Some(o) = body.as_object_mut() { o.remove("integrity"); }
        let intact = sha_hex(&body) == hash && receipt["integrity"]["payloadHash"] == json!(hash);
        let print = conn.query_row("SELECT job_id,state,origin,copy FROM print_job WHERE company_id=?1 AND doc_id=?2 ORDER BY created_at DESC, rowid DESC LIMIT 1", [company, refund_id],
            |r| Ok(json!({ "jobId": r.get::<_, String>(0)?, "state": r.get::<_, String>(1)?, "origin": r.get::<_, String>(2)?, "copy": r.get::<_, i64>(3)? == 1 }))).optional().map_err(db_err)?;
        let sync = match state.as_str() { "ACKNOWLEDGED" => "SYNCED", "CONFLICT" => "ATTENTION", "RECONCILIATION_REQUIRED" => "IN_RECONCILIATION", _ => "PENDING_SYNC" };
        Ok(json!({ "ok": true, "replayed": replayed, "refundId": refund_id, "folio": folio, "saleId": receipt["saleId"], "saleFolio": receipt["saleFolio"], "state": "CONFIRMED_LOCAL", "sync": sync,
            "total": receipt["totals"]["totalAmount"], "handover": handover.unwrap_or_else(|| "PENDING".into()), "receipt": receipt, "receiptIntact": intact, "effects": { "print": print.unwrap_or(json!("NONE")) } }))
    }

    /// The atomic refund. `req` = { lines: [{ lineId, qty, disposition }], reason: { code, text } }. `approver` is a
    /// different supervisor who proved their PIN for this call; `policy` comes from the signed grant.
    #[allow(clippy::too_many_arguments)]
    pub fn refund_confirm(&mut self, who: &Who, actor: &Actor, attempt_id: &str, req: &Value, approver: Option<&str>, policy: &Value, labels: &Value, now: i64) -> Result<Value, String> {
        let mut wanted: Vec<(String, i64, String)> = vec![];
        for l in req["lines"].as_array().ok_or("INVALID_ARG:lines")? {
            let id = l["lineId"].as_str().filter(|s| !s.is_empty() && s.len() <= 64).ok_or("INVALID_ARG:lineId")?.to_string();
            let qty = requested_milli(&l["qty"])?; // exact thousandths, never rounded; a float is refused
            let disp = l["disposition"].as_str().filter(|d| DISPOSITIONS.contains(d)).ok_or("INVALID_DISPOSITION")?.to_string();
            if wanted.iter().any(|w| w.0 == id) { return Err("DUPLICATE_LINE".into()); }
            wanted.push((id, qty, disp));
        }
        if wanted.is_empty() || wanted.len() > 200 { return Err("INVALID_ARG:lines".into()); }
        wanted.sort();
        let cancel = req["cancellation"] == json!(true); // R06: a cancellation is a full refund of a sale without refunds that prints the sale's own folio as CANCELADO
        let code = req["reason"]["code"].as_str().filter(|c| REASONS.iter().any(|r| r.0 == *c)).ok_or("INVALID_REASON")?;
        let text = req["reason"]["text"].as_str().map(str::trim).filter(|t| !t.is_empty() && t.len() <= 200).map(String::from);
        if code == "OTHER" && text.is_none() { return Err("REASON_REQUIRED".into()); }
        let tx = self.begin()?;
        let att: Option<(String, String, Option<String>, Option<String>)> = tx.query_row("SELECT sale_id,state,request_hash,refund_id FROM refund_attempt WHERE attempt_id=?1 AND company_id=?2 AND terminal_id=?3",
            [attempt_id, who.company, who.terminal], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).optional().map_err(db_err)?;
        let (sale_id, astate, areq, arefund) = att.ok_or("ATTEMPT_UNKNOWN")?;
        // AirFlow D2: the part refunded to a card is a reversal the bank terminal already made (registered, not processed).
        let card_back = if req["card"].is_null() { None } else { Some(super::tender::parse_card_refund(&req["card"])?) };
        let mut request_body = json!({ "attemptId": attempt_id, "saleId": sale_id, "lines": wanted, "reason": code, "text": text, "cancel": cancel });
        if let Some((a, c, l)) = &card_back { request_body["card"] = json!({ "amount": fmt_minor(*a), "authCode": c, "last4": l }); } // cash-only requests hash as before
        let request = sha_hex(&request_body);
        match astate.as_str() {
            "CONFIRMED" if areq.as_deref() == Some(request.as_str()) => return self.refund_result(&tx, who.company, arefund.as_deref().unwrap_or(""), true),
            "CONFIRMED" => {
                // Same identity, other content: never a second refund; the attempt is recorded as an incident.
                let sid = self.live_session(&tx, who)?.map(|s| s.0);
                self.add_incident(&tx, who.company, sid.as_deref(), "REFUND_ATTEMPT_CONFLICT", Some(attempt_id), who.user, &json!({ "refundId": arefund, "request": request }), now)?;
                tx.commit().map_err(db_err)?;
                return Err("ATTEMPT_CONFLICT".into());
            }
            "ABANDONED" => return Err("ATTEMPT_ABANDONED".into()),
            _ => {}
        }
        Self::policy_check(policy)?;
        let approver = approver.ok_or("SUPERVISOR_REQUIRED")?;
        let s = self.refund_sale(&tx, who, &sale_id)?;
        if s.released { return Err("REFUND_AUTHORITY_RELEASED".into()); }
        if s.sync == "CONFLICT" { return Err("SALE_IN_CONFLICT".into()); }
        if now > s.created_at + policy["windowDays"].as_i64().unwrap_or(0) * DAY_MS { return Err("REFUND_WINDOW_EXPIRED".into()); }
        let (session, sstate, sbody) = self.live_session(&tx, who)?.ok_or("NO_OPEN_SESSION")?;
        if sstate != "OPEN" { return Err("SESSION_CLOSING".into()); }
        if sbody["currency"] != s.receipt["currency"] { return Err("CURRENCY_MISMATCH".into()); }
        let returned = Self::returned_of(&tx, &sale_id)?;
        let blocked: Vec<&str> = policy["nonReturnableProductIds"].as_array().map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
        let sale_lines = s.receipt["lines"].as_array().ok_or("RECORD_CORRUPT")?;
        let (mut lines, mut total, mut tax) = (vec![], 0i128, 0i128);
        let mut milli_rows: Vec<(i64, i64)> = vec![];
        let mut any_measured = false;
        for (id, qty, disp) in &wanted {
            let l = sale_lines.iter().find(|l| l["lineId"].as_str() == Some(id.as_str())).ok_or("LINE_NOT_IN_SALE")?;
            if l["snapshot"]["productId"].as_str().is_some_and(|p| blocked.contains(&p)) { return Err(format!("NON_RETURNABLE:{}", l["snapshot"]["sku"].as_str().unwrap_or(""))); }
            let sold_m = qty_of(&l["quantity"])?;
            let measured = !whole_piece_line(l, sold_m);
            if !measured && qty % 1000 != 0 { return Err("INVALID_QTY".into()); } // a piece is never split
            let back = *returned.get(id).unwrap_or(&0);
            if cancel && back != 0 { return Err("CANCEL_AFTER_REFUND".into()); }
            if back + qty > sold_m { return Err("REFUND_EXCEEDS_QUANTITY".into()); }
            let (a, t) = refund_line(l["quantity"].as_str().unwrap_or("0"), l["totalAmount"].as_str().unwrap_or("0"), l["taxAmount"].as_str().unwrap_or("0"), &crate::quantity::format_milli(back), &crate::quantity::format_milli(*qty))?;
            any_measured |= measured;
            milli_rows.push((sold_m, *qty));
            total += a;
            tax += t;
            lines.push(json!({ "lineId": id, "itemId": l["snapshot"]["itemId"], "productId": l["snapshot"]["productId"], "variantId": l["snapshot"]["variantId"], "quantity": qty_text_of(*qty, measured),
                "soldQuantity": qty_text_of(sold_m, measured), "returnedBefore": qty_text_of(back, measured), "amount": fmt_minor(a), "taxAmount": fmt_minor(t), "netBase": fmt_minor(a - t), "disposition": disp, "snapshot": l["snapshot"] }));
            if measured { if let Some(x) = lines.last_mut() { x["unit"] = l["unit"].clone(); } }
        }
        if total <= 0 { return Err("REFUND_ZERO".into()); }
        let refunded_before: i128 = self.refunds_of(&tx, who.company, &sale_id)?.iter().map(|r| r["total"].as_str().map(cents).transpose()).sum::<Result<Option<i128>, _>>()?.unwrap_or(0);
        if cancel {
            if refunded_before != 0 || returned.values().any(|v| *v != 0) { return Err("CANCEL_AFTER_REFUND".into()); }
            if wanted.len() != sale_lines.len() || milli_rows.iter().any(|(sold, qty)| sold != qty) { return Err("CANCEL_NOT_FULL".into()); }
        }
        if refunded_before + total > cents(s.receipt["totals"]["totalAmount"].as_str().ok_or("RECORD_CORRUPT")?)? { return Err("REFUND_EXCEEDS_AMOUNT".into()); }
        if total > cents(policy["maxAmount"].as_str().unwrap_or("0"))? { return Err("REFUND_LIMIT_EXCEEDED".into()); }
        // I7: each method gives back at most what it took minus what it already gave back.
        let card_out = card_back.as_ref().map_or(0, |c| c.0);
        if card_out > total { return Err("REFUND_METHOD_EXCEEDED".into()); }
        let cash_out = total - card_out;
        let (paid, back) = (Self::by_method(s.receipt["payments"].as_array(), "applied")?, self.refunded_by_method(&tx, who.company, &sale_id)?);
        if card_out > paid.1 - back.1 || cash_out > paid.0 - back.0 { return Err("REFUND_METHOD_EXCEEDED".into()); }
        // Cash cannot leave a drawer that does not hold it (policy cashLimit EXPECTED_CASH, not relaxable offline).
        if cash_out > self.summary(&tx, who.company, &session)?.expected() { return Err("INSUFFICIENT_CASH".into()); }
        // Asked before a terminal returns the money: everything above holds, and no earlier refund of this sale is still unsent (the
        // instance could not tell a second one apart from it).
        if req["check"] == json!(true) {
            if card_out > 0 && self.refunds_of(&tx, who.company, &sale_id)?.iter().any(|r| r["sync"] != "ACKNOWLEDGED") { return Err("REFUND_PREVIOUS_UNSENT".into()); }
            return Ok(json!({ "ok": true, "operator": who.user }));
        }
        fault("refund_validated")?;
        let series: String = tx.query_row("SELECT series_id FROM folio_series WHERE company_id=?1 AND terminal_id=?2 AND status='ACTIVE' ORDER BY generation DESC LIMIT 1", [who.company, who.terminal], |r| r.get(0)).optional().map_err(db_err)?.ok_or("SERIES_UNKNOWN")?;
        let (refund_id, op_id) = (crate::runtime::uuid_v4()?, crate::runtime::uuid_v4()?);
        let epoch = self.restore_epoch()?;
        let folio = Self::folio_take(&tx, who.company, &series, &op_id, "REFUND", epoch, now)?;
        fault("refund_folio")?;
        let reason = json!({ "code": code, "label": REASONS.iter().find(|r| r.0 == code).map(|r| r.1), "text": text });
        let totals = json!({ "netBase": fmt_minor(total - tax), "taxAmount": fmt_minor(tax), "totalAmount": fmt_minor(total) });
        let mut pays: Vec<Value> = card_back.iter().map(|(a, c, l)| json!({ "method": "CARD", "amount": fmt_minor(*a), "reference": { "authCode": c, "last4": l }, "processedBy": "EXTERNAL_TERMINAL" })).collect();
        if cash_out > 0 { pays.push(json!({ "method": "CASH", "amount": fmt_minor(cash_out), "processedBy": "RUNLY_LOCAL_CASH" })); }
        let (header, mut presentation, profile_version) = self.doc_header(&tx, who.company)?;
        presentation["template"] = self.template_ref(&tx, who.company, "REFUND")?;
        let mut receipt = json!({ "contract": "runly.refund-snapshot/v1", "schemaVersion": 1, "refundId": refund_id, "saleId": sale_id, "saleFolio": s.folio,
            "folio": { "series": folio.code, "number": folio.number, "text": folio.text }, "companyId": who.company, "outletId": who.outlet, "terminalId": who.terminal,
            "cashier": { "id": who.user, "name": labels["cashierName"] }, "approver": { "id": approver, "name": labels["approverName"] }, "issuedAt": now, "localTime": crate::localtime::local_text(now),
            "currency": s.receipt["currency"], "header": header, "presentation": presentation, "profileVersion": profile_version, "reason": reason,
            "lines": lines, "totals": totals, "payments": pays, "notice": NOTICE });
        if cancel { receipt["cancellation"] = json!(true); }
        let receipt_hash = sha_hex(&receipt);
        receipt["integrity"] = json!({ "alg": "sha256-canonical-json/v1", "payloadHash": receipt_hash });
        let sale_op: String = tx.query_row("SELECT op_id FROM sale WHERE sale_id=?1", [&sale_id], |r| r.get(0)).map_err(db_err)?;
        let seq: i64 = tx.query_row("SELECT COALESCE(MAX(seq),0)+1 FROM journal", [], |r| r.get(0)).map_err(db_err)?;
        let env_lines: Vec<Value> = lines.iter().map(|l| { let mut x = l.clone(); if let Some(o) = x.as_object_mut() { o.remove("snapshot"); } x }).collect();
        let mut env = json!({ "contract": "runly.refund/v1", "kind": "REFUND", "opId": op_id, "refundId": refund_id, "saleId": sale_id, "saleOpId": sale_op, "saleFolio": s.folio,
            "deviceId": actor.device_id, "companyId": who.company, "outletId": who.outlet, "terminalId": who.terminal, "operatorId": who.user, "approvedBy": approver, "sessionId": session,
            "seriesId": series, "leaseId": folio.lease_id, "seq": seq, "grantSerial": actor.grant_serial, "refundPolicyVersion": policy["version"], "restoreEpoch": epoch,
            "folio": { "series": folio.code, "number": folio.number, "text": folio.text }, "seriesGeneration": folio.generation, "localAt": now, "clockHighWater": actor.clock_high_water,
            "dependsOn": [session, sale_id], "attemptId": attempt_id, "reason": reason, "lines": env_lines, "totals": totals, "payments": pays, "receiptHash": receipt_hash, "quotaEffect": "NONE" });
        if any_measured { env["quantityContract"] = json!("exact-v1"); } // only a refund with measured lines needs a consumer that reads decimals
        if cancel { env["cancellation"] = json!({ "saleFolio": s.folio }); }
        let env_hash = sha_hex(&env);
        env["integrity"] = json!({ "alg": "sha256-canonical-json/v1", "payloadHash": env_hash });
        tx.execute("INSERT INTO commercial_identity(company_id,kind,id,op_id,payload_hash,folio_text,created_at) VALUES(?1,'REFUND',?2,?3,?4,?5,?6)", params![who.company, refund_id, op_id, env_hash, folio.text, now]).map_err(db_err)?;
        let (rb, rm) = self.seal_json(&aad("refund", who.company, &refund_id), &receipt)?;
        tx.execute("INSERT INTO refund(refund_id,company_id,outlet_id,terminal_id,session_id,sale_id,operator_id,approver_id,attempt_id,op_id,series_id,folio_number,folio_text,created_at,receipt,receipt_hash,receipt_mac) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17)",
            params![refund_id, who.company, who.outlet, who.terminal, session, sale_id, who.user, approver, attempt_id, op_id, series, folio.number, folio.text, now, rb, receipt_hash, rm]).map_err(|e| db_err(e).replace("CONSTRAINT:", ""))?;
        fault("refund_row")?;
        for (l, (sold_m, qty_m)) in lines.iter().zip(milli_rows.iter()) {
            tx.execute("INSERT INTO refund_line(refund_id,sale_id,line_id,item_id,sold_qty,qty,disposition) VALUES(?1,?2,?3,?4,?5,?6,?7)",
                params![refund_id, sale_id, l["lineId"].as_str(), l["itemId"].as_str(), sold_m, qty_m, l["disposition"].as_str()])
                .map_err(|e| { let c = db_err(e); if c.contains("REFUND_EXCEEDS_QUANTITY") { "REFUND_EXCEEDS_QUANTITY".to_string() } else { c } })?;
        }
        fault("refund_lines")?;
        // The drawer loses what is refunded. Returned goods never re-enter the local quota (initial safe policy).
        // The drawer loses only the cash part; a card reversal is reported apart (I3).
        let mut mv = json!({ "amount": fmt_minor(cash_out), "refundId": refund_id, "saleId": sale_id, "folio": folio.text, "saleFolio": s.folio, "by": who.user, "approvedBy": approver, "reason": code });
        if card_out > 0 { mv["card"] = json!(fmt_minor(card_out)); }
        self.add_movement(&tx, who.company, &session, "REFUND_OUT", &op_id, &mv, now)?;
        fault("refund_cash")?;
        tx.execute("UPDATE refund_attempt SET state='CONFIRMED', request_hash=?2, refund_id=?3, updated_at=?4 WHERE attempt_id=?1 AND state='STARTED'", params![attempt_id, request, refund_id, now]).map_err(db_err)?;
        let got = self.journal_append(&tx, actor, &Op { op_id: &op_id, op_type: "commerce.refund.commit", contract_version: 2, payload: env }, now)?;
        if got != seq { return Err("SEQ_MISMATCH".into()); }
        fault("refund_journal")?;
        self.auto_jobs(&tx, who, "REFUND", if cancel { "CANCELLATION" } else { "REFUND" }, &refund_id, now)?;
        if cash_out > 0 { self.drawer_intent(&tx, who, "REFUND", &refund_id, now)?; }
        // A refund made entirely to the card hands over no cash: the bank terminal already gave the reversal whose code it
        // carries, so its handover is recorded now and never waits at the close.
        else { tx.execute("INSERT INTO refund_handover(refund_id,company_id,outcome,by_user,approver_id,created_at) VALUES(?1,?2,'DELIVERED',?3,?4,?5)", params![refund_id, who.company, who.user, approver, now]).map_err(db_err)?; }
        fault("refund_precommit")?;
        tx.commit().map_err(db_err)?;
        fault("refund_postcommit")?;
        self.attempts_this_run.push(refund_id.clone());
        let mut out = self.refund_result(&self.conn, who.company, &refund_id, false)?;
        out["folioRemaining"] = json!(folio.remaining);
        Ok(out)
    }

    pub fn refund_abandon(&mut self, who: &Who, attempt_id: &str, reason: Option<&str>, now: i64) -> Result<Value, String> {
        let interrupted = !self.attempts_this_run.iter().any(|a| a == attempt_id);
        let reason = reason.map(str::trim).filter(|r| !r.is_empty() && r.len() <= 200);
        if interrupted && reason.is_none() { return Err("REASON_REQUIRED".into()); }
        let tx = self.begin()?;
        let st: String = tx.query_row("SELECT state FROM refund_attempt WHERE attempt_id=?1 AND company_id=?2 AND terminal_id=?3", [attempt_id, who.company, who.terminal], |r| r.get(0)).optional().map_err(db_err)?.ok_or("ATTEMPT_UNKNOWN")?;
        if st == "CONFIRMED" { return Err("ALREADY_REFUNDED".into()); }
        if st == "ABANDONED" { return Ok(json!({ "ok": true, "attemptId": attempt_id, "state": "ABANDONED", "replayed": true })); }
        tx.execute("UPDATE refund_attempt SET state='ABANDONED', updated_at=?2 WHERE attempt_id=?1 AND state='STARTED'", params![attempt_id, now]).map_err(db_err)?;
        if interrupted {
            let sid = self.live_session(&tx, who)?.map(|s| s.0);
            self.add_incident(&tx, who.company, sid.as_deref(), "REFUND_INTERRUPTED_ABANDONED", Some(attempt_id), who.user, &json!({ "reason": reason }), now)?;
        }
        tx.commit().map_err(db_err)?;
        Ok(json!({ "ok": true, "attemptId": attempt_id, "state": "ABANDONED", "incident": interrupted }))
    }

    pub fn refund_status(&self, who: &Who, attempt_id: &str) -> Result<Value, String> {
        let r: Option<(String, Option<String>, String)> = self.conn.query_row("SELECT state,refund_id,sale_id FROM refund_attempt WHERE attempt_id=?1 AND company_id=?2 AND terminal_id=?3", [attempt_id, who.company, who.terminal], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).optional().map_err(db_err)?;
        match r {
            None => Ok(json!({ "ok": true, "attemptId": attempt_id, "state": "NOT_REGISTERED" })),
            Some((s, Some(id), _)) if s == "CONFIRMED" => self.refund_result(&self.conn, who.company, &id, true).map(|mut v| { v["attemptState"] = json!("CONFIRMED"); v }),
            Some((s, _, sale)) => Ok(json!({ "ok": true, "attemptId": attempt_id, "state": s, "saleId": sale, "interrupted": s == "STARTED" && !self.attempts_this_run.iter().any(|a| a == attempt_id) })),
        }
    }

    /// Unfinished refund work of this terminal: attempts with unknown outcome, and committed refunds whose cash
    /// handover nobody recorded (after a restart these need a supervisor, never an automatic second payout).
    pub fn refund_pending(&self, who: &Who) -> Result<Value, String> {
        let mut st = self.conn.prepare("SELECT attempt_id,sale_id,operator_id,created_at FROM refund_attempt WHERE company_id=?1 AND terminal_id=?2 AND state='STARTED' ORDER BY created_at").map_err(db_err)?;
        let attempts: Vec<Value> = st.query_map([who.company, who.terminal], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)?))).map_err(db_err)?
            .map(|r| r.map(|(a, s, o, at)| json!({ "attemptId": a, "saleId": s, "operatorId": o, "at": at, "interrupted": !self.attempts_this_run.iter().any(|x| *x == a) }))).collect::<Result<_, _>>().map_err(db_err)?;
        let mut st = self.conn.prepare("SELECT r.refund_id,r.folio_text,r.operator_id,r.created_at FROM refund r LEFT JOIN refund_handover h ON h.refund_id=r.refund_id WHERE r.company_id=?1 AND r.terminal_id=?2 AND h.refund_id IS NULL ORDER BY r.created_at").map_err(db_err)?;
        let handovers: Vec<Value> = st.query_map([who.company, who.terminal], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)?))).map_err(db_err)?
            .map(|r| r.map(|(id, f, o, at)| json!({ "refundId": id, "folio": f, "operatorId": o, "at": at, "interrupted": !self.attempts_this_run.iter().any(|x| *x == id) }))).collect::<Result<_, _>>().map_err(db_err)?;
        Ok(json!({ "ok": true, "attempts": attempts, "handovers": handovers }))
    }

    /// Records whether the cash reached the customer. In the same run the cashier confirms DELIVERED alone; after a
    /// restart, or for NOT_DELIVERED, a supervisor must approve, and NOT_DELIVERED leaves an incident (the drawer
    /// will count a surplus and the customer is still owed). Final either way.
    pub fn refund_handover(&mut self, who: &Who, refund_id: &str, outcome: &str, approver: Option<&str>, note: Option<&str>, now: i64) -> Result<Value, String> {
        if !["DELIVERED", "NOT_DELIVERED"].contains(&outcome) { return Err("INVALID_ARG:outcome".into()); }
        let interrupted = !self.attempts_this_run.iter().any(|a| a == refund_id);
        if (interrupted || outcome == "NOT_DELIVERED") && approver.is_none() { return Err("SUPERVISOR_REQUIRED".into()); }
        let tx = self.begin()?;
        let session: String = tx.query_row("SELECT session_id FROM refund WHERE refund_id=?1 AND company_id=?2 AND terminal_id=?3", [refund_id, who.company, who.terminal], |r| r.get(0)).optional().map_err(db_err)?.ok_or("REFUND_NOT_FOUND")?;
        if let Some(prev) = tx.query_row("SELECT outcome FROM refund_handover WHERE refund_id=?1", [refund_id], |r| r.get::<_, String>(0)).optional().map_err(db_err)? {
            return if prev == outcome { Ok(json!({ "ok": true, "refundId": refund_id, "handover": prev, "replayed": true })) } else { Err("HANDOVER_ALREADY_RECORDED".into()) };
        }
        tx.execute("INSERT INTO refund_handover(refund_id,company_id,outcome,by_user,approver_id,created_at) VALUES(?1,?2,?3,?4,?5,?6)", params![refund_id, who.company, outcome, who.user, approver, now]).map_err(db_err)?;
        if outcome == "NOT_DELIVERED" || interrupted {
            let kind = if outcome == "NOT_DELIVERED" { "REFUND_CASH_NOT_DELIVERED" } else { "REFUND_HANDOVER_AFTER_RESTART" };
            self.add_incident(&tx, who.company, Some(&session), kind, Some(refund_id), who.user, &json!({ "outcome": outcome, "approvedBy": approver, "note": note.map(str::trim) }), now)?;
        }
        tx.commit().map_err(db_err)?;
        Ok(json!({ "ok": true, "refundId": refund_id, "handover": outcome, "replayed": false }))
    }

    /// Gives up this terminal's refund authority over a sale (supervisor). Final; journaled AFTER every refund of the
    /// sale and depending on them, so the instance only accepts refunds elsewhere once it knows all of these.
    pub fn refund_release(&mut self, who: &Who, actor: &Actor, op_id: &str, sale_id: &str, approver: Option<&str>, now: i64) -> Result<Value, String> {
        let approver = approver.ok_or("SUPERVISOR_REQUIRED")?;
        let tx = self.begin()?;
        if let Some((sale, release)) = tx.query_row("SELECT sale_id,release_id FROM refund_release WHERE op_id=?1", [op_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).optional().map_err(db_err)? {
            return if sale == sale_id { Ok(json!({ "ok": true, "replayed": true, "saleId": sale, "releaseId": release })) } else { Err("OP_ID_REUSED".into()) };
        }
        let s = self.refund_sale(&tx, who, sale_id)?;
        if s.released { return Err("REFUND_AUTHORITY_RELEASED".into()); }
        let open: i64 = tx.query_row("SELECT COUNT(*) FROM refund_attempt WHERE sale_id=?1 AND state='STARTED'", [sale_id], |r| r.get(0)).map_err(db_err)?;
        if open > 0 { return Err("UNRESOLVED_REFUND".into()); }
        let refunds: Vec<String> = { let mut q = tx.prepare("SELECT refund_id FROM refund WHERE sale_id=?1 ORDER BY created_at, refund_id").map_err(db_err)?; let r = q.query_map([sale_id], |r| r.get(0)).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?; r };
        let release_id = crate::runtime::uuid_v4()?;
        tx.execute("INSERT INTO refund_release(sale_id,company_id,op_id,release_id,by_user,approver_id,created_at) VALUES(?1,?2,?3,?4,?5,?6,?7)", params![sale_id, who.company, op_id, release_id, who.user, approver, now]).map_err(db_err)?;
        let mut deps = vec![json!(sale_id)];
        deps.extend(refunds.iter().map(|r| json!(r)));
        let env = json!({ "contract": "runly.refund-release/v1", "kind": "REFUND_RELEASE", "releaseId": release_id, "saleId": sale_id, "saleFolio": s.folio, "refundIds": refunds, "dependsOn": deps,
            "deviceId": actor.device_id, "companyId": who.company, "outletId": who.outlet, "terminalId": who.terminal, "operatorId": who.user, "approvedBy": approver, "localAt": now });
        self.journal_append(&tx, actor, &Op { op_id, op_type: "commerce.refund.release", contract_version: 2, payload: env }, now)?;
        tx.commit().map_err(db_err)?;
        Ok(json!({ "ok": true, "replayed": false, "saleId": sale_id, "releaseId": release_id, "refunds": refunds.len() }))
    }

    pub fn refund_get(&self, who: &Who, refund_id: &str) -> Result<Value, String> {
        let t: Option<String> = self.conn.query_row("SELECT terminal_id FROM refund WHERE refund_id=?1 AND company_id=?2", [refund_id, who.company], |r| r.get(0)).optional().map_err(db_err)?;
        if t.as_deref() != Some(who.terminal) { return Err("REFUND_NOT_FOUND".into()); }
        self.refund_result(&self.conn, who.company, refund_id, true)
    }

    /// Refunds of this terminal, newest first (keyset by created_at, refund_id).
    pub fn refunds_list(&self, who: &Who, f: &Value) -> Result<Value, String> {
        let limit = f["limit"].as_i64().unwrap_or(100).clamp(1, 500);
        let mut st = self.conn.prepare_cached("SELECT r.refund_id,r.folio_text,r.sale_id,r.session_id,r.operator_id,r.created_at,r.receipt,r.receipt_mac,o.state,h.outcome FROM refund r JOIN outbox o ON o.op_id=r.op_id LEFT JOIN refund_handover h ON h.refund_id=r.refund_id \
            WHERE r.company_id=?1 AND r.terminal_id=?2 AND (?3 IS NULL OR r.sale_id=?3) AND (?4 IS NULL OR r.session_id=?4) AND (?5 IS NULL OR r.created_at<?5 OR (r.created_at=?5 AND r.refund_id<?6)) ORDER BY r.created_at DESC, r.refund_id DESC LIMIT ?7").map_err(db_err)?;
        let rows: Vec<(String, String, String, String, String, i64, Vec<u8>, String, String, Option<String>)> = st.query_map(params![who.company, who.terminal, f["saleId"].as_str(), f["sessionId"].as_str(), f["after"]["at"].as_i64(), f["after"]["refundId"].as_str(), limit],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?, r.get(9)?))).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
        let mut out = vec![];
        for (id, folio, sale, sess, op, at, b, m, ob, h) in rows {
            let rc = self.open_json(&aad("refund", who.company, &id), &b, &m)?;
            out.push(json!({ "refundId": id, "folio": folio, "saleId": sale, "saleFolio": rc["saleFolio"], "sessionId": sess, "operatorId": op, "at": at, "localTime": rc["localTime"], "total": rc["totals"]["totalAmount"],
                "reason": rc["reason"]["label"], "sync": match ob.as_str() { "ACKNOWLEDGED" => "SYNCED", "CONFLICT" => "ATTENTION", "RECONCILIATION_REQUIRED" => "IN_RECONCILIATION", _ => "PENDING_SYNC" }, "handover": h.unwrap_or_else(|| "PENDING".into()) }));
        }
        let next = if out.len() as i64 == limit { out.last().map(|l| json!({ "at": l["at"], "refundId": l["refundId"] })).unwrap_or(Value::Null) } else { Value::Null };
        Ok(json!({ "ok": true, "refunds": out, "next": next }))
    }

    /// Refund state of a sale for the history: NONE / PARTIAL / FULL (derived from refunds, never stored on the sale).
    pub fn sale_refund_state(conn: &Connection, sale_id: &str, receipt: &Value) -> Result<&'static str, String> {
        let back: i64 = conn.query_row("SELECT COALESCE(SUM(qty),0) FROM refund_line WHERE sale_id=?1", [sale_id], |r| r.get(0)).map_err(db_err)?;
        if back == 0 { return Ok("NONE"); }
        let sold: i64 = receipt["lines"].as_array().into_iter().flatten().map(|l| qty_of(&l["quantity"])).sum::<Result<i64, _>>()?;
        Ok(if back >= sold { "FULL" } else { "PARTIAL" })
    }

    /// Blocks counting/closing while refund work is unresolved (an attempt with unknown outcome or an unrecorded handover).
    pub(crate) fn refund_blockers(conn: &Connection, company: &str, terminal: &str, session: &str) -> Result<Option<&'static str>, String> {
        let pending: i64 = conn.query_row("SELECT COUNT(*) FROM edge_refund_intent i LEFT JOIN edge_refund_result r USING(refund_id) WHERE i.company_id=?1 AND i.terminal_id=?2 AND r.refund_id IS NULL",[company,terminal],|r|r.get(0)).map_err(db_err)?;
        if pending > 0 { return Ok(Some("UNRESOLVED_REFUND")); }
        let handover: i64 = conn.query_row("SELECT COUNT(*) FROM edge_refund_intent i JOIN edge_refund_result r USING(refund_id) LEFT JOIN edge_refund_handover h USING(refund_id) WHERE i.session_id=?1 AND r.state='CONFIRMED_EDGE' AND h.refund_id IS NULL",[session],|r|r.get(0)).map_err(db_err)?;
        if handover > 0 { return Ok(Some("UNRESOLVED_REFUND_HANDOVER")); }
        let open: i64 = conn.query_row("SELECT COUNT(*) FROM refund_attempt WHERE company_id=?1 AND terminal_id=?2 AND state='STARTED'", [company, terminal], |r| r.get(0)).map_err(db_err)?;
        if open > 0 { return Ok(Some("UNRESOLVED_REFUND")); }
        let unhanded: i64 = conn.query_row("SELECT COUNT(*) FROM refund r LEFT JOIN refund_handover h ON h.refund_id=r.refund_id WHERE r.session_id=?1 AND h.refund_id IS NULL", [session], |r| r.get(0)).map_err(db_err)?;
        Ok(if unhanded > 0 { Some("UNRESOLVED_REFUND_HANDOVER") } else { None })
    }
}
