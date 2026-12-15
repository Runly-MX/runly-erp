//! Edge refund intents never populate the autonomous sale/refund tables. Only a verified commercial ack projects cash.
use super::{db_err, Store};
use super::cart::{sha_hex, Who};
use super::journal::{Actor, Op};
use crate::money::{cents, fmt_minor, refund_line};
use rusqlite::{params, OptionalExtension, Connection};
use serde_json::{json, Value};

fn aad(company: &str, id: &str) -> String { format!("edge-refund|{company}|{id}") }
/// Thousandths of a stored quantity text ("0", "0.000" and "2" included): F05-C0 CP4 reads measured lines exactly, never as pieces.
fn units(v: &Value) -> Result<i64, String> {
    let s = v.as_str().ok_or("RECORD_CORRUPT")?;
    if !s.is_empty() && s.bytes().all(|b| b == b'0' || b == b'.') && s.matches('.').count() <= 1 && s != "." { return Ok(0); }
    crate::quantity::parse_milli(s).ok_or_else(|| "RECORD_CORRUPT".to_string())
}

pub fn quote(sale: &Value, policy: &Value, now: i64) -> Result<Value, String> {
    let r = &sale["receipt"];
    if r["saleId"] != sale["saleId"] || sale["saleOpId"].as_str().is_none() { return Err("SALE_SNAPSHOT_MISSING".into()); }
    let mut lines = vec![];
    for l in r["lines"].as_array().ok_or("SALE_SNAPSHOT_MISSING")? {
        let live = sale["lines"].as_array().and_then(|ls| ls.iter().find(|x| x["lineId"] == l["lineId"])).ok_or("LINE_NOT_IN_SALE")?;
        let (sold, back) = (units(&l["quantity"])?, units(&live["returnedQuantity"])?);
        if sold < back || back < 0 { return Err("RECORD_CORRUPT".into()); }
        let blocked = policy["nonReturnableProductIds"].as_array().is_some_and(|ids| ids.contains(&l["snapshot"]["productId"]));
        let measured = !super::refund::whole_piece_line(l, sold);
        let shown = |m: i64| if measured { json!(crate::quantity::format_milli(m)) } else { json!(m / 1000) };
        let amount = if sold > back { refund_line(l["quantity"].as_str().unwrap_or(""), l["totalAmount"].as_str().unwrap_or(""), l["taxAmount"].as_str().unwrap_or(""), &crate::quantity::format_milli(back), &crate::quantity::format_milli(sold-back))?.0 } else { 0 };
        lines.push(json!({ "lineId": l["lineId"], "name": l["snapshot"]["name"], "sku": l["snapshot"]["sku"], "variantLabel": l["snapshot"]["variantLabel"], "unit": l["unit"].as_str().unwrap_or("PIECE"), "measured": measured,
            "soldQty": shown(sold), "returnedQty": shown(back), "availableQty": shown(sold-back), "soldQtyMilli": sold, "availableQtyMilli": sold-back, "availableAmount": fmt_minor(amount), "returnable": !blocked && sold > back, "reason": if blocked { Some("NON_RETURNABLE") } else { None } }));
    }
    let at = r["issuedAt"].as_i64().ok_or("SALE_SNAPSHOT_MISSING")?;
    let end = policy["windowDays"].as_i64().and_then(|d| d.checked_mul(86_400_000)).and_then(|d| at.checked_add(d));
    let blocked = if !policy["version"].is_i64() || policy["maxAmount"].as_str().is_none() || end.is_none() { Some("REFUND_POLICY_MISSING") }
        else if sale["refundAuthority"] != "EDGE" { Some("REFUND_AUTHORITY_CONFLICT") } else if now > end.unwrap() { Some("REFUND_WINDOW_EXPIRED") } else { None };
    Ok(json!({ "ok": true, "saleId": sale["saleId"], "folio": sale["folio"], "originTerminalId": sale["terminalId"], "at": at, "localTime": r["localTime"], "cashier": r["cashier"]["name"],
        "currency": r["currency"], "totals": r["totals"], "payments": r["payments"], "lines": lines, "refunds": sale["refunds"].as_array().into_iter().flatten().map(|r| json!({ "refundId": r["receipt"]["refundId"], "terminalId": r["receipt"]["terminalId"], "folio": r["folio"], "total": r["receipt"]["totals"]["totalAmount"] })).collect::<Vec<_>>(), "quoteHash": sha_hex(sale),
        "policy": { "windowEndsAt": end, "maxAmount": policy["maxAmount"] }, "refundable": blocked.is_none(), "blocked": blocked, "authority": { "holder": "EDGE" } }))
}

pub fn selected_amount(sale:&Value,policy:&Value,picks:&Value,now:i64)->Result<String,String>{
    let q=quote(sale,policy,now)?;let picks=picks.as_array().filter(|ls|ls.len()<=200).ok_or("INVALID_ARG:lines")?;
    if q["refundable"]!=true{return Err(q["blocked"].as_str().unwrap_or("REFUND_BLOCKED").into());}
    let (mut total,mut seen)=(0,vec![]);
    for p in picks {
        if seen.contains(&p["lineId"]) {return Err("DUPLICATE_LINE".into());}seen.push(p["lineId"].clone());
        let live=q["lines"].as_array().and_then(|ls|ls.iter().find(|l|l["lineId"]==p["lineId"])).ok_or("LINE_NOT_IN_SALE")?;
        if live["returnable"]!=true{return Err("NON_RETURNABLE".into());}
        let qty=super::refund::requested_milli(&p["qty"])?;
        let avail=live["availableQtyMilli"].as_i64().unwrap_or(0);
        if qty>avail {return Err("REFUND_EXCEEDS_QUANTITY".into());}
        if live["measured"]!=true&&qty%1000!=0 {return Err("INVALID_QTY".into());}
        let back=live["soldQtyMilli"].as_i64().unwrap_or(0)-avail;
        let l=sale["receipt"]["lines"].as_array().and_then(|ls|ls.iter().find(|l|l["lineId"]==p["lineId"])).ok_or("LINE_NOT_IN_SALE")?;
        total+=refund_line(l["quantity"].as_str().unwrap_or(""),l["totalAmount"].as_str().unwrap_or(""),l["taxAmount"].as_str().unwrap_or(""),&crate::quantity::format_milli(back),&crate::quantity::format_milli(qty))?.0;
    }
    if total>cents(policy["maxAmount"].as_str().unwrap_or("0"))?{return Err("REFUND_LIMIT_EXCEEDED".into());}
    Ok(fmt_minor(total))
}

impl Store {
    pub fn edge_operations(&self, who: &Who, f: &Value, refunds: bool) -> Result<Value,String> {
        let limit=f["limit"].as_i64().unwrap_or(50).clamp(1,100);
        let mut q=self.conn.prepare("SELECT * FROM (SELECT 'SALE' AS kind,s.attempt_id,s.sale_id AS entity_id,s.op_id,s.created_at,s.receipt,s.receipt_mac,CASE WHEN EXISTS(SELECT 1 FROM sale_void v WHERE v.sale_id=s.sale_id) THEN 'REJECTED_EDGE' WHEN o.state='ACKNOWLEDGED' THEN 'CONFIRMED_EDGE' WHEN o.state='RECONCILIATION_REQUIRED' THEN 'IN_RECONCILIATION' ELSE 'PENDING_VERIFICATION' END AS state,o.last_error FROM sale s JOIN outbox o USING(op_id) WHERE s.company_id=?1 AND s.terminal_id=?2 UNION ALL SELECT 'REFUND',i.attempt_id,i.refund_id,i.op_id,i.created_at,i.receipt,i.receipt_mac,COALESCE(r.state,CASE WHEN o.state='RECONCILIATION_REQUIRED' THEN 'IN_RECONCILIATION' ELSE 'PENDING_VERIFICATION' END),o.last_error FROM edge_refund_intent i JOIN outbox o USING(op_id) LEFT JOIN edge_refund_result r USING(refund_id) WHERE i.company_id=?1 AND i.terminal_id=?2 AND ?3=1) WHERE (?4 IS NULL OR created_at<?4 OR (created_at=?4 AND op_id<?5)) ORDER BY created_at DESC,op_id DESC LIMIT ?6").map_err(db_err)?;
        let rows=q.query_map(params![who.company,who.terminal,refunds,f["after"]["at"].as_i64(),f["after"]["opId"].as_str(),limit],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,String>(3)?,r.get::<_,i64>(4)?,r.get::<_,Vec<u8>>(5)?,r.get::<_,String>(6)?,r.get::<_,String>(7)?,r.get::<_,Option<String>>(8)?))).map_err(db_err)?;
        let mut items=vec![];
        for row in rows {
            let (kind,attempt,id,op,at,b,m,state,error)=row.map_err(db_err)?;
            let prefix=if kind=="SALE" { "receipt" } else { "edge-refund" };
            let r=self.open_json(&format!("{prefix}|{}|{id}",who.company),&b,&m)?;
            let cash_incident: bool=self.conn.query_row("SELECT EXISTS(SELECT 1 FROM till_incident WHERE company_id=?1 AND kind='EDGE_REFUND_CASH_UNCERTAIN' AND ref_id=?2)",[who.company,&attempt],|r|r.get(0)).map_err(db_err)?;
            items.push(json!({"kind":kind,"attemptId":attempt,"entityId":id,"opId":op,"at":at,"terminalId":who.terminal,"state":state,"error":error,"total":r["totals"]["totalAmount"],"folio":if state=="CONFIRMED_EDGE" {r["folio"]["text"].clone()}else{Value::Null},"cashIncident":cash_incident,"recoverable":state=="PENDING_VERIFICATION"||state=="IN_RECONCILIATION"}));
        }
        let next=if items.len() as i64==limit {items.last().map(|r|json!({"at":r["at"],"opId":r["opId"]})).unwrap_or(Value::Null)}else{Value::Null};
        Ok(json!({"ok":true,"items":items,"next":next}))
    }

    pub fn edge_refund_incident(&mut self, who: &Who, attempt: &str, approver: &str, note: &str, now:i64) -> Result<Value,String> {
        let note=note.trim();if note.is_empty()||note.len()>500 {return Err("REASON_REQUIRED".into());}
        let tx=self.begin()?;
        let (session,id):(String,String)=tx.query_row("SELECT session_id,refund_id FROM edge_refund_intent i WHERE attempt_id=?1 AND company_id=?2 AND terminal_id=?3 AND NOT EXISTS(SELECT 1 FROM edge_refund_result r WHERE r.refund_id=i.refund_id)",[attempt,who.company,who.terminal],|r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(db_err)?.ok_or("REFUND_NOT_PENDING")?;
        let prior:Option<String>=tx.query_row("SELECT incident_id FROM till_incident WHERE company_id=?1 AND kind='EDGE_REFUND_CASH_UNCERTAIN' AND ref_id=?2",[who.company,attempt],|r|r.get(0)).optional().map_err(db_err)?;
        let incident=match prior {Some(p)=>p,None=>self.add_incident(&tx,who.company,Some(&session),"EDGE_REFUND_CASH_UNCERTAIN",Some(attempt),who.user,&json!({"approvedBy":approver,"note":note,"outcome":"CASH_DELIVERED_WITH_UNKNOWN_RESULT","refundId":id}),now)?};
        tx.commit().map_err(db_err)?;
        self.attempts_this_run.retain(|r|*r!=id);
        Ok(json!({"ok":true,"incidentId":incident,"state":"PENDING_VERIFICATION","attemptId":attempt}))
    }

    pub fn edge_refund_pending(&self, who: &Who) -> Result<Value, String> {
        let mut q = self.conn.prepare("SELECT i.attempt_id,i.sale_id,i.refund_id,i.created_at,r.state,h.outcome,o.last_error FROM edge_refund_intent i JOIN outbox o USING(op_id) LEFT JOIN edge_refund_result r USING(refund_id) LEFT JOIN edge_refund_handover h USING(refund_id) WHERE i.company_id=?1 AND i.terminal_id=?2 ORDER BY i.created_at DESC LIMIT 200").map_err(db_err)?;
        let rows = q.query_map([who.company,who.terminal],|r| Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,i64>(3)?,r.get::<_,Option<String>>(4)?,r.get::<_,Option<String>>(5)?,r.get::<_,Option<String>>(6)?))).map_err(db_err)?;
        let (mut attempts,mut handovers) = (vec![],vec![]);
        for row in rows {
            let (a,s,id,at,state,h,error) = row.map_err(db_err)?;
            if state.is_none() { attempts.push(json!({ "attemptId": a, "saleId": s, "refundId": id, "at": at, "interrupted": true, "edge": true, "error": error })); }
            if state.as_deref() == Some("CONFIRMED_EDGE") && h.is_none() { handovers.push(json!({ "refundId": id, "folio": id, "at": at, "interrupted": !self.attempts_this_run.contains(&id) })); }
        }
        Ok(json!({ "ok": true, "attempts": attempts, "handovers": handovers }))
    }

    pub fn edge_refund_handover(&mut self, who: &Who, id: &str, outcome: &str, approver: Option<&str>, note: Option<&str>, now: i64) -> Result<Value,String> {
        if !["DELIVERED","NOT_DELIVERED"].contains(&outcome) { return Err("INVALID_ARG:outcome".into()); }
        let interrupted = !self.attempts_this_run.iter().any(|r| r == id);
        if (interrupted || outcome == "NOT_DELIVERED") && (approver.is_none() || note.map(str::trim).unwrap_or("").is_empty()) { return Err("SUPERVISOR_REQUIRED".into()); }
        let tx = self.begin()?;
        self.edge_refund_receipt(&tx,who,id,true)?;
        let session: String = tx.query_row("SELECT session_id FROM edge_refund_intent WHERE refund_id=?1",[id],|r|r.get(0)).map_err(db_err)?;
        let prior: Option<String> = tx.query_row("SELECT outcome FROM edge_refund_handover WHERE refund_id=?1",[id],|r|r.get(0)).optional().map_err(db_err)?;
        if let Some(p) = prior { return if p == outcome { Ok(json!({ "ok": true, "handover": p, "replayed": true })) } else { Err("HANDOVER_ALREADY_RECORDED".into()) }; }
        tx.execute("INSERT INTO edge_refund_handover(refund_id,outcome,by_user,approver_id,created_at) VALUES(?1,?2,?3,?4,?5)",params![id,outcome,who.user,approver,now]).map_err(db_err)?;
        if interrupted || outcome == "NOT_DELIVERED" { self.add_incident(&tx,who.company,Some(&session),"EDGE_REFUND_CASH_HANDOVER",Some(id),who.user,&json!({ "outcome": outcome, "approvedBy": approver, "note": note }),now)?; }
        tx.commit().map_err(db_err)?;
        Ok(json!({ "ok": true, "handover": outcome }))
    }

    pub fn edge_refund_existing(&self, who: &Who, req: &Value) -> Result<Option<Value>, String> {
        let id = req["attemptId"].as_str().ok_or("INVALID_ARG:attemptId")?;
        let prev: Option<String> = self.conn.query_row("SELECT request_hash FROM edge_refund_intent WHERE attempt_id=?1 AND company_id=?2 AND terminal_id=?3", [id, who.company, who.terminal], |r| r.get(0)).optional().map_err(db_err)?;
        match prev {
            Some(hash) if hash != sha_hex(req) => Err("ATTEMPT_CONFLICT".into()),
            Some(_) => self.edge_refund_status(who, id).map(Some), None => Ok(None),
        }
    }

    pub fn edge_refund_prepare(&mut self, who: &Who, actor: &Actor, req: &Value, sale: &Value, policy: &Value, approver: &str, labels: &Value, now: i64) -> Result<Value, String> {
        if let Some(prev) = self.edge_refund_existing(who, req)? { return Ok(prev); }
        let q = quote(sale, policy, now)?;
        if q["refundable"] != true { return Err(q["blocked"].as_str().unwrap_or("REFUND_BLOCKED").into()); }
        if req["quoteHash"] != q["quoteHash"] { return Err("REFUND_STALE".into()); }
        if req["saleId"] != sale["saleId"] { return Err("SALE_NOT_FOUND".into()); }
        if approver == who.user { return Err("SUPERVISOR_MUST_DIFFER".into()); }
        let attempt = req["attemptId"].as_str().filter(|s| crate::runtime::is_uuid(s)).ok_or("INVALID_ARG:attemptId")?;
        let code = req["reason"]["code"].as_str().filter(|c| super::refund::REASONS.iter().any(|r| r.0 == *c)).ok_or("INVALID_REASON")?;
        let text = req["reason"]["text"].as_str().map(str::trim).filter(|s| !s.is_empty() && s.len() <= 200);
        if code == "OTHER" && text.is_none() { return Err("REASON_REQUIRED".into()); }
        let cancel = req["cancellation"] == json!(true); // R06: full refund of a sale without refunds, documented as CANCELADO with the sale's folio
        let picks = req["lines"].as_array().filter(|ls| !ls.is_empty() && ls.len() <= 200).ok_or("INVALID_ARG:lines")?;
        let mut lines = vec![];
        let (mut total, mut tax) = (0, 0);
        let mut any_measured = false;
        for p in picks {
            if lines.iter().any(|l: &Value| l["lineId"] == p["lineId"]) { return Err("DUPLICATE_LINE".into()); }
            let l = sale["receipt"]["lines"].as_array().and_then(|ls| ls.iter().find(|l| l["lineId"] == p["lineId"])).ok_or("LINE_NOT_IN_SALE")?;
            let available = q["lines"].as_array().and_then(|ls| ls.iter().find(|l| l["lineId"] == p["lineId"])).ok_or("LINE_NOT_IN_SALE")?;
            if available["returnable"] != true { return Err("NON_RETURNABLE".into()); }
            let qty = super::refund::requested_milli(&p["qty"])?;
            let avail = available["availableQtyMilli"].as_i64().unwrap_or(0);
            if qty > avail { return Err("REFUND_EXCEEDS_QUANTITY".into()); }
            let measured = available["measured"] == true;
            if !measured && qty % 1000 != 0 { return Err("INVALID_QTY".into()); }
            any_measured |= measured;
            let disp = p["disposition"].as_str().filter(|d| super::refund::DISPOSITIONS.contains(d)).ok_or("INVALID_DISPOSITION")?;
            let sold_m = available["soldQtyMilli"].as_i64().unwrap_or(0);
            if cancel { if avail != sold_m { return Err("CANCEL_AFTER_REFUND".into()); } if qty != sold_m { return Err("CANCEL_NOT_FULL".into()); } }
            let back = sold_m - avail;
            let (a, t) = refund_line(l["quantity"].as_str().unwrap_or(""), l["totalAmount"].as_str().unwrap_or(""), l["taxAmount"].as_str().unwrap_or(""), &crate::quantity::format_milli(back), &crate::quantity::format_milli(qty))?;
            total += a; tax += t;
            lines.push(json!({ "lineId": l["lineId"], "itemId": l["snapshot"]["itemId"], "productId": l["snapshot"]["productId"], "variantId": l["snapshot"]["variantId"], "quantity": super::refund::qty_text_of(qty, measured),
                "soldQuantity": super::refund::qty_text_of(sold_m, measured), "returnedBefore": super::refund::qty_text_of(back, measured), "amount": fmt_minor(a), "taxAmount": fmt_minor(t), "netBase": fmt_minor(a-t), "disposition": disp, "snapshot": l["snapshot"] }));
            if measured { if let Some(x) = lines.last_mut() { x["unit"] = l["unit"].clone(); } }
        }
        if total <= 0 { return Err("REFUND_ZERO".into()); }
        if cancel && q["lines"].as_array().map_or(true, |ls| ls.len() != lines.len()) { return Err("CANCEL_NOT_FULL".into()); }
        if total > cents(policy["maxAmount"].as_str().unwrap_or("0"))? { return Err("REFUND_LIMIT_EXCEEDED".into()); }
        let tx = self.begin()?;
        let (session, state, body) = self.live_session(&tx, who)?.ok_or("NO_OPEN_SESSION")?;
        if state != "OPEN" { return Err("SESSION_CLOSING".into()); }
        if body["currency"] != sale["currency"] { return Err("CURRENCY_MISMATCH".into()); }
        // One unresolved refund per register also prevents promises against the same physical cash.
        let pending: i64 = tx.query_row("SELECT COUNT(*) FROM edge_refund_intent i LEFT JOIN edge_refund_result r USING(refund_id) WHERE i.company_id=?1 AND i.terminal_id=?2 AND r.refund_id IS NULL", [who.company, who.terminal], |r| r.get(0)).map_err(db_err)?;
        if pending > 0 { return Err("UNRESOLVED_REFUND".into()); }
        if self.summary(&tx, who.company, &session)?.expected() < total { return Err("INSUFFICIENT_CASH".into()); }
        let series: String = tx.query_row("SELECT series_id FROM folio_series WHERE company_id=?1 AND terminal_id=?2 AND status='ACTIVE' ORDER BY generation DESC LIMIT 1", [who.company, who.terminal], |r| r.get(0)).optional().map_err(db_err)?.ok_or("SERIES_UNKNOWN")?;
        let (refund, op) = (crate::runtime::uuid_v4()?, crate::runtime::uuid_v4()?);
        let epoch = self.restore_epoch()?;
        let f = Self::folio_take(&tx, who.company, &series, &op, "REFUND", epoch, now)?;
        super::sale::fault("edge_refund_folio")?;
        let folio = json!({ "series": f.code, "number": f.number, "text": f.text });
        let reason = json!({ "code": code, "label": super::refund::REASONS.iter().find(|r| r.0 == code).map(|r| r.1), "text": text });
        let totals = json!({ "totalAmount": fmt_minor(total), "taxAmount": fmt_minor(tax), "netBase": fmt_minor(total-tax) });
        let payments = json!([{ "method": "CASH", "amount": fmt_minor(total), "processedBy": "RUNLY_LOCAL_CASH" }]);
        let (header, mut presentation, version) = self.doc_header(&tx, who.company)?;
        presentation["template"] = self.template_ref(&tx, who.company, "REFUND")?;
        let mut receipt = json!({ "contract": "runly.refund-snapshot/v1", "schemaVersion": 1, "refundId": refund, "saleId": sale["saleId"], "saleFolio": sale["folio"], "originTerminalId": sale["terminalId"],
            "folio": folio, "companyId": who.company, "outletId": who.outlet, "terminalId": who.terminal, "cashier": { "id": who.user, "name": labels["cashierName"] }, "approver": { "id": approver, "name": labels["approverName"] },
            "issuedAt": now, "localTime": crate::localtime::local_text(now), "currency": sale["currency"], "header": header, "presentation": presentation, "profileVersion": version, "reason": reason, "lines": lines, "totals": totals, "payments": payments,
            "notice": "Comprobante de devolucion. No es un CFDI ni una nota de credito fiscal." });
        if cancel { receipt["cancellation"] = json!(true); }
        let rh = sha_hex(&receipt); receipt["integrity"] = json!({ "alg": "sha256-canonical-json/v1", "payloadHash": rh });
        let seq: i64 = tx.query_row("SELECT COALESCE(MAX(seq),0)+1 FROM journal", [], |r| r.get(0)).map_err(db_err)?;
        let env_lines: Vec<Value> = lines.iter().map(|l| { let mut x = l.clone(); x.as_object_mut().unwrap().remove("snapshot"); x }).collect();
        let mut env = json!({ "contract": "runly.refund/v1", "kind": "REFUND", "opId": op, "refundId": refund, "saleId": sale["saleId"], "saleOpId": sale["saleOpId"], "saleFolio": sale["folio"], "deviceId": actor.device_id,
            "companyId": who.company, "outletId": who.outlet, "terminalId": who.terminal, "operatorId": who.user, "approvedBy": approver, "sessionId": session, "seriesId": series, "leaseId": f.lease_id, "seq": seq,
            "grantSerial": actor.grant_serial, "refundPolicyVersion": policy["version"], "restoreEpoch": epoch, "folio": folio, "seriesGeneration": f.generation, "localAt": now, "clockHighWater": actor.clock_high_water,
            "dependsOn": [session, sale["saleId"]], "attemptId": attempt, "reason": reason, "lines": env_lines, "totals": totals, "payments": payments, "receiptHash": rh, "quotaEffect": "NONE" });
        if any_measured { env["quantityContract"] = json!("exact-v1"); }
        if cancel { env["cancellation"] = json!({ "saleFolio": sale["folio"] }); }
        env["integrity"] = json!({ "alg": "sha256-canonical-json/v1", "payloadHash": sha_hex(&env) });
        self.journal_append(&tx, actor, &Op { op_id: &op, op_type: "commerce.refund.commit", contract_version: 2, payload: env }, now)?;
        let (b,m) = self.seal_json(&aad(who.company, &refund), &receipt)?;
        tx.execute("INSERT INTO edge_refund_intent(attempt_id,company_id,terminal_id,session_id,sale_id,refund_id,op_id,request_hash,receipt,receipt_mac,created_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)", params![attempt, who.company, who.terminal, session, sale["saleId"].as_str(), refund, op, sha_hex(req), b, m, now]).map_err(db_err)?;
        super::sale::fault("edge_refund_intent")?;
        tx.commit().map_err(db_err)?;
        self.attempts_this_run.push(refund);
        self.edge_refund_status(who, attempt)
    }

    pub fn edge_refund_receipt(&self, conn: &Connection, who: &Who, id: &str, confirmed: bool) -> Result<Value, String> {
        let (b,m): (Vec<u8>,String) = conn.query_row("SELECT i.receipt,i.receipt_mac FROM edge_refund_intent i WHERE i.refund_id=?1 AND i.company_id=?2 AND i.terminal_id=?3 AND (?4=0 OR EXISTS(SELECT 1 FROM edge_refund_result r WHERE r.refund_id=i.refund_id AND r.state='CONFIRMED_EDGE'))", params![id, who.company, who.terminal, confirmed], |r| Ok((r.get(0)?,r.get(1)?))).optional().map_err(db_err)?.ok_or("REFUND_NOT_FOUND")?;
        self.open_json(&aad(who.company,id), &b,&m)
    }

    pub fn edge_refund_status(&self, who: &Who, attempt: &str) -> Result<Value, String> {
        let row: Option<(String,Option<String>,Option<String>)> = self.conn.query_row("SELECT i.refund_id,COALESCE(r.state,CASE WHEN o.state='RECONCILIATION_REQUIRED' THEN 'IN_RECONCILIATION' END),o.last_error FROM edge_refund_intent i JOIN outbox o USING(op_id) LEFT JOIN edge_refund_result r USING(refund_id) WHERE i.attempt_id=?1 AND i.company_id=?2 AND i.terminal_id=?3", [attempt,who.company,who.terminal], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(db_err)?;
        let Some((id,state,error)) = row else { return Ok(json!({ "ok": true, "state": "NOT_REGISTERED" })); };
        let state = state.unwrap_or("PENDING_VERIFICATION".into());
        if state != "CONFIRMED_EDGE" { return Ok(json!({ "ok": true, "attemptId": attempt, "refundId": id, "state": state, "error": error })); }
        let r = self.edge_refund_receipt(&self.conn,who,&id,true)?;
        let handover: Option<String> = self.conn.query_row("SELECT outcome FROM edge_refund_handover WHERE refund_id=?1", [&id], |r| r.get(0)).optional().map_err(db_err)?;
        Ok(json!({ "ok": true, "attemptId": attempt, "attemptState": "CONFIRMED", "refundId": id, "state": state, "folio": r["folio"]["text"], "total": r["totals"]["totalAmount"], "saleId": r["saleId"], "saleFolio": r["saleFolio"], "receipt": r, "sync": "CONFIRMED_EDGE", "handover": handover.unwrap_or("PENDING".into()), "replayed": !self.attempts_this_run.contains(&id) }))
    }

    pub fn edge_refund_recheck(&self,who:&Who,attempt:&str,now:i64)->Result<Value,String>{
        self.conn.execute("UPDATE outbox SET next_attempt_at=?4 WHERE op_id IN (SELECT op_id FROM edge_refund_intent WHERE attempt_id=?1 AND company_id=?2 AND terminal_id=?3) AND state IN ('RETRYABLE','RECONCILIATION_REQUIRED')",params![attempt,who.company,who.terminal,now]).map_err(db_err)?;
        self.edge_refund_status(who,attempt)
    }

    pub fn edge_refund_resolve(&mut self, who: &Who, attempt: &str, sale: &Value, now: i64) -> Result<Value, String> {
        let tx = self.begin()?;
        let row: Option<(String,String,String)> = tx.query_row("SELECT i.refund_id,i.session_id,i.op_id FROM edge_refund_intent i WHERE i.attempt_id=?1 AND i.company_id=?2 AND i.terminal_id=?3 AND NOT EXISTS(SELECT 1 FROM edge_refund_result r WHERE r.refund_id=i.refund_id)", [attempt,who.company,who.terminal], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(db_err)?;
        if let Some((id,session,op)) = row {
            let ack: Option<String> = tx.query_row("SELECT state FROM commerce_ack WHERE op_id=?1", [&op], |r| r.get(0)).optional().map_err(db_err)?;
            if let Some(state) = ack.filter(|s| s != "WAITING_DEPENDENCY") {
                if state=="RECONCILE" {drop(tx);return self.edge_refund_status(who,attempt);}
                let confirmed = state == "APPLIED" || state == "DUPLICATE";
                if confirmed {
                    let local = self.edge_refund_receipt(&tx,who,&id,false)?;
                    let definitive = sale["refunds"].as_array().and_then(|rs| rs.iter().find(|r| r["receipt"]["refundId"] == id)).map(|r| &r["receipt"]);
                    // The snapshot accepted and retained by Edge must match the receipt bound to the verified ack.
                    if definitive != Some(&local) { drop(tx); return self.edge_refund_status(who,attempt); }
                }
                tx.execute("INSERT INTO edge_refund_result(refund_id,state,created_at) VALUES(?1,?2,?3)", params![id, if confirmed { "CONFIRMED_EDGE" } else { "REJECTED_EDGE" }, now]).map_err(db_err)?;
                if confirmed {
                    let r = self.edge_refund_receipt(&tx,who,&id,false)?;
                    self.add_movement(&tx,who.company,&session,"REFUND_OUT",&op,&json!({ "amount": r["totals"]["totalAmount"], "refundId": id, "saleId": r["saleId"], "folio": r["folio"]["text"], "by": r["cashier"]["id"] }),now)?;
                    if let Some(printer) = self.auto_printer(&tx,who)? { self.job_insert(&tx,who,"REFUND",Some(&id),"AUTO",Some(&printer),None,now)?; }
                    self.drawer_intent(&tx,who,"REFUND",&id,now)?;
                    super::sale::fault("edge_refund_result")?;
                }
            }
        }
        tx.commit().map_err(db_err)?;
        self.edge_refund_status(who,attempt)
    }
}
