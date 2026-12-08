use crate::runtime::{Runtime, cap};
use crate::store::cart::Who;
use serde_json::{json, Value};

impl Runtime {
    /// The sale argument is supplied only by the native pinned HTTP client, never by an IPC argument.
    pub(crate) fn pos_edge_refund(&mut self, action: &str, a: &Value, sale: &Value, now: i64) -> Result<Value, String> {
        let create = matches!(action, "prepare" | "refundHandover" | "refundIncident");
        let (id,user) = match self.gate(&cap("return.create"), if create { "create" } else { "read" }, now)? { Ok(v) => v, Err(d) => return Ok(d) };
        if id.edge.is_none() { return Err("NOT_EDGE_LINKED".into()); }
        let claims = self.claims(&id).ok_or("NOT_PROVISIONED")?;
        let company = id.company_id.clone().ok_or("NOT_PROVISIONED")?;
        let terminal = claims["terminalId"].as_str().ok_or("NO_TERMINAL")?.to_string();
        let outlet = claims["branchId"].as_str().ok_or("NO_TERMINAL")?.to_string();
        let approver = if create { match self.approver(&claims,&user,a,&cap("return.create"),"edge-refund-approved",now)? { Ok(v) => v, Err(d) => return Ok(d) } } else { None };
        let who = Who { company: &company, outlet: &outlet, terminal: &terminal, user: &user, can_discount: false, is_supervisor: crate::identity::has_cap(&claims,&user,"device.recover") };
        let policy = claims.pointer("/posPolicy/refunds").cloned().unwrap_or(Value::Null);
        let actor = self.actor(&id,&user)?;
        let arg = |k: &str| a[k].as_str().filter(|s| !s.is_empty() && s.len() <= 80).ok_or_else(|| format!("INVALID_ARG:{k}"));
        let name = |uid: &str| claims["users"].as_array().and_then(|us| us.iter().find(|u| u["userId"] == uid)).map(|u| u["name"].clone()).unwrap_or(Value::Null);
        let labels = json!({ "cashierName": name(&user), "approverName": approver.as_deref().map(name) });
        let st = self.store_mut()?;
        match action {
            "quote" => {
                let mut q = crate::store::edge_refund::quote(sale,&policy,now)?;
                q["refundTerminalId"] = json!(terminal);
                if a["lines"].is_array(){q["selectedAmount"]=json!(crate::store::edge_refund::selected_amount(sale,&policy,&a["lines"],now)?);}
                Ok(q)
            }
            "existing" => {
                let mut req = a.clone(); req.as_object_mut().ok_or("INVALID_ARG")?.remove("approver");
                Ok(st.edge_refund_existing(&who,&req)?.unwrap_or(json!({ "ok": true, "state": "NOT_REGISTERED" })))
            }
            "prepare" => {
                let mut req = a.clone(); req.as_object_mut().ok_or("INVALID_ARG")?.remove("approver");
                st.edge_refund_prepare(&who,&actor,&req,sale,&policy,approver.as_deref().ok_or("SUPERVISOR_REQUIRED")?,&labels,now)
            }
            "resolve" => st.edge_refund_resolve(&who,arg("attemptId")?,sale,now),
            "recheck" => st.edge_refund_recheck(&who,arg("attemptId")?,now),
            "refundStatus" => st.edge_refund_status(&who,arg("attemptId")?),
            "refundPending" => st.edge_refund_pending(&who),
            "refundGet" => {
                let attempt: String = st.conn.query_row("SELECT attempt_id FROM edge_refund_intent WHERE refund_id=?1 AND company_id=?2 AND terminal_id=?3",[arg("refundId")?,&company,&terminal],|r|r.get(0)).map_err(crate::store::db_err)?;
                st.edge_refund_status(&who,&attempt)
            }
            "refundHandover" => st.edge_refund_handover(&who,arg("refundId")?,arg("outcome")?,approver.as_deref(),a["note"].as_str(),now),
            "refundIncident" => st.edge_refund_incident(&who,arg("attemptId")?,approver.as_deref().ok_or("SUPERVISOR_REQUIRED")?,a["note"].as_str().ok_or("REASON_REQUIRED")?,now),
            _ => Err("EDGE_REFUND_REQUIRES_SERVER".into()),
        }
    }
}
