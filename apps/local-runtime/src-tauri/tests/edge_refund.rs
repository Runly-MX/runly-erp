use ring::rand::SystemRandom;
use ring::signature::{Ed25519KeyPair, KeyPair};
use runly_local_runtime_lib::identity::{b64e, Trust, TrustKey};
use runly_local_runtime_lib::store::commerce_sync::{ack_message, ACK_VERSION};
use runly_local_runtime_lib::store::cart::sha_hex;
// Edge refunds: no autonomous rows; verified ack and authoritative snapshot gate drawer effects.
use runly_local_runtime_lib::store::cart::Who;
use runly_local_runtime_lib::store::journal::Actor;
use runly_local_runtime_lib::store::Store;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const MASTER: [u8; 32] = [7u8; 32];
fn dir(name: &str) -> PathBuf { let d = std::env::temp_dir().join(format!("runly-f02e2-{name}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap(); d }
fn open(d: &Path) -> Store { Store::open(&d.join("store.db"), &MASTER).unwrap() }
fn id(n: u32) -> String { format!("00000000-0000-4000-8000-{n:012}") }
fn who(user: &str) -> Who<'_> { Who { company: "co", outlet: "o1", terminal: "t1", user, can_discount: true, is_supervisor: false } }
fn actor(user: &str) -> Actor { Actor { user_id: user.into(), device_id: "dev".into(), instance_id: "inst".into(), company_id: "co".into(), app_id: "runly.pos".into(), grant_serial: 1, clock_high_water: 0 } }
fn count(s: &Store, t: &str) -> i64 { s.conn.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get(0)).unwrap() }
fn policy() -> Value { json!({ "version": 1, "windowDays": 30, "maxAmount": "5000.00", "nonReturnableProductIds": [], "supervisor": "ALWAYS", "cashLimit": "EXPECTED_CASH" }) }

fn row(item: &str, price: &str, rate: &str, track: Option<bool>) -> Value {
    json!({ "productId": format!("p-{item}"), "rows": [{ "id": item, "productId": format!("p-{item}"), "variantId": null, "sku": format!("SKU-{item}"), "barcode": format!("750{item}"), "name": format!("Producto {item}"), "variantLabel": null,
        "priceMinor": 100, "price": price, "currency": "MXN", "tax": { "rate": rate, "included": true }, "priceVersion": 1, "active": true, "trackStock": track }] })
}
fn hexsha(b: &[u8]) -> String { ring::digest::digest(&ring::digest::SHA256, b).as_ref().iter().map(|x| format!("{x:02x}")).collect() }
fn setup(d: &Path, folios: i64) -> Store {
    let mut s = open(d);
    let (g, f) = s.projection_begin("co", 1).unwrap();
    s.apply_projection_page("co", &[row("A", "33.33", "16.0000", Some(true)), row("E", "0.05", "0.0000", Some(false))], "c", g, 2).unwrap();
    s.projection_finish("co", &json!({ "count": 2, "digest": hexsha(b"p-A,p-E"), "variantCount": 0, "variantDigest": hexsha(b"") }), f, g, &json!({ "projectionVersion": 1, "outletId": "o1", "currency": "MXN" }), 3).unwrap();
    s.quota_install("co", "t1", &[json!({ "assignmentId": "q-A", "itemId": "A", "terminalId": "t1", "assigned": "20", "consumedKnown": "0", "version": 1, "expiresAt": null })], 5).unwrap();
    s.folio_install_series("co", &json!({ "seriesId": "s1", "code": "T1", "outletId": "o1", "terminalId": "t1", "generation": 1, "status": "ACTIVE" }), 5).unwrap();
    s.folio_install_lease("co", &json!({ "leaseId": "l1", "seriesId": "s1", "from": 1, "to": folios, "epoch": 0 }), 5).unwrap();
    s.till_open(&who("u1"), &actor("u1"), &id(1), "500.00", &json!([]), 1).unwrap();
    s
}
struct Instance { key: Ed25519KeyPair, trust: Trust }
fn instance() -> Instance {
    let pkcs8 = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap();
    let key = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
    let trust = Trust { instance_id: "inst".into(), keys: vec![TrustKey { kid: "k1".into(), public_key: b64e(key.public_key().as_ref()), endorsed_by: None }], recovery_key: None, trust_version: 1, min_grant_serial: 0, retired: vec![] };
    Instance { key, trust }
}
fn ack(i: &Instance, op: &Value, state: &str, code: Option<&str>) -> Value {
    let mut a = json!({ "v": ACK_VERSION, "opId": op["opId"], "entityId": "e", "payloadHash": op["hash"], "state": state, "centralRef": format!("ref:{}", op["seq"]), "reasonCode": code, "kid": "k1" });
    a["sig"] = json!(b64e(i.key.sign(ack_message("inst", "dev", &a).as_bytes()).as_ref()));
    a
}
fn sent(batch: &[Value]) -> Vec<(String, String)> { batch.iter().map(|o| (o["opId"].as_str().unwrap().to_string(), o["hash"].as_str().unwrap().to_string())).collect() }


fn remote_sale() -> Value {
    json!({ "saleId": id(99), "saleOpId": id(98), "terminalId": "other-register", "folio": "OTHER-00000001", "refundAuthority": "EDGE", "currency": "MXN", "refunds": [],
        "lines": [{ "lineId": "line-a", "returnedQuantity": "0.000" }],
        "receipt": { "saleId": id(99), "issuedAt": 10, "currency": "MXN", "totals": { "totalAmount": "99.99" }, "payments": [{"method":"CASH","amount":"99.99"}],
            "lines": [{ "lineId": "line-a", "quantity": "3.000", "totalAmount": "99.99", "taxAmount": "13.79", "snapshot": { "itemId": "A", "productId": "p-A", "variantId": null, "name": "Producto", "sku": "A", "unitPrice": "33.33", "tax": {"rate":"16","included":true} } }] } })
}
fn request(sale: &Value) -> Value {
    json!({ "attemptId": id(50), "saleId": sale["saleId"], "quoteHash": sha_hex(sale), "lines": [{ "lineId": "line-a", "qty": 1, "disposition": "DAMAGED" }], "reason": {"code":"DEFECT"} })
}
#[test]
fn remote_refund_has_no_local_financial_effect_until_verified_ack_and_edge_snapshot() {
    let d = dir("edge-ack");
    let mut s = setup(&d,500);
    let sale=remote_sale(); let req=request(&sale); let w=who("u1");
    s.printer_set(&w,&json!({ "version":0,"paper":80,"columns":48,"marginMm":0,"mode":"AUTO","printer":"Synthetic test printer" }),19).unwrap();
    for point in ["edge_refund_folio","edge_refund_intent"] {
        runly_local_runtime_lib::store::sale::set_fault(Some(point));
        assert_eq!(s.edge_refund_prepare(&w,&actor("u1"),&req,&sale,&policy(),"sup",&json!({}),20).unwrap_err(),format!("FAULT_INJECTED:{point}"));
        runly_local_runtime_lib::store::sale::set_fault(None);
        assert_eq!(count(&s,"edge_refund_intent"),0);assert_eq!(count(&s,"folio_issued"),0);assert_eq!(count(&s,"journal"),1);assert_eq!(count(&s,"outbox"),1);
    }
    let r=s.edge_refund_prepare(&w,&actor("u1"),&req,&sale,&policy(),"sup",&json!({}),20).unwrap();
    assert_eq!(r["state"],"PENDING_VERIFICATION");
    assert_eq!(count(&s,"sale"),0); assert_eq!(count(&s,"refund"),0);
    assert_eq!(s.till_current(&w,true).unwrap()["summary"]["expected"],"500.00");
    assert_eq!(count(&s,"print_job"),0);
    assert_eq!(s.edge_refund_prepare(&w,&actor("u1"),&req,&sale,&policy(),"sup",&json!({}),21).unwrap()["refundId"],r["refundId"]);
    let mut other=req.clone(); other["lines"][0]["qty"]=json!(2);
    assert_eq!(s.edge_refund_prepare(&w,&actor("u1"),&other,&sale,&policy(),"sup",&json!({}),22).unwrap_err(),"ATTEMPT_CONFLICT");
    assert_eq!(s.till_count(&w,"500.00",&json!([]),22).unwrap_err(),"UNRESOLVED_REFUND");
    assert_eq!(s.till_movement(&w,&actor("u1"),&id(54),"OUT","10.00",&json!({"reason":"Withdrawal"}),Some("sup"),22).unwrap_err(),"UNRESOLVED_REFUND");
    let batch=s.claim_commerce(100,100).unwrap(); let op=batch.iter().find(|o|o["opType"]=="commerce.refund.commit").unwrap();
    let receipt=op["attachments"]["receipt"].clone();
    let i=instance(); let mut forged=ack(&i,op,"APPLIED",None); forged["sig"]=json!(b64e(&[0u8;64]));
    s.apply_commerce_acks(&sent(&batch),&[forged],&i.trust,"dev",101).unwrap();
    assert_eq!(s.edge_refund_resolve(&w,&id(50),&sale,102).unwrap()["state"],"PENDING_VERIFICATION");
    s.apply_commerce_acks(&sent(&batch),&[ack(&i,op,"APPLIED",None)],&i.trust,"dev",103).unwrap();
    assert_eq!(s.edge_refund_resolve(&w,&id(50),&sale,104).unwrap()["state"],"PENDING_VERIFICATION","an ack alone does not provide the definitive server snapshot");
    let mut definitive=sale.clone(); definitive["refunds"]=json!([{ "receipt":receipt }]);
    runly_local_runtime_lib::store::sale::set_fault(Some("edge_refund_result"));
    assert_eq!(s.edge_refund_resolve(&w,&id(50),&definitive,105).unwrap_err(),"FAULT_INJECTED:edge_refund_result");
    runly_local_runtime_lib::store::sale::set_fault(None);
    assert_eq!(count(&s,"edge_refund_result"),0);assert_eq!(count(&s,"print_job"),0);
    assert_eq!(s.till_current(&w,true).unwrap()["summary"]["expected"],"500.00");
    let rr=s.edge_refund_resolve(&w,&id(50),&definitive,105).unwrap();
    assert_eq!(rr["state"],"CONFIRMED_EDGE"); assert_eq!(rr["total"],"33.33");
    assert_eq!(count(&s,"print_job"),1);
    assert_eq!(s.till_current(&w,true).unwrap()["summary"]["expected"],"466.67");
    assert_eq!(count(&s,"refund"),0); assert_eq!(count(&s,"sale"),0);
    let id=rr["refundId"].as_str().unwrap();
    assert_eq!(s.edge_refund_handover(&w,id,"DELIVERED",None,None,106).unwrap()["ok"],true);
    drop(s); let mut s=open(&d);
    assert_eq!(s.edge_refund_resolve(&w,&crate::id(50),&definitive,110).unwrap()["handover"],"DELIVERED");
    assert_eq!(s.till_current(&w,true).unwrap()["summary"]["expected"],"466.67");
    assert_eq!(count(&s,"edge_refund_result"),1);
    assert_eq!(count(&s,"print_job"),1,"recovery does not create a second automatic print intent");
    drop(s); std::fs::remove_dir_all(d).unwrap();
}
#[test]
fn stale_quote_bad_quantities_and_missing_policy_do_not_create_intents() {
    let d=dir("edge-negative"); let mut s=setup(&d,500); let sale=remote_sale(); let mut r=request(&sale); let w=who("u1");
    r["quoteHash"]=json!("wrong");
    assert_eq!(s.edge_refund_prepare(&w,&actor("u1"),&r,&sale,&policy(),"sup",&json!({}),20).unwrap_err(),"REFUND_STALE");
    r=request(&sale); r["lines"][0]["qty"]=json!(4);
    assert_eq!(runly_local_runtime_lib::store::edge_refund::selected_amount(&sale,&policy(),&json!([{"lineId":"line-a","qty":1}]),20).unwrap(),"33.33");
    assert_eq!(runly_local_runtime_lib::store::edge_refund::selected_amount(&sale,&policy(),&r["lines"],20).unwrap_err(),"REFUND_EXCEEDS_QUANTITY");
    assert_eq!(s.edge_refund_prepare(&w,&actor("u1"),&r,&sale,&policy(),"sup",&json!({}),20).unwrap_err(),"REFUND_EXCEEDS_QUANTITY");
    assert_eq!(count(&s,"edge_refund_intent"),0); assert_eq!(count(&s,"refund"),0);
    assert_eq!(s.edge_refund_prepare(&w,&actor("u1"),&request(&sale),&sale,&json!({}),"sup",&json!({}),20).unwrap_err(),"REFUND_POLICY_MISSING");
    drop(s); std::fs::remove_dir_all(d).unwrap();
}

#[test]
fn physical_cash_uncertainty_is_a_supervised_persistent_incident_and_never_a_cancellation(){
    let d=dir("edge-cash-incident");let mut s=setup(&d,500);let sale=remote_sale();let r=request(&sale);let w=who("u1");
    s.edge_refund_prepare(&w,&actor("u1"),&r,&sale,&policy(),"sup",&json!({}),20).unwrap();
    let incident=s.edge_refund_incident(&w,&id(50),"sup","Physical cash was handed over while the outcome was unknown",21).unwrap();
    assert_eq!(s.edge_refund_incident(&w,&id(50),"sup","Repeated report",22).unwrap()["incidentId"],incident["incidentId"]);
    assert_eq!(count(&s,"edge_refund_result"),0);assert_eq!(count(&s,"till_incident"),1);
    assert_eq!(s.till_current(&w,true).unwrap()["summary"]["expected"],"500.00");
    drop(s);let s=open(&d);
    let list=s.edge_operations(&w,&json!({}),true).unwrap();assert_eq!(list["items"][0]["cashIncident"],true);assert_eq!(list["items"][0]["state"],"PENDING_VERIFICATION");
    assert!(s.edge_operations(&w,&json!({}),false).unwrap()["items"].as_array().unwrap().is_empty(),"operator without refund permission never receives refund details");
    drop(s);std::fs::remove_dir_all(d).unwrap();
}

#[test]
fn rejected_refund_never_reaches_drawer_or_documents_and_review_remains_recoverable() {
    let d=dir("edge-rejected"); let mut s=setup(&d,500); let sale=remote_sale(); let r=request(&sale); let w=who("u1");
    s.edge_refund_prepare(&w,&actor("u1"),&r,&sale,&policy(),"sup",&json!({}),20).unwrap();
    let batch=s.claim_commerce(100,100).unwrap(); let op=batch.iter().find(|o|o["opType"]=="commerce.refund.commit").unwrap();
    let i=instance();
    s.apply_commerce_acks(&sent(&batch),&[ack(&i,op,"RECONCILE",Some("REFUND_STALE"))],&i.trust,"dev",101).unwrap();
    assert_eq!(s.edge_refund_resolve(&w,&id(50),&sale,102).unwrap()["state"],"IN_RECONCILIATION");
    assert_eq!(count(&s,"edge_refund_result"),0,"review is not a final local cancellation");
    let ops=count(&s,"journal");s.edge_refund_recheck(&w,&id(50),102).unwrap();assert_eq!(count(&s,"journal"),ops,"a manual result query never creates another operation");
    assert_eq!(s.till_current(&w,true).unwrap()["summary"]["expected"],"500.00");
    s.apply_commerce_acks(&sent(&batch),&[ack(&i,op,"REJECTED_AUTH",Some("REVOKED"))],&i.trust,"dev",103).unwrap();
    let out=s.edge_refund_resolve(&w,&id(50),&sale,104).unwrap();
    assert_eq!(out["state"],"REJECTED_EDGE");
    assert_eq!(count(&s,"cash_movement"),1); assert_eq!(count(&s,"print_job"),0); assert_eq!(count(&s,"commercial_identity"),0);
    assert!(s.edge_refund_receipt(&s.conn,&w,out["refundId"].as_str().unwrap(),true).is_err());
    drop(s); std::fs::remove_dir_all(d).unwrap();
}
