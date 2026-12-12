//! Local Transaction Engine. One SQLite transaction holds: the domain change, the immutable journal row and
//! the outbox row. Either all three exist or none does; a retry with the same op id never applies twice.
use super::{db_err, Store};
use rusqlite::{params, OptionalExtension, Transaction};
use serde_json::{json, Value};

pub struct Actor {
    pub user_id: String,
    pub device_id: String,
    pub instance_id: String,
    pub company_id: String,
    pub app_id: String,
    pub grant_serial: i64,
    pub clock_high_water: i64,
}

pub struct Op<'a> {
    /// Stable id chosen once by the caller (UI double clicks and retries reuse it) and kept through every resend.
    pub op_id: &'a str,
    pub op_type: &'a str,
    pub contract_version: i64,
    pub payload: Value,
}

const GENESIS: &str = "genesis";

fn aad(company: &str, op_id: &str) -> String {
    aad_for(company, op_id)
}
pub fn aad_for(company: &str, op_id: &str) -> String {
    format!("journal|{company}|{op_id}")
}

impl Store {
    pub fn restore_epoch(&self) -> Result<i64, String> {
        Ok(self.meta("restore_epoch")?.and_then(|v| v.parse().ok()).unwrap_or(0))
    }
    pub fn meta(&self, key: &str) -> Result<Option<String>, String> {
        self.conn.query_row("SELECT value FROM runtime_meta WHERE key=?1", [key], |r| r.get(0)).optional().map_err(db_err)
    }
    pub fn set_meta(&self, key: &str, value: &str) -> Result<(), String> {
        self.conn.execute("INSERT INTO runtime_meta(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [key, value]).map_err(db_err)?;
        Ok(())
    }

    /// Runs `apply` and records the operation atomically. `apply` gets the open transaction and may only
    /// touch local tables; whatever it returns is returned to the caller. Any error rolls everything back.
    pub fn commit<F>(&mut self, actor: &Actor, op: &Op, now: i64, apply: F) -> Result<Value, String>
    where
        F: FnOnce(&Transaction) -> Result<Value, String>,
    {
        let payload_mac = self.keys.mac_b64(&serde_json::to_vec(&op.payload).map_err(|e| e.to_string())?);
        let tx = self.begin()?;

        let existing: Option<(i64, String, String)> = tx
            .query_row("SELECT j.seq, j.payload_mac, o.state FROM journal j JOIN outbox o USING(op_id) WHERE j.op_id=?1", [op.op_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .optional()
            .map_err(db_err)?;
        if let Some((seq, mac, state)) = existing {
            // Same id and same content: the earlier outcome stands. Same id, different content: refuse.
            return if mac == payload_mac { Ok(json!({ "ok": true, "replayed": true, "seq": seq, "opId": op.op_id, "state": state })) } else { Err("OP_ID_REUSED".into()) };
        }
        let result = apply(&tx)?;
        let seq = self.journal_append(&tx, actor, op, now)?;
        tx.commit().map_err(db_err)?;
        Ok(json!({ "ok": true, "replayed": false, "seq": seq, "opId": op.op_id, "state": "PENDING", "result": result }))
    }

    /// Appends the sealed journal row and its outbox row inside the CALLER's transaction (F02-C: a sale writes
    /// its domain rows and its journal entry in one commit). A reused op id fails the whole transaction.
    pub fn journal_append(&self, tx: &Transaction, actor: &Actor, op: &Op, now: i64) -> Result<i64, String> {
        let epoch = self.restore_epoch()?;
        let payload_bytes = serde_json::to_vec(&op.payload).map_err(|e| e.to_string())?;
        if payload_bytes.len() > 64 * 1024 {
            return Err("PAYLOAD_TOO_LARGE".into());
        }
        let payload_mac = self.keys.mac_b64(&payload_bytes);
        let sealed = self.keys.seal(&aad(&actor.company_id, op.op_id), &payload_bytes)?;
        let prev: String = tx.query_row("SELECT mac FROM journal ORDER BY seq DESC LIMIT 1", [], |r| r.get(0)).optional().map_err(db_err)?.unwrap_or_else(|| GENESIS.into());
        let mac = self.keys.mac_b64(format!("{prev}|{}|{}|{}|{}|{}|{payload_mac}|{now}", op.op_id, actor.company_id, actor.app_id, actor.user_id, op.op_type).as_bytes());
        tx.execute(
            "INSERT INTO journal(op_id,device_id,instance_id,company_id,app_id,actor_id,op_type,contract_version,grant_serial,payload,payload_mac,local_at,clock_high_water,restore_epoch,prev_mac,mac) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16)",
            params![op.op_id, actor.device_id, actor.instance_id, actor.company_id, actor.app_id, actor.user_id, op.op_type, op.contract_version, actor.grant_serial, sealed, payload_mac, now, actor.clock_high_water, epoch, prev, mac],
        )
        .map_err(|e| match db_err(e) { c if c.starts_with("CONSTRAINT") => "OP_ID_REUSED".to_string(), c => c })?;
        let seq = tx.last_insert_rowid();
        tx.execute("INSERT INTO outbox(op_id,state,updated_at) VALUES(?1,'PENDING',?2)", params![op.op_id, now]).map_err(db_err)?;
        Ok(seq)
    }

    /// Operator-visible history (newest first). Payloads are opened here, never stored in clear.
    pub fn history(&self, company_id: &str, limit: i64) -> Result<Vec<Value>, String> {
        let mut st = self.conn.prepare("SELECT j.seq,j.op_id,j.op_type,j.actor_id,j.local_at,j.payload,o.state,o.attempts,o.last_error,o.remote_ref FROM journal j JOIN outbox o USING(op_id) WHERE j.company_id=?1 ORDER BY j.seq DESC LIMIT ?2").map_err(db_err)?;
        let rows = st.query_map(params![company_id, limit.clamp(1, 500)], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, i64>(4)?, r.get::<_, Vec<u8>>(5)?, r.get::<_, String>(6)?, r.get::<_, i64>(7)?, r.get::<_, Option<String>>(8)?, r.get::<_, Option<String>>(9)?))).map_err(db_err)?;
        let mut out = vec![];
        for row in rows {
            let (seq, op_id, op_type, actor, at, sealed, state, attempts, err, remote) = row.map_err(db_err)?;
            let payload: Value = serde_json::from_slice(&self.keys.open(&aad(company_id, &op_id), &sealed)?).map_err(|e| e.to_string())?;
            out.push(json!({ "seq": seq, "opId": op_id, "type": op_type, "actor": actor, "at": at, "payload": payload, "state": state, "attempts": attempts, "lastError": err, "remoteRef": remote }));
        }
        Ok(out)
    }

    pub fn outbox_counts(&self) -> Result<Value, String> {
        let mut st = self.conn.prepare("SELECT state, COUNT(*) FROM outbox GROUP BY state").map_err(db_err)?;
        let mut m = serde_json::Map::new();
        for row in st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))).map_err(db_err)? {
            let (k, v) = row.map_err(db_err)?;
            m.insert(k, json!(v));
        }
        Ok(Value::Object(m))
    }

    /// Full integrity report: SQLite structure, hash chain, sealed payloads, journal/outbox pairing.
    pub fn verify_integrity(&self) -> Result<Value, String> {
        let sqlite: String = self.conn.query_row("PRAGMA integrity_check(1)", [], |r| r.get(0)).map_err(db_err)?;
        let orphans: i64 = self.conn.query_row("SELECT (SELECT COUNT(*) FROM journal WHERE op_id NOT IN (SELECT op_id FROM outbox)) + (SELECT COUNT(*) FROM outbox WHERE op_id NOT IN (SELECT op_id FROM journal))", [], |r| r.get(0)).map_err(db_err)?;
        let mut st = self.conn.prepare("SELECT op_id,company_id,app_id,actor_id,op_type,payload,payload_mac,local_at,prev_mac,mac FROM journal ORDER BY seq").map_err(db_err)?;
        let mut prev = GENESIS.to_string();
        let (mut count, mut first_bad) = (0i64, None::<String>);
        for row in st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?, r.get::<_, Vec<u8>>(5)?, r.get::<_, String>(6)?, r.get::<_, i64>(7)?, r.get::<_, String>(8)?, r.get::<_, String>(9)?))).map_err(db_err)? {
            let (op_id, company, app, actor, op_type, sealed, payload_mac, at, prev_mac, mac) = row.map_err(db_err)?;
            count += 1;
            let expected = self.keys.mac_b64(format!("{prev}|{op_id}|{company}|{app}|{actor}|{op_type}|{payload_mac}|{at}").as_bytes());
            let payload_ok = self.keys.open(&aad(&company, &op_id), &sealed).map(|p| self.keys.mac_b64(&p) == payload_mac).unwrap_or(false);
            if prev_mac != prev || mac != expected || !payload_ok {
                first_bad.get_or_insert(op_id);
            }
            prev = mac;
        }
        Ok(json!({ "sqlite": sqlite, "journalRows": count, "chainIntact": first_bad.is_none(), "firstBad": first_bad, "orphans": orphans, "tailMac": prev, "ok": sqlite == "ok" && first_bad.is_none() && orphans == 0 }))
    }
}

impl Store {
    /// Undelivered operations of companies other than `company`: a company change waits for them (F05-B CP0).
    pub fn foreign_pending(&self, company: &str) -> Result<i64, String> {
        self.conn.query_row("SELECT COUNT(*) FROM journal j JOIN outbox o USING(op_id) WHERE o.state<>'ACKNOWLEDGED' AND j.company_id<>?1", [company], |r| r.get(0)).map_err(db_err)
    }

    /// Supervised recovery export: every not-yet-acknowledged operation of `company` with its opened payload
    /// (F05-B CP0: never another company's operations).
    pub fn pending_export(&self, company: &str) -> Result<Vec<Value>, String> {
        let mut st = self.conn.prepare("SELECT j.seq,j.op_id,j.company_id,j.op_type,j.actor_id,j.local_at,j.payload,o.state FROM journal j JOIN outbox o USING(op_id) WHERE o.state<>'ACKNOWLEDGED' AND j.company_id=?1 ORDER BY j.seq").map_err(db_err)?;
        let rows = st.query_map([company], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?, r.get::<_, i64>(5)?, r.get::<_, Vec<u8>>(6)?, r.get::<_, String>(7)?))).map_err(db_err)?;
        let mut out = vec![];
        for row in rows {
            let (seq, op_id, company, op_type, actor, at, sealed, state) = row.map_err(db_err)?;
            let payload: Value = serde_json::from_slice(&self.keys.open(&aad(&company, &op_id), &sealed)?).map_err(|e| e.to_string())?;
            out.push(json!({ "seq": seq, "opId": op_id, "type": op_type, "actor": actor, "at": at, "state": state, "payload": payload }));
        }
        Ok(out)
    }
}
