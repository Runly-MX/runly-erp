//! Outbox delivery state machine. Pure store operations: the HTTP exchange lives in the command layer, which
//! never holds the runtime lock while the network is in use.
//!   PENDING|RETRYABLE --claim--> IN_FLIGHT --reply--> ACKNOWLEDGED | CONFLICT | RECONCILIATION_REQUIRED | RETRYABLE
//! Delivery is idempotent by op id: an unknown outcome (lost reply, crash) is resolved by resending the same op,
//! and the remote answers DUPLICATE for what it already has.
use super::journal::aad_for;
use super::{db_err, Store};
use rusqlite::params;
use serde_json::{json, Value};

pub const BACKOFF_BASE_MS: i64 = 1_000;
pub const BACKOFF_MAX_MS: i64 = 300_000;

fn backoff(attempts: i64) -> i64 {
    (BACKOFF_BASE_MS << attempts.clamp(0, 9)).min(BACKOFF_MAX_MS)
}

impl Store {
    /// A crash or kill while IN_FLIGHT leaves an unknown outcome; those ops go back to RETRYABLE (same op id).
    pub fn recover_in_flight(&self, now: i64) -> Result<i64, String> {
        Ok(self.conn.execute("UPDATE outbox SET state='RETRYABLE', next_attempt_at=?1, updated_at=?1, last_error=COALESCE(last_error,'INTERRUPTED') WHERE state='IN_FLIGHT'", [now]).map_err(db_err)? as i64)
    }

    /// Oldest due operations first, marked IN_FLIGHT in the same transaction that selects them. Commercial operations
    /// (`commerce.*`: sales, payments, cash, sessions) stay PENDING for the dedicated F02-E protocol; the generic
    /// push would misread them.
    pub fn claim_batch(&mut self, now: i64, limit: i64) -> Result<Vec<Value>, String> {
        let tx = self.conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(db_err)?;
        let rows: Vec<(i64, String, String, String, String, i64, String, String, Vec<u8>, i64)> = {
            let mut st = tx.prepare("SELECT j.seq,j.op_id,j.op_type,j.company_id,j.app_id,j.contract_version,j.actor_id,j.device_id,j.payload,j.local_at FROM outbox o JOIN journal j USING(op_id) WHERE o.state IN ('PENDING','RETRYABLE') AND o.next_attempt_at<=?1 AND j.op_type NOT LIKE 'commerce.%' ORDER BY j.seq LIMIT ?2").map_err(db_err)?;
            let v = st.query_map(params![now, limit.clamp(1, 100)], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?, r.get(9)?))).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
            v
        };
        let mut out = vec![];
        for (seq, op_id, op_type, company, app, version, actor, device, sealed, at) in rows {
            tx.execute("UPDATE outbox SET state='IN_FLIGHT', attempts=attempts+1, updated_at=?2 WHERE op_id=?1", params![op_id, now]).map_err(db_err)?;
            let payload: Value = serde_json::from_slice(&self.keys.open(&aad_for(&company, &op_id), &sealed)?).map_err(|e| e.to_string())?;
            out.push(json!({ "seq": seq, "opId": op_id, "type": op_type, "companyId": company, "appId": app, "contractVersion": version, "actorId": actor, "deviceId": device, "localAt": at, "payload": payload }));
        }
        tx.commit().map_err(db_err)?;
        Ok(out)
    }

    /// Transport failure: nothing is known about the outcome, so the batch stays resendable with backoff.
    pub fn push_failed(&self, op_ids: &[String], code: &str, now: i64) -> Result<(), String> {
        for id in op_ids {
            let attempts: i64 = self.conn.query_row("SELECT attempts FROM outbox WHERE op_id=?1", [id], |r| r.get(0)).map_err(db_err)?;
            self.conn.execute("UPDATE outbox SET state='RETRYABLE', last_error=?2, next_attempt_at=?3, updated_at=?4 WHERE op_id=?1 AND state='IN_FLIGHT'", params![id, code, now + backoff(attempts), now]).map_err(db_err)?;
        }
        Ok(())
    }

    /// Per-operation results. Anything the remote did not answer for goes back to RETRYABLE, never silently lost.
    pub fn apply_push_reply(&mut self, sent: &[String], reply: &Value, local_max_seq: i64, now: i64) -> Result<Value, String> {
        let results = reply["results"].as_array().ok_or("BAD_REPLY")?;
        let tx = self.conn.transaction().map_err(db_err)?;
        let (mut acked, mut conflicts, mut retry) = (0, 0, 0);
        for id in sent {
            let res = results.iter().find(|r| r["opId"].as_str() == Some(id));
            match res.and_then(|r| r["status"].as_str()) {
                Some("ACKED") | Some("DUPLICATE") => {
                    tx.execute("UPDATE outbox SET state='ACKNOWLEDGED', acked_at=?2, updated_at=?2, last_error=NULL, remote_ref=?3 WHERE op_id=?1", params![id, now, res.and_then(|r| r["remoteRef"].as_str())]).map_err(db_err)?;
                    acked += 1;
                }
                Some("CONFLICT") => {
                    let r = res.unwrap();
                    tx.execute("UPDATE outbox SET state='CONFLICT', updated_at=?2, last_error=?3 WHERE op_id=?1", params![id, now, r["code"].as_str()]).map_err(db_err)?;
                    tx.execute("INSERT OR IGNORE INTO conflict(op_id,code,detail,created_at) VALUES(?1,?2,?3,?4)", params![id, r["code"].as_str().unwrap_or("CONFLICT"), r["detail"].as_str(), now]).map_err(db_err)?;
                    conflicts += 1;
                }
                Some("REJECTED") => {
                    tx.execute("UPDATE outbox SET state='RECONCILIATION_REQUIRED', updated_at=?2, last_error=?3 WHERE op_id=?1", params![id, now, res.unwrap()["code"].as_str()]).map_err(db_err)?;
                    conflicts += 1;
                }
                _ => {
                    let attempts: i64 = tx.query_row("SELECT attempts FROM outbox WHERE op_id=?1", [id], |r| r.get(0)).map_err(db_err)?;
                    tx.execute("UPDATE outbox SET state='RETRYABLE', last_error='NO_ANSWER', next_attempt_at=?2, updated_at=?3 WHERE op_id=?1", params![id, now + backoff(attempts), now]).map_err(db_err)?;
                    retry += 1;
                }
            }
        }
        // The remote has seen operations of this device that the local journal does not have: a restored backup.
        let behind = reply["maxSeq"].as_i64().map_or(false, |m| m > local_max_seq);
        if behind {
            tx.execute("INSERT INTO runtime_meta(key,value) VALUES('reconcile','RESTORE_BEHIND_REMOTE') ON CONFLICT(key) DO UPDATE SET value=excluded.value", []).map_err(db_err)?;
        }
        tx.commit().map_err(db_err)?;
        Ok(json!({ "acked": acked, "conflicts": conflicts, "retry": retry, "reconcile": behind }))
    }

    pub fn max_seq(&self) -> Result<i64, String> {
        self.conn.query_row("SELECT COALESCE(MAX(seq),0) FROM journal", [], |r| r.get(0)).map_err(db_err)
    }

    pub fn sync_status(&self, company: &str, now: i64) -> Result<Value, String> {
        let next: Option<i64> = self.conn.query_row("SELECT MIN(next_attempt_at) FROM outbox WHERE state IN ('PENDING','RETRYABLE')", [], |r| r.get(0)).map_err(db_err)?;
        Ok(json!({
            "counts": self.outbox_counts()?, "catalogCursor": self.cursor(company, "catalog")?, "catalogItems": self.catalog_count(company)?, "projection": self.projection_status(company)?,
            "lastAckAt": self.conn.query_row("SELECT MAX(acked_at) FROM outbox", [], |r| r.get::<_, Option<i64>>(0)).map_err(db_err)?,
            "nextAttemptAt": next, "reconcile": self.meta("reconcile")?, "now": now, "commerce": self.commerce_status()?,
        }))
    }
}
