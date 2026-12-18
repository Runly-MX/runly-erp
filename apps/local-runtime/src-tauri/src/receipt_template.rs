//! F05-B: receipt templates. Line-for-line port of packages/local-identity/src/receipt-template.js (validation and
//! block layout); parity is pinned by tests/receipt_template_vectors.json. A template is data from a closed block
//! catalog: it never carries code, markup, printer commands or values, and every amount comes from the snapshot.
use crate::receipt::{center, clean, from_cents, group_amount, model_close, model_refund, model_sale, nz, pair, rate_percent, right, to_cents, with_symbol, wrap, DocOpts, Line, Model, COLUMNS_58, MAX_COLUMNS, MIN_COLUMNS};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};

pub const TEMPLATE_SCHEMA: &str = "runly.receipt-template/v1";
pub const MAX_BLOCKS: usize = 60;
pub const MAX_TEXT: usize = 160;
pub const MAX_BYTES: usize = 16 * 1024;
const DOCS: [&str; 3] = ["SALE", "REFUND", "CASH_CLOSE"];
const CONDITIONS: [&str; 6] = ["ALWAYS", "HAS_DISCOUNT", "CASH_PAYMENT", "IS_COPY", "NOT_COPY", "HAS_LOGO"];

#[derive(Clone, Copy)]
enum Spec { Enum(&'static [&'static str], &'static str), Bool(bool), Int(i64, i64, i64), Text }
const ALIGN_C: Spec = Spec::Enum(&["L", "C", "R"], "C");
const SIZE: Spec = Spec::Enum(&["N", "T"], "N");
const ALL: &[&str] = &DOCS;
const COM: &[&str] = &["SALE", "REFUND"];
struct Def { docs: &'static [&'static str], required: &'static [&'static str], protected: bool, props: &'static [(&'static str, Spec)] }
const fn d(docs: &'static [&'static str], props: &'static [(&'static str, Spec)]) -> Def { Def { docs, required: &[], protected: false, props } }
const fn r(docs: &'static [&'static str], required: &'static [&'static str], props: &'static [(&'static str, Spec)]) -> Def { Def { docs, required, protected: true, props } }

fn def(t: &str) -> Option<Def> {
    Some(match t {
        "logo" => d(ALL, &[]),
        "businessName" => d(ALL, &[("align", ALIGN_C), ("size", SIZE), ("bold", Spec::Bool(true))]),
        "address" | "contact" | "taxId" | "branch" => d(ALL, &[("align", ALIGN_C)]),
        "docTitle" => r(ALL, ALL, &[("align", ALIGN_C), ("size", SIZE)]),
        "folio" => r(ALL, ALL, &[]),
        "refundReference" => r(COM, &["REFUND"], &[]),
        "dateTime" | "register" => d(ALL, &[]),
        "operator" | "subtotal" => d(COM, &[]),
        "items" => r(COM, COM, &[("showSku", Spec::Bool(false))]),
        "closeSummary" => r(&["CASH_CLOSE"], &["CASH_CLOSE"], &[]),
        "taxes" => r(COM, COM, &[("breakdown", Spec::Bool(false))]),
        "total" => r(COM, COM, &[("size", SIZE)]),
        "payments" => r(COM, COM, &[]),
        "separator" => d(ALL, &[("char", Spec::Enum(&["-", "=", ".", "*"], "-"))]),
        "spacer" => d(ALL, &[("lines", Spec::Int(1, 3, 1))]),
        "text" => d(ALL, &[("text", Spec::Text), ("align", ALIGN_C), ("size", SIZE), ("bold", Spec::Bool(false))]),
        "thanks" | "promo" | "policies" => d(COM, &[("align", ALIGN_C)]),
        "qr" => d(ALL, &[("content", Spec::Enum(&["FOLIO", "DOCUMENT_ID"], "FOLIO"))]),
        "barcode" => d(ALL, &[("content", Spec::Enum(&["FOLIO"], "FOLIO"))]),
        "notice" => r(ALL, ALL, &[]),
        _ => return None,
    })
}
const TYPES: [&str; 27] = ["logo", "businessName", "address", "contact", "taxId", "branch", "docTitle", "folio", "refundReference", "dateTime", "register", "operator", "items", "closeSummary",
    "subtotal", "taxes", "total", "payments", "separator", "spacer", "text", "thanks", "promo", "policies", "qr", "barcode", "notice"];

fn control(c: char) -> bool { let u = c as u32; u <= 0x1f || (0x7f..=0x9f).contains(&u) || (0x202a..=0x202e).contains(&u) || (0x2066..=0x2069).contains(&u) || u == 0xfeff }
/// JS FORGED: an amount with two decimals, a currency sign before a digit, or a protected label at the start.
fn forged(v: &str) -> bool {
    let c: Vec<char> = v.chars().collect();
    for i in 0..c.len() {
        if (c[i] == '.' || c[i] == ',') && i > 0 && c[..i].iter().rev().take_while(|x| x.is_ascii_digit() || **x == ',').any(|x| x.is_ascii_digit())
            && c.get(i + 1).is_some_and(char::is_ascii_digit) && c.get(i + 2).is_some_and(char::is_ascii_digit) && !c.get(i + 3).is_some_and(|x| x.is_alphanumeric() || *x == '_') { return true; }
        if ['$', '\u{20ac}', '\u{a3}'].contains(&c[i]) && c[i + 1..].iter().find(|x| !x.is_whitespace()).is_some_and(char::is_ascii_digit) { return true; }
    }
    let low = v.trim_start().to_lowercase();
    ["total", "subtotal", "folio", "cambio", "recibido", "impuesto", "iva", "copia", "venta", "devolucion", "devolución", "corte", "efectivo", "descuento", "pago"].iter()
        .any(|w| low.starts_with(w) && !low[w.len()..].chars().next().is_some_and(|x| x.is_alphanumeric() || x == '_'))
}

/// Same rules as validateTemplate (errors only). Ok(()) or the first error code.
pub fn validate(body: &Value) -> Result<(), String> {
    let o = body.as_object().ok_or("TEMPLATE_INVALID")?;
    if serde_json::to_string(body).map_or(usize::MAX, |s| s.len()) > MAX_BYTES { return Err("TEMPLATE_TOO_LARGE".into()); }
    if o.keys().any(|k| !["schema", "documentType", "paper", "blocks"].contains(&k.as_str())) { return Err("UNKNOWN_FIELD".into()); }
    if body["schema"] != TEMPLATE_SCHEMA { return Err("SCHEMA_VERSION".into()); }
    if body["documentType"].as_str().is_some_and(|x| ["QUOTE", "LAYAWAY", "KITCHEN", "LABEL", "ADMIN"].contains(&x)) { return Err("DOC_TYPE_NOT_AVAILABLE".into()); }
    let doc = body["documentType"].as_str().filter(|x| DOCS.contains(x)).ok_or("DOC_TYPE_INVALID")?;
    if !matches!(body["paper"].as_i64(), Some(58 | 80)) { return Err("PAPER_INVALID".into()); }
    let blocks = body["blocks"].as_array().ok_or("BLOCKS_INVALID")?;
    if blocks.len() > MAX_BLOCKS { return Err("TOO_MANY_BLOCKS".into()); }
    let (mut ids, mut seen) = (HashSet::new(), HashMap::<&str, usize>::new());
    for b in blocks {
        let bo = b.as_object().ok_or("BLOCK_INVALID")?;
        if bo.keys().any(|k| !["id", "type", "props", "when"].contains(&k.as_str())) { return Err("UNKNOWN_FIELD".into()); }
        let id = b["id"].as_str().filter(|x| (1..=40).contains(&x.len()) && x.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')).ok_or("BLOCK_ID")?;
        if !ids.insert(id) { return Err("BLOCK_ID".into()); }
        let ty = b["type"].as_str().ok_or("UNKNOWN_BLOCK")?;
        let df = def(ty).ok_or("UNKNOWN_BLOCK")?;
        if !df.docs.contains(&doc) { return Err("BLOCK_NOT_FOR_DOC".into()); }
        *seen.entry(ty).or_default() += 1;
        if let Some(w) = bo.get("when") { let w = w.as_str().filter(|x| CONDITIONS.contains(x)).ok_or("CONDITION_INVALID")?; if df.protected && w != "ALWAYS" { return Err("PROTECTED_CONDITION".into()); } }
        let props = match bo.get("props") { None => None, Some(p) => Some(p.as_object().ok_or("PROPS_INVALID")?) };
        for (k, v) in props.into_iter().flatten() {
            let spec = df.props.iter().find(|(n, _)| n == k).map(|x| x.1).ok_or("UNKNOWN_PROP")?;
            let ok = match spec {
                Spec::Enum(vals, _) => v.as_str().is_some_and(|x| vals.contains(&x)),
                Spec::Bool(_) => v.is_boolean(),
                Spec::Int(lo, hi, _) => v.as_i64().is_some_and(|x| (lo..=hi).contains(&x)) && v.is_i64(),
                Spec::Text => {
                    let t = v.as_str().filter(|x| !x.trim().is_empty()).ok_or("TEXT_INVALID")?;
                    if t.chars().count() > MAX_TEXT { return Err("TEXT_TOO_LONG".into()); }
                    if t.chars().any(control) { return Err("TEXT_CONTROL".into()); }
                    if forged(t) { return Err("TEXT_FORGES_VALUE".into()); }
                    true
                }
            };
            if !ok { return Err("PROP_INVALID".into()); }
        }
        if ty == "text" && props.and_then(|p| p.get("text")).is_none() { return Err("TEXT_INVALID".into()); }
    }
    for ty in TYPES {
        let (df, n) = (def(ty).unwrap(), seen.get(ty).copied().unwrap_or(0));
        if df.required.contains(&doc) && n != 1 { return Err(if n > 0 { "PROTECTED_REPEATED" } else { "REQUIRED_MISSING" }.into()); }
        if df.protected && n > 1 { return Err("PROTECTED_REPEATED".into()); }
    }
    Ok(())
}

fn prop(b: &Value, k: &str) -> Value {
    if let Some(v) = b["props"].get(k) { return v.clone(); }
    match def(b["type"].as_str().unwrap_or("")).and_then(|d| d.props.iter().find(|(n, _)| *n == k).map(|x| x.1)) {
        Some(Spec::Enum(_, dv)) => Value::from(dv), Some(Spec::Bool(dv)) => Value::from(dv), Some(Spec::Int(_, _, dv)) => Value::from(dv), _ => Value::Null,
    }
}
fn holds(when: &Value, m: &Model) -> bool {
    match when.as_str().unwrap_or("ALWAYS") {
        "HAS_DISCOUNT" => m.items.iter().any(|l| to_cents(&l.discount).is_some_and(|d| d != 0)),
        "CASH_PAYMENT" => m.payments.iter().any(|p| p.tendered.is_some()),
        "IS_COPY" => m.copy,
        "NOT_COPY" => !m.copy,
        "HAS_LOGO" => nz(&m.header.logo).is_some(),
        _ => true,
    }
}

/// Template body (validated) + model -> lines, exactly as layoutTemplate in JS.
pub(crate) fn layout_blocks(m: &Model, body: &Value, columns: usize) -> Vec<Line> {
    let w = if columns == 0 { COLUMNS_58 } else { columns }.clamp(MIN_COLUMNS, MAX_COLUMNS);
    let (h, cur) = (&m.header, nz(&m.currency));
    let mut out: Vec<Line> = Vec::new();
    let push = |out: &mut Vec<Line>, lines: Vec<String>, b: u8| out.extend(lines.into_iter().map(|t| Line::Text { t, b }));
    let aligned = |v: Option<&str>, a: &str| wrap(v.unwrap_or(""), w).into_iter().map(|x| match a { "L" => x, "R" => right(&x, w), _ => center(&x, w) }).collect::<Vec<_>>();
    let flags = |bold: bool, size: &Value| (bold as u8) | if size == "T" { 2 } else { 0 };
    for blk in body["blocks"].as_array().into_iter().flatten() {
        if !holds(&blk["when"], m) { continue; }
        let a = prop(blk, "align");
        let a = a.as_str().unwrap_or("C");
        match blk["type"].as_str().unwrap_or("") {
            "logo" => if let Some(l) = nz(&h.logo) { out.push(Line::Logo { logo: l.to_string() }); },
            "businessName" => push(&mut out, aligned(h.business.as_deref(), a), flags(prop(blk, "bold") == true, &prop(blk, "size"))),
            "address" => push(&mut out, aligned(h.address.as_deref(), a), 0),
            "contact" => push(&mut out, aligned(h.phone.as_deref(), a), 0),
            "taxId" => push(&mut out, aligned(nz(&h.tax_id).map(|x| format!("RFC {x}")).as_deref(), a), 0),
            "branch" => push(&mut out, aligned(h.outlet.as_deref(), a), 0),
            "docTitle" => {
                push(&mut out, aligned(Some(m.title), a), flags(true, &prop(blk, "size")));
                if m.copy { push(&mut out, vec![center("*** COPIA ***", w)], 1); }
                if m.copy { if let Some(n) = nz(&m.copy_note) { push(&mut out, wrap(n, w).iter().map(|x| center(x, w)).collect(), 0); } }
            }
            "folio" => push(&mut out, pair("Folio", &m.folio, w), 1),
            "refundReference" => for (l, v) in &m.refs { push(&mut out, pair(l, v, w), 0); },
            "dateTime" => if let Some(t) = nz(&m.local_time) { push(&mut out, pair("Fecha", t, w), 0); },
            "register" => if let Some(t) = nz(&h.terminal) { push(&mut out, pair("Caja", t, w), 0); },
            "operator" => { if let Some(c) = nz(&h.cashier) { push(&mut out, pair("Cajero", c, w), 0); } if let Some(c) = nz(&h.customer) { push(&mut out, pair("Cliente", c, w), 0); } },
            "items" => for l in &m.items {
                let variant = nz(&l.variant).map(|v| format!(" ({})", clean(v))).unwrap_or_default();
                push(&mut out, wrap(&format!("{}{variant}", clean(&l.name)), w), 0);
                push(&mut out, pair(&format!("  {}{} x {}", clean(&l.quantity), crate::receipt::unit_suffix(&l.unit), group_amount(&l.unit_price)), &group_amount(&l.total), w), 0);
                if prop(blk, "showSku") == true { if let Some(sku) = nz(&l.sku) { push(&mut out, wrap(&format!("SKU {}", clean(sku)), w - 2).iter().map(|x| format!("  {x}")).collect(), 0); } }
                if to_cents(&l.discount).is_some_and(|d| d != 0) { push(&mut out, pair("  Descuento", &format!("-{}", group_amount(&l.discount)), w), 0); }
            },
            "closeSummary" => for (l, v) in &m.rows { push(&mut out, pair(l, v, w), 0); },
            "subtotal" => push(&mut out, pair("Subtotal", &group_amount(&m.net_base), w), 0),
            "taxes" => {
                let mut by_rate: BTreeMap<String, i128> = BTreeMap::new();
                for l in &m.items { if let Some(c) = to_cents(&l.tax).filter(|c| *c != 0) { *by_rate.entry(rate_percent(&l.tax_rate)).or_default() += c; } }
                if prop(blk, "breakdown") == true && !by_rate.is_empty() { for (rate, c) in &by_rate { push(&mut out, pair(&format!("Impuesto {rate}%"), &group_amount(&from_cents(*c)), w), 0); } }
                else { push(&mut out, pair("Impuestos", &group_amount(&m.tax), w), 0); }
            }
            "total" => {
                let label = cur.map(|c| format!("TOTAL {c}")).unwrap_or_else(|| "TOTAL".into());
                push(&mut out, pair(&label, &with_symbol(&m.total, cur), w), flags(true, &prop(blk, "size")));
            }
            "payments" => for p in &m.payments {
                push(&mut out, pair(p.label.as_deref().unwrap_or("Pago"), &with_symbol(&p.amount, cur), w), 0);
                if let Some(t) = &p.tendered { push(&mut out, pair("Recibido", &with_symbol(t, cur), w), 0); }
                if let Some(c) = &p.change { push(&mut out, pair("Cambio", &with_symbol(c, cur), w), 0); }
            },
            "separator" => push(&mut out, vec![prop(blk, "char").as_str().unwrap_or("-").repeat(w)], 0),
            "spacer" => push(&mut out, vec![String::new(); prop(blk, "lines").as_u64().unwrap_or(1).clamp(1, 3) as usize], 0),
            "text" => push(&mut out, aligned(prop(blk, "text").as_str(), a), flags(prop(blk, "bold") == true, &prop(blk, "size"))),
            "thanks" => push(&mut out, aligned(m.texts[0].as_deref(), a), 0),
            "promo" => push(&mut out, aligned(m.texts[1].as_deref(), a), 0),
            "policies" => push(&mut out, aligned(m.texts[2].as_deref(), a), 0),
            ty @ ("qr" | "barcode") => {
                let value = clean(if prop(blk, "content") == "DOCUMENT_ID" { m.document_id.as_deref().unwrap_or("") } else { &m.folio });
                let ascii = (1..=40).contains(&value.chars().count()) && value.bytes().all(|b| (0x20..0x7f).contains(&b));
                if !value.is_empty() && (ty == "qr" || ascii) {
                    let kind = if ty == "qr" { "QR" } else { "CODE128" };
                    for t in wrap(&value, w).iter().map(|x| center(x, w)) { out.push(Line::Code { code: value.clone(), kind: kind.into(), t, b: 0 }); }
                }
            }
            "notice" => {
                if let Some(n) = nz(&m.notice) { push(&mut out, wrap(n, w).iter().map(|x| center(x, w)).collect(), 0); }
                if let Some(d) = nz(&m.document_id) { push(&mut out, wrap(&format!("Id {d}"), w).iter().map(|x| center(x, w)).collect(), 0); }
            }
            _ => {}
        }
    }
    out
}

/// A document laid out with its template, or with layout v1 when there is none. `tpl` must be the body the document
/// names; a body that does not validate or does not match the document type is never used (v1 instead, reported).
pub fn layout_doc(kind: &str, snapshot: &Value, o: &DocOpts, columns: usize, tpl: Option<&Value>) -> (Vec<Line>, Option<String>) {
    let m = match kind { "REFUND" => model_refund(snapshot, o), "CASH_CLOSE" => model_close(snapshot, o), _ => model_sale(snapshot, o) };
    let doc = match kind { "REFUND" => "REFUND", "CASH_CLOSE" => "CASH_CLOSE", _ => "SALE" };
    match tpl {
        Some(t) if t["documentType"] != doc => (crate::receipt::layout_model(&m, columns), Some("TEMPLATE_DOC_MISMATCH".into())),
        Some(t) => match validate(t) { Ok(()) => (layout_blocks(&m, t, columns), None), Err(e) => (crate::receipt::layout_model(&m, columns), Some(e)) },
        None => (crate::receipt::layout_model(&m, columns), None),
    }
}
