//! F05-A standalone POS analytics: the `analytics-v1` formulas computed over THIS terminal's own sealed documents.
//! No second ledger: it only reads sale, refund, till_session, cash_movement and stock tables and unseals them in memory.
//! Scope is the device (never the company): the result says so, lists operations not yet acknowledged upstream, and
//! never carries a cost (costs are not shipped to registers, so profit is reported as unavailable, not as zero).
use super::cart::Who;
use super::{db_err, Store};
use crate::money::{cents, fmt_minor};
use crate::quantity::{format_milli, parse_milli};
use rusqlite::params;
use serde_json::{json, Value};
use std::collections::BTreeMap;

const SCAN_CAP: i64 = 20_000; // a bounded scan: a capped result says so instead of silently dropping documents

fn aad(kind: &str, company: &str, id: &str) -> String { format!("{kind}|{company}|{id}") }
fn money(v: &Value) -> i128 { v.as_str().and_then(|s| cents(s).ok()).unwrap_or(0) }
fn day_of(at: i64) -> String { crate::localtime::local_text(at).chars().take(10).collect() }
/// Half-away-from-zero division of cents (PostgreSQL numeric rounding, so the register and the instance print the same ticket).
fn div_round(n: i128, d: i128) -> i128 { if d == 0 { 0 } else if n >= 0 { (2 * n + d) / (2 * d) } else { -((-2 * n + d) / (2 * d)) } }

#[derive(Default, Clone)]
struct Agg { gross: i128, discount: i128, net: i128, tax: i128, total: i128, rs: i128, rt: i128, rtot: i128, cs: i128, ct: i128, ctot: i128, tx: i64, ret_docs: i64, can_docs: i64 }
impl Agg {
    fn json(&self) -> Value {
        let (net_sales, net_tax, net_total) = (self.net - self.rs - self.cs, self.tax - self.rt - self.ct, self.total - self.rtot - self.ctot);
        json!({ "grossSales": fmt_minor(self.gross), "discounts": fmt_minor(self.discount), "salesAfterDiscounts": fmt_minor(self.net), "tax": fmt_minor(self.tax), "salesTotal": fmt_minor(self.total),
            "returns": { "documents": self.ret_docs, "subtotal": fmt_minor(self.rs), "tax": fmt_minor(self.rt), "total": fmt_minor(self.rtot) },
            "cancellations": { "documents": self.can_docs, "subtotal": fmt_minor(self.cs), "tax": fmt_minor(self.ct), "total": fmt_minor(self.ctot) },
            "netSales": fmt_minor(net_sales), "netTax": fmt_minor(net_tax), "netTotal": fmt_minor(net_total), "transactions": self.tx, "cancelledTransactions": self.can_docs,
            "avgTicket": if self.tx - self.can_docs > 0 { json!(fmt_minor(div_round(net_total, (self.tx - self.can_docs) as i128))) } else { Value::Null } })
    }
}
#[derive(Default)]
struct Prod { name: String, unit: String, sold: i64, back: i64, net: i128, back_net: i128, total: i128, back_total: i128 }

impl Store {
    /// `all`: a supervisor (sees every operator of the terminal); otherwise only the caller's own operations.
    /// `from`/`to`: epoch ms, `to` exclusive. `show_expected`: the expected cash of OPEN sessions (hidden under blind close).
    pub fn local_analytics(&self, who: &Who, f: &Value, all: bool, show_expected: bool) -> Result<Value, String> {
        let (from, to) = (f["from"].as_i64().unwrap_or(0), f["to"].as_i64().unwrap_or(i64::MAX));
        if to <= from { return Err("INVALID_ARG:range".into()); }
        let only: Option<&str> = if all { f["operatorId"].as_str() } else { Some(who.user) };
        let (mut total, mut days, mut pays, mut prods, mut ops): (Agg, BTreeMap<String, Agg>, BTreeMap<String, (i128, i128)>, BTreeMap<String, Prod>, BTreeMap<String, Agg>) = Default::default();
        let mut qty: BTreeMap<String, (i64, i64)> = BTreeMap::new();
        let mut capped = false;

        let mut st = self.conn.prepare_cached("SELECT s.sale_id,s.operator_id,s.created_at,s.receipt,s.receipt_mac FROM sale s WHERE s.company_id=?1 AND s.terminal_id=?2 AND s.created_at>=?3 AND s.created_at<?4 \
            AND (?5 IS NULL OR s.operator_id=?5) AND NOT EXISTS(SELECT 1 FROM sale_void v WHERE v.sale_id=s.sale_id) ORDER BY s.created_at LIMIT ?6").map_err(db_err)?;
        let rows: Vec<(String, String, i64, Vec<u8>, String)> = st.query_map(params![who.company, who.terminal, from, to, only, SCAN_CAP + 1], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
        if rows.len() as i64 > SCAN_CAP { capped = true; }
        for (id, op, at, b, m) in rows.into_iter().take(SCAN_CAP as usize) {
            let rc = self.open_json(&aad("receipt", who.company, &id), &b, &m)?;
            let (mut g, mut d, mut n, mut t, mut tot) = (0i128, 0i128, 0i128, 0i128, 0i128);
            for l in rc["lines"].as_array().into_iter().flatten() {
                let (ln, ld, lt, ltot) = (money(&l["netBase"]), money(&l["discountAmount"]), money(&l["taxAmount"]), money(&l["totalAmount"]));
                let unit = l["unit"].as_str().unwrap_or("PIECE").to_string();
                let q = l["quantity"].as_str().and_then(parse_milli).unwrap_or(0);
                let key = l["snapshot"]["productId"].as_str().or(l["snapshot"]["itemId"].as_str()).unwrap_or("?").to_string();
                let p = prods.entry(key).or_default();
                p.name = l["snapshot"]["name"].as_str().unwrap_or("").to_string(); p.unit = unit.clone();
                p.sold += q; p.net += ln; p.total += ltot;
                qty.entry(unit).or_default().0 += q;
                g += ln + ld; d += ld; n += ln; t += lt; tot += ltot;
            }
            for a in [&mut total, days.entry(day_of(at)).or_default(), ops.entry(op).or_default()] { a.gross += g; a.discount += d; a.net += n; a.tax += t; a.total += tot; a.tx += 1; }
            let method = rc["payments"][0]["method"].as_str().unwrap_or("CASH").to_string();
            pays.entry(method).or_default().0 += money(&rc["payments"][0]["applied"]);
        }

        let mut st = self.conn.prepare_cached("SELECT r.refund_id,r.operator_id,r.created_at,r.receipt,r.receipt_mac FROM refund r WHERE r.company_id=?1 AND r.terminal_id=?2 AND r.created_at>=?3 AND r.created_at<?4 \
            AND (?5 IS NULL OR r.operator_id=?5) ORDER BY r.created_at LIMIT ?6").map_err(db_err)?;
        let rows: Vec<(String, String, i64, Vec<u8>, String)> = st.query_map(params![who.company, who.terminal, from, to, only, SCAN_CAP + 1], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
        if rows.len() as i64 > SCAN_CAP { capped = true; }
        for (id, op, at, b, m) in rows.into_iter().take(SCAN_CAP as usize) {
            let rc = self.open_json(&aad("refund", who.company, &id), &b, &m)?;
            let cancel = rc["cancellation"].as_bool() == Some(true); // a cancellation is its own document class, never also a return
            let (s, t, tot) = (money(&rc["totals"]["netBase"]), money(&rc["totals"]["taxAmount"]), money(&rc["totals"]["totalAmount"]));
            for l in rc["lines"].as_array().into_iter().flatten() {
                let key = l["snapshot"]["productId"].as_str().or(l["snapshot"]["itemId"].as_str()).unwrap_or("?").to_string();
                let q = l["quantity"].as_str().and_then(parse_milli).unwrap_or(0);
                let p = prods.entry(key).or_default();
                if p.name.is_empty() { p.name = l["snapshot"]["name"].as_str().unwrap_or("").to_string(); p.unit = l["unit"].as_str().unwrap_or("PIECE").to_string(); }
                p.back += q; p.back_net += money(&l["netBase"]); p.back_total += money(&l["amount"]);
                qty.entry(l["unit"].as_str().unwrap_or("PIECE").to_string()).or_default().1 += q;
            }
            for a in [&mut total, days.entry(day_of(at)).or_default(), ops.entry(op).or_default()] {
                if cancel { a.cs += s; a.ct += t; a.ctot += tot; a.can_docs += 1 } else { a.rs += s; a.rt += t; a.rtot += tot; a.ret_docs += 1 }
            }
            pays.entry(rc["payments"][0]["method"].as_str().unwrap_or("CASH").to_string()).or_default().1 += tot;
        }

        let pending: i64 = self.conn.query_row("SELECT COUNT(*) FROM outbox WHERE state<>'ACKNOWLEDGED'", [], |r| r.get(0)).map_err(db_err)?;
        let attention: i64 = self.conn.query_row("SELECT COUNT(*) FROM outbox WHERE state IN ('CONFLICT','RECONCILIATION_REQUIRED')", [], |r| r.get(0)).map_err(db_err)?;
        let last_sync: Option<i64> = self.conn.query_row("SELECT MAX(acked_at) FROM outbox", [], |r| r.get(0)).map_err(db_err)?;
        let mut products: Vec<(&String, &Prod)> = prods.iter().collect();
        products.sort_by(|a, b| (b.1.total - b.1.back_total).cmp(&(a.1.total - a.1.back_total)).then(a.0.cmp(b.0)));

        // Cash sessions opened in the period (this terminal). The close snapshot is the immutable count; expected comes from the movements.
        let mut st = self.conn.prepare_cached("SELECT session_id,state,opened_by,opened_at,closed_at,body,body_mac FROM till_session WHERE company_id=?1 AND terminal_id=?2 AND opened_at>=?3 AND opened_at<?4 AND (?5 IS NULL OR opened_by=?5) ORDER BY opened_at DESC LIMIT 200").map_err(db_err)?;
        let srows: Vec<(String, String, String, i64, Option<i64>, Vec<u8>, String)> = st.query_map(params![who.company, who.terminal, from, to, only], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?))).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
        let mut sessions = vec![];
        for (id, state, by, opened, closed, b, m) in srows {
            let body = self.open_json(&aad("till", who.company, &id), &b, &m)?;
            let s = self.summary(&self.conn, who.company, &id)?;
            let visible = state == "CLOSED" || show_expected;
            sessions.push(json!({ "sessionId": id, "state": state, "openedBy": by, "openedAt": opened, "closedAt": closed, "opening": fmt_minor(s.opening), "cashSales": fmt_minor(s.sales), "cashIn": fmt_minor(s.cash_in), "cashOut": fmt_minor(s.cash_out),
                "refundOut": fmt_minor(s.refunds), "expected": if visible { json!(fmt_minor(s.expected())) } else { Value::Null },
                "counted": body["close"]["counted"].clone().as_str().map(Value::from).unwrap_or_else(|| body["count"]["counted"].clone()), "difference": if visible { body["close"]["difference"].clone() } else { Value::Null } }));
        }

        // Authorized stock of this register (the quota is a part of the outlet's stock, never an additional one). Under an Edge there is no quota.
        let inventory = if all && !super::edge_mode() {
            let mut st = self.conn.prepare_cached("SELECT q.item_id,SUM(q.assigned),SUM(q.consumed_known),c.name,c.sku,c.quantity_unit FROM stock_quota q LEFT JOIN catalog_item c ON c.company_id=q.company_id AND c.id=q.item_id WHERE q.company_id=?1 AND q.terminal_id=?2 GROUP BY q.item_id ORDER BY c.name").map_err(db_err)?;
            let items: Vec<(String, i64, i64, Option<String>, Option<String>, Option<String>)> = st.query_map(params![who.company, who.terminal], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?))).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
            let mut out = vec![];
            for (item, assigned, known, name, sku, unit) in items {
                let unsynced = Self::sold_unsynced(&self.conn, who.company, &item)?;
                out.push(json!({ "itemId": item, "name": name, "sku": sku, "unit": unit.unwrap_or_else(|| "PIECE".into()), "assigned": format_milli(assigned), "consumed": format_milli(known + unsynced), "available": format_milli(assigned - known - unsynced) }));
            }
            json!({ "kind": "TERMINAL_QUOTA", "note": "Existencia autorizada a esta caja; forma parte de la existencia de la sucursal, no se suma a ella.", "rows": out })
        } else { Value::Null };

        let series: Vec<Value> = days.iter().map(|(k, a)| { let mut v = a.json(); v["key"] = json!(k); v }).collect();
        let payments: Vec<Value> = pays.iter().map(|(k, (c, r))| json!({ "method": k, "collected": fmt_minor(*c), "refunded": fmt_minor(*r), "net": fmt_minor(c - r) })).collect();
        let top: Vec<Value> = products.iter().take(50).map(|(k, p)| json!({ "key": k, "label": p.name, "unit": p.unit, "sold": format_milli(p.sold), "returned": format_milli(p.back), "net": format_milli(p.sold - p.back),
            "netSales": fmt_minor(p.net - p.back_net), "netTotal": fmt_minor(p.total - p.back_total) })).collect();
        let operators: Value = if all { Value::Array(ops.iter().map(|(k, a)| { let mut v = a.json(); v["key"] = json!(k); v }).collect()) } else { Value::Null };
        Ok(json!({ "ok": true, "contract": "analytics-v1", "from": from, "to": to,
            "scope": { "kind": if super::edge_mode() { "DEVICE_EDGE" } else { "DEVICE" }, "local": true, "terminalId": who.terminal, "outletId": who.outlet, "restrictedToOwn": !all, "pendingSync": pending, "attention": attention, "lastSyncAt": last_sync,
                "partial": capped || pending > 0, "capped": capped, "note": "Informacion de esta caja solamente; no es la visión consolidada de la empresa." },
            "current": total.json(), "series": series, "payments": payments, "topProducts": top, "operators": operators,
            "quantities": qty.iter().map(|(u, (s, r))| json!({ "unit": u, "sold": format_milli(*s), "returned": format_milli(*r), "net": format_milli(s - r) })).collect::<Vec<_>>(),
            "cost": { "status": "UNAVAILABLE", "reason": "Los costos no se envian a las cajas; la utilidad y el margen se consultan en la analitica central." },
            "sessions": sessions, "inventory": inventory }))
    }
}
