//! F02-B: POS workspace commands. Authorization is decided here on every call; the UI only sends intents.
//! Nothing in this file charges, issues a folio or consumes stock: it prepares a sale for F02-C.
use crate::identity::has_cap;
use crate::runtime::{cap, is_uuid, Runtime, APP_ID};
use crate::store::cart::Who;
use serde_json::{json, Value};

fn s<'a>(a: &'a Value, k: &str) -> Result<&'a str, String> { a[k].as_str().filter(|v| !v.is_empty() && v.len() <= 200).ok_or_else(|| format!("INVALID_ARG:{k}")) }
fn op(a: &Value) -> Result<&str, String> { let o = s(a, "opId")?; if is_uuid(o) { Ok(o) } else { Err("INVALID_OP_ID".into()) } }

/// A lease is due when this terminal has no series, or none of its ACTIVE series has 100 folios left. F04-E: only this
/// terminal's series count; a previous terminal's series (kept as evidence after a terminal change) must not hide that
/// the new one has none, or no lease is ever requested and the register cannot sell.
fn lease_due(status: &Value, terminal: Option<&str>) -> bool {
    let mine: Vec<&Value> = status["series"].as_array().map(|s| s.iter().filter(|x| terminal.map_or(true, |t| x["terminalId"] == t)).collect()).unwrap_or_default();
    mine.is_empty() || mine.iter().all(|x| x["status"] != "ACTIVE" || x["remaining"].as_i64().unwrap_or(0) < 100)
}

impl Runtime {
    /// The terminal this device was provisioned for (None for apps/grants without one).
    pub fn pos_terminal(&self) -> Result<Option<String>, String> {
        if APP_ID != "runly.pos" { return Ok(None); }
        let id = self.identity()?;
        Ok(self.claims(&id).and_then(|c| c["terminalId"].as_str().map(String::from)))
    }
    /// Whether a lease request is due, with the request id that must be reused until the instance's answer is installed.
    pub fn folio_lease_need(&mut self, company: &str) -> Result<(bool, String, i64), String> {
        let terminal = self.pos_terminal()?;
        let st = self.store_mut()?;
        let status = st.folio_status(company)?;
        let due = lease_due(&status, terminal.as_deref());
        let req = match st.meta("folio_lease_req")? { Some(r) => r, None => { let r = crate::runtime::uuid_v4()?; if due { st.set_meta("folio_lease_req", &r)?; } r } };
        Ok((due, req, st.restore_epoch()?))
    }
    /// Folios this terminal can still issue.
    pub fn folio_remaining(&self, company: &str) -> Result<i64, String> {
        let terminal = self.pos_terminal()?;
        let status = self.store.as_ref().ok_or("STORE_UNAVAILABLE")?.folio_status(company)?;
        Ok(status["series"].as_array().into_iter().flatten().filter(|x| x["status"] == "ACTIVE" && terminal.as_deref().map_or(true, |t| x["terminalId"] == t)).filter_map(|x| x["remaining"].as_i64()).sum())
    }
    pub fn folio_lease_install(&mut self, company: &str, body: &Value, now: i64) -> Result<Value, String> {
        let st = self.store_mut()?;
        st.folio_install_series(company, &body["series"], now)?;
        let r = st.folio_install_lease(company, &body["lease"], now)?;
        st.conn.execute("DELETE FROM runtime_meta WHERE key='folio_lease_req'", []).map_err(crate::store::db_err)?;
        Ok(r)
    }

    /// Closed set of cart actions. Returns `{ok:false, reason}` for authorization denials and Err(code) for failures.
    pub fn pos_cart(&mut self, action: &str, a: &Value, now: i64) -> Result<Value, String> {
        if APP_ID != "runly.pos" { return Err("NOT_POS".into()); }
        let intent = if matches!(action, "list" | "get" | "quotas" | "folio" | "customers") { "read" } else { "create" };
        let (id, user) = match self.gate(&cap("sale.create"), intent, now)? { Ok(v) => v, Err(denied) => return Ok(denied) };
        let claims = self.claims(&id).ok_or("NOT_PROVISIONED")?;
        let (company, outlet, terminal) = (id.company_id.clone().ok_or("NOT_PROVISIONED")?, claims["branchId"].as_str().ok_or("NO_TERMINAL")?.to_string(), claims["terminalId"].as_str().ok_or("NO_TERMINAL")?.to_string());
        let can_discount = has_cap(&claims, &user, &cap("discount.apply"));
        let is_supervisor = has_cap(&claims, &user, "device.recover");
        // Approver for a discount above the operator's limit: a DIFFERENT enrolled supervisor proves their PIN now.
        let approver = if action == "discount" { match self.approver(&claims, &user, a, &cap("discount.apply"), "discount-approved", now)? { Ok(v) => v, Err(d) => return Ok(d) } } else { None };
        let who = Who { company: &company, outlet: &outlet, terminal: &terminal, user: &user, can_discount, is_supervisor };
        // AirFlow D2: customers only where the instance imports them (its grant says so); credit and points never offline.
        let customers_on = claims.pointer("/posPolicy/customers") == Some(&json!(true));
        let st = self.store_mut()?;
        let r = match action {
            "create" => { let cid = crate::runtime::uuid_v4()?; st.cart_create(&who, op(a)?, &cid, now) }
            "add" => {
                // No quantity = one piece, and only for a piece item: a measured item (kg, L, m) must be given its quantity.
                let qty = qty_arg(a)?;
                st.cart_add_qty(&who, s(a, "cartId")?, op(a)?, a["code"].as_str(), a["itemId"].as_str(), qty.as_deref(), now)
            }
            "quoteLine" => st.cart_quote_line(&who, s(a, "itemId")?, &qty_arg(a)?.ok_or("INVALID_QTY")?),
            "addWeight" => {
                // The operator saw this reading and confirmed it (readingId); Rust re-checks it against the scale's own last reading.
                let (dev, rid) = (s(a, "deviceId")?, s(a, "readingId")?);
                let w = crate::scale::check_for_sale(dev, rid, now)?;
                let src = json!({ "kind": "SCALE", "unit": w.unit, "deviceId": dev, "readingId": rid, "seq": w.seq, "simulated": w.simulated });
                let r = st.cart_add_weight(&who, s(a, "cartId")?, op(a)?, s(a, "itemId")?, &w.net, &src, now)?;
                crate::scale::mark_applied(rid);
                Ok(r)
            }
            "setQty" => st.cart_set_qty_text(&who, s(a, "cartId")?, op(a)?, s(a, "lineId")?, &qty_arg(a)?.ok_or("INVALID_QTY")?, now),
            "discount" => st.cart_discount(&who, s(a, "cartId")?, op(a)?, s(a, "lineId")?, s(a, "kind")?, a["value"].as_str().unwrap_or(""), approver.as_deref(), now),
            "suspend" => st.cart_suspend(&who, s(a, "cartId")?, op(a)?, now),
            "resume" => st.cart_resume(&who, s(a, "cartId")?, op(a)?, now),
            "reopen" => st.cart_reopen(&who, s(a, "cartId")?, op(a)?, now),
            "cancel" => st.cart_cancel(&who, s(a, "cartId")?, op(a)?, now),
            "accept" => st.cart_accept_changes(&who, s(a, "cartId")?, op(a)?, now),
            "prepare" => st.cart_prepare(&who, s(a, "cartId")?, op(a)?, s(a, "expectedTotal")?, now),
            "prepared" => st.cart_prepared(&who, s(a, "cartId")?, s(a, "hash")?).map(|p| json!({ "ok": true, "prepared": p })),
            "get" => st.cart_get(&who, s(a, "cartId")?, now),
            "list" => { st.cart_expire_holds(&company, now)?; let states: Vec<&str> = a["states"].as_array().map(|x| x.iter().filter_map(|v| v.as_str()).collect()).unwrap_or_default(); st.cart_list(&who, &states).map(|mut v| { v["ok"] = json!(true); v }) }
            "folio" => st.folio_status(&company).map(|mut v| { v["ok"] = json!(true); v }),
            "quotas" => st.quota_status(&company, now).map(|mut v| { v["ok"] = json!(true); v }),
            "customers" => if customers_on { st.customers_search(&company, a["query"].as_str().unwrap_or(""), 20).map(|mut v| { v["enabled"] = json!(true); v }) } else { Ok(json!({ "ok": true, "enabled": false, "customers": [] })) },
            // AirFlow closure D: quotes live at the central (quote_online); these two only read a cart and build one from a quote.
            "quoteContext" => if a["cartId"].is_string() { st.cart_quote_context(&who, s(a, "cartId")?).map(|mut v| { v["operator"] = json!(user); v }) } else { Ok(json!({ "ok": true, "operator": user })) },
            "fromQuote" => st.cart_from_quote(&who, op(a)?, &a["quote"], customers_on, now),
            "setCustomer" => if customers_on { st.cart_set_customer(&who, s(a, "cartId")?, op(a)?, a["customerId"].as_str(), now) } else { Err("CUSTOMERS_NOT_ENABLED".into()) },
            _ => Err("UNKNOWN_ACTION".into()),
        }?;
        if matches!(action, "prepare" | "cancel" | "suspend" | "reopen") { self.audit(now, &format!("cart-{action}"), Some(&user))?; }
        Ok(r)
    }

    /// Supervisor approval for one operation: a DIFFERENT enrolled user holding `device.recover` and `capability`
    /// proves their PIN now (same lockout as login). Used once; nothing is cached, so it cannot be reused later.
    pub(crate) fn approver(&mut self, claims: &Value, user: &str, a: &Value, capability: &str, event: &str, now: i64) -> Result<Result<Option<String>, Value>, String> {
        if !a["approver"].is_object() { return Ok(Ok(None)); }
        let (ap, pin) = (s(&a["approver"], "userId")?.to_string(), s(&a["approver"], "pin")?.to_string());
        if ap == user { return Err("SUPERVISOR_MUST_DIFFER".into()); }
        if !has_cap(claims, &ap, "device.recover") || !has_cap(claims, &ap, capability) { return Ok(Err(json!({ "ok": false, "reason": "APPROVER_NOT_AUTHORIZED" }))); }
        let r = self.verify_pin(&ap, &pin, now)?;
        if r["ok"] != json!(true) { return Ok(Err(json!({ "ok": false, "reason": "APPROVER_PIN", "detail": r["reason"] }))); }
        self.audit(now, event, Some(&ap))?;
        Ok(Ok(Some(ap)))
    }

    /// F02-C: cash session, cash movements, charge and local history. Closed action set; Rust decides every call.
    pub fn pos_till(&mut self, action: &str, a: &Value, now: i64) -> Result<Value, String> {
        if APP_ID != "runly.pos" { return Err("NOT_POS".into()); }
        // F03-D restrictive refunds: none during a contingency (they are made through the Edge once it is back).
        if crate::store::contingency() && matches!(action, "refundBegin" | "refund" | "refundRelease") {
            return Ok(json!({ "ok": false, "reason": "REFUND_BLOCKED_IN_CONTINGENCY" }));
        }
        if crate::store::edge_mode() && action.starts_with("refund") {
            return self.pos_edge_refund(action, a, &Value::Null, now);
        }
        let (capname, intent) = match action {
            "current" | "movements" | "analytics" | "sales" | "sale" | "sessions" | "incidents" | "attempts" | "chargeStatus" | "edgeResolve" | "edgeOperations" | "paymentMethods" => ("sale.create", "read"),
            "open" => ("session.open", "create"),
            "movement" => ("cash.movement", "create"),
            "count" | "resume" | "close" => ("session.close", "create"),
            "chargeBegin" | "charge" | "chargeAbandon" | "chargeTender" | "chargeTenderVoid" | "tenderOnlineCheck" | "tenderOnlineRecord" | "tenderOnlineVoid" => ("sale.create", "create"),
            // F02-E2: refunds need their own capability (never added to an existing grant automatically).
            "refundQuote" | "refunds" | "refundGet" | "refundStatus" | "refundPending" => ("return.create", "read"),
            "refundBegin" | "refund" | "refundAbandon" | "refundHandover" | "refundRelease" => ("return.create", "create"),
            _ => return Err("UNKNOWN_ACTION".into()),
        };
        let capability = cap(capname);
        let (id, user, after_expiry) = match self.gate(&capability, intent, now)? {
            Ok((id, u)) => (id, u, false),
            Err(denied) => {
                // An expired grant stops new sales and movements, never the closing of what is already open: only
                // these actions, only for a holder of the capability, and only while the grant signature is valid.
                let closing = matches!(action, "count" | "resume" | "close" | "chargeAbandon" | "refundAbandon" | "refundHandover");
                let id = self.identity()?;
                let user = self.session.as_ref().map(|s| s.user_id.clone()).unwrap_or_default();
                let held = self.claims(&id).is_some_and(|c| has_cap(&c, &user, &capability));
                if closing && held && matches!(denied["reason"].as_str(), Some("EXPIRED" | "OPERATOR_EXPIRED")) { (id, user, true) } else { return Ok(denied) }
            }
        };
        let claims = self.claims(&id).ok_or("NOT_PROVISIONED")?;
        let (company, outlet, terminal) = (id.company_id.clone().ok_or("NOT_PROVISIONED")?, claims["branchId"].as_str().ok_or("NO_TERMINAL")?.to_string(), claims["terminalId"].as_str().ok_or("NO_TERMINAL")?.to_string());
        let supervisor = has_cap(&claims, &user, "device.recover");
        let can_return = has_cap(&claims, &user, &cap("return.create"));
        // Blind close: the expected cash is hidden from cashiers until they have counted (policy from the grant).
        let blind = claims.pointer("/posPolicy/cashClose").and_then(Value::as_str) == Some("BLIND");
        let approver = match action {
            "movement" => match self.approver(&claims, &user, a, &capability, "cash-movement-approved", now)? { Ok(v) => v, Err(d) => return Ok(d) },
            "close" => match self.approver(&claims, &user, a, &capability, "cash-close-approved", now)? { Ok(v) => v, Err(d) => return Ok(d) },
            "refund" | "refundHandover" | "refundRelease" => match self.approver(&claims, &user, a, &capability, "refund-approved", now)? { Ok(v) => v, Err(d) => return Ok(d) },
            // AirFlow D2: dropping a recorded card (or the sale that holds one) needs a supervisor who proves their PIN now.
            "chargeTenderVoid" | "chargeAbandon" => match self.approver(&claims, &user, a, &capability, "card-tender-dropped", now)? { Ok(v) => v, Err(d) => return Ok(d) },
            _ => None,
        };
        // F02-D: names the cut document may print (only users of this grant; others print shortened ids).
        let names: serde_json::Map<String, Value> = claims["users"].as_array().into_iter().flatten().filter_map(|u| Some((u["userId"].as_str()?.to_string(), u["name"].clone()))).collect();
        let cashier = claims["users"].as_array().and_then(|u| u.iter().find(|x| x["userId"].as_str() == Some(user.as_str()))).map(|x| x["name"].clone()).unwrap_or(Value::Null);
        let actor = self.actor(&id, &user)?;
        let policy_version = claims["policyVersion"].as_i64().unwrap_or(1);
        let refund_policy = claims.pointer("/posPolicy/refunds").cloned().unwrap_or(Value::Null);
        let approver_name = approver.as_deref().and_then(|ap| claims["users"].as_array().and_then(|u| u.iter().find(|x| x["userId"].as_str() == Some(ap))).map(|x| x["name"].clone())).unwrap_or(Value::Null);
        let who = Who { company: &company, outlet: &outlet, terminal: &terminal, user: &user, can_discount: false, is_supervisor: supervisor || (matches!(action, "chargeAbandon" | "chargeTenderVoid") && approver.is_some()) };
        // I8: externally approved cards only under a grant whose instance imports them.
        let card_enabled = claims.pointer("/posPolicy/payments/card") == Some(&json!(true));
        let uuid = |k: &str| -> Result<String, String> { let v = s(a, k)?; if is_uuid(v) { Ok(v.to_string()) } else { Err(format!("INVALID_ARG:{k}")) } };
        let st = self.store_mut()?;
        // R08: the signed grant carries the central printing policy; it is applied monotonically (an older or equal version is
        // ignored, a malformed one leaves the obligation already held in place). It never travels through the unsigned UI.
        if let Some(pp) = claims.pointer("/posPolicy/printing").filter(|v| v.is_object()) { let mut c = pp.clone(); c["source"] = json!("CENTRAL"); let _ = st.print_policy_set(&who, &c, now); }
        let r = match action {
            "current" => st.till_current(&who, !blind || supervisor),
            "movements" => st.till_movements(&who),
            "sessions" => st.till_history(&who, a["limit"].as_i64().unwrap_or(30)),
            "incidents" => st.till_incidents(&who, a["limit"].as_i64().unwrap_or(50)),
            "attempts" => st.charge_pending(&who),
            "chargeStatus" => st.charge_status(&who, &uuid("attemptId")?),
            "edgeResolve" => st.edge_resolve(&who, &uuid("saleId")?, now),
            "edgeOperations" if crate::store::edge_mode() => st.edge_operations(&who,a,can_return),
            "analytics" => st.local_analytics(&who, a, supervisor, !blind || supervisor),
            "sales" => st.sales_list(&who, a),
            "sale" => st.sale_get(&who, a["saleId"].as_str(), a["folio"].as_str()),
            "open" => st.till_open(&who, &actor, op(a)?, s(a, "opening")?, &a["denominations"], now),
            "movement" => st.till_movement(&who, &actor, op(a)?, s(a, "kind")?, s(a, "amount")?, a, approver.as_deref(), now),
            "count" => st.till_count(&who, s(a, "counted")?, &a["denominations"], now),
            "resume" => st.till_resume(&who),
            "close" => st.till_close_labeled(&who, &actor, op(a)?, a["reason"].as_str(), approver.as_deref(), &json!({ "names": names }), now),
            "chargeBegin" => st.charge_begin(&who, &uuid("attemptId")?, s(a, "cartId")?, s(a, "hash")?, now),
            "charge" => st.charge_confirm(&who, &actor, &uuid("attemptId")?, &a["payments"], &json!({ "cashierName": cashier }), policy_version, now),
            "chargeAbandon" => st.charge_abandon(&who, &uuid("attemptId")?, a["reason"].as_str(), now),
            "chargeTender" => st.charge_tender(&who, &uuid("attemptId")?, &uuid("tenderId")?, &a["tender"], card_enabled, now),
            "chargeTenderVoid" => st.charge_tender_void(&who, &uuid("attemptId")?, &uuid("tenderId")?, approver.as_deref(), now),
            // AirFlow closure: credit, points and transfers only through the central instance (never an Edge, never offline:
            // the UI also checks the connection); the central answers whether the company has each method enabled.
            "paymentMethods" => { let online = id.edge.is_none() && id.instance_url.is_some(); let why = if id.edge.is_some() { Value::from("EDGE_ONLINE_ONLY") } else if !online { Value::from("INSTANCE_URL_MISSING") } else { Value::Null };
                Ok(json!({ "ok": true, "card": card_enabled, "transfer": online, "credit": online, "points": online, "onlineReason": why })) }
            "tenderOnlineCheck" => st.tender_online_check(&who, &uuid("attemptId")?, s(a, "amount")?),
            "tenderOnlineRecord" => st.charge_tender_online(&who, &uuid("attemptId")?, &uuid("tenderId")?, &a["tender"], now),
            "tenderOnlineVoid" => st.tender_online_void(&who, &uuid("attemptId")?, &uuid("tenderId")?, now),
            "refundQuote" => st.refund_quote(&who, a["saleId"].as_str(), a["folio"].as_str(), &refund_policy, now),
            "refunds" => st.refunds_list(&who, a),
            "refundGet" => st.refund_get(&who, &uuid("refundId")?),
            "refundStatus" => st.refund_status(&who, &uuid("attemptId")?),
            "refundPending" => st.refund_pending(&who),
            "refundBegin" => st.refund_begin(&who, &uuid("attemptId")?, &uuid("saleId")?, now),
            "refund" => st.refund_confirm(&who, &actor, &uuid("attemptId")?, a, approver.as_deref(), &refund_policy, &json!({ "cashierName": cashier, "approverName": approver_name }), now),
            "refundAbandon" => st.refund_abandon(&who, &uuid("attemptId")?, a["reason"].as_str(), now),
            "refundHandover" => st.refund_handover(&who, &uuid("refundId")?, s(a, "outcome")?, approver.as_deref(), a["note"].as_str(), now),
            "refundRelease" => st.refund_release(&who, &actor, op(a)?, &uuid("saleId")?, approver.as_deref(), now),
            _ => Err("UNKNOWN_ACTION".into()),
        }?;
        if matches!(action, "open" | "movement" | "close" | "charge" | "chargeAbandon" | "chargeTender" | "chargeTenderVoid" | "refund" | "refundAbandon" | "refundHandover" | "refundRelease") || (action == "count" && after_expiry) {
            self.audit(now, &format!("till-{action}{}", if after_expiry { "-after-expiry" } else { "" }), Some(&user))?;
        }
        Ok(r)
    }
}

#[cfg(test)]
mod lease_tests {
    use super::lease_due;
    use serde_json::json;
    #[test]
    fn another_terminals_series_does_not_hide_a_missing_one() {
        let st = json!({ "series": [{ "terminalId": "T2", "status": "ACTIVE", "remaining": 500 }] });
        assert!(lease_due(&st, Some("T1")), "the new terminal has no series");
        assert!(!lease_due(&st, Some("T2")));
        let low = json!({ "series": [{ "terminalId": "T1", "status": "ACTIVE", "remaining": 99 }] });
        assert!(lease_due(&low, Some("T1")));
    }
}

/// A quantity argument: a whole JSON number or a canonical decimal string. A JSON fraction (0.85) is refused: floats never carry a quantity.
fn qty_arg(a: &Value) -> Result<Option<String>, String> {
    match &a["qty"] {
        Value::Null => Ok(None),
        Value::String(t) => Ok(Some(t.clone())),
        v => v.as_i64().map(|n| Some(n.to_string())).ok_or_else(|| "INVALID_QTY".to_string()),
    }
}
