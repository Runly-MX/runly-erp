//! F05-B: receipt templates on the device. The instance (or the Edge) sends, per document type, the published version
//! this register resolves to; it is verified (hash of its canonical JSON, the shared validator, the document type) and
//! installed atomically with the others, or none is touched and the last valid ones stay. A new document records the
//! version it was issued with in its immutable snapshot; a reprint lays it out with that same version. A missing or
//! unusable template never blocks a sale: the document falls back to layout v1 and says so.
use super::cart::sha_hex;
use super::{db_err, Store};
use crate::receipt::{DocOpts, Line};
use crate::receipt_template::{layout_doc, validate};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

const DOCS: [&str; 3] = ["SALE", "REFUND", "CASH_CLOSE"];
/// Printed when a document names a template version this device does not hold (never a silent modern template).
pub const FALLBACK_NOTE: &str = "Formato estandar: el diseno original no esta en este equipo.";
/// F05-C0 CP3-D: the design IS here but cannot lay out this document (wrong type or does not validate): the paper says that, not "missing".
/// R04/R05: the logo this document was issued with is not stored on this device (e.g. a restored backup).
pub const LOGO_NOTE: &str = "Copia incompleta: el logotipo original no esta en este equipo.";
pub const INCOMPATIBLE_NOTE: &str = "Formato estandar: el diseno no es compatible con este documento.";

impl Store {
    /// Installs `templates` ({ SALE|REFUND|CASH_CLOSE: null | { templateId, name, version, sha256, scope, body } }) inside
    /// the caller's transaction. Every entry is verified before anything is written; one bad entry rejects them all.
    pub fn templates_install(conn: &Connection, company: &str, templates: &Value, now: i64) -> Result<Value, String> {
        let Some(map) = templates.as_object() else { return Ok(json!({ "installed": false, "reason": "NO_TEMPLATES" })) };
        let mut ok: Vec<(&str, Option<&Value>)> = vec![];
        for doc in DOCS {
            match map.get(doc) {
                None | Some(Value::Null) => ok.push((doc, None)),
                Some(t) => {
                    let body = &t["body"];
                    let sha = t["sha256"].as_str().unwrap_or("");
                    if sha_hex(body) != sha { return Ok(json!({ "installed": false, "reason": format!("TEMPLATE_HASH:{doc}") })); }
                    if body["documentType"] != doc { return Ok(json!({ "installed": false, "reason": format!("TEMPLATE_DOC_MISMATCH:{doc}") })); }
                    if let Err(e) = validate(body) { return Ok(json!({ "installed": false, "reason": format!("TEMPLATE_INVALID:{doc}:{e}") })); }
                    if t["templateId"].as_str().is_none_or(|x| x.is_empty() || x.len() > 64) || t["version"].as_i64().is_none() { return Ok(json!({ "installed": false, "reason": format!("TEMPLATE_META:{doc}") })); }
                    ok.push((doc, Some(t)));
                }
            }
        }
        for (doc, t) in ok {
            match t {
                None => { conn.execute("DELETE FROM receipt_template_active WHERE company_id=?1 AND document_type=?2", params![company, doc]).map_err(db_err)?; }
                Some(t) => {
                    let name: String = t["name"].as_str().unwrap_or("").chars().filter(|c| !c.is_control()).take(80).collect();
                    conn.execute("INSERT OR IGNORE INTO receipt_template_version(company_id,sha256,template_id,version,document_type,name,body,installed_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
                        params![company, t["sha256"].as_str(), t["templateId"].as_str(), t["version"].as_i64(), doc, name, t["body"].to_string(), now]).map_err(db_err)?;
                    conn.execute("INSERT INTO receipt_template_active(company_id,document_type,sha256,scope,installed_at) VALUES(?1,?2,?3,?4,?5) ON CONFLICT(company_id,document_type) DO UPDATE SET sha256=excluded.sha256,scope=excluded.scope,installed_at=excluded.installed_at",
                        params![company, doc, t["sha256"].as_str(), t["scope"].as_str(), now]).map_err(db_err)?;
                }
            }
        }
        // Absent historical versions (a restored copy): each is verified like an active one and only INSERTed; one bad entry is skipped, never activated.
        let mut recovered = 0;
        for h in map.get("history").and_then(Value::as_array).into_iter().flatten().take(200) {
            let (body, sha, doc) = (&h["body"], h["sha256"].as_str().unwrap_or(""), h["documentType"].as_str().unwrap_or(""));
            let meta = h["templateId"].as_str().is_some_and(|x| !x.is_empty() && x.len() <= 64) && h["version"].as_i64().is_some();
            if !DOCS.contains(&doc) || !meta || sha_hex(body) != sha || body["documentType"] != doc || validate(body).is_err() { continue; }
            let name: String = h["name"].as_str().unwrap_or("").chars().filter(|c| !c.is_control()).take(80).collect();
            let n = conn.execute("INSERT OR IGNORE INTO receipt_template_version(company_id,sha256,template_id,version,document_type,name,body,installed_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
                params![company, sha, h["templateId"].as_str(), h["version"].as_i64(), doc, name, body.to_string(), now]).map_err(db_err)?;
            recovered += n;
        }
        Ok(json!({ "installed": true, "recovered": recovered }))
    }

    /// Reference a NEW document of `doc` records ({ templateId, version, sha256, name }) or null (layout v1).
    pub fn template_ref(&self, conn: &Connection, company: &str, doc: &str) -> Result<Value, String> {
        Ok(conn.query_row("SELECT v.template_id,v.version,v.sha256,v.name FROM receipt_template_active a JOIN receipt_template_version v ON v.company_id=a.company_id AND v.sha256=a.sha256 WHERE a.company_id=?1 AND a.document_type=?2",
            params![company, doc], |r| Ok(json!({ "templateId": r.get::<_, String>(0)?, "version": r.get::<_, i64>(1)?, "sha256": r.get::<_, String>(2)?, "name": r.get::<_, String>(3)? }))).optional().map_err(db_err)?.unwrap_or(Value::Null))
    }

    pub fn template_body(&self, conn: &Connection, company: &str, sha: &str) -> Result<Option<Value>, String> {
        let b: Option<String> = conn.query_row("SELECT body FROM receipt_template_version WHERE company_id=?1 AND sha256=?2", params![company, sha], |r| r.get(0)).optional().map_err(db_err)?;
        Ok(b.and_then(|b| serde_json::from_str(&b).ok()))
    }

    /// Templates this device holds (screen/diagnostics): active per document type and every stored version.
    pub fn templates_state(&self, company: &str) -> Result<Value, String> {
        let mut active = serde_json::Map::new();
        for doc in DOCS { active.insert(doc.into(), self.template_ref(&self.conn, company, doc)?); }
        let mut q = self.conn.prepare("SELECT template_id,version,sha256,document_type,name,installed_at FROM receipt_template_version WHERE company_id=?1 ORDER BY document_type,template_id,version").map_err(db_err)?;
        let versions: Vec<Value> = q.query_map([company], |r| Ok(json!({ "templateId": r.get::<_, String>(0)?, "version": r.get::<_, i64>(1)?, "sha256": r.get::<_, String>(2)?, "documentType": r.get::<_, String>(3)?, "name": r.get::<_, String>(4)?, "installedAt": r.get::<_, i64>(5)? })))
            .map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
        Ok(json!({ "active": active, "versions": versions }))
    }

    /// A design printed over demonstration data marked as such (folio PRUEBA, no amounts of any real sale). The header is
    /// the company's own profile, so the paper shows how the real ticket will look.
    pub fn template_test_lines(&self, conn: &Connection, company: &str, body: &Value, columns: usize) -> Result<Vec<Line>, String> {
        let (header, mut presentation, _) = self.doc_header(conn, company)?;
        presentation["template"] = Value::Null;
        let notice = "PRUEBA DE DISENO. Sin valor comercial.";
        let doc = body["documentType"].as_str().unwrap_or("SALE");
        let item = |name: &str, qty: &str, price: &str, total: &str, tax: &str, disc: &str| json!({ "quantity": qty, "discountAmount": disc, "taxAmount": tax, "totalAmount": total, "amount": total,
            "snapshot": { "name": name, "sku": "PRUEBA-1", "variantLabel": null, "unitPrice": price, "tax": { "rate": "16.0000" } } });
        let snap = match doc {
            "CASH_CLOSE" => json!({ "sessionId": "PRUEBA00", "header": header, "openedLocal": "PRUEBA", "closedLocal": "PRUEBA", "counted": "0.00", "difference": "0.00",
                "summary": { "opening": "0.00", "cashSales": "0.00", "salesCount": 0, "cashIn": "0.00", "cashOut": "0.00", "expected": "0.00", "movements": 0 } }),
            "REFUND" => json!({ "refundId": "PRUEBA", "saleFolio": "PRUEBA-00000000", "folio": { "text": "PRUEBA-00000001" }, "cashier": { "name": "Prueba" }, "currency": "MXN", "localTime": "PRUEBA",
                "header": header, "presentation": presentation, "reason": { "label": "Prueba" }, "lines": [item("Articulo de prueba", "1", "0.00", "0.00", "0.00", "0.00")],
                "totals": { "netBase": "0.00", "taxAmount": "0.00", "totalAmount": "0.00" }, "payments": [{ "method": "CASH", "amount": "0.00" }], "notice": notice }),
            _ => json!({ "saleId": "PRUEBA", "folio": { "text": "PRUEBA-00000000" }, "cashier": { "name": "Prueba" }, "currency": "MXN", "localTime": "PRUEBA", "header": header, "presentation": presentation,
                "lines": [item("Articulo de prueba con nombre largo para ver el ajuste de linea", "1", "0.00", "0.00", "0.00", "0.00")], "totals": { "netBase": "0.00", "taxAmount": "0.00", "totalAmount": "0.00" },
                "payments": [{ "method": "CASH", "applied": "0.00", "tendered": "0.00", "change": "0.00" }], "notice": notice }),
        };
        let (lines, err) = layout_doc(doc, &snap, &DocOpts::default(), columns, Some(body));
        if let Some(e) = err { return Err(format!("TEMPLATE_INVALID:{e}")); }
        Ok(lines)
    }

    /// Lines of an issued document: with the template version its snapshot names, or layout v1 (no template, or the
    /// version is missing here, in which case the paper says so). Amounts always come from the snapshot.
    pub fn snapshot_lines(&self, conn: &Connection, company: &str, kind: &str, snapshot: &Value, o: &DocOpts, columns: usize) -> Result<Vec<Line>, String> {
        let mut lines = self.snapshot_lines_inner(conn, company, kind, snapshot, o, columns)?;
        // R04/R05: a document whose original logo is not stored here prints WITHOUT it and says so; it is never passed off as a faithful copy.
        if let Some(Line::Logo { logo }) = lines.iter().find(|l| matches!(l, Line::Logo { .. })) {
            let have: i64 = conn.query_row("SELECT count(*) FROM brand_asset WHERE sha256=?1", [logo], |r| r.get(0)).map_err(super::db_err)?;
            if have == 0 {
                let w = columns.clamp(crate::receipt::MIN_COLUMNS, crate::receipt::MAX_COLUMNS);
                lines.retain(|l| !matches!(l, Line::Logo { .. }));
                lines.extend(crate::receipt::wrap(LOGO_NOTE, w).into_iter().map(|t| Line::Text { t: crate::receipt::center(&t, w), b: 0 }));
            }
        }
        Ok(lines)
    }

    fn snapshot_lines_inner(&self, conn: &Connection, company: &str, kind: &str, snapshot: &Value, o: &DocOpts, columns: usize) -> Result<Vec<Line>, String> {
        let r = if kind == "CASH_CLOSE" { &snapshot["template"] } else { &snapshot["presentation"]["template"] };
        let Some(sha) = r["sha256"].as_str() else { return Ok(layout_doc(kind, snapshot, o, columns, None).0) };
        let body = self.template_body(conn, company, sha)?;
        let (mut lines, err) = layout_doc(kind, snapshot, o, columns, body.as_ref());
        if body.is_none() || err.is_some() {
            let w = columns.clamp(crate::receipt::MIN_COLUMNS, crate::receipt::MAX_COLUMNS);
            let note = if body.is_some() { INCOMPATIBLE_NOTE } else { FALLBACK_NOTE };
            lines.extend(crate::receipt::wrap(note, w).into_iter().map(|t| Line::Text { t: crate::receipt::center(&t, w), b: 0 }));
        }
        Ok(lines)
    }
}
