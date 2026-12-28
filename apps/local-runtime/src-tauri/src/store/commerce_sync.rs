//! F02-E: delivery of the terminal's commercial operations (cash sessions, sales with their receipt, cash movements,
//! closes) to the instance, and the revoked-device recovery package. Pure store operations; HTTP lives in commands.
//!   PENDING|RETRYABLE|RECONCILIATION_REQUIRED(due) --claim--> IN_FLIGHT --verified ack--> ACKNOWLEDGED | RETRYABLE
//!   (waiting for a dependency) | RECONCILIATION_REQUIRED (a person decides in the ERP) | CONFLICT (refused for good)
//! An ack only counts after its Ed25519 signature verifies against the PINNED trust and it names the exact op id and
//! content hash that was sent; anything else is treated as no answer (resend the same op, never a new one).
use super::cart::sha_hex;
use super::journal::aad_for;
use super::{db_err, Store};
use crate::identity::{b64d, b64e, verify_with, Trust};
use ring::{aead, agreement, digest, hkdf, rand::{SecureRandom, SystemRandom}};
use rusqlite::params;
use serde_json::{json, Value};

pub const COMMERCE_TYPES: [&str; 7] = ["commerce.session.open", "commerce.sale.commit", "commerce.cash.movement", "commerce.session.close", "commerce.refund.commit", "commerce.refund.release", "commerce.print.exception"];
pub const ACK_VERSION: &str = "runly.commerce-ack/v1";
pub const RECOVERY_TOKEN_VERSION: &str = "runly.commerce-recovery/v1";
pub const RECOVERY_PACKAGE_VERSION: &str = "runly.commerce-recovery-package/v1";
/// How often an operation in reconciliation asks the instance whether a person resolved it.
pub const RECONCILE_POLL_MS: i64 = 600_000;
const WAIT_MS: i64 = 30_000;
const TYPES_SQL: &str = "('commerce.session.open','commerce.sale.commit','commerce.cash.movement','commerce.session.close','commerce.refund.commit','commerce.refund.release','commerce.print.exception')";

/// Exponential backoff with jitter (up to +25%) so many terminals reconnecting at once do not retry in lockstep.
pub fn backoff_jitter(attempts: i64) -> i64 {
    let base = (super::sync::BACKOFF_BASE_MS << attempts.clamp(0, 9)).min(super::sync::BACKOFF_MAX_MS);
    let mut b = [0u8; 2];
    let _ = SystemRandom::new().fill(&mut b);
    base + (base / 4) * i64::from(u16::from_le_bytes(b)) / 65_535
}

pub fn ack_message(instance: &str, device: &str, a: &Value) -> String {
    [ACK_VERSION, instance, device, a["opId"].as_str().unwrap_or(""), a["entityId"].as_str().unwrap_or(""), a["payloadHash"].as_str().unwrap_or(""), a["state"].as_str().unwrap_or(""), a["centralRef"].as_str().unwrap_or("")].join("|")
}

/// Signature AND binding: the ack must be for this device, this op id and this exact content.
pub fn verify_ack(trust: &Trust, device: &str, op_id: &str, hash: &str, a: &Value) -> bool {
    if a["v"].as_str() != Some(ACK_VERSION) || a["opId"].as_str() != Some(op_id) || a["payloadHash"].as_str() != Some(hash) { return false; }
    let Some(key) = trust.keys.iter().find(|k| Some(k.kid.as_str()) == a["kid"].as_str()) else { return false };
    verify_with(&key.public_key, &ack_message(&trust.instance_id, device, a), a["sig"].as_str().unwrap_or(""))
}

/// F03-A: re-verifies an ack already recorded (audit, recovery of history) with current OR retired keys. Never used to
/// accept a new ack: a retired key must not be able to mark pending work as consolidated (that would drop it).
pub fn verify_ack_historical(trust: &Trust, device: &str, op_id: &str, hash: &str, a: &Value) -> bool {
    let all = Trust { keys: trust.keys.iter().chain(trust.retired.iter()).cloned().collect(), ..trust.clone() };
    verify_ack(&all, device, op_id, hash, a)
}

fn hex(b: &[u8]) -> String { b.iter().map(|x| format!("{x:02x}")).collect() }
pub fn package_message(p: &Value) -> String {
    let ct = p["ciphertext"].as_str().unwrap_or("");
    [RECOVERY_PACKAGE_VERSION, p["recoveryId"].as_str().unwrap_or(""), p["deviceId"].as_str().unwrap_or(""), &hex(digest::digest(&digest::SHA256, ct.as_bytes()).as_ref()),
        p["epk"].as_str().unwrap_or(""), p["nonce"].as_str().unwrap_or(""), &p["createdAt"].as_i64().unwrap_or(0).to_string()].join("|")
}

struct OkmLen(usize);
impl hkdf::KeyType for OkmLen { fn len(&self) -> usize { self.0 } }

/// X25519 (ephemeral) + HKDF-SHA256(salt=recoveryId, info=token version) + AES-256-GCM(aad=recoveryId|deviceId).
pub fn seal_recovery(recovery_key_b64: &str, recovery_id: &str, device_id: &str, plain: &[u8]) -> Result<(String, String, String), String> {
    let rng = SystemRandom::new();
    let eph = agreement::EphemeralPrivateKey::generate(&agreement::X25519, &rng).map_err(|_| "RNG")?;
    let epk = b64e(eph.compute_public_key().map_err(|_| "RNG")?.as_ref());
    let peer = agreement::UnparsedPublicKey::new(&agreement::X25519, b64d(recovery_key_b64).map_err(|_| "BAD_RECOVERY_KEY")?);
    let mut key = [0u8; 32];
    agreement::agree_ephemeral(eph, &peer, |shared| -> Result<(), ()> {
        let prk = hkdf::Salt::new(hkdf::HKDF_SHA256, recovery_id.as_bytes()).extract(shared);
        prk.expand(&[RECOVERY_TOKEN_VERSION.as_bytes()], OkmLen(32)).map_err(|_| ())?.fill(&mut key).map_err(|_| ())
    }).map_err(|_| "KEY_AGREEMENT")?.map_err(|_| "KEY_AGREEMENT")?;
    let sealing = aead::LessSafeKey::new(aead::UnboundKey::new(&aead::AES_256_GCM, &key).map_err(|_| "AEAD")?);
    let mut nonce = [0u8; 12];
    rng.fill(&mut nonce).map_err(|_| "RNG")?;
    let mut data = plain.to_vec();
    sealing.seal_in_place_append_tag(aead::Nonce::assume_unique_for_key(nonce), aead::Aad::from(format!("{recovery_id}|{device_id}").as_bytes()), &mut data).map_err(|_| "AEAD")?;
    Ok((epk, b64e(&nonce), b64e(&data)))
}

impl Store {
    fn commerce_op(&self, op_id: &str, op_type: &str, seq: i64, company: &str, sealed: &[u8]) -> Result<Value, String> {
        let payload: Value = serde_json::from_slice(&self.keys.open(&aad_for(company, op_id), sealed)?).map_err(|e| e.to_string())?;
        let mut op = json!({ "opId": op_id, "opType": op_type, "seq": seq, "payload": payload });
        if op_type == "commerce.sale.commit" {
            // The receipt the customer got travels with the sale; the instance checks it against receiptHash.
            let sale = payload["saleId"].as_str().ok_or("BAD_SALE")?;
            let (b, m): (Vec<u8>, String) = self.conn.query_row("SELECT receipt, receipt_mac FROM sale WHERE sale_id=?1", [sale], |r| Ok((r.get(0)?, r.get(1)?))).map_err(db_err)?;
            op["attachments"] = json!({ "receipt": self.open_json(&format!("receipt|{company}|{sale}"), &b, &m)? });
        }
        if op_type == "commerce.refund.commit" {
            // F02-E2: the refund receipt the customer got travels with the refund (checked against receiptHash).
            let id = payload["refundId"].as_str().ok_or("BAD_REFUND")?;
            let (b, m, edge): (Vec<u8>, String, bool) = self.conn.query_row("SELECT receipt,receipt_mac,0 FROM refund WHERE refund_id=?1 UNION ALL SELECT receipt,receipt_mac,1 FROM edge_refund_intent WHERE refund_id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?,r.get(2)?))).map_err(db_err)?;
            op["attachments"] = json!({ "receipt": self.open_json(&format!("{}|{company}|{id}",if edge { "edge-refund" } else { "refund" }), &b, &m)? });
        }
        op["hash"] = json!(sha_hex(&op["payload"]));
        Ok(op)
    }

    /// Due commercial operations in journal order, marked IN_FLIGHT in the same transaction. Operations in
    /// reconciliation are re-asked periodically (the reply tells whether a person resolved them).
    /// F03-E: an Edge this register delivers to was restored from a backup. No clock decides anything here: the
    /// register fixes, once per restore, its boundary (highest journal sequence when it learned of the restore), then
    /// walks its ACKNOWLEDGED commercial operations by sequence and asks the Edge which ones the restored database lacks.
    /// Returns (boundary, cursor, done).
    pub fn restore_begin(&mut self, restore_id: &str, now: i64) -> Result<(i64, i64, bool), String> {
        self.conn.execute("INSERT OR IGNORE INTO edge_restore(restore_id,boundary_seq,created_at) SELECT ?1, COALESCE(MAX(seq),0), ?2 FROM journal", params![restore_id, now]).map_err(db_err)?;
        self.conn.query_row("SELECT boundary_seq,cursor_seq,done FROM edge_restore WHERE restore_id=?1", [restore_id], |r| Ok((r.get(0)?, r.get(1)?, r.get::<_, i64>(2)? == 1))).map_err(db_err)
    }
    /// Next page of acknowledged commercial operations after the cursor (op id, seq, the content hash the ack verified).
    pub fn restore_page(&self, restore_id: &str, limit: i64) -> Result<Vec<Value>, String> {
        let cursor: i64 = self.conn.query_row("SELECT cursor_seq FROM edge_restore WHERE restore_id=?1", [restore_id], |r| r.get(0)).map_err(db_err)?;
        let mut st = self.conn.prepare(&format!("SELECT j.op_id,j.seq,a.payload_hash FROM outbox o JOIN journal j USING(op_id) JOIN commerce_ack a USING(op_id) WHERE o.state='ACKNOWLEDGED' AND j.seq>?1 AND j.op_type IN {TYPES_SQL} ORDER BY j.seq LIMIT ?2")).map_err(db_err)?;
        let v = st.query_map(params![cursor, limit.clamp(1, 500)], |r| Ok(json!({ "opId": r.get::<_, String>(0)?, "seq": r.get::<_, i64>(1)?, "hash": r.get::<_, String>(2)? }))).map_err(db_err)?
            .collect::<Result<Vec<_>, _>>().map_err(db_err)?;
        Ok(v)
    }
    /// Applies the Edge's answer for one page: the operations it lacks (or holds with other content) are delivered again
    /// with the same ids, folios and payloads; the cursor advances; the restore is done after the last page.
    pub fn restore_apply(&mut self, restore_id: &str, requeue: &[String], divergent: i64, cursor: i64, done: bool, now: i64) -> Result<i64, String> {
        let tx = self.conn.transaction().map_err(db_err)?;
        let mut n = 0;
        for id in requeue {
            n += tx.execute("UPDATE outbox SET state='PENDING', next_attempt_at=0, last_error='EDGE_RESTORED', updated_at=?2 WHERE op_id=?1 AND state='ACKNOWLEDGED'", params![id, now]).map_err(db_err)? as i64;
        }
        tx.execute("UPDATE edge_restore SET cursor_seq=MAX(cursor_seq,?2), requeued=requeued+?3, divergent=divergent+?4, done=?5 WHERE restore_id=?1", params![restore_id, cursor, n, divergent, done as i64]).map_err(db_err)?;
        if done { tx.execute("INSERT INTO runtime_meta(key,value) VALUES('edge_restore_seen',?1) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [restore_id]).map_err(db_err)?; }
        tx.commit().map_err(db_err)?;
        Ok(n)
    }
    /// Leases to re-declare to a restored issuer, with the evidence it signed when it granted them.
    pub fn restore_leases(&self, company: &str) -> Result<Vec<Value>, String> {
        let mut st = self.conn.prepare("SELECT lease_id,series_id,range_from,range_to,epoch,purpose,grant_evidence FROM folio_lease WHERE company_id=?1 AND status<>'REVOKED' ORDER BY range_from").map_err(db_err)?;
        let v = st.query_map([company], |r| Ok(json!({ "leaseId": r.get::<_, String>(0)?, "seriesId": r.get::<_, String>(1)?, "from": r.get::<_, i64>(2)?, "to": r.get::<_, i64>(3)?, "epoch": r.get::<_, i64>(4)?, "purpose": r.get::<_, String>(5)?,
            "evidence": r.get::<_, Option<String>>(6)?.and_then(|e| serde_json::from_str::<Value>(&e).ok()).unwrap_or(Value::Null) }))).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
        Ok(v)
    }
    /// A range the restored issuer REFUSED (no valid evidence, conflict): its numbers already issued stay issued, no new
    /// folio comes from it (the register asks for a fresh lease above its high-water mark).
    pub fn close_recovered_lease(&mut self, company: &str, lease: &str) -> Result<(), String> {
        self.conn.execute("UPDATE folio_lease SET status='EXHAUSTED' WHERE company_id=?1 AND lease_id=?2 AND status='ACTIVE'", [company, lease]).map_err(db_err)?;
        Ok(())
    }
    /// F03-D: highest folio number this register holds in any lease; lease requests carry it so an issuer restored from
    /// a backup never grants a range below it.
    pub fn folio_high_water(&self, company: &str) -> Result<i64, String> {
        self.conn.query_row("SELECT COALESCE(MAX(range_to),0) FROM folio_lease WHERE company_id=?1", [company], |r| r.get(0)).map_err(db_err)
    }
    pub fn claim_commerce(&mut self, now: i64, limit: i64) -> Result<Vec<Value>, String> {
        let tx = self.conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(db_err)?;
        let rows: Vec<(String, String, i64, String, Vec<u8>)> = {
            let mut st = tx.prepare(&format!("SELECT j.op_id,j.op_type,j.seq,j.company_id,j.payload FROM outbox o JOIN journal j USING(op_id) WHERE o.state IN ('PENDING','RETRYABLE','RECONCILIATION_REQUIRED') AND o.next_attempt_at<=?1 AND j.op_type IN {TYPES_SQL} ORDER BY j.seq LIMIT ?2")).map_err(db_err)?;
            let v = st.query_map(params![now, limit.clamp(1, 200)], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
            v
        };
        for (op_id, ..) in &rows {
            tx.execute("UPDATE outbox SET state='IN_FLIGHT', attempts=attempts+1, updated_at=?2 WHERE op_id=?1", params![op_id, now]).map_err(db_err)?;
        }
        tx.commit().map_err(db_err)?;
        // Built after the claim commits; a failure here leaves them IN_FLIGHT, which a restart turns back into RETRYABLE.
        rows.iter().map(|(op_id, op_type, seq, company, sealed)| self.commerce_op(op_id, op_type, *seq, company, sealed)).collect()
    }

    /// No usable answer (network, timeout, 5xx, authorization paused): the same ops stay resendable.
    pub fn commerce_failed(&self, sent: &[(String, String)], code: &str, delay: Option<i64>, now: i64) -> Result<(), String> {
        for (id, _) in sent {
            let attempts: i64 = self.conn.query_row("SELECT attempts FROM outbox WHERE op_id=?1", [id], |r| r.get(0)).map_err(db_err)?;
            self.conn.execute("UPDATE outbox SET state='RETRYABLE', last_error=?2, next_attempt_at=?3, updated_at=?4 WHERE op_id=?1 AND state='IN_FLIGHT'",
                params![id, code, now + delay.unwrap_or_else(|| backoff_jitter(attempts)), now]).map_err(db_err)?;
        }
        Ok(())
    }

    /// Applies verified acks. `sent` = (op id, content hash). Unverifiable or missing acks are "no answer".
    pub fn apply_commerce_acks(&mut self, sent: &[(String, String)], acks: &[Value], trust: &Trust, device: &str, now: i64) -> Result<Value, String> {
        let tx = self.conn.transaction().map_err(db_err)?;
        let mut tally = json!({ "acknowledged": 0, "waiting": 0, "reconcile": 0, "conflict": 0, "retry": 0, "invalidAck": 0 });
        let bump = |t: &mut Value, k: &str| { t[k] = json!(t[k].as_i64().unwrap_or(0) + 1); };
        for (id, hash) in sent {
            let ack = acks.iter().find(|a| a["opId"].as_str() == Some(id));
            let attempts: i64 = tx.query_row("SELECT attempts FROM outbox WHERE op_id=?1", [id], |r| r.get(0)).map_err(db_err)?;
            let Some(a) = ack.filter(|a| verify_ack(trust, device, id, hash, a)) else {
                if ack.is_some() { bump(&mut tally, "invalidAck"); }
                tx.execute("UPDATE outbox SET state='RETRYABLE', last_error=?2, next_attempt_at=?3, updated_at=?4 WHERE op_id=?1 AND state<>'ACKNOWLEDGED'",
                    params![id, if ack.is_some() { "ACK_INVALID" } else { "NO_ANSWER" }, now + backoff_jitter(attempts), now]).map_err(db_err)?;
                bump(&mut tally, "retry");
                continue;
            };
            tx.execute("INSERT INTO commerce_ack(op_id,state,central_ref,reason_code,reason,payload_hash,kid,sig,received_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)
                ON CONFLICT(op_id) DO UPDATE SET state=excluded.state, central_ref=excluded.central_ref, reason_code=excluded.reason_code, reason=excluded.reason, kid=excluded.kid, sig=excluded.sig, received_at=excluded.received_at",
                params![id, a["state"].as_str(), a["centralRef"].as_str(), a["reasonCode"].as_str(), a["reason"].as_str(), hash, a["kid"].as_str(), a["sig"].as_str(), now]).map_err(db_err)?;
            let code = a["reasonCode"].as_str();
            match a["state"].as_str().unwrap_or("") {
                "APPLIED" | "DUPLICATE" => {
                    tx.execute("UPDATE outbox SET state='ACKNOWLEDGED', acked_at=?2, updated_at=?2, last_error=NULL, remote_ref=?3 WHERE op_id=?1", params![id, now, a["centralRef"].as_str()]).map_err(db_err)?;
                    bump(&mut tally, "acknowledged");
                }
                "WAITING_DEPENDENCY" => {
                    tx.execute("UPDATE outbox SET state='RETRYABLE', last_error=?2, next_attempt_at=?3, updated_at=?4 WHERE op_id=?1 AND state<>'ACKNOWLEDGED'", params![id, code.unwrap_or("WAITING_DEPENDENCY"), now + WAIT_MS, now]).map_err(db_err)?;
                    bump(&mut tally, "waiting");
                }
                "RECONCILE" => {
                    tx.execute("UPDATE outbox SET state='RECONCILIATION_REQUIRED', last_error=?2, next_attempt_at=?3, updated_at=?4 WHERE op_id=?1 AND state<>'ACKNOWLEDGED'", params![id, code, now + RECONCILE_POLL_MS, now]).map_err(db_err)?;
                    bump(&mut tally, "reconcile");
                }
                // RESOLVED here means a reviewer rejected it; REJECTED_* are refusals of the content or the authority.
                _ => {
                    tx.execute("UPDATE outbox SET state='CONFLICT', last_error=?2, updated_at=?3 WHERE op_id=?1 AND state<>'ACKNOWLEDGED'", params![id, code.unwrap_or("REJECTED"), now]).map_err(db_err)?;
                    tx.execute("INSERT OR IGNORE INTO conflict(op_id,code,detail,created_at) VALUES(?1,?2,?3,?4)", params![id, code.unwrap_or("REJECTED"), a["reason"].as_str(), now]).map_err(db_err)?;
                    bump(&mut tally, "conflict");
                }
            }
        }
        tx.commit().map_err(db_err)?;
        Ok(tally)
    }

    /// Cashier-facing counters (spec section 21) for commercial operations only.
    pub fn commerce_status(&self) -> Result<Value, String> {
        let q = |sql: &str| -> Result<i64, String> { self.conn.query_row(&format!("SELECT COUNT(*) FROM outbox o JOIN journal j USING(op_id) WHERE j.op_type IN {TYPES_SQL} AND {sql}"), [], |r| r.get(0)).map_err(db_err) };
        let oldest: Option<i64> = self.conn.query_row(&format!("SELECT MIN(j.local_at) FROM outbox o JOIN journal j USING(op_id) WHERE j.op_type IN {TYPES_SQL} AND o.state NOT IN ('ACKNOWLEDGED','CONFLICT')"), [], |r| r.get(0)).map_err(db_err)?;
        let last_ack: Option<i64> = self.conn.query_row("SELECT MAX(received_at) FROM commerce_ack", [], |r| r.get(0)).map_err(db_err)?;
        let last_error: Option<String> = self.conn.query_row(&format!("SELECT o.last_error FROM outbox o JOIN journal j USING(op_id) WHERE j.op_type IN {TYPES_SQL} AND o.state IN ('RETRYABLE','IN_FLIGHT') ORDER BY o.updated_at DESC LIMIT 1"), [], |r| r.get(0)).ok().flatten();
        Ok(json!({
            "pending": q("o.state IN ('PENDING','RETRYABLE','IN_FLIGHT') AND COALESCE(o.last_error,'') NOT IN ('WAITING_DEPENDENCY','SESSION_PENDING','SALES_PENDING')")?,
            "waiting": q("o.state='RETRYABLE' AND o.last_error IN ('WAITING_DEPENDENCY','SESSION_PENDING','SALES_PENDING')")?,
            "reconcile": q("o.state='RECONCILIATION_REQUIRED'")?, "rejected": q("o.state='CONFLICT'")?, "consolidated": q("o.state='ACKNOWLEDGED'")?,
            "salesPending": q("j.op_type='commerce.sale.commit' AND o.state NOT IN ('ACKNOWLEDGED','CONFLICT')")?,
            "oldestPendingAt": oldest, "lastAckAt": last_ack, "lastError": last_error,
        }))
    }

    /// Per-sale consolidation state for the local history ("pendiente", "consolidada", "en conciliación").
    pub fn commerce_sale_states(&self, sale_ids: &[String]) -> Result<Value, String> {
        let mut m = serde_json::Map::new();
        for id in sale_ids {
            let row: Option<(String, Option<String>, Option<String>)> = self.conn.query_row("SELECT o.state, a.central_ref, o.last_error FROM sale s JOIN outbox o ON o.op_id=s.op_id LEFT JOIN commerce_ack a ON a.op_id=s.op_id WHERE s.sale_id=?1", [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).ok();
            if let Some((state, central, err)) = row { m.insert(id.clone(), json!({ "state": state, "centralRef": central, "reason": err })); }
        }
        Ok(Value::Object(m))
    }

    /// Everything the instance has not acknowledged (incl. reconciliation), with attachments, for a recovery package.
    pub fn recovery_ops(&self) -> Result<Vec<Value>, String> {
        let rows: Vec<(String, String, i64, String, Vec<u8>)> = {
            let mut st = self.conn.prepare(&format!("SELECT j.op_id,j.op_type,j.seq,j.company_id,j.payload FROM outbox o JOIN journal j USING(op_id) WHERE o.state NOT IN ('ACKNOWLEDGED','CONFLICT') AND j.op_type IN {TYPES_SQL} ORDER BY j.seq")).map_err(db_err)?;
            let v = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
            v
        };
        rows.into_iter().map(|(id, t, seq, c, s)| self.commerce_op(&id, &t, seq, &c, &s)).collect()
    }

    /// Anything of any company that the instance never received , not even in a delivered recovery package. A
    /// CONFLICT did arrive: the instance answered it and keeps the rejection.
    pub fn undelivered(&self) -> Result<i64, String> {
        self.conn.query_row("SELECT COUNT(*) FROM outbox o JOIN journal j USING(op_id) WHERE o.state NOT IN ('ACKNOWLEDGED','RECONCILIATION_REQUIRED','CONFLICT') \
            AND j.local_at>COALESCE((SELECT MAX(created_at) FROM commerce_recovery WHERE delivered=1),0)", [], |r| r.get(0)).map_err(db_err)
    }

    /// Commercial operations of `company` the instance never received, not even in a delivered recovery package.
    pub fn unrecovered(&self, company: &str) -> Result<i64, String> {
        self.conn.query_row(&format!("SELECT COUNT(*) FROM outbox o JOIN journal j USING(op_id) WHERE o.state IN ('PENDING','IN_FLIGHT','RETRYABLE') AND j.op_type IN {TYPES_SQL} AND j.company_id=?1 \
            AND j.local_at>COALESCE((SELECT MAX(created_at) FROM commerce_recovery WHERE delivered=1),0)"), [company], |r| r.get(0)).map_err(db_err)
    }
    pub fn recovery_record(&self, recovery_id: &str, ops: i64, package: &Value, now: i64) -> Result<(), String> {
        let text = package.to_string();
        let h = hex(digest::digest(&digest::SHA256, text.as_bytes()).as_ref());
        self.conn.execute("INSERT INTO commerce_recovery(recovery_id,ops,package_hash,package,created_at) VALUES(?1,?2,?3,?4,?5) ON CONFLICT(recovery_id) DO NOTHING", params![recovery_id, ops, h, text, now]).map_err(db_err)?;
        Ok(())
    }
    pub fn recovery_delivered(&self, recovery_id: &str, now: i64) -> Result<(), String> {
        self.conn.execute("UPDATE commerce_recovery SET delivered=1, delivered_at=?2 WHERE recovery_id=?1", params![recovery_id, now]).map_err(db_err)?;
        Ok(())
    }
    pub fn recovery_existing(&self, recovery_id: &str) -> Result<Option<(Value, i64)>, String> {
        let row: Option<(String, i64)> = self.conn.query_row("SELECT package, ops FROM commerce_recovery WHERE recovery_id=?1", [recovery_id], |r| Ok((r.get(0)?, r.get(1)?))).ok();
        row.map(|(p, n)| serde_json::from_str(&p).map(|v| (v, n)).map_err(|e| e.to_string())).transpose()
    }
}
