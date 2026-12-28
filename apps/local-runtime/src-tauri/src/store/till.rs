//! F02-C cash sessions on the terminal. Same rules as the instance (pos-session-service.js): one live session per
//! terminal, manual movements need a reason, expected = opening + cash sales + IN - OUT (+ corrections), difference =
//! counted - expected, a closed session never reopens. Amounts are sealed; every committed change is one SQLite
//! transaction together with its journal/outbox row (held for the F02-E protocol, never sent by the generic push).
use super::cart::{sha_hex, Who};
use super::journal::{Actor, Op};
use super::{db_err, Store};
use crate::money::{cash_cents, fmt_minor};
use rusqlite::{params, OptionalExtension, Transaction};
use serde_json::{json, Value};

/// Above this absolute difference a different supervisor must approve the close (below it, a reason is enough).
pub const CLOSE_DIFF_LIMIT: &str = "50.00";
pub const MANUAL_KINDS: [&str; 4] = ["IN", "OUT", "CORRECTION_IN", "CORRECTION_OUT"];

fn aad(kind: &str, company: &str, id: &str) -> String { format!("{kind}|{company}|{id}") }
fn text(a: &Value, k: &str) -> Option<String> { a[k].as_str().map(str::trim).filter(|s| !s.is_empty() && s.len() <= 200).map(String::from) }

/// Denomination count: [{ "value": "500.00", "count": 2 }, ...]. Must add up exactly to `total` when given.
fn check_denominations(d: &Value, total: i128) -> Result<Value, String> {
    let Some(list) = d.as_array() else { return Ok(json!([])) };
    if list.is_empty() { return Ok(json!([])); }
    if list.len() > 40 { return Err("INVALID_DENOMINATIONS".into()); }
    let mut sum = 0i128;
    for x in list {
        let v = x["value"].as_str().ok_or("INVALID_DENOMINATIONS").and_then(|s| cash_cents(s).map_err(|_| "INVALID_DENOMINATIONS"))?;
        let n = x["count"].as_i64().filter(|n| (0..=100_000).contains(n)).ok_or("INVALID_DENOMINATIONS")?;
        if v <= 0 { return Err("INVALID_DENOMINATIONS".into()); }
        sum += v * n as i128;
    }
    if sum != total { return Err("DENOMINATIONS_MISMATCH".into()); }
    Ok(d.clone())
}

/// F02-E2: refunds paid from the drawer are their own line (REFUND_OUT), never mixed with manual withdrawals.
pub struct Summary { pub opening: i128, pub sales: i128, pub card: i128, pub sales_count: i64, pub cash_in: i128, pub cash_out: i128, pub corr_in: i128, pub corr_out: i128, pub refunds: i128, pub refunds_count: i64, pub movements: i64 }
impl Summary {
    pub fn expected(&self) -> i128 { self.opening + self.sales + self.cash_in - self.cash_out + self.corr_in - self.corr_out - self.refunds }
    pub fn json(&self) -> Value {
        json!({ "opening": fmt_minor(self.opening), "cashSales": fmt_minor(self.sales), "salesCount": self.sales_count, "cashIn": fmt_minor(self.cash_in), "cashOut": fmt_minor(self.cash_out),
            "correctionsIn": fmt_minor(self.corr_in), "correctionsOut": fmt_minor(self.corr_out), "refundsOut": fmt_minor(self.refunds), "refundsCount": self.refunds_count, "expected": fmt_minor(self.expected()), "movements": self.movements, "byMethod": if self.card > 0 { json!({ "CASH": fmt_minor(self.sales), "CARD": fmt_minor(self.card) }) } else { json!({ "CASH": fmt_minor(self.sales) }) } })
    }
}

impl Store {
    pub(crate) fn seal_json(&self, aad: &str, v: &Value) -> Result<(Vec<u8>, String), String> {
        let plain = serde_json::to_vec(v).map_err(|e| e.to_string())?;
        Ok((self.keys.seal(aad, &plain)?, self.keys.mac_b64(&plain)))
    }
    pub(crate) fn open_json(&self, aad: &str, sealed: &[u8], mac: &str) -> Result<Value, String> {
        let plain = self.keys.open(aad, sealed)?;
        if self.keys.mac_b64(&plain) != mac { return Err("RECORD_CORRUPT".into()); }
        serde_json::from_slice(&plain).map_err(|_| "RECORD_CORRUPT".into())
    }

    /// The live (OPEN / CLOSING) session of this terminal, with its opened body.
    pub(crate) fn live_session(&self, tx: &rusqlite::Connection, who: &Who) -> Result<Option<(String, String, Value)>, String> {
        let r: Option<(String, String, Vec<u8>, String)> = tx
            .query_row("SELECT session_id,state,body,body_mac FROM till_session WHERE company_id=?1 AND terminal_id=?2 AND state IN ('OPEN','CLOSING')", [who.company, who.terminal], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .optional().map_err(db_err)?;
        match r { None => Ok(None), Some((id, st, b, m)) => Ok(Some((id.clone(), st, self.open_json(&aad("till", who.company, &id), &b, &m)?))) }
    }

    pub(crate) fn summary(&self, conn: &rusqlite::Connection, company: &str, session: &str) -> Result<Summary, String> {
        let mut s = Summary { opening: 0, sales: 0, card: 0, sales_count: 0, cash_in: 0, cash_out: 0, corr_in: 0, corr_out: 0, refunds: 0, refunds_count: 0, movements: 0 };
        // Historical-schema upgrade fixtures must be writable before the additive Edge migrations are applied.
        let voided = if self.schema_version()? >= 9 { "EXISTS(SELECT 1 FROM sale_void v WHERE v.op_id=m.op_id)" } else { "0" };
        let mut st = conn.prepare_cached(&format!("SELECT m.movement_id,m.kind,m.body,m.body_mac,{voided} FROM cash_movement m WHERE m.session_id=?1")).map_err(db_err)?;
        let rows = st.query_map([session], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, Vec<u8>>(2)?, r.get::<_, String>(3)?, r.get::<_, i64>(4)? == 1))).map_err(db_err)?;
        for r in rows {
            let (id, kind, b, m, voided) = r.map_err(db_err)?;
            if voided { continue; } // F03-B2: a sale the Edge refused never reaches the drawer
            let body = self.open_json(&aad("cash", company, &id), &b, &m)?;
            let a = crate::money::cents(body["amount"].as_str().ok_or("RECORD_CORRUPT")?)?;
            s.movements += 1;
            match kind.as_str() {
                "OPENING" => s.opening += a,
                "SALE" => { s.sales += a; s.sales_count += 1; if let Some(c) = body["card"].as_str() { s.card += crate::money::cents(c)?; } }
                "IN" => s.cash_in += a,
                "OUT" => s.cash_out += a,
                "REFUND_OUT" => { s.refunds += a; if a > 0 { s.refunds_count += 1 } } // a card-only refund takes no cash (the instance records no movement)
                "CORRECTION_IN" => s.corr_in += a,
                "CORRECTION_OUT" => s.corr_out += a,
                _ => return Err("RECORD_CORRUPT".into()),
            }
        }
        Ok(s)
    }

    pub(crate) fn add_movement(&self, tx: &Transaction, company: &str, session: &str, kind: &str, op_id: &str, body: &Value, now: i64) -> Result<String, String> {
        let id = crate::runtime::uuid_v4()?;
        let (b, m) = self.seal_json(&aad("cash", company, &id), body)?;
        tx.execute("INSERT INTO cash_movement(movement_id,company_id,session_id,kind,op_id,created_at,body,body_mac) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)", params![id, company, session, kind, op_id, now, b, m]).map_err(db_err)?;
        Ok(id)
    }
    pub(crate) fn add_incident(&self, tx: &Transaction, company: &str, session: Option<&str>, kind: &str, ref_id: Option<&str>, by: &str, body: &Value, now: i64) -> Result<String, String> {
        let id = crate::runtime::uuid_v4()?;
        let (b, m) = self.seal_json(&aad("incident", company, &id), body)?;
        tx.execute("INSERT INTO till_incident(incident_id,company_id,session_id,kind,ref_id,created_at,created_by,body,body_mac) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)", params![id, company, session, kind, ref_id, now, by, b, m]).map_err(db_err)?;
        Ok(id)
    }
    fn session_view(&self, conn: &rusqlite::Connection, company: &str, id: &str, state: &str, body: &Value, show_expected: bool) -> Result<Value, String> {
        let s = self.summary(conn, company, id)?;
        let mut v = json!({ "ok": true, "sessionId": id, "state": state, "currency": body["currency"], "openedBy": body["openedBy"], "openedAt": body["openedAt"], "opening": body["openingAmount"],
            "salesCount": s.sales_count, "movements": s.movements, "count": body["count"], "close": body["close"] });
        if show_expected { v["summary"] = s.json(); }
        Ok(v)
    }

    pub fn till_current(&self, who: &Who, show_expected: bool) -> Result<Value, String> {
        match self.live_session(&self.conn, who)? {
            Some((id, st, body)) => self.session_view(&self.conn, who.company, &id, &st, &body, show_expected || st == "CLOSING"),
            None => {
                let pending: Option<String> = self.conn.query_row("SELECT session_id FROM till_session WHERE company_id=?1 AND terminal_id=?2 AND state='RECONCILIATION_REQUIRED' LIMIT 1", [who.company, who.terminal], |r| r.get(0)).optional().map_err(db_err)?;
                Ok(json!({ "ok": true, "sessionId": null, "state": "NONE", "reconciliationRequired": pending }))
            }
        }
    }

    /// Opens the terminal's session with its float. A retry with the same op id returns the same session.
    pub fn till_open(&mut self, who: &Who, actor: &Actor, op_id: &str, opening: &str, denominations: &Value, now: i64) -> Result<Value, String> {
        let open = cash_cents(opening)?;
        let denoms = check_denominations(denominations, open)?;
        let currency = self.projection_status(who.company)?["currency"].as_str().map(String::from).ok_or("CURRENCY_UNKNOWN")?;
        let tx = self.begin()?;
        if let Some((id, st)) = tx.query_row("SELECT session_id,state FROM till_session WHERE open_op_id=?1", [op_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).optional().map_err(db_err)? {
            let (b, m): (Vec<u8>, String) = tx.query_row("SELECT body,body_mac FROM till_session WHERE session_id=?1", [&id], |r| Ok((r.get(0)?, r.get(1)?))).map_err(db_err)?;
            let body = self.open_json(&aad("till", who.company, &id), &b, &m)?;
            if body["openingAmount"] != json!(fmt_minor(open)) { return Err("OP_ID_REUSED".into()); }
            let mut v = self.session_view(&tx, who.company, &id, &st, &body, true)?;
            v["replayed"] = json!(true);
            return Ok(v);
        }
        if self.live_session(&tx, who)?.is_some() { return Err("SESSION_ALREADY_OPEN".into()); }
        let id = crate::runtime::uuid_v4()?;
        let body = json!({ "contract": "runly.cash-session/v1", "sessionId": id, "companyId": who.company, "outletId": who.outlet, "terminalId": who.terminal, "deviceId": actor.device_id,
            "openedBy": who.user, "openingAmount": fmt_minor(open), "currency": currency, "denominations": denoms, "openedAt": now, "clockHighWater": actor.clock_high_water, "grantSerial": actor.grant_serial });
        let (b, m) = self.seal_json(&aad("till", who.company, &id), &body)?;
        tx.execute("INSERT INTO till_session(session_id,company_id,outlet_id,terminal_id,device_id,opened_by,open_op_id,currency,state,opened_at,body,body_mac) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,'OPEN',?9,?10,?11)",
            params![id, who.company, who.outlet, who.terminal, actor.device_id, who.user, op_id, currency, now, b, m]).map_err(|e| match db_err(e) { c if c.starts_with("CONSTRAINT") => "SESSION_ALREADY_OPEN".to_string(), c => c })?;
        self.add_movement(&tx, who.company, &id, "OPENING", op_id, &json!({ "amount": fmt_minor(open), "currency": currency, "by": who.user, "reason": "Fondo inicial" }), now)?;
        let mut env = body.clone();
        env["kind"] = json!("CASH_SESSION");
        env["event"] = json!("OPEN");
        env["dependsOn"] = json!([]);
        self.journal_append(&tx, actor, &Op { op_id, op_type: "commerce.session.open", contract_version: 2, payload: env }, now)?;
        tx.commit().map_err(db_err)?;
        self.session_view(&self.conn, who.company, &id, "OPEN", &body, true)
    }

    /// Manual cash movement. `approver` (already PIN-verified, never the operator) is required for OUT and corrections.
    #[allow(clippy::too_many_arguments)]
    pub fn till_movement(&mut self, who: &Who, actor: &Actor, op_id: &str, kind: &str, amount: &str, a: &Value, approver: Option<&str>, now: i64) -> Result<Value, String> {
        if !MANUAL_KINDS.contains(&kind) { return Err("INVALID_MOVEMENT_KIND".into()); }
        let value = cash_cents(amount)?;
        if value <= 0 { return Err("INVALID_AMOUNT".into()); }
        let reason = text(a, "reason").ok_or("REASON_REQUIRED")?;
        if kind != "IN" && approver.is_none() { return Err("SUPERVISOR_REQUIRED".into()); }
        let tx = self.begin()?;
        let request = sha_hex(&json!({ "kind": kind, "amount": fmt_minor(value), "reason": reason, "ref": a["refMovementId"] }));
        if let Some((id, b, m)) = tx.query_row("SELECT movement_id,body,body_mac FROM cash_movement WHERE op_id=?1", [op_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?, r.get::<_, String>(2)?))).optional().map_err(db_err)? {
            let body = self.open_json(&aad("cash", who.company, &id), &b, &m)?;
            return if body["request"] == json!(request) { Ok(json!({ "ok": true, "replayed": true, "movementId": id, "movement": body })) } else { Err("OP_ID_REUSED".into()) };
        }
        let (sid, state, sbody) = self.live_session(&tx, who)?.ok_or("NO_OPEN_SESSION")?;
        if state != "OPEN" { return Err("SESSION_CLOSING".into()); }
        let ref_id = if kind.starts_with("CORRECTION") {
            let r = text(a, "refMovementId").ok_or("CORRECTION_NEEDS_REFERENCE")?;
            let found: i64 = tx.query_row("SELECT COUNT(*) FROM cash_movement WHERE movement_id=?1 AND session_id=?2", [&r, &sid], |x| x.get(0)).map_err(db_err)?;
            if found == 0 { return Err("REFERENCE_NOT_FOUND".into()); }
            Some(r)
        } else { None };
        if kind == "OUT" || kind == "CORRECTION_OUT" {
            if self.schema_version()? >= 10 {
                let pending: i64 = tx.query_row("SELECT COUNT(*) FROM edge_refund_intent i LEFT JOIN edge_refund_result r USING(refund_id) WHERE i.company_id=?1 AND i.terminal_id=?2 AND r.refund_id IS NULL",[who.company,who.terminal],|r|r.get(0)).map_err(db_err)?;
                if pending > 0 { return Err("UNRESOLVED_REFUND".into()); }
            }
            // Cash cannot leave a drawer that does not hold it.
            if value > self.summary(&tx, who.company, &sid)?.expected() { return Err("INSUFFICIENT_CASH".into()); }
        }
        let body = json!({ "amount": fmt_minor(value), "currency": sbody["currency"], "by": who.user, "approvedBy": approver, "reason": reason, "refMovementId": ref_id, "request": request, "at": now });
        let mid = self.add_movement(&tx, who.company, &sid, kind, op_id, &body, now)?;
        let env = json!({ "contract": "runly.cash-movement/v1", "kind": "CASH_MOVEMENT", "movementId": mid, "movementKind": kind, "sessionId": sid, "dependsOn": [sid], "companyId": who.company, "terminalId": who.terminal,
            "amount": fmt_minor(value), "currency": sbody["currency"], "operatorId": who.user, "approvedBy": approver, "reason": reason, "refMovementId": ref_id, "localAt": now });
        self.journal_append(&tx, actor, &Op { op_id, op_type: "commerce.cash.movement", contract_version: 2, payload: env }, now)?;
        if kind == "IN" || kind == "OUT" { self.drawer_intent(&tx, who, kind, &mid, now)?; }
        tx.commit().map_err(db_err)?;
        Ok(json!({ "ok": true, "replayed": false, "movementId": mid, "movement": body }))
    }

    /// Cash count: OPEN|CLOSING -> CLOSING (new sales stop). The expected amount is only revealed after counting.
    pub fn till_count(&mut self, who: &Who, counted: &str, denominations: &Value, now: i64) -> Result<Value, String> {
        let c = cash_cents(counted)?;
        let denoms = check_denominations(denominations, c)?;
        let tx = self.begin()?;
        let (sid, _state, mut body) = self.live_session(&tx, who)?.ok_or("NO_OPEN_SESSION")?;
        let pending: i64 = tx.query_row("SELECT COUNT(*) FROM charge_attempt WHERE company_id=?1 AND terminal_id=?2 AND state='STARTED'", [who.company, who.terminal], |r| r.get(0)).map_err(db_err)?;
        if pending > 0 { return Err("UNRESOLVED_CHARGE".into()); }
        if let Some(b) = Self::refund_blockers(&tx, who.company, who.terminal, &sid)? { return Err(b.into()); }
        let s = self.summary(&tx, who.company, &sid)?;
        let diff = c - s.expected();
        body["count"] = json!({ "counted": fmt_minor(c), "denominations": denoms, "countedBy": who.user, "at": now, "expected": fmt_minor(s.expected()), "difference": fmt_minor(diff) });
        let (b, m) = self.seal_json(&aad("till", who.company, &sid), &body)?;
        tx.execute("UPDATE till_session SET state='CLOSING', body=?2, body_mac=?3 WHERE session_id=?1", params![sid, b, m]).map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        let mut v = self.session_view(&self.conn, who.company, &sid, "CLOSING", &body, true)?;
        v["difference"] = json!(fmt_minor(diff));
        v["approvalRequired"] = json!(diff.abs() > crate::money::cents(CLOSE_DIFF_LIMIT)?);
        Ok(v)
    }

    /// CLOSING -> OPEN without closing (recount later). Nothing was finalized, so nothing is lost.
    pub fn till_resume(&mut self, who: &Who) -> Result<Value, String> {
        let tx = self.begin()?;
        let (sid, state, mut body) = self.live_session(&tx, who)?.ok_or("NO_OPEN_SESSION")?;
        if state != "CLOSING" { return Err("INVALID_TRANSITION".into()); }
        if let Some(o) = body.as_object_mut() { o.remove("count"); }
        let (b, m) = self.seal_json(&aad("till", who.company, &sid), &body)?;
        tx.execute("UPDATE till_session SET state='OPEN', body=?2, body_mac=?3 WHERE session_id=?1", params![sid, b, m]).map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        self.session_view(&self.conn, who.company, &sid, "OPEN", &body, false)
    }

    /// Final close: immutable snapshot, incident for any surplus/shortage, journal row. Same op id = same close.
    pub fn till_close(&mut self, who: &Who, actor: &Actor, op_id: &str, reason: Option<&str>, approver: Option<&str>, now: i64) -> Result<Value, String> {
        self.till_close_labeled(who, actor, op_id, reason, approver, &Value::Null, now)
    }

    /// F02-D: close snapshot v2 adds the receipt header, local wall-clock times and the operator names known to the
    /// grant (`labels.names`: userId -> name). Ids without a name print shortened, never invented.
    #[allow(clippy::too_many_arguments)]
    pub fn till_close_labeled(&mut self, who: &Who, actor: &Actor, op_id: &str, reason: Option<&str>, approver: Option<&str>, labels: &Value, now: i64) -> Result<Value, String> {
        let tx = self.begin()?;
        if let Some((id, b, m)) = tx.query_row("SELECT session_id,body,body_mac FROM till_session WHERE close_op_id=?1", [op_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?, r.get::<_, String>(2)?))).optional().map_err(db_err)? {
            let body = self.open_json(&aad("till", who.company, &id), &b, &m)?;
            return Ok(json!({ "ok": true, "replayed": true, "sessionId": id, "state": "CLOSED", "close": body["close"] }));
        }
        let (sid, state, mut body) = self.live_session(&tx, who)?.ok_or("NO_OPEN_SESSION")?;
        if state != "CLOSING" || body["count"].is_null() { return Err("COUNT_REQUIRED".into()); }
        let pending: i64 = tx.query_row("SELECT COUNT(*) FROM charge_attempt WHERE company_id=?1 AND terminal_id=?2 AND state='STARTED'", [who.company, who.terminal], |r| r.get(0)).map_err(db_err)?;
        if pending > 0 { return Err("UNRESOLVED_CHARGE".into()); }
        if let Some(b) = Self::refund_blockers(&tx, who.company, who.terminal, &sid)? { return Err(b.into()); }
        let s = self.summary(&tx, who.company, &sid)?; // recomputed: the count is compared with the ledger as it is NOW
        let counted = crate::money::cents(body["count"]["counted"].as_str().ok_or("RECORD_CORRUPT")?)?;
        let diff = counted - s.expected();
        let reason = reason.map(str::trim).filter(|r| !r.is_empty() && r.len() <= 200);
        if diff != 0 && reason.is_none() { return Err("REASON_REQUIRED".into()); }
        if diff.abs() > crate::money::cents(CLOSE_DIFF_LIMIT)? && approver.is_none() { return Err("SUPERVISOR_REQUIRED".into()); }
        let (header, _, profile_version) = self.doc_header(&tx, who.company)?;
        let opened_by: Option<String> = tx.query_row("SELECT opened_by FROM till_session WHERE session_id=?1", [&sid], |r| r.get(0)).optional().map_err(db_err)?;
        let mut names = serde_json::Map::new();
        for id in [opened_by.as_deref(), body["count"]["countedBy"].as_str(), Some(who.user), approver].into_iter().flatten() {
            if let Some(n) = labels["names"][id].as_str().filter(|n| !n.is_empty()) { names.insert(id.to_string(), json!(n)); }
        }
        let mut close = json!({ "contract": "runly.cash-close/v2", "sessionId": sid, "companyId": who.company, "outletId": who.outlet, "terminalId": who.terminal, "currency": body["currency"],
            "summary": s.json(), "counted": fmt_minor(counted), "difference": fmt_minor(diff), "denominations": body["count"]["denominations"], "countedBy": body["count"]["countedBy"],
            "closedBy": who.user, "approvedBy": approver, "reason": reason, "openedAt": body["openedAt"], "closedAt": now,
            "openedBy": opened_by, "openedLocal": body["openedAt"].as_i64().map(crate::localtime::local_text), "closedLocal": crate::localtime::local_text(now),
            "names": names, "header": header, "profileVersion": profile_version, "template": self.template_ref(&tx, who.company, "CASH_CLOSE")? });
        close["integrity"] = json!({ "alg": "sha256-canonical-json/v1", "payloadHash": sha_hex(&close) });
        body["close"] = close.clone();
        let (b, m) = self.seal_json(&aad("till", who.company, &sid), &body)?;
        tx.execute("UPDATE till_session SET state='CLOSED', closed_at=?2, closed_by=?3, close_op_id=?4, body=?5, body_mac=?6 WHERE session_id=?1", params![sid, now, who.user, op_id, b, m]).map_err(db_err)?;
        if diff != 0 {
            self.add_incident(&tx, who.company, Some(&sid), if diff > 0 { "CASH_SURPLUS" } else { "CASH_SHORTAGE" }, Some(&sid), who.user, &json!({ "difference": fmt_minor(diff), "reason": reason, "approvedBy": approver }), now)?;
        }
        let mut env = close.clone();
        env["kind"] = json!("CASH_SESSION");
        env["event"] = json!("CLOSE");
        env["dependsOn"] = json!([sid]);
        self.journal_append(&tx, actor, &Op { op_id, op_type: "commerce.session.close", contract_version: 2, payload: env }, now)?;
        tx.commit().map_err(db_err)?;
        Ok(json!({ "ok": true, "replayed": false, "sessionId": sid, "state": "CLOSED", "close": close }))
    }

    /// Closed sessions of this terminal (newest first) with their immutable close snapshot.
    pub fn till_history(&self, who: &Who, limit: i64) -> Result<Value, String> {
        let mut st = self.conn.prepare("SELECT session_id,state,opened_by,opened_at,closed_at,body,body_mac FROM till_session WHERE company_id=?1 AND terminal_id=?2 ORDER BY opened_at DESC LIMIT ?3").map_err(db_err)?;
        let rows = st.query_map(params![who.company, who.terminal, limit.clamp(1, 200)], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)?, r.get::<_, Option<i64>>(4)?, r.get::<_, Vec<u8>>(5)?, r.get::<_, String>(6)?))).map_err(db_err)?;
        let mut out = vec![];
        for r in rows {
            let (id, state, by, at, closed, b, m) = r.map_err(db_err)?;
            let body = self.open_json(&aad("till", who.company, &id), &b, &m)?;
            out.push(json!({ "sessionId": id, "state": state, "openedBy": by, "openedAt": at, "closedAt": closed, "opening": body["openingAmount"], "close": body["close"] }));
        }
        Ok(json!({ "ok": true, "sessions": out }))
    }

    pub fn till_incidents(&self, who: &Who, limit: i64) -> Result<Value, String> {
        let mut st = self.conn.prepare("SELECT incident_id,session_id,kind,ref_id,created_at,created_by,body,body_mac FROM till_incident WHERE company_id=?1 ORDER BY created_at DESC LIMIT ?2").map_err(db_err)?;
        let rows = st.query_map(params![who.company, limit.clamp(1, 200)], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?, r.get::<_, String>(2)?, r.get::<_, Option<String>>(3)?, r.get::<_, i64>(4)?, r.get::<_, String>(5)?, r.get::<_, Vec<u8>>(6)?, r.get::<_, String>(7)?))).map_err(db_err)?;
        let mut out = vec![];
        for r in rows {
            let (id, sid, kind, rf, at, by, b, m) = r.map_err(db_err)?;
            out.push(json!({ "incidentId": id, "sessionId": sid, "kind": kind, "refId": rf, "at": at, "by": by, "detail": self.open_json(&aad("incident", who.company, &id), &b, &m)? }));
        }
        Ok(json!({ "ok": true, "incidents": out }))
    }

    /// Cash movements of the live session (no amounts hidden: movements are not the expected total).
    pub fn till_movements(&self, who: &Who) -> Result<Value, String> {
        let Some((sid, _, _)) = self.live_session(&self.conn, who)? else { return Ok(json!({ "ok": true, "movements": [] })) };
        let mut st = self.conn.prepare("SELECT movement_id,kind,created_at,body,body_mac FROM cash_movement WHERE session_id=?1 ORDER BY created_at DESC LIMIT 500").map_err(db_err)?;
        let rows = st.query_map([&sid], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?, r.get::<_, Vec<u8>>(3)?, r.get::<_, String>(4)?))).map_err(db_err)?;
        let mut out = vec![];
        for r in rows {
            let (id, kind, at, b, m) = r.map_err(db_err)?;
            let body = self.open_json(&aad("cash", who.company, &id), &b, &m)?;
            out.push(json!({ "movementId": id, "kind": kind, "at": at, "amount": body["amount"], "by": body["by"], "approvedBy": body["approvedBy"], "reason": body["reason"], "saleId": body["saleId"], "folio": body["folio"], "refundId": body["refundId"], "saleFolio": body["saleFolio"] }));
        }
        Ok(json!({ "ok": true, "sessionId": sid, "movements": out }))
    }

    pub fn till_live_count(&self) -> Result<i64, String> {
        self.conn.query_row("SELECT COUNT(*) FROM till_session WHERE state IN ('OPEN','CLOSING')", [], |r| r.get(0)).map_err(db_err)
    }

    /// Revocation or lost authority: live sessions stay (with everything they hold) but need reconciliation.
    pub fn till_mark_reconciliation(&self) -> Result<i64, String> {
        Ok(self.conn.execute("UPDATE till_session SET state='RECONCILIATION_REQUIRED' WHERE state IN ('OPEN','CLOSING')", []).map_err(db_err)? as i64)
    }
}
