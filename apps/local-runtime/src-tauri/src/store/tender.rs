//! AirFlow D2: externally approved card payments recorded on a charge attempt. Registering is not processing: the
//! cashier charged on the bank's own terminal and Runly keeps only the approval code, the optional last four digits and
//! the amount. A tender is written at once (it survives a crash), counts toward the sale only while RECORDED, and only a
//! supervisor voids it (after reversing it on the bank terminal). Card data beyond that is refused (no PAN, ever).
use super::cart::Who;
use super::{db_err, Store};
use crate::money::{cents, fmt_minor};
use rusqlite::{params, OptionalExtension, Transaction};
use serde_json::{json, Value};

/// At most this many card tenders per sale (plus one cash entry).
pub const MAX_TENDERS: usize = 5;

fn aad(company: &str, id: &str) -> String { format!("tender|{company}|{id}") }

/// A run of 12+ digits anywhere (spaces and dashes ignored) looks like a card number: refused before anything else.
pub fn looks_like_card_data(v: &Value) -> bool {
    let s: String = v.to_string().chars().filter(|c| *c != ' ' && *c != '-').collect();
    let mut run = 0;
    for c in s.chars() { run = if c.is_ascii_digit() { run + 1 } else { 0 }; if run >= 12 { return true; } }
    false
}

/// Normalized card tender { method, amount, authCode, last4 } or the reason it is refused.
fn parse_card(t: &Value) -> Result<(i128, String, Option<String>), String> {
    match t["method"].as_str() {
        Some("CARD") => {}
        Some("TRANSFER") => return Err("PAYMENT_METHOD_UNAVAILABLE_OFFLINE".into()),
        _ => return Err("INVALID_PAYMENT".into()),
    }
    if looks_like_card_data(t) { return Err("CARD_DATA_FORBIDDEN".into()); }
    if t.as_object().is_some_and(|o| o.keys().any(|k| !["method", "amount", "authCode", "last4"].contains(&k.as_str()))) { return Err("INVALID_PAYMENT".into()); }
    let amount = cents(t["amount"].as_str().ok_or("INVALID_PAYMENT")?)?;
    if amount <= 0 { return Err("INVALID_PAYMENT".into()); }
    let code = t["authCode"].as_str().map(|c| c.trim().to_ascii_uppercase()).ok_or("INVALID_AUTH_CODE")?;
    if !(4..=12).contains(&code.len()) || !code.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit()) { return Err("INVALID_AUTH_CODE".into()); }
    let last4 = match &t["last4"] { Value::Null => None, Value::String(s) if s.len() == 4 && s.chars().all(|c| c.is_ascii_digit()) => Some(s.clone()), _ => return Err("INVALID_LAST4".into()) };
    Ok((amount, code, last4))
}

/// A card reversal on a refund: { amount, authCode, last4? }, same rules as a card tender (no card data).
pub fn parse_card_refund(c: &Value) -> Result<(i128, String, Option<String>), String> {
    let mut t = c.clone();
    if let Some(o) = t.as_object_mut() { o.insert("method".into(), json!("CARD")); }
    parse_card(&t)
}

impl Store {
    /// Recorded (not voided) tenders of an attempt, oldest first: (tenderId, amount minor, body).
    pub(crate) fn tenders_of(&self, conn: &rusqlite::Connection, company: &str, attempt_id: &str) -> Result<Vec<(String, i128, Value)>, String> {
        let mut q = conn.prepare_cached("SELECT tender_id,body,body_mac FROM charge_tender WHERE attempt_id=?1 AND company_id=?2 AND state='RECORDED' ORDER BY created_at, tender_id").map_err(db_err)?;
        let rows = q.query_map([attempt_id, company], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?, r.get::<_, String>(2)?))).map_err(db_err)?;
        let mut out = vec![];
        for r in rows {
            let (id, b, m) = r.map_err(db_err)?;
            let body = self.open_json(&aad(company, &id), &b, &m)?;
            out.push((id, cents(body["amount"].as_str().ok_or("RECORD_CORRUPT")?)?, body));
        }
        Ok(out)
    }
    /// Public view of the recorded tenders (what recovery and the charge sheet show).
    pub(crate) fn tenders_json(&self, conn: &rusqlite::Connection, company: &str, attempt_id: &str) -> Result<Vec<Value>, String> {
        Ok(self.tenders_of(conn, company, attempt_id)?.into_iter().map(|(id, _, b)| json!({ "tenderId": id, "method": b["method"], "amount": b["amount"], "authCode": b["authCode"], "last4": b["last4"], "centralId": b["centralId"], "contactId": b["contactId"], "at": b["at"] })).collect())
    }

    /// The STARTED attempt of this terminal and the total its prepared cart must collect.
    fn open_attempt(&self, tx: &Transaction, who: &Who, attempt_id: &str) -> Result<i128, String> {
        let (cart, state): (String, String) = tx.query_row("SELECT cart_id,state FROM charge_attempt WHERE attempt_id=?1 AND company_id=?2 AND terminal_id=?3", [attempt_id, who.company, who.terminal], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional().map_err(db_err)?.ok_or("ATTEMPT_UNKNOWN")?;
        if state != "STARTED" { return Err("ATTEMPT_CLOSED".into()); }
        let (_, _, _, body) = self.cart_row(tx, who, &cart)?;
        cents(body["prepared"]["totals"]["totalAmount"].as_str().ok_or("CART_CORRUPT")?)
    }
    fn tender_state(&self, conn: &rusqlite::Connection, who: &Who, attempt_id: &str, total: i128, extra: Value) -> Result<Value, String> {
        let paid: i128 = self.tenders_of(conn, who.company, attempt_id)?.iter().map(|t| t.1).sum();
        let mut out = json!({ "ok": true, "attemptId": attempt_id, "total": fmt_minor(total), "paid": fmt_minor(paid), "due": fmt_minor(total - paid), "tenders": self.tenders_json(conn, who.company, attempt_id)? });
        if let (Some(o), Some(e)) = (out.as_object_mut(), extra.as_object()) { o.extend(e.clone()); }
        Ok(out)
    }

    /// Records one externally approved card on a STARTED attempt. `card_enabled` comes from the signed grant (I8).
    /// The same tender id with the same content is a replay; with other content, TENDER_CONFLICT.
    pub fn charge_tender(&mut self, who: &Who, attempt_id: &str, tender_id: &str, t: &Value, card_enabled: bool, now: i64) -> Result<Value, String> {
        let (amount, code, last4) = parse_card(t)?;
        if !card_enabled { return Err("PAYMENT_METHOD_NOT_ENABLED".into()); }
        let tx = self.begin()?;
        let prior: Option<(String, Vec<u8>, String)> = tx.query_row("SELECT attempt_id,body,body_mac FROM charge_tender WHERE tender_id=?1 AND company_id=?2", [tender_id, who.company], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).optional().map_err(db_err)?;
        if let Some((att, b, m)) = prior {
            let body = self.open_json(&aad(who.company, tender_id), &b, &m)?;
            let same = att == attempt_id && body["amount"] == json!(fmt_minor(amount)) && body["authCode"] == json!(code) && body["last4"] == json!(last4);
            if !same { return Err("TENDER_CONFLICT".into()); }
            let st: String = tx.query_row("SELECT state FROM charge_attempt WHERE attempt_id=?1", [attempt_id], |r| r.get(0)).map_err(db_err)?;
            let total = if st == "STARTED" { self.open_attempt(&tx, who, attempt_id)? } else { 0 };
            return self.tender_state(&tx, who, attempt_id, total, json!({ "tenderId": tender_id, "replayed": true }));
        }
        let total = self.open_attempt(&tx, who, attempt_id)?;
        let recorded = self.tenders_of(&tx, who.company, attempt_id)?;
        if recorded.len() >= MAX_TENDERS { return Err("TOO_MANY_TENDERS".into()); }
        if recorded.iter().map(|t| t.1).sum::<i128>() + amount > total { return Err("CARD_EXCEEDS_DUE".into()); }
        let body = json!({ "method": "CARD", "amount": fmt_minor(amount), "authCode": code, "last4": last4, "by": who.user, "at": now });
        let (b, m) = self.seal_json(&aad(who.company, tender_id), &body)?;
        tx.execute("INSERT INTO charge_tender(tender_id,attempt_id,company_id,method,state,created_at,updated_at,body,body_mac) VALUES(?1,?2,?3,'CARD','RECORDED',?4,?4,?5,?6)",
            params![tender_id, attempt_id, who.company, now, b, m]).map_err(db_err)?;
        let out = self.tender_state(&tx, who, attempt_id, total, json!({ "tenderId": tender_id }))?;
        tx.commit().map_err(db_err)?;
        Ok(out)
    }

    /// AirFlow closure D1/D2: before asking the central for a hold or a transfer, the attempt must be open and the amount
    /// must fit what is still due (nothing is requested for a sale that cannot take it).
    pub fn tender_online_check(&mut self, who: &Who, attempt_id: &str, amount: &str) -> Result<Value, String> {
        let amount = cents(amount)?;
        if amount <= 0 { return Err("INVALID_PAYMENT".into()); }
        let tx = self.begin()?;
        let total = self.open_attempt(&tx, who, attempt_id)?;
        let recorded = self.tenders_of(&tx, who.company, attempt_id)?;
        if recorded.len() >= MAX_TENDERS { return Err("TOO_MANY_TENDERS".into()); }
        if recorded.iter().map(|t| t.1).sum::<i128>() + amount > total { return Err("TENDER_EXCEEDS_DUE".into()); }
        Ok(json!({ "ok": true, "operator": who.user, "codes": recorded.iter().map(|t| t.2["authCode"].clone()).filter(|c| c.is_string()).collect::<Vec<_>>(), "due": fmt_minor(total - recorded.iter().map(|t| t.1).sum::<i128>()) }))
    }

    /// Records a tender the central authorized online: { method: CREDIT|POINTS|TRANSFER, amount, centralId, contactId? }.
    /// The central id is the hold (credit, points) or the transfer request a person confirmed; the import checks it again.
    pub fn charge_tender_online(&mut self, who: &Who, attempt_id: &str, tender_id: &str, t: &Value, now: i64) -> Result<Value, String> {
        let method = t["method"].as_str().filter(|m| ["CREDIT", "POINTS", "TRANSFER"].contains(m)).ok_or("INVALID_PAYMENT")?;
        let amount = cents(t["amount"].as_str().ok_or("INVALID_PAYMENT")?)?;
        let central = t["centralId"].as_str().filter(|v| crate::runtime::is_uuid(v)).ok_or("INVALID_PAYMENT")?;
        let contact = t["contactId"].as_str();
        if amount <= 0 || (method != "TRANSFER" && !contact.is_some_and(crate::runtime::is_uuid)) { return Err("INVALID_PAYMENT".into()); }
        let tx = self.begin()?;
        let prior: Option<(String, Vec<u8>, String)> = tx.query_row("SELECT attempt_id,body,body_mac FROM charge_tender WHERE tender_id=?1 AND company_id=?2", [tender_id, who.company], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).optional().map_err(db_err)?;
        if let Some((att, b, m)) = prior {
            let body = self.open_json(&aad(who.company, tender_id), &b, &m)?;
            if att != attempt_id || body["centralId"] != json!(central) || body["amount"] != json!(fmt_minor(amount)) { return Err("TENDER_CONFLICT".into()); }
            let total = self.open_attempt(&tx, who, attempt_id)?;
            return self.tender_state(&tx, who, attempt_id, total, json!({ "tenderId": tender_id, "replayed": true }));
        }
        let total = self.open_attempt(&tx, who, attempt_id)?;
        let recorded = self.tenders_of(&tx, who.company, attempt_id)?;
        if recorded.len() >= MAX_TENDERS { return Err("TOO_MANY_TENDERS".into()); }
        if recorded.iter().map(|t| t.1).sum::<i128>() + amount > total { return Err("TENDER_EXCEEDS_DUE".into()); }
        let body = json!({ "method": method, "amount": fmt_minor(amount), "centralId": central, "contactId": contact, "by": who.user, "at": now });
        let (b, m) = self.seal_json(&aad(who.company, tender_id), &body)?;
        tx.execute("INSERT INTO charge_tender(tender_id,attempt_id,company_id,method,state,created_at,updated_at,body,body_mac) VALUES(?1,?2,?3,?4,'RECORDED',?5,?5,?6,?7)",
            params![tender_id, attempt_id, who.company, method, now, b, m]).map_err(db_err)?;
        let out = self.tender_state(&tx, who, attempt_id, total, json!({ "tenderId": tender_id }))?;
        tx.commit().map_err(db_err)?;
        Ok(out)
    }

    /// Notes a credit or points hold before it is requested (see 025_online_hold_intent.sql). A repeat keeps the first note.
    pub fn hold_intent(&mut self, company: &str, attempt_id: &str, method: &str, now: i64) -> Result<(), String> {
        self.conn.execute("INSERT INTO online_hold_intent(attempt_id,method,company_id,created_at) VALUES(?1,?2,?3,?4) ON CONFLICT DO NOTHING", params![attempt_id, method, company, now]).map(|_| ()).map_err(db_err)
    }

    /// Holds no sale of this register will use: the attempt was abandoned, or it confirmed without a recorded tender of
    /// that method (the answer was lost and the customer paid another way). A still-open attempt is left alone.
    pub fn holds_to_release(&self, company: &str) -> Result<Vec<(String, String)>, String> {
        let mut q = self.conn.prepare_cached("SELECT i.attempt_id,i.method FROM online_hold_intent i JOIN charge_attempt a ON a.attempt_id=i.attempt_id AND a.company_id=i.company_id
            WHERE i.company_id=?1 AND i.released_at IS NULL AND (a.state='ABANDONED' OR (a.state='CONFIRMED' AND NOT EXISTS
            (SELECT 1 FROM charge_tender t WHERE t.attempt_id=i.attempt_id AND t.method=i.method AND t.state='RECORDED'))) ORDER BY i.created_at LIMIT 50").map_err(db_err)?;
        let rows = q.query_map([company], |r| Ok((r.get(0)?, r.get(1)?))).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    pub fn hold_released(&mut self, company: &str, attempt_id: &str, method: &str, now: i64) -> Result<(), String> {
        self.conn.execute("UPDATE online_hold_intent SET released_at=?4 WHERE company_id=?1 AND attempt_id=?2 AND method=?3 AND released_at IS NULL", params![company, attempt_id, method, now]).map(|_| ()).map_err(db_err)
    }

    /// Drops a credit or points tender after the central released its hold (nothing was charged to anyone). Audited.
    pub fn tender_online_void(&mut self, who: &Who, attempt_id: &str, tender_id: &str, now: i64) -> Result<Value, String> {
        let tx = self.begin()?;
        let total = self.open_attempt(&tx, who, attempt_id)?;
        let t = self.tenders_of(&tx, who.company, attempt_id)?.into_iter().find(|t| t.0 == tender_id).ok_or("TENDER_UNKNOWN")?;
        if !matches!(t.2["method"].as_str(), Some("CREDIT" | "POINTS")) { return Err("SUPERVISOR_REQUIRED".into()); }
        tx.execute("UPDATE charge_tender SET state='VOIDED', updated_at=?2 WHERE tender_id=?1 AND state='RECORDED'", params![tender_id, now]).map_err(db_err)?;
        let sid = self.live_session(&tx, who)?.map(|s| s.0);
        self.add_incident(&tx, who.company, sid.as_deref(), "ONLINE_TENDER_RELEASED", Some(tender_id), who.user, &json!({ "attemptId": attempt_id, "method": t.2["method"], "amount": t.2["amount"], "centralId": t.2["centralId"] }), now)?;
        let out = self.tender_state(&tx, who, attempt_id, total, json!({ "tenderId": tender_id, "voided": true }))?;
        tx.commit().map_err(db_err)?;
        Ok(out)
    }

    /// A supervisor drops a recorded card before the sale confirms (the bank terminal must have reversed it). Audited.
    pub fn charge_tender_void(&mut self, who: &Who, attempt_id: &str, tender_id: &str, approver: Option<&str>, now: i64) -> Result<Value, String> {
        let approver = approver.ok_or("SUPERVISOR_REQUIRED")?;
        let tx = self.begin()?;
        let total = self.open_attempt(&tx, who, attempt_id)?;
        let t = self.tenders_of(&tx, who.company, attempt_id)?.into_iter().find(|t| t.0 == tender_id).ok_or("TENDER_UNKNOWN")?;
        tx.execute("UPDATE charge_tender SET state='VOIDED', updated_at=?2 WHERE tender_id=?1 AND state='RECORDED'", params![tender_id, now]).map_err(db_err)?;
        let sid = self.live_session(&tx, who)?.map(|s| s.0);
        self.add_incident(&tx, who.company, sid.as_deref(), "CARD_TENDER_VOIDED", Some(tender_id), who.user, &json!({ "attemptId": attempt_id, "amount": t.2["amount"], "authCode": t.2["authCode"], "approvedBy": approver }), now)?;
        let out = self.tender_state(&tx, who, attempt_id, total, json!({ "tenderId": tender_id, "voided": true }))?;
        tx.commit().map_err(db_err)?;
        Ok(out)
    }
}
