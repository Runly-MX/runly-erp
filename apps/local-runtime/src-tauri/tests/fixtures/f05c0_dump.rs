// Shared by the history lab on both sides (included by the previous runtime's seeder and by today's verifier).
// A table dump keeps every column of every row exactly (BLOBs as hex), so "preserved byte for byte" is a plain equality.
use rusqlite::types::ValueRef;
pub const QTY_COLS: &[(&str, &str)] = &[("cart_reserve", "qty"), ("stock_quota", "assigned"), ("stock_quota", "consumed_known"), ("stock_consumption", "qty"), ("refund_line", "qty"), ("refund_line", "sold_qty")];
pub fn dump_all(conn: &rusqlite::Connection) -> serde_json::Value {
    let tables: Vec<String> = conn.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name<>'schema_migrations' ORDER BY name").unwrap()
        .query_map([], |r| r.get(0)).unwrap().collect::<Result<_, _>>().unwrap();
    let mut out = serde_json::Map::new();
    for t in tables {
        let mut st = conn.prepare(&format!("SELECT * FROM \"{t}\"")).unwrap();
        let cols: Vec<String> = st.column_names().into_iter().map(|c| c.to_string()).collect();
        let mut rows: Vec<serde_json::Value> = st.query_map([], |r| {
            let mut o = serde_json::Map::new();
            for (i, c) in cols.iter().enumerate() {
                let v = match r.get_ref(i)? { ValueRef::Null => serde_json::Value::Null, ValueRef::Integer(n) => serde_json::json!(n), ValueRef::Real(f) => serde_json::json!(f.to_string()), ValueRef::Text(b) => serde_json::json!(String::from_utf8_lossy(b)),
                    ValueRef::Blob(b) => serde_json::json!(b.iter().map(|x| format!("{x:02x}")).collect::<String>()) };
                o.insert(c.clone(), v);
            }
            Ok(serde_json::Value::Object(o))
        }).unwrap().collect::<Result<_, _>>().unwrap();
        rows.sort_by_key(|r| r.to_string());
        out.insert(t, serde_json::Value::Array(rows));
    }
    serde_json::Value::Object(out)
}
