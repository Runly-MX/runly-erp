//! F04-C: scan profiles of this terminal and application (how a keyboard-emulating reader, an Android intent or the
//! camera delivers a read). Validation mirrors packages/core/src/scan/engine.js `checkProfile`; Rust is the authority
//! that stores them. A profile is never a physical device and its last test keeps no value read.
use super::cart::Who;
use super::{db_err, Store};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};

const MAX_PROFILES: i64 = 8;
const COLS: &str = "profile_id,name,source,prefix,suffix,min_length,max_length,max_gap_ms,symbologies,normalize,auto_confirm,sound,visual,enabled,version,updated_at,last_test_at,last_test_length,last_test_suffix,last_test_gap_ms,last_test_count";
/// Symbologies a profile may declare (as text the reader reports, when it reports any).
pub const SYMBOLOGIES: [&str; 9] = ["EAN13", "EAN8", "UPCA", "UPCE", "CODE128", "CODE39", "QR", "DATAMATRIX", "GS1_128"];

fn bad(text: &str) -> bool { text.chars().any(|c| c.is_control() && c != '\u{1d}') }

fn row(r: &rusqlite::Row) -> rusqlite::Result<Value> {
    let js = |i: usize| -> rusqlite::Result<Value> { Ok(serde_json::from_str(&r.get::<_, String>(i)?).unwrap_or(Value::Null)) };
    Ok(json!({ "profileId": r.get::<_, String>(0)?, "name": r.get::<_, String>(1)?, "source": r.get::<_, String>(2)?, "prefix": r.get::<_, String>(3)?, "suffix": r.get::<_, String>(4)?,
        "minLength": r.get::<_, i64>(5)?, "maxLength": r.get::<_, i64>(6)?, "maxGapMs": r.get::<_, i64>(7)?, "symbologies": js(8)?, "normalize": js(9)?,
        "autoConfirm": r.get::<_, i64>(10)? == 1, "feedback": { "sound": r.get::<_, i64>(11)? == 1, "visual": r.get::<_, i64>(12)? == 1 }, "enabled": r.get::<_, i64>(13)? == 1,
        "version": r.get::<_, i64>(14)?, "updatedAt": r.get::<_, i64>(15)?,
        "lastTest": match r.get::<_, Option<i64>>(16)? { Some(at) => json!({ "at": at, "length": r.get::<_, Option<i64>>(17)?, "suffix": r.get::<_, Option<String>>(18)?, "gapMs": r.get::<_, Option<i64>>(19)?, "count": r.get::<_, Option<i64>>(20)? }), None => Value::Null },
        // Honest level: a profile is software configuration; nothing here was certified with a physical reader.
        "compatibility": "PROFILE_ONLY", "physicallyCertified": false }))
}

impl Store {
    pub fn scan_profiles(&self, who: &Who, app: &str) -> Result<Value, String> {
        let mut st = self.conn.prepare(&format!("SELECT {COLS} FROM scan_profile WHERE company_id=?1 AND terminal_id=?2 AND app_id=?3 ORDER BY enabled DESC, updated_at DESC")).map_err(db_err)?;
        let list: Vec<Value> = st.query_map([who.company, who.terminal, app], row).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
        // The keyboard profile in use: the most recently saved enabled one (the engine applies exactly one).
        let active = list.iter().find(|p| p["enabled"] == json!(true) && p["source"] == "KEYBOARD").map(|p| p["profileId"].clone()).unwrap_or(Value::Null);
        Ok(json!({ "ok": true, "profiles": list, "activeKeyboardProfile": active, "symbologies": SYMBOLOGIES }))
    }

    fn scan_profile_get(&self, who: &Who, app: &str, id: &str) -> Result<Value, String> {
        self.conn.query_row(&format!("SELECT {COLS} FROM scan_profile WHERE profile_id=?1 AND company_id=?2 AND terminal_id=?3 AND app_id=?4"), params![id, who.company, who.terminal, app], row)
            .optional().map_err(db_err)?.ok_or_else(|| "PROFILE_NOT_FOUND".to_string())
    }

    /// Create (no profileId) or update (profileId + version) a profile. Returns { ok:false, reason } for invalid input.
    pub fn scan_profile_save(&mut self, who: &Who, app: &str, a: &Value, now: i64) -> Result<Value, String> {
        let name = a["name"].as_str().unwrap_or("").trim();
        if name.is_empty() || name.chars().count() > 60 || bad(name) { return Err("INVALID_ARG:name".into()); }
        let source = a["source"].as_str().filter(|s| ["KEYBOARD", "ANDROID_INTENT", "CAMERA", "MANUAL"].contains(s)).ok_or("INVALID_ARG:source")?;
        let prefix = a["prefix"].as_str().unwrap_or("");
        if prefix.chars().count() > 8 || bad(prefix) { return Err("INVALID_ARG:prefix".into()); }
        let suffix = a["suffix"].as_str().filter(|s| ["ENTER", "TAB", "NONE"].contains(s)).ok_or("INVALID_ARG:suffix")?;
        let (min, max) = (a["minLength"].as_i64().ok_or("INVALID_ARG:length")?, a["maxLength"].as_i64().ok_or("INVALID_ARG:length")?);
        if min < 1 || max > 256 || min > max { return Err("INVALID_ARG:length".into()); }
        let gap = a["maxGapMs"].as_i64().filter(|g| (5..=200).contains(g)).ok_or("INVALID_ARG:maxGapMs")?;
        let syms: Vec<&str> = a["symbologies"].as_array().map(|v| v.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
        if syms.iter().any(|s| !SYMBOLOGIES.contains(s)) || syms.len() > SYMBOLOGIES.len() { return Err("INVALID_ARG:symbologies".into()); }
        let n = &a["normalize"];
        let strip = n["stripPrefix"].as_str().unwrap_or("");
        if strip.chars().count() > 8 || bad(strip) { return Err("INVALID_ARG:normalize".into()); }
        let normalize = json!({ "trim": n["trim"] != json!(false), "upper": n["upper"] == json!(true), "stripPrefix": strip });
        let flag = |k: &str, d: bool| a.pointer(k).and_then(Value::as_bool).unwrap_or(d) as i64;
        let (auto, sound, visual) = (flag("/autoConfirm", true), flag("/feedback/sound", true), flag("/feedback/visual", true));
        let tx = self.begin()?;
        let id = match a["profileId"].as_str() {
            Some(id) => {
                let v = a["version"].as_i64().ok_or("INVALID_ARG:version")?;
                let n = tx.execute("UPDATE scan_profile SET name=?5,source=?6,prefix=?7,suffix=?8,min_length=?9,max_length=?10,max_gap_ms=?11,symbologies=?12,normalize=?13,auto_confirm=?14,sound=?15,visual=?16,enabled=1,version=version+1,updated_at=?17,updated_by=?18 \
                    WHERE profile_id=?1 AND company_id=?2 AND terminal_id=?3 AND app_id=?4 AND version=?19",
                    params![id, who.company, who.terminal, app, name, source, prefix, suffix, min, max, gap, json!(syms).to_string(), normalize.to_string(), auto, sound, visual, now, who.user, v]).map_err(db_err)?;
                if n != 1 { return Err("VERSION_CONFLICT".into()); }
                id.to_string()
            }
            None => {
                let count: i64 = tx.query_row("SELECT COUNT(*) FROM scan_profile WHERE company_id=?1 AND terminal_id=?2 AND app_id=?3", [who.company, who.terminal, app], |r| r.get(0)).map_err(db_err)?;
                if count >= MAX_PROFILES { return Err("TOO_MANY_PROFILES".into()); }
                let id = crate::runtime::uuid_v4()?;
                tx.execute("INSERT INTO scan_profile(profile_id,company_id,terminal_id,app_id,name,source,prefix,suffix,min_length,max_length,max_gap_ms,symbologies,normalize,auto_confirm,sound,visual,enabled,version,updated_at,updated_by) \
                    VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,1,1,?17,?18)",
                    params![id, who.company, who.terminal, app, name, source, prefix, suffix, min, max, gap, json!(syms).to_string(), normalize.to_string(), auto, sound, visual, now, who.user]).map_err(db_err)?;
                id
            }
        };
        tx.commit().map_err(db_err)?;
        Ok(json!({ "ok": true, "profile": self.scan_profile_get(who, app, &id)? }))
    }

    pub fn scan_profile_disable(&mut self, who: &Who, app: &str, id: &str, version: i64, now: i64) -> Result<Value, String> {
        let n = self.conn.execute("UPDATE scan_profile SET enabled=0, version=version+1, updated_at=?5, updated_by=?6 WHERE profile_id=?1 AND company_id=?2 AND terminal_id=?3 AND app_id=?4 AND version=?7",
            params![id, who.company, who.terminal, app, now, who.user, version]).map_err(db_err)?;
        if n != 1 { self.scan_profile_get(who, app, id)?; return Err("VERSION_CONFLICT".into()); }
        Ok(json!({ "ok": true, "profile": self.scan_profile_get(who, app, id)? }))
    }

    /// The shape of the last wizard test (length, suffix, slowest gap, consecutive reads). The value itself is not kept.
    pub fn scan_test_record(&mut self, who: &Who, app: &str, id: &str, a: &Value, now: i64) -> Result<Value, String> {
        let len = a["length"].as_i64().filter(|l| (0..=256).contains(l)).ok_or("INVALID_ARG:length")?;
        let suffix = a["suffix"].as_str().filter(|s| ["ENTER", "TAB", "NONE"].contains(s)).ok_or("INVALID_ARG:suffix")?;
        let gap = a["gapMs"].as_i64().filter(|g| (0..=10_000).contains(g));
        let count = a["count"].as_i64().filter(|c| (1..=1000).contains(c)).ok_or("INVALID_ARG:count")?;
        let n = self.conn.execute("UPDATE scan_profile SET last_test_at=?5,last_test_length=?6,last_test_suffix=?7,last_test_gap_ms=?8,last_test_count=?9 WHERE profile_id=?1 AND company_id=?2 AND terminal_id=?3 AND app_id=?4",
            params![id, who.company, who.terminal, app, now, len, suffix, gap, count]).map_err(db_err)?;
        if n != 1 { return Err("PROFILE_NOT_FOUND".into()); }
        Ok(json!({ "ok": true, "profile": self.scan_profile_get(who, app, id)? }))
    }
}
