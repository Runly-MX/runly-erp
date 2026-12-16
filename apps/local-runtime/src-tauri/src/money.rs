//! Exact commercial arithmetic (F02-A). Same integer algorithm as packages/local-identity/src/money.js, proven by
//! the shared vectors. No floats anywhere: amounts are cents in i128 and every input is a decimal string.
const MAX_MINOR: i128 = 100_000_000_000_000; // 10^14, far below i64

pub(crate) fn parse_scaled(text: &str, scale: usize, code: &str) -> Result<i128, String> {
    let err = || code.to_string();
    let (whole, frac) = match text.split_once('.') { Some((w, f)) => (w, f), None => (text, "") };
    let ok = |s: &str| s.bytes().all(|b| b.is_ascii_digit());
    if whole.is_empty() || whole.len() > 12 || !ok(whole) || !ok(frac) || frac.len() > 6 || (text.contains('.') && frac.is_empty()) { return Err(err()); }
    let mut f = frac.to_string();
    while f.len() < scale + 1 { f.push('0'); }
    let base: i128 = format!("{whole}{}", &f[..scale]).parse().map_err(|_| err())?;
    let v = if f.as_bytes()[scale] >= b'5' { base + 1 } else { base };
    if v > MAX_MINOR { return Err("AMOUNT_OVERFLOW".into()); }
    Ok(v)
}
pub(crate) fn div_round(n: i128, d: i128) -> i128 { (2 * n + d) / (2 * d) }
pub(crate) fn fmt(v: i128) -> String { let s = format!("{v:03}"); format!("{}.{}", &s[..s.len() - 2], &s[s.len() - 2..]) }

pub struct Line<'a> { pub quantity: &'a str, pub unit_price: &'a str, pub tax_rate: &'a str, pub tax_included: bool, pub discount: &'a str }
pub struct Totals { pub net_base: String, pub tax_amount: String, pub total_amount: String }

pub fn line_totals(l: &Line) -> Result<Totals, String> {
    let qty = parse_scaled(l.quantity, 3, "INVALID_QUANTITY")?;
    let unit = parse_scaled(l.unit_price, 2, "INVALID_AMOUNT")?;
    let rate = parse_scaled(l.tax_rate, 4, "INVALID_TAX_RATE")?;
    let discount = parse_scaled(l.discount, 2, "INVALID_DISCOUNT")?;
    if qty == 0 { return Err("INVALID_QUANTITY".into()); }
    let gross = div_round(unit * qty, 1000) - discount;
    if gross < 0 { return Err("DISCOUNT_EXCEEDS_LINE".into()); }
    let base = if l.tax_included { div_round(gross * 1_000_000, 1_000_000 + rate) } else { gross };
    let tax = if l.tax_included { gross - base } else { div_round(base * rate, 1_000_000) };
    if base + tax > MAX_MINOR { return Err("AMOUNT_OVERFLOW".into()); }
    Ok(Totals { net_base: fmt(base), tax_amount: fmt(tax), total_amount: fmt(base + tax) })
}

/// Gross of a line before discount and tax (unit * qty, 2 decimals half up), as the string `percent_discount` takes.
pub fn line_gross(quantity: &str, unit_price: &str) -> Result<String, String> {
    let qty = parse_scaled(quantity, 3, "INVALID_QUANTITY")?;
    let unit = parse_scaled(unit_price, 2, "INVALID_AMOUNT")?;
    Ok(fmt(div_round(unit * qty, 1000)))
}
/// Percentage discount on a 2-decimal gross, half up (percent has up to 4 decimals, at most 100).
pub fn percent_discount(gross: &str, percent: &str) -> Result<String, String> {
    let g = parse_scaled(gross, 2, "INVALID_AMOUNT")?;
    let p = parse_scaled(percent, 4, "INVALID_DISCOUNT")?;
    if p > 1_000_000 { return Err("INVALID_DISCOUNT".into()); }
    Ok(fmt(div_round(g * p, 1_000_000)))
}
/// Percent as a scaled integer (x10^4), for policy limits.
pub fn percent_scaled(percent: &str) -> Result<i128, String> { parse_scaled(percent, 4, "INVALID_DISCOUNT") }
/// Cents of a 2-decimal string.
pub fn cents(s: &str) -> Result<i128, String> { parse_scaled(s, 2, "INVALID_AMOUNT") }
/// Signed 2-decimal text of minor units (differences can be negative).
pub fn fmt_minor(v: i128) -> String { if v < 0 { format!("-{}", fmt(-v)) } else { fmt(v) } }
/// Cash typed by a person: digits with at most 2 decimals, never rounded ("10.005" is refused, not read as 10.01).
pub fn cash_cents(s: &str) -> Result<i128, String> {
    if s.split_once('.').is_some_and(|(_, f)| f.len() > 2) { return Err("INVALID_AMOUNT".into()); }
    cents(s)
}
/// F02-E2: refund of `qty` units of a sold line (`quantity`, `total`, `tax` from its snapshot) after `returned` units
/// were already refunded. Cumulative allocation, same as packages/local-identity/src/money.js `refundLineAmounts`:
/// partial refunds add up to exactly the line total and tax at the last unit and never exceed them before.
/// Returns (amount, tax) in cents.
pub fn refund_line(quantity: &str, total: &str, tax: &str, returned: &str, qty: &str) -> Result<(i128, i128), String> {
    let (q_all, prev, q) = (parse_scaled(quantity, 3, "INVALID_QUANTITY")?, parse_scaled(returned, 3, "INVALID_QUANTITY")?, parse_scaled(qty, 3, "INVALID_QUANTITY")?);
    if q_all == 0 || q == 0 { return Err("INVALID_QUANTITY".into()); }
    if prev + q > q_all { return Err("REFUND_EXCEEDS_QUANTITY".into()); }
    let (t, x) = (parse_scaled(total, 2, "INVALID_AMOUNT")?, parse_scaled(tax, 2, "INVALID_AMOUNT")?);
    if x > t { return Err("INVALID_AMOUNT".into()); }
    let at = |v: i128, c: i128| div_round(v * c, q_all);
    let (amount, tx) = (at(t, prev + q) - at(t, prev), at(x, prev + q) - at(x, prev));
    if tx > amount { return Err("REFUND_ROUNDING".into()); }
    Ok((amount, tx))
}
