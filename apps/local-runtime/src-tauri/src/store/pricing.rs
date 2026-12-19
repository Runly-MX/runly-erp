//! F05-C: price rules on the register. The rule set is installed from the instance (version only moves forward) and
//! evaluated by the same engine the instance runs (crate::pricing). Rule effects live in the cart line as `ruleDiscount`
//! (list price minus rule price, plus the promotion), so `unitPrice` stays the catalog price that the instance verifies.
use super::{db_err, Store};
use crate::money::{cents, fmt_minor, line_gross};
use crate::pricing::price_cart;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

/// `YYYY-MM-DDTHH:MM:SSZ` of a unix-ms instant (same text the engine compares).
pub fn iso_z(ms: i64) -> String {
    let t = crate::localtime::utc_text(ms);
    format!("{}T{}:{:02}Z", &t[..10], &t[11..], ms.div_euclid(1000).rem_euclid(60))
}

impl Store {
    /// Installs a rule set unless it is older than the one held. Returns whether it replaced the stored one.
    pub fn price_rules_install(&mut self, company: &str, version: i64, rules: &Value, now: i64) -> Result<Value, String> {
        if !rules.is_array() { return Err("PRICE_RULES_INVALID".into()); }
        let held: Option<i64> = self.conn.query_row("SELECT version FROM price_rule_set WHERE company_id=?1", [company], |r| r.get(0)).optional().map_err(db_err)?;
        if held.is_some_and(|h| h > version) { return Ok(json!({ "installed": false, "version": held })); }
        self.conn.execute("INSERT INTO price_rule_set(company_id,version,rules,installed_at) VALUES(?1,?2,?3,?4) ON CONFLICT(company_id) DO UPDATE SET version=excluded.version, rules=excluded.rules, installed_at=excluded.installed_at",
            params![company, version, rules.to_string(), now]).map_err(db_err)?;
        Ok(json!({ "installed": true, "version": version }))
    }

    /// rc.4: promotion badges for the catalogue tiles (rules in force now for the outlet).
    pub fn promo_badges(&self, company: &str, outlet: &str, now: i64) -> Result<Value, String> {
        let has: bool = self.conn.query_row("SELECT 1 FROM sqlite_master WHERE type='table' AND name='price_rule_set'", [], |_| Ok(true)).optional().map_err(db_err)?.is_some();
        let set: Option<String> = if !has { None } else { self.conn.query_row("SELECT rules FROM price_rule_set WHERE company_id=?1", [company], |r| r.get(0)).optional().map_err(db_err)? };
        let Some(rules) = set else { return Ok(json!([])) };
        let rules: Value = serde_json::from_str(&rules).map_err(|e| e.to_string())?;
        Ok(crate::pricing::promo_badges(&json!({ "rules": rules }), &json!({ "at": iso_z(now), "outletId": outlet, "offline": true })))
    }

    /// Re-evaluates every cart line against the installed rule set at `now`. No rule set (or no rule) leaves lines without rule effects.
    pub(crate) fn reprice(conn: &Connection, company: &str, outlet: &str, body: &mut Value, now: i64) -> Result<(), String> {
        // A store still on an older schema (migration < 20) simply has no rules.
        let has: bool = conn.query_row("SELECT 1 FROM sqlite_master WHERE type='table' AND name='price_rule_set'", [], |_| Ok(true)).optional().map_err(db_err)?.is_some();
        let set: Option<(i64, String)> = if !has { None } else { conn.query_row("SELECT version, rules FROM price_rule_set WHERE company_id=?1", [company], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(db_err)? };
        let group = body["customer"]["priceGroup"].as_str().map(str::to_string); // AirFlow D2: the named customer's price group
        let lines = body["lines"].as_array_mut().ok_or("CART_CORRUPT")?;
        // AirFlow closure D: a line pinned by a central quote keeps the quoted price and discount; the rules never touch it.
        for l in lines.iter_mut().filter(|l| l["quote"].is_object()) {
            l["ruleDiscount"] = l["quote"]["discountAmount"].clone();
            l["pricing"] = json!({ "pinned": "quote", "quoteId": l["quote"]["quoteId"] });
        }
        let Some((version, rules)) = set else { for l in lines.iter_mut().filter(|l| l["quote"].is_null()) { l["ruleDiscount"] = json!("0.00"); l["pricing"] = Value::Null; } return Ok(()); };
        let rules: Value = serde_json::from_str(&rules).map_err(|e| e.to_string())?;
        let mut input = Vec::new();
        for l in lines.iter().filter(|l| l["quote"].is_null()) {
            let cat: Option<String> = conn.query_row("SELECT category_id FROM catalog_item WHERE company_id=?1 AND id=?2", params![company, l["itemId"].as_str().unwrap_or("")], |r| r.get(0)).optional().map_err(db_err)?.flatten();
            input.push(json!({ "lineId": l["lineId"], "productId": l["productId"], "categoryId": cat, "quantity": crate::store::cart::qty_text(crate::store::cart::line_milli(l)?), "unitPrice": l["unitPrice"] }));
        }
        let mut ctx = json!({ "at": iso_z(now), "outletId": outlet, "offline": true });
        if let Some(g) = group { ctx["customerGroup"] = json!(g); }
        let out = price_cart(&json!({ "version": version, "rules": rules }), &ctx, &input)?;
        for (l, o) in lines.iter_mut().filter(|l| l["quote"].is_null()).zip(out["lines"].as_array().ok_or("PRICING_FAILED")?) {
            let (qty, list) = (crate::store::cart::qty_text(crate::store::cart::line_milli(l)?), l["unitPrice"].as_str().ok_or("CART_CORRUPT")?.to_string());
            let tier = cents(&line_gross(&qty, &list)?)? - cents(&line_gross(&qty, o["unitPrice"].as_str().unwrap_or(&list))?)?;
            let rule = fmt_minor(tier + cents(o["discountAmount"].as_str().unwrap_or("0"))?);
            l["ruleDiscount"] = json!(rule);
            l["pricing"] = if o["appliedRuleIds"].as_array().is_some_and(|a| !a.is_empty()) { json!({ "ruleSetVersion": version, "appliedRuleIds": o["appliedRuleIds"], "ruleUnitPrice": o["unitPrice"], "at": ctx["at"] }) } else { Value::Null };
        }
        Ok(())
    }
}
