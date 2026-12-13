//! F05-C0 ADR-01: exact quantities. Same algorithm as packages/local-identity/src/quantity.js, proven by
//! vectors/quantity-vectors.json. A quantity is a decimal string with up to three decimals; decisions use i64 thousandths.
pub const MAX_MILLI: i64 = 999_999_999_999;

/// Thousandths of a canonical decimal string. Rejects signs, exponents, spaces, empty parts, more than 3 decimals, zero and overflow.
pub fn parse_milli(text: &str) -> Option<i64> {
    let (whole, frac) = match text.split_once('.') { Some((w, f)) => (w, f), None => (text, "") };
    let digits = |s: &str| s.bytes().all(|b| b.is_ascii_digit());
    if whole.is_empty() || whole.len() > 9 || !digits(whole) || !digits(frac) || frac.len() > 3 || (text.contains('.') && frac.is_empty()) { return None; }
    let milli = whole.parse::<i64>().ok()? * 1000 + format!("{frac:0<3}").parse::<i64>().ok()?;
    (milli > 0 && milli <= MAX_MILLI).then_some(milli)
}

pub fn format_milli(milli: i64) -> String { format!("{}.{:03}", milli / 1000, milli % 1000) }

pub struct Rule<'a> { pub unit: &'a str, pub min: &'a str, pub step: &'a str, pub track_stock: bool }

/// Thousandths when `text` is a legal sale quantity for the rule, else the stable reason code.
pub fn validate_sale(rule: &Rule, text: &str) -> Result<i64, &'static str> {
    let milli = parse_milli(text).ok_or("INVALID_QUANTITY")?;
    if !matches!(rule.unit, "PIECE" | "KG" | "L" | "M") { return Err("UNKNOWN_UNIT"); }
    if rule.unit == "PIECE" && !rule.track_stock { return Ok(milli); }
    if rule.unit == "PIECE" && milli % 1000 != 0 { return Err("FRACTION_NOT_ALLOWED"); }
    if milli < parse_milli(rule.min).unwrap_or(1000) { return Err("BELOW_MINIMUM"); }
    if milli % parse_milli(rule.step).unwrap_or(1000) != 0 { return Err("NOT_MULTIPLE_OF_STEP"); }
    Ok(milli)
}
