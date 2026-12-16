//! F05-C Commerce Pro: price rule engine. Same algorithm as packages/local-identity/src/pricing.js; both run
//! packages/local-identity/src/vectors/pricing-vectors.json. Integer minor units only, no floats.
//! `at` must come from the authoritative clock (the register passes its clock-checked time), never a raw device clock.
use crate::money::{div_round, fmt, parse_scaled};
use serde_json::{json, Value};

fn s<'a>(v: &'a Value, k: &str) -> Option<&'a str> { v.get(k).and_then(Value::as_str) }
fn in_list(list: Option<&Value>, v: Option<&str>) -> bool {
    match list.and_then(Value::as_array) { None => true, Some(a) if a.is_empty() => true, Some(a) => v.is_some_and(|x| a.iter().any(|e| e.as_str() == Some(x))) }
}
fn eligible(r: &Value, ctx: &Value) -> bool {
    if !matches!(s(r, "kind"), Some("PRICE" | "PERCENT" | "AMOUNT" | "BUY_PAY" | "BUNDLE")) { return false; }
    if r.get("active").and_then(Value::as_bool) == Some(false) { return false; }
    let at = s(ctx, "at").unwrap_or("");
    if s(r, "validFrom").is_some_and(|f| at < f) { return false; }
    if s(r, "validTo").is_some_and(|t| at >= t) { return false; }
    if !in_list(r.get("outletIds"), s(ctx, "outletId")) || !in_list(r.get("customerGroups"), s(ctx, "customerGroup")) { return false; }
    !(ctx.get("offline").and_then(Value::as_bool) == Some(true) && r.get("limited").and_then(Value::as_bool) == Some(true))
}
fn matches(r: &Value, l: &Value) -> bool {
    let empty = json!({}); let t = r.get("target").unwrap_or(&empty);
    in_list(t.get("productIds"), s(l, "productId")) && in_list(t.get("categoryIds"), s(l, "categoryId")) && in_list(t.get("brands"), s(l, "brand"))
}
fn scaled(v: &Value, k: &str, d: &str, scale: usize, code: &str) -> Result<i128, String> { parse_scaled(s(v, k).unwrap_or(d), scale, code) }
fn int(v: &Value, k: &str) -> i128 { v.get(k).and_then(Value::as_i64).unwrap_or(0) as i128 }

/// Largest-remainder split of `total` by `weights`; ties go to the lower index.
pub fn allocate(total: i128, weights: &[i128]) -> Vec<i128> {
    let w: i128 = weights.iter().sum();
    if w == 0 || total == 0 { return vec![0; weights.len()]; }
    let mut out: Vec<i128> = weights.iter().map(|x| total * x / w).collect();
    let rem: Vec<i128> = weights.iter().map(|x| total * x % w).collect();
    let mut left = total - out.iter().sum::<i128>();
    let mut order: Vec<usize> = (0..weights.len()).collect();
    order.sort_by(|&i, &j| rem[j].cmp(&rem[i]).then(i.cmp(&j)));
    for i in order { if left == 0 { break; } out[i] += 1; left -= 1; }
    out
}

struct St { q: i128, unit: i128, disc: i128, applied: Vec<String> }

/// Returns `{ ruleSetVersion, lines: [...] }` shaped like the JS engine.
pub fn price_cart(rule_set: &Value, ctx: &Value, lines: &[Value]) -> Result<Value, String> {
    let mut rules: Vec<&Value> = rule_set.get("rules").and_then(Value::as_array).map(|a| a.iter().filter(|r| eligible(r, ctx)).collect()).unwrap_or_default();
    rules.sort_by(|a, b| int(a, "priority").cmp(&int(b, "priority")).then(s(a, "id").unwrap_or("").cmp(s(b, "id").unwrap_or(""))));
    let mut st: Vec<St> = Vec::new();
    for l in lines {
        let q = scaled(l, "quantity", "", 3, "INVALID_QUANTITY")?;
        if q == 0 { return Err("INVALID_QUANTITY".into()); }
        st.push(St { q, unit: scaled(l, "unitPrice", "", 2, "INVALID_AMOUNT")?, disc: 0, applied: vec![] });
    }
    for (i, l) in lines.iter().enumerate() {
        let mut best: Option<(&Value, i128)> = None;
        for r in rules.iter().filter(|r| s(r, "kind") == Some("PRICE") && matches(r, l)) {
            let min = scaled(r, "minQty", "0", 3, "INVALID_QUANTITY")?;
            if st[i].q < min { continue; }
            if best.is_none_or(|(_, m)| min > m) { best = Some((r, min)); }
        }
        if let Some((r, _)) = best { let price = scaled(r, "unitPrice", "", 2, "INVALID_AMOUNT")?; if price < st[i].unit { st[i].unit = price; st[i].applied.push(s(r, "id").unwrap_or("").into()); } }
    }
    let gross = |x: &St| div_round(x.unit * x.q, 1000);
    for (i, l) in lines.iter().enumerate() {
        let g = gross(&st[i]);
        let mut best: Option<(&Value, i128)> = None;
        for r in rules.iter().filter(|r| matches!(s(r, "kind"), Some("PERCENT" | "AMOUNT" | "BUY_PAY")) && matches(r, l)) {
            if st[i].q < scaled(r, "minQty", "0", 3, "INVALID_QUANTITY")? { continue; }
            let mut d = match s(r, "kind") {
                Some("PERCENT") => div_round(g * scaled(r, "percent", "", 4, "INVALID_DISCOUNT")?, 1_000_000),
                Some("AMOUNT") => div_round(scaled(r, "amount", "", 2, "INVALID_AMOUNT")? * st[i].q, 1000),
                _ => { let (buy, pay) = (int(r, "buy"), int(r, "pay")); div_round(st[i].unit * (st[i].q / (buy * 1000)) * (buy - pay) * 1000, 1000) }
            };
            if d > g { d = g; }
            if d > 0 && best.is_none_or(|(_, bd)| d > bd) { best = Some((r, d)); }
        }
        if let Some((r, d)) = best { st[i].disc = d; st[i].applied.push(s(r, "id").unwrap_or("").into()); }
    }
    let mut used = std::collections::HashSet::new();
    for r in rules.iter().filter(|r| s(r, "kind") == Some("BUNDLE")) {
        let comps: Vec<(&str, i128)> = r.get("components").and_then(Value::as_array).map(|a| a.iter().map(|c| Ok((s(c, "productId").unwrap_or(""), scaled(c, "quantity", "", 3, "INVALID_QUANTITY")?)))
            .collect::<Result<Vec<_>, String>>()).transpose()?.unwrap_or_default();
        let members: Vec<Vec<usize>> = comps.iter().map(|(p, _)| (0..lines.len()).filter(|i| s(&lines[*i], "productId") == Some(p) && !used.contains(i)).collect()).collect();
        if members.is_empty() || members.iter().any(Vec::is_empty) { continue; }
        let mut count: Option<i128> = None;
        for (k, (_, need)) in comps.iter().enumerate() { let have: i128 = members[k].iter().map(|&i| st[i].q).sum(); let n = have / need; count = Some(count.map_or(n, |c| c.min(n))); }
        let count = count.unwrap_or(0);
        if count < 1 { continue; }
        let comp_gross: Vec<i128> = comps.iter().enumerate().map(|(k, (_, need))| div_round(st[members[k][0]].unit * need * count, 1000)).collect();
        let total = comp_gross.iter().sum::<i128>() - scaled(r, "bundlePrice", "", 2, "INVALID_AMOUNT")? * count;
        if total <= 0 { continue; }
        let per = allocate(total, &comp_gross);
        let id = s(r, "id").unwrap_or("").to_string();
        for k in 0..comps.len() {
            let share = allocate(per[k], &members[k].iter().map(|&i| st[i].q).collect::<Vec<_>>());
            for (j, &i) in members[k].iter().enumerate() {
                used.insert(i);
                let cap = gross(&st[i]);
                let d = share[j].min(cap);
                if d > st[i].disc {
                    st[i].disc = d;
                    let keep: Vec<String> = st[i].applied.iter().filter(|a| rules.iter().any(|x| s(x, "id") == Some(a.as_str()) && s(x, "kind") == Some("PRICE"))).cloned().collect();
                    st[i].applied = keep; st[i].applied.push(id.clone());
                }
            }
        }
    }
    let mut out = Vec::new();
    for (i, l) in lines.iter().enumerate() {
        let base = div_round(st[i].q * scaled(l, "factor", "1", 3, "INVALID_QUANTITY")?, 1000);
        let b = format!("{base:04}");
        out.push(json!({ "lineId": l.get("lineId"), "unitPrice": fmt(st[i].unit), "discountAmount": fmt(st[i].disc), "appliedRuleIds": st[i].applied,
            "baseQuantity": format!("{}.{}", &b[..b.len() - 3], &b[b.len() - 3..]) }));
    }
    Ok(json!({ "ruleSetVersion": rule_set.get("version").cloned().unwrap_or(json!(0)), "lines": out }))
}

/// Manual line discount stacked on the rule discount (rule first, then PERCENT of what is left or a fixed AMOUNT).
/// Mirrors `manualDiscount` in packages/local-identity/src/pricing.js; returns (rule, manual) in cents.
pub fn manual_discount(gross: i128, rule: i128, kind: Option<&str>, value: Option<&str>) -> Result<(i128, i128), String> {
    let rule = rule.min(gross);
    let manual = match (kind, value) {
        (Some("PERCENT"), Some(p)) => {
            let p = parse_scaled(p, 4, "INVALID_DISCOUNT")?;
            if p > 1_000_000 { return Err("INVALID_DISCOUNT".into()); }
            div_round((gross - rule) * p, 1_000_000)
        }
        (Some("AMOUNT"), Some(a)) => parse_scaled(a, 2, "INVALID_DISCOUNT")?,
        _ => 0,
    };
    if rule + manual > gross { return Err("DISCOUNT_EXCEEDS_LINE".into()); }
    Ok((rule, manual))
}
