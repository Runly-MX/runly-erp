//! Receipt layout v1 (F02-D): line-for-line port of packages/local-identity/src/receipt-layout.js.
//! Both produce the same fixed-width lines for the same snapshot; parity is pinned by tests/receipt_vectors.json
//! (regenerate with `node apps/local-runtime/scripts/make-receipt-vectors.mjs`). Amounts are never recomputed: only
//! digit grouping and the per-rate tax sum in integer cents. Width counts Unicode code points.
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;

pub const RECEIPT_LAYOUT_VERSION: u32 = 1;
pub const MIN_COLUMNS: usize = 24;
pub const MAX_COLUMNS: usize = 64;
pub const COLUMNS_58: usize = 32;
pub const COLUMNS_80: usize = 48;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(untagged)]
pub enum Line {
    Logo { logo: String },
    /// b is a bit set: 1 bold, 2 double height (F05-B templates).
    Text { t: String, b: u8 },
    /// F05-B: a QR / Code 128 of `code`; `t` is its printed text form (every renderer prints it, ESC/POS adds the code).
    Code { code: String, kind: String, t: String, b: u8 },
}

impl Line {
    pub fn text(&self) -> Option<(&str, bool)> {
        match self { Line::Text { t, b } | Line::Code { t, b, .. } => Some((t.as_str(), *b & 1 == 1)), Line::Logo { .. } => None }
    }
}

#[derive(Debug, Clone, Default)]
pub struct DocOpts {
    pub copy: bool,
    pub copy_note: Option<String>,
    pub local_time: Option<String>,
    pub sync_label: Option<String>,
}

/// JS `String(v ?? '')`.
pub(crate) fn s(v: &Value) -> String {
    match v { Value::Null => String::new(), Value::String(x) => x.clone(), other => other.to_string() }
}
/// JS `v ?? null` for a value printed later.
pub(crate) fn opt(v: &Value) -> Option<String> { if v.is_null() { None } else { Some(s(v)) } }
fn truthy(v: &Value) -> bool {
    match v { Value::Null => false, Value::Bool(b) => *b, Value::String(x) => !x.is_empty(), Value::Number(n) => n.as_f64() != Some(0.0), _ => true }
}
pub(crate) fn nz(v: &Option<String>) -> Option<&str> { v.as_deref().filter(|x| !x.is_empty()) }
fn len(x: &str) -> usize { x.chars().count() }

fn bad(c: char) -> bool {
    let u = c as u32;
    u <= 0x1f || (0x7f..=0x9f).contains(&u) || (0x202a..=0x202e).contains(&u) || (0x2066..=0x2069).contains(&u) || u == 0xfeff
}
/// Control, C1, bidi-override and BOM characters become spaces; runs of spaces collapse; then trim.
/// F05-C0: the unit a measured quantity is shown with ("0.85 kg x 89.90"); a piece shows no unit, as before.
pub(crate) fn unit_suffix(unit: &str) -> &'static str { match unit { "KG" => " kg", "L" => " L", "M" => " m", _ => "" } }

pub fn clean(v: &str) -> String {
    let mut out = String::with_capacity(v.len());
    for c in v.chars().map(|c| if bad(c) { ' ' } else { c }) {
        if c == ' ' && out.ends_with(' ') { continue; }
        out.push(c);
    }
    out.trim().to_string()
}
fn chunks(word: &str, w: usize) -> Vec<String> {
    let c: Vec<char> = word.chars().collect();
    c.chunks(w).map(|x| x.iter().collect()).collect()
}
pub fn wrap(v: &str, w: usize) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    for word in clean(v).split(' ').filter(|x| !x.is_empty()) {
        let pieces = if len(word) > w { chunks(word, w) } else { vec![word.to_string()] };
        for piece in pieces {
            if cur.is_empty() { cur = piece; }
            else if len(&cur) + 1 + len(&piece) <= w { cur.push(' '); cur.push_str(&piece); }
            else { out.push(std::mem::replace(&mut cur, piece)); }
        }
    }
    if !cur.is_empty() { out.push(cur); }
    out
}
pub(crate) fn right(x: &str, w: usize) -> String { format!("{}{x}", " ".repeat(w.saturating_sub(len(x)))) }
pub fn center(x: &str, w: usize) -> String { format!("{}{x}", " ".repeat(w.saturating_sub(len(x)) / 2)) }
pub(crate) fn pair(label: &str, value: &str, w: usize) -> Vec<String> {
    let v = clean(value);
    if len(label) + 1 + len(&v) <= w { return vec![format!("{label}{}{v}", " ".repeat(w - len(label) - len(&v)))]; }
    let mut out = wrap(label, w);
    out.extend(wrap(&v, w).iter().map(|x| right(x, w)));
    out
}

/// `^(-?)(\d+)\.(\d{2})$` with ASCII digits.
fn money(v: &str) -> Option<(bool, &str, &str)> {
    let (neg, rest) = match v.strip_prefix('-') { Some(r) => (true, r), None => (false, v) };
    let (i, f) = rest.split_once('.')?;
    let digits = |x: &str| !x.is_empty() && x.bytes().all(|b| b.is_ascii_digit());
    (digits(i) && f.len() == 2 && digits(f)).then_some((neg, i, f))
}
/// "1234567.89" -> "1,234,567.89"; anything else is printed as received (cleaned).
pub fn group_amount(v: &str) -> String {
    let Some((neg, i, f)) = money(v) else { return clean(v) };
    let mut g = String::new();
    for (k, c) in i.chars().enumerate() {
        if k > 0 && (i.len() - k) % 3 == 0 { g.push(','); }
        g.push(c);
    }
    format!("{}{g}.{f}", if neg { "-" } else { "" })
}
pub(crate) fn with_symbol(v: &str, currency: Option<&str>) -> String {
    match currency {
        Some("MXN") => format!("${}", group_amount(v)),
        Some("USD") => format!("US${}", group_amount(v)),
        Some(c) if !c.is_empty() => format!("{} {c}", group_amount(v)),
        _ => group_amount(v),
    }
}
pub(crate) fn to_cents(v: &str) -> Option<i128> {
    let (neg, i, f) = money(v)?;
    let n = i.parse::<i128>().ok()? * 100 + f.parse::<i128>().ok()?;
    Some(if neg { -n } else { n })
}
pub(crate) fn from_cents(c: i128) -> String { let n = c.abs(); format!("{}{}.{:02}", if c < 0 { "-" } else { "" }, n / 100, n % 100) }
/// A measured quantity (KG, L, M) always prints its three decimals ("0.85" is stored, "0.850 kg" is shown, as refund lines already do); pieces stay bare.
fn show_qty(q: &str, unit: &str) -> String {
    if unit.is_empty() || unit == "PIECE" || !q.bytes().all(|b| b.is_ascii_digit() || b == b'.') { return q.to_string(); }
    match q.split_once('.') { Some((i, f)) if f.len() < 3 => format!("{i}.{f:0<3}"), None => format!("{q}.000"), _ => q.to_string() }
}
/// "16.0000" -> "16", "8.5000" -> "8.5".
pub fn rate_percent(v: &str) -> String {
    let ok = match v.split_once('.') {
        Some((i, f)) => !i.is_empty() && !f.is_empty() && i.bytes().chain(f.bytes()).all(|b| b.is_ascii_digit()),
        None => !v.is_empty() && v.bytes().all(|b| b.is_ascii_digit()),
    };
    if !ok { return clean(v); }
    let (i, f) = v.split_once('.').unwrap_or((v, ""));
    let t = f.trim_end_matches('0');
    if t.is_empty() { i.to_string() } else { format!("{i}.{t}") }
}

#[derive(Default)]
pub(crate) struct Header { pub(crate) business: Option<String>, pub(crate) address: Option<String>, pub(crate) phone: Option<String>, pub(crate) tax_id: Option<String>, pub(crate) outlet: Option<String>, pub(crate) terminal: Option<String>, pub(crate) cashier: Option<String>, pub(crate) customer: Option<String>, pub(crate) logo: Option<String> }
pub(crate) struct Item { pub(crate) quantity: String, pub(crate) unit: String, pub(crate) name: String, pub(crate) variant: Option<String>, pub(crate) sku: Option<String>, pub(crate) unit_price: String, pub(crate) discount: String, pub(crate) tax_rate: String, pub(crate) tax: String, pub(crate) total: String }
pub(crate) struct Pay { pub(crate) label: Option<String>, pub(crate) amount: String, pub(crate) tendered: Option<String>, pub(crate) change: Option<String> }
#[derive(Default)]
struct Opts { show_logo: bool, show_sku: bool, show_tax_breakdown: bool, show_cashier: bool }
pub(crate) struct Model {
    pub(crate) close: bool, pub(crate) title: &'static str, pub(crate) refs: Vec<(String, String)>, pub(crate) copy: bool, pub(crate) copy_note: Option<String>, pub(crate) folio: String,
    pub(crate) local_time: Option<String>, pub(crate) header: Header, pub(crate) items: Vec<Item>, pub(crate) net_base: String, pub(crate) tax: String, pub(crate) total: String,
    pub(crate) currency: Option<String>, pub(crate) payments: Vec<Pay>, pub(crate) rows: Vec<(String, String)>, messages: Vec<String>, pub(crate) notice: Option<String>,
    pub(crate) document_id: Option<String>, opts: Opts,
    /// F05-B: the profile texts by name (thanks, promo, return policy), for template blocks.
    pub(crate) texts: [Option<String>; 3],
}

pub(crate) fn layout_model(m: &Model, columns: usize) -> Vec<Line> { layout(m, columns) }
fn layout(m: &Model, columns: usize) -> Vec<Line> {
    let w = if columns == 0 { COLUMNS_58 } else { columns }.clamp(MIN_COLUMNS, MAX_COLUMNS);
    let (h, o, cur) = (&m.header, &m.opts, nz(&m.currency));
    let mut out = Vec::new();
    let push = |out: &mut Vec<Line>, lines: Vec<String>, b: u8| out.extend(lines.into_iter().map(|t| Line::Text { t, b }));
    let centered = |v: &str| wrap(v, w).iter().map(|x| center(x, w)).collect::<Vec<_>>();
    let rule = |out: &mut Vec<Line>| out.push(Line::Text { t: "-".repeat(w), b: 0 });
    if o.show_logo { if let Some(l) = nz(&h.logo) { out.push(Line::Logo { logo: l.to_string() }); } }
    push(&mut out, centered(h.business.as_deref().unwrap_or("")), 1);
    let rfc = nz(&h.tax_id).map(|x| format!("RFC {x}"));
    for v in [h.address.as_deref(), h.phone.as_deref(), rfc.as_deref(), h.outlet.as_deref()] { push(&mut out, centered(v.unwrap_or("")), 0); }
    rule(&mut out);
    push(&mut out, vec![center(m.title, w)], 1);
    if m.copy { push(&mut out, vec![center("*** COPIA ***", w)], 1); }
    if m.copy { if let Some(n) = nz(&m.copy_note) { push(&mut out, centered(n), 0); } }
    push(&mut out, pair("Folio", &m.folio, w), 1);
    for (label, value) in &m.refs { push(&mut out, pair(label, value, w), 0); }
    if let Some(t) = nz(&m.local_time) { push(&mut out, pair("Fecha", t, w), 0); }
    if let Some(t) = nz(&h.terminal) { push(&mut out, pair("Caja", t, w), 0); }
    if o.show_cashier { if let Some(c) = nz(&h.cashier) { push(&mut out, pair("Cajero", c, w), 0); } }
    if let Some(c) = nz(&h.customer) { push(&mut out, pair("Cliente", c, w), 0); }
    rule(&mut out);
    if m.close {
        for (label, value) in &m.rows { push(&mut out, pair(label, value, w), 0); }
    } else {
        for l in &m.items {
            let variant = nz(&l.variant).map(|v| format!(" ({})", clean(v))).unwrap_or_default();
            push(&mut out, wrap(&format!("{}{variant}", clean(&l.name)), w), 0);
            push(&mut out, pair(&format!("  {}{} x {}", clean(&l.quantity), unit_suffix(&l.unit), group_amount(&l.unit_price)), &group_amount(&l.total), w), 0);
            if o.show_sku { if let Some(sku) = nz(&l.sku) { push(&mut out, wrap(&format!("SKU {}", clean(sku)), w - 2).iter().map(|x| format!("  {x}")).collect(), 0); } }
            if to_cents(&l.discount).is_some_and(|d| d != 0) { push(&mut out, pair("  Descuento", &format!("-{}", group_amount(&l.discount)), w), 0); }
        }
        rule(&mut out);
        push(&mut out, pair("Subtotal", &group_amount(&m.net_base), w), 0);
        let mut by_rate: BTreeMap<String, i128> = BTreeMap::new();
        for l in &m.items { if let Some(c) = to_cents(&l.tax).filter(|c| *c != 0) { *by_rate.entry(rate_percent(&l.tax_rate)).or_default() += c; } }
        if o.show_tax_breakdown && !by_rate.is_empty() {
            for (rate, c) in &by_rate { push(&mut out, pair(&format!("Impuesto {rate}%"), &group_amount(&from_cents(*c)), w), 0); }
        } else { push(&mut out, pair("Impuestos", &group_amount(&m.tax), w), 0); }
        let total_label = cur.map(|c| format!("TOTAL {c}")).unwrap_or_else(|| "TOTAL".into());
        push(&mut out, pair(&total_label, &with_symbol(&m.total, cur), w), 1);
        rule(&mut out);
        for p in &m.payments {
            push(&mut out, pair(p.label.as_deref().unwrap_or("Pago"), &with_symbol(&p.amount, cur), w), 0);
            if let Some(t) = &p.tendered { push(&mut out, pair("Recibido", &with_symbol(t, cur), w), 0); }
            if let Some(c) = &p.change { push(&mut out, pair("Cambio", &with_symbol(c, cur), w), 0); }
        }
        rule(&mut out);
    }
    for msg in &m.messages { push(&mut out, centered(msg), 0); }
    if let Some(n) = nz(&m.notice) { push(&mut out, centered(n), 0); }
    if let Some(d) = nz(&m.document_id) { push(&mut out, centered(&format!("Id {d}")), 0); }
    out
}

fn texts_of(p: &Value) -> [Option<String>; 3] { [opt(&p["thanks"]), opt(&p["promo"]), opt(&p["returnPolicy"])] }

/// "Tarjeta A1B2C3 ****4242": what the bank terminal approved; the card itself never reaches the register.
fn card_label(x: &Value) -> String { format!("Tarjeta {}{}", x["reference"]["authCode"].as_str().unwrap_or(""), x["reference"]["last4"].as_str().map(|l| format!(" ****{l}")).unwrap_or_default()) }

fn header_of(h: &Value, cashier: Option<String>) -> Header {
    Header { business: opt(&h["businessName"]), address: opt(&h["address"]), phone: opt(&h["phone"]), tax_id: opt(&h["taxId"]), outlet: opt(&h["outletName"]),
        terminal: opt(&h["terminalName"]), cashier, customer: None, logo: opt(&h["logoSha256"]) }
}

/// Device sale snapshot (runly.receipt-snapshot/v1 or v2) laid out at `columns`.
pub fn layout_sale(r: &Value, o: &DocOpts, columns: usize) -> Vec<Line> { layout(&model_sale(r, o), columns) }
pub(crate) fn model_sale(r: &Value, o: &DocOpts) -> Model {
    let p = &r["presentation"];
    let items = r["lines"].as_array().map(|a| a.iter().map(|l| {
        let sn = &l["snapshot"];
        Item { quantity: show_qty(&s(&l["quantity"]), &s(&l["unit"])), unit: s(&l["unit"]), name: s(&sn["name"]), variant: opt(&sn["variantLabel"]), sku: opt(&sn["sku"]), unit_price: s(&sn["unitPrice"]),
            discount: s(&l["discountAmount"]), tax_rate: s(&sn["tax"]["rate"]), tax: s(&l["taxAmount"]), total: s(&l["totalAmount"]) }
    }).collect()).unwrap_or_default();
    let payments = r["payments"].as_array().map(|a| a.iter().map(|x| Pay {
        label: if x["method"] == "CASH" { Some("Efectivo".into()) } else if x["method"] == "CARD" { Some(card_label(x)) } else { match x["method"].as_str() { Some("CREDIT") => Some("Crédito del cliente".into()), Some("POINTS") => Some("Puntos".into()), Some("TRANSFER") => Some("Transferencia verificada".into()), _ => opt(&x["method"]) } },
        amount: s(&x["applied"]), tendered: opt(&x["tendered"]), change: opt(&x["change"]),
    }).collect()).unwrap_or_default();
    let messages = [&p["thanks"], &p["promo"], &p["returnPolicy"]].into_iter().filter(|v| truthy(v)).map(s).collect();
    let m = Model {
        close: false, title: "VENTA", refs: vec![], copy: o.copy, copy_note: o.copy_note.clone(), folio: s(&r["folio"]["text"]),
        local_time: opt(&r["localTime"]).or_else(|| o.local_time.clone()), header: Header { customer: opt(&r["customer"]["name"]), ..header_of(&r["header"], opt(&r["cashier"]["name"])) }, items,
        net_base: s(&r["totals"]["netBase"]), tax: s(&r["totals"]["taxAmount"]), total: s(&r["totals"]["totalAmount"]), currency: opt(&r["currency"]),
        payments, rows: vec![], messages, notice: opt(&r["notice"]), document_id: opt(&r["saleId"]), texts: texts_of(p),
        opts: Opts { show_logo: p["showLogo"] != Value::Bool(false), show_sku: truthy(&p["showSku"]), show_tax_breakdown: truthy(&p["showTaxBreakdown"]), show_cashier: p["showCashier"] != Value::Bool(false) },
    };
    m
}

/// F02-E2: device refund snapshot (runly.refund-snapshot/v1): its own folio, naming the original sale.
pub fn layout_refund(r: &Value, o: &DocOpts, columns: usize) -> Vec<Line> { layout(&model_refund(r, o), columns) }
pub(crate) fn model_refund(r: &Value, o: &DocOpts) -> Model {
    let p = &r["presentation"];
    let items = r["lines"].as_array().map(|a| a.iter().map(|l| {
        let sn = &l["snapshot"];
        Item { quantity: show_qty(&s(&l["quantity"]), &s(&l["unit"])), unit: s(&l["unit"]), name: s(&sn["name"]), variant: opt(&sn["variantLabel"]), sku: opt(&sn["sku"]), unit_price: s(&sn["unitPrice"]),
            discount: "0.00".into(), tax_rate: s(&sn["tax"]["rate"]), tax: s(&l["taxAmount"]), total: s(&l["amount"]) }
    }).collect()).unwrap_or_default();
    let payments = r["payments"].as_array().map(|a| a.iter().map(|x| Pay {
        label: if x["method"] == "CASH" { Some("Reembolso en efectivo".into()) } else { opt(&x["method"]) }, amount: s(&x["amount"]), tendered: None, change: None,
    }).collect()).unwrap_or_default();
    let reason = opt(&r["reason"]["label"]).or_else(|| opt(&r["reason"]["code"]));
    let approver = opt(&r["approver"]["name"]).or_else(|| opt(&r["approver"]["id"]).map(|x| x.chars().take(8).collect()));
    let cancelled = r["cancellation"] == Value::Bool(true);
    let refs = [("Estado", cancelled.then(|| "CANCELADO".to_string())), ("Ref. interna", cancelled.then(|| s(&r["folio"]["text"]))), ("Venta original", opt(&r["saleFolio"])), ("Caja origen", opt(&r["originTerminalId"])), ("Caja devolucion", opt(&r["terminalId"])), ("Motivo", reason), ("Autorizo", approver)].into_iter()
        .filter_map(|(l, v)| v.filter(|x| !x.is_empty()).map(|v| (l.to_string(), v))).collect();
    let m = Model {
        close: false, title: if cancelled { "VENTA CANCELADA" } else { "DEVOLUCION" }, refs, copy: o.copy, copy_note: o.copy_note.clone(), folio: if cancelled { s(&r["saleFolio"]) } else { s(&r["folio"]["text"]) },
        local_time: opt(&r["localTime"]).or_else(|| o.local_time.clone()), header: Header { customer: opt(&r["customer"]["name"]), ..header_of(&r["header"], opt(&r["cashier"]["name"])) }, items,
        net_base: s(&r["totals"]["netBase"]), tax: s(&r["totals"]["taxAmount"]), total: s(&r["totals"]["totalAmount"]), currency: opt(&r["currency"]),
        payments, rows: vec![], messages: vec![], notice: opt(&r["notice"]), document_id: opt(&r["refundId"]), texts: texts_of(p),
        opts: Opts { show_logo: p["showLogo"] != Value::Bool(false), show_sku: truthy(&p["showSku"]), show_tax_breakdown: truthy(&p["showTaxBreakdown"]), show_cashier: p["showCashier"] != Value::Bool(false) },
    };
    m
}

/// Cash close snapshot (runly.cash-close/v1 or v2). v1 closes print ids where v2 has names; nothing is invented.
pub fn layout_close(c: &Value, o: &DocOpts, columns: usize) -> Vec<Line> { layout(&model_close(c, o), columns) }
pub(crate) fn model_close(c: &Value, o: &DocOpts) -> Model {
    let sm = &c["summary"];
    let who = |id: &Value| -> Option<String> {
        if !truthy(id) { return None; }
        let k = s(id);
        Some(match c["names"].get(&k) { Some(n) if !n.is_null() => s(n), _ => k.chars().take(8).collect() })
    };
    let or0 = |v: &Value| if v.is_null() { "0".to_string() } else { s(v) };
    let g = |v: &Value| Some(group_amount(&s(v)));
    let mut rows: Vec<(String, Option<String>)> = vec![
        ("Sesion".into(), opt(&c["sessionId"])), ("Apertura".into(), opt(&c["openedLocal"])), ("Cierre".into(), opt(&c["closedLocal"])),
        ("Abrio".into(), who(&c["openedBy"])), ("Cerro".into(), who(&c["closedBy"])),
        ("Fondo inicial".into(), g(&sm["opening"])), (format!("Ventas efectivo ({})", or0(&sm["salesCount"])), g(&sm["cashSales"])),
        ("Entradas".into(), g(&sm["cashIn"])), ("Retiros".into(), g(&sm["cashOut"])),
    ];
    // F02-E2: refunds paid from this drawer (closes before refunds never carry the field).
    if truthy(&sm["refundsOut"]) && sm["refundsOut"] != "0.00" { rows.push((format!("Devoluciones ({})", or0(&sm["refundsCount"])), g(&sm["refundsOut"]))); }
    if truthy(&sm["correctionsIn"]) && sm["correctionsIn"] != "0.00" { rows.push(("Correcciones +".into(), g(&sm["correctionsIn"]))); }
    if truthy(&sm["correctionsOut"]) && sm["correctionsOut"] != "0.00" { rows.push(("Correcciones -".into(), g(&sm["correctionsOut"]))); }
    rows.push(("Efectivo esperado".into(), g(&sm["expected"])));
    rows.push(("Efectivo contado".into(), g(&c["counted"])));
    rows.push(("Diferencia".into(), g(&c["difference"])));
    if truthy(&c["reason"]) { rows.push(("Motivo".into(), opt(&c["reason"]))); }
    if truthy(&c["approvedBy"]) { rows.push(("Autorizo".into(), who(&c["approvedBy"]))); }
    rows.push(("Movimientos".into(), Some(or0(&sm["movements"]))));
    if let Some(l) = nz(&o.sync_label) { rows.push(("Estado".into(), Some(l.to_string()))); }
    let h = &c["header"];
    let m = Model {
        close: true, title: "CORTE DE CAJA", refs: vec![], copy: o.copy, copy_note: o.copy_note.clone(), folio: format!("CORTE-{}", s(&c["sessionId"]).chars().take(8).collect::<String>()),
        local_time: opt(&c["closedLocal"]), header: header_of(h, None), items: vec![], net_base: String::new(), tax: String::new(), total: String::new(),
        currency: None, payments: vec![], rows: rows.into_iter().filter_map(|(l, v)| v.filter(|x| !x.is_empty()).map(|v| (l, v))).collect(),
        messages: vec![], notice: Some("Documento interno de caja. No es un comprobante fiscal.".into()), document_id: None, texts: [None, None, None],
        opts: Opts { show_logo: truthy(&h["logoSha256"]), ..Opts::default() },
    };
    m
}

fn esc(x: &str) -> String {
    x.chars().fold(String::with_capacity(x.len()), |mut o, c| {
        match c { '&' => o.push_str("&amp;"), '<' => o.push_str("&lt;"), '>' => o.push_str("&gt;"), '"' => o.push_str("&quot;"), '\'' => o.push_str("&#39;"), c => o.push(c) }
        o
    })
}
/// Static HTML (no script, no remote resource, CSP default-src 'none'). `logo_png_b64` must be base64 of a validated PNG.
pub fn receipt_html(lines: &[Line], title: &str, columns: usize, logo_png_b64: Option<&str>) -> String {
    let logo_ok = logo_png_b64.filter(|b| !b.is_empty() && b.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'+' || c == b'/' || c == b'='));
    let body: Vec<String> = lines.iter().map(|l| match l {
        Line::Logo { .. } => logo_ok.map(|b| format!("<img alt=\"\" src=\"data:image/png;base64,{b}\">")).unwrap_or_default(),
        Line::Text { t, b } | Line::Code { t, b, .. } => {
            let x = if b & 1 == 1 { format!("<b>{}</b>", esc(t)) } else { esc(t) };
            if b & 2 == 2 { format!("<span class=\"t\">{x}</span>") } else if matches!(l, Line::Code { .. }) { format!("<span class=\"c\">{x}</span>") } else { x }
        }
    }).collect();
    format!("<!doctype html><html lang=\"es\"><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'\"><title>{}</title>\
<style>body{{margin:0;padding:8px;background:#fff;color:#000}}pre{{font:13px/1.25 Consolas,\"Courier New\",monospace;width:{columns}ch;margin:0;white-space:pre}}img{{display:block;max-width:{columns}ch;margin:0 auto 4px}}.t{{display:inline-block;transform:scaleY(2);transform-origin:bottom;margin-top:1.25em}}.c{{text-decoration:underline dotted}}</style><body><pre>{}</pre></body></html>",
        esc(&clean(title)), body.join("\n"))
}
pub fn receipt_text(lines: &[Line]) -> String { lines.iter().filter_map(|l| l.text().map(|x| x.0)).collect::<Vec<_>>().join("\n") }
