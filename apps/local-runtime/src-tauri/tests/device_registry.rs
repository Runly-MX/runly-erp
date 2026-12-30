//! F04-B: device registry, purposes and manual alternate, LAN transport policy and delivery, and the idempotent drawer ledger.
#![allow(dead_code)]
mod common;
use runly_local_runtime_lib::receipt::Line;
use runly_local_runtime_lib::store::cart::Who;
use runly_local_runtime_lib::store::journal::Actor;
use runly_local_runtime_lib::store::sale::set_fault;
use runly_local_runtime_lib::store::Store;
use serde_json::{json, Value};
use std::path::Path;

const MASTER: [u8; 32] = [7u8; 32];
fn dir(name: &str) -> common::TempDir { common::TempDir::new(std::env::temp_dir().join(format!("runly-f02d-{name}-{}", std::process::id())), true) }
fn open(d: &Path) -> Store { Store::open(&d.join("store.db"), &MASTER).unwrap() }
fn id(n: u32) -> String { format!("00000000-0000-4000-8000-{n:012}") }
fn who(user: &str) -> Who<'_> { Who { company: "co", outlet: "o1", terminal: "t1", user, can_discount: true, is_supervisor: false } }
fn actor(user: &str) -> Actor { Actor { user_id: user.into(), device_id: "dev".into(), instance_id: "inst".into(), company_id: "co".into(), app_id: "runly.pos".into(), grant_serial: 1, clock_high_water: 0 } }
fn count(s: &Store, t: &str) -> i64 { s.conn.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get(0)).unwrap() }
fn hexsha(b: &[u8]) -> String { ring::digest::digest(&ring::digest::SHA256, b).as_ref().iter().map(|x| format!("{x:02x}")).collect() }
fn text(lines: &[Line]) -> String { lines.iter().filter_map(|l| l.text().map(|x| x.0.to_string())).collect::<Vec<_>>().join("\n") }
/// Every table a sale or a reprint could touch commercially.
fn effects(s: &Store) -> Vec<i64> { ["sale", "sale_payment", "stock_consumption", "cash_movement", "journal", "commercial_identity", "folio_issued", "outbox"].iter().map(|t| s.conn.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get(0)).unwrap_or(-1)).collect() }

fn setup(d: &Path) -> Store {
    let mut s = open(d);
    let row = json!({ "productId": "p-A", "rows": [{ "id": "A", "productId": "p-A", "variantId": null, "sku": "SKU-A", "barcode": "750A", "name": "Producto A", "variantLabel": null,
        "priceMinor": 100, "price": "10.00", "currency": "MXN", "tax": { "rate": "16.0000", "included": false }, "priceVersion": 1, "active": true, "trackStock": false }] });
    let (g, f) = s.projection_begin("co", 1).unwrap();
    s.apply_projection_page("co", &[row], "c", g, 2).unwrap();
    s.projection_finish("co", &json!({ "count": 1, "digest": hexsha(b"p-A"), "variantCount": 0, "variantDigest": hexsha(b"") }), f, g, &json!({ "projectionVersion": 1, "outletId": "o1", "currency": "MXN" }), 3).unwrap();
    s.folio_install_series("co", &json!({ "seriesId": "s1", "code": "T1", "outletId": "o1", "terminalId": "t1", "generation": 1, "status": "ACTIVE" }), 5).unwrap();
    s.folio_install_lease("co", &json!({ "leaseId": "l1", "seriesId": "s1", "from": 1, "to": 500, "epoch": 0 }), 5).unwrap();
    s.till_open(&who("u1"), &actor("u1"), &id(1), "100.00", &json!([]), 1).unwrap();
    s
}
fn sell(s: &mut Store, n: u32, at: i64) -> Value {
    let w = who("u1");
    let c = id(n);
    s.cart_create(&w, &id(10_000 + n), &c, at).unwrap();
    s.cart_add(&w, &c, &id(20_000 + n), Some("SKU-A"), None, 1, at).unwrap();
    let total = s.cart_get(&w, &c, at).unwrap()["totals"]["totalAmount"].as_str().unwrap().to_string();
    let hash = s.cart_prepare(&w, &c, &id(30_000 + n), &total, at).unwrap()["preparedHash"].as_str().unwrap().to_string();
    s.charge_begin(&w, &id(40_000 + n), &c, &hash, at).unwrap();
    s.charge_confirm(&w, &actor("u1"), &id(40_000 + n), &json!([{ "method": "CASH", "tendered": "1000.00" }]), &json!({ "cashierName": "Ana" }), 1, at).unwrap()
}
fn tcp(s: &mut Store, name: &str, port: i64, now: i64) -> String {
    s.device_save(&who("u1"), &json!({ "kind": "PRINTER", "name": name, "transport": "TCP", "host": "127.0.0.1", "port": port, "profile": "generic-80" }), Some("127.0.0.1".into()), true, now).unwrap()["device"]["deviceId"].as_str().unwrap().to_string()
}

#[test]
fn lan_policy_refuses_what_a_receipt_printer_never_is() {
    use runly_local_runtime_lib::transport::*;
    use std::net::IpAddr;
    let ip = |s: &str| s.parse::<IpAddr>().unwrap();
    assert!(ip_allowed(ip("192.168.1.50"), false).is_ok() && ip_allowed(ip("10.0.0.7"), false).is_ok() && ip_allowed(ip("172.16.4.2"), false).is_ok());
    for bad in ["8.8.8.8", "127.0.0.1", "169.254.1.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "::1", "2001:4860:4860::8888"] { assert!(ip_allowed(ip(bad), false).is_err(), "{bad}"); }
    assert!(port_allowed(9100).is_ok() && port_allowed(9109).is_ok());
    for p in [0, 22, 80, 443, 3389, 9099, 9110] { assert!(port_allowed(p).is_err(), "{p}"); }
    // A name that resolves to one private and one public address is refused whole (DNS rebinding hides there).
    let mixed = |_: &str, _: u16| vec![ip("192.168.1.9"), ip("8.8.8.8")];
    assert_eq!(validate_destination("printer.lan", 9100, &mixed, false).unwrap_err(), "DEST_NOT_PRIVATE");
    let good = |_: &str, _: u16| vec![ip("192.168.1.9")];
    assert_eq!(validate_destination("printer.lan", 9100, &good, false).unwrap(), ip("192.168.1.9"));
    assert_eq!(validate_destination("printer.lan", 8080, &good, false).unwrap_err(), "DEST_PORT_NOT_ALLOWED");
    assert_eq!(validate_destination("a b;rm", 9100, &good, false).unwrap_err(), "DEST_HOST_INVALID");
    assert_eq!(validate_destination("nada.lan", 9100, &|_: &str, _: u16| vec![], false).unwrap_err(), "DEST_UNRESOLVED");
    assert!(is_uncertain("TCP_WRITE_PARTIAL") && is_uncertain("BT_LINK_LOST_AFTER_WRITE") && !is_uncertain("TCP_CONNECT_REFUSED"));
}

#[test]
fn tcp_delivers_every_byte_refuses_closed_ports_and_serializes_one_target() {
    use runly_local_runtime_lib::transport::*;
    use std::io::Read;
    let l = std::net::TcpListener::bind("127.0.0.1:9104").unwrap();
    let rx = std::thread::spawn(move || { let mut all = vec![]; for _ in 0..2 { let (mut c, _) = l.accept().unwrap(); let mut b = vec![]; c.read_to_end(&mut b).unwrap(); all.push(b); } all });
    let n = Net { ip: "127.0.0.1", port: 9104, connect_ms: 2000, write_ms: 2000 };
    let (a, b) = (vec![0x1bu8; 3000], vec![0x42u8; 5000]);
    std::thread::scope(|sc| { sc.spawn(|| send_tcp(&n, &a).unwrap()); sc.spawn(|| send_tcp(&n, &b).unwrap()); });
    let got = rx.join().unwrap();
    assert!(got.iter().any(|g| g == &a) && got.iter().any(|g| g == &b), "each document arrives whole, never interleaved");
    assert_eq!(send_tcp(&Net { ip: "127.0.0.1", port: 9105, connect_ms: 4000, write_ms: 500 }, b"x").unwrap_err(), "TCP_CONNECT_REFUSED");
    assert_eq!(send_tcp(&Net { ip: "8.8.8.8", port: 9100, connect_ms: 500, write_ms: 500 }, b"x").unwrap_err(), "DEST_NOT_PRIVATE");
    assert_eq!(send_tcp(&Net { ip: "127.0.0.1", port: 9104, connect_ms: 500, write_ms: 500 }, &[]).unwrap_err(), "RAW_PAYLOAD_SIZE");
    assert!(probe_tcp(&Net { ip: "127.0.0.1", port: 9105, connect_ms: 300, write_ms: 0 }).is_err());
}

#[test]
fn automatic_printing_works_with_only_a_network_printer() {
    let d = dir("autolan");
    let mut s = setup(&d);
    let w = who("u1");
    let auto = json!({ "printer": null, "paper": 80, "mode": "AUTO", "version": 0 });
    assert_eq!(s.printer_set(&w, &auto, 9).unwrap_err(), "PRINTER_REQUIRED");
    let p = tcp(&mut s, "Mostrador", 9103, 10);
    s.role_set(&w, "SALE", Some(&p), None, 11).unwrap();
    s.printer_set(&w, &auto, 12).unwrap();
    let sale = sell(&mut s, 1, 20)["saleId"].as_str().unwrap().to_string();
    let (job, origin): (String, String) = s.conn.query_row("SELECT job_id,origin FROM print_job WHERE doc_id=?1", [&sale], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
    let t = s.print_claim(&w, &job, 22).unwrap();
    assert_eq!((origin.as_str(), t.adapter.as_str(), t.port), ("AUTO", "ESCPOS_TCP", 9103));
    // A purpose without a printer creates no automatic job: nothing would ever print it.
    assert_eq!(s.auto_printer(&s.conn, &w, "REFUND").unwrap(), None);
}

#[test]
fn purposes_use_their_printer_and_the_alternate_is_manual_and_never_for_an_uncertain_job() {
    let d = dir("roles");
    let mut s = setup(&d);
    let w = who("u1");
    let (p1, p2) = (tcp(&mut s, "Caja", 9101, 10), tcp(&mut s, "Cocina", 9102, 11));
    assert_eq!(s.role_set(&w, "SALE", Some(&p1), Some(&p1), 12).unwrap_err(), "ALTERNATE_SAME");
    s.role_set(&w, "SALE", Some(&p1), Some(&p2), 12).unwrap();
    assert_eq!(s.role_set(&w, "KITCHEN", Some(&p1), None, 12).unwrap_err(), "INVALID_ARG:purpose");
    let sale = sell(&mut s, 1, 20)["saleId"].as_str().unwrap().to_string();
    let j = s.job_enqueue(&w, "SALE", Some(&sale), "MANUAL", None, 21).unwrap();
    let t = s.print_claim(&w, &j, 22).unwrap();
    assert_eq!((t.adapter.as_str(), t.port, t.device_id.as_deref()), ("ESCPOS_TCP", 9101, Some(p1.as_str())));
    assert!(t.bytes.as_ref().is_some_and(|b| b.len() > 20), "bytes come from the one ESC/POS generator");
    // The link dropped mid-send: the job is UNKNOWN and cannot move to the other printer until a person decides.
    s.print_finish(&w, &j, &Err("TCP_WRITE_PARTIAL".into()), 23).unwrap();
    assert_eq!(s.job_get(&w, &j).unwrap()["state"], json!("UNKNOWN"));
    assert_eq!(s.job_reassign(&w, &j, 24).unwrap_err(), "RESOLVE_FIRST");
    s.print_resolve(&Who { is_supervisor: true, ..who("s1") }, &j, "NOT_PRINTED", 25).unwrap();
    let before = count(&s, "sale") + count(&s, "sale_payment") + count(&s, "cash_movement") + count(&s, "folio_issued");
    let moved = s.job_reassign(&w, &j, 26).unwrap();
    let nj = moved["jobId"].as_str().unwrap();
    assert_eq!(s.job_get(&w, &j).unwrap()["state"], json!("CANCELLED"));
    let t2 = s.print_claim(&w, nj, 27).unwrap();
    assert_eq!((t2.port, t2.device_id.as_deref()), (9102, Some(p2.as_str())));
    assert_eq!(before, count(&s, "sale") + count(&s, "sale_payment") + count(&s, "cash_movement") + count(&s, "folio_issued"), "an alternate printer creates no sale, payment, movement or folio");
    // Another terminal's device is not reachable from this one.
    let other = Who { company: "co", outlet: "o1", terminal: "t2", user: "u1", can_discount: true, is_supervisor: false };
    assert_eq!(s.role_set(&other, "SALE", Some(&p1), None, 30).unwrap_err(), "DEVICE_NOT_FOUND");
    // A device gone from the roles falls back to the terminal printer instead of failing the sale.
    s.device_disable(&w, &p1, 1, 31).unwrap();
    assert_eq!(s.roles_json(&w).unwrap().as_array().unwrap().len(), 0);
}

#[test]
fn the_drawer_opens_once_per_confirmed_cash_event_and_never_from_reprints_or_repeats() {
    let d = dir("drawer");
    let mut s = setup(&d);
    let w = who("u1");
    let p1 = tcp(&mut s, "Caja", 9103, 10);
    assert_eq!(s.device_save(&w, &json!({ "kind": "DRAWER", "name": "Cajon", "parentDeviceId": "nope" }), None, true, 11).unwrap_err(), "DRAWER_PARENT");
    assert_eq!(s.device_save(&w, &json!({ "kind": "DRAWER", "name": "Cajon", "parentDeviceId": p1, "drawerPin": 7 }), None, true, 11).is_err(), true);
    s.device_save(&w, &json!({ "kind": "DRAWER", "name": "Cajon", "parentDeviceId": p1, "openOn": ["SALE", "OUT"] }), None, true, 12).unwrap();
    assert_eq!(s.device_save(&w, &json!({ "kind": "DRAWER", "name": "Otro", "parentDeviceId": p1 }), None, true, 13).unwrap_err(), "DRAWER_ALREADY");
    let sale = sell(&mut s, 1, 20)["saleId"].as_str().unwrap().to_string();
    assert_eq!(count(&s, "device_action"), 1, "a confirmed cash sale queues exactly one opening");
    // Reprint, preview, replay of the same charge: nothing new.
    s.job_enqueue(&w, "SALE", Some(&sale), "REPRINT", Some("copia"), 21).unwrap();
    s.charge_confirm(&w, &actor("u1"), &id(40_001), &json!([{ "method": "CASH", "tendered": "1000.00" }]), &json!({ "cashierName": "Ana" }), 1, 22).unwrap();
    assert_eq!(count(&s, "device_action"), 1);
    let ids = s.actions_pending(&w, 25).unwrap();
    assert_eq!(ids.len(), 1);
    let t = s.action_claim(&w, &ids[0], 26).unwrap();
    assert_eq!(&t.bytes.clone().unwrap()[..2], &[0x1b, 0x70], "ESC p pulse, bounded by the profile");
    assert_eq!(s.action_claim(&w, &ids[0], 27).unwrap_err(), "ACTION_NOT_DISPATCHABLE:SENDING");
    // Link lost after the write: unknown, never repeated by the system, only a person decides.
    s.action_finish(&w, &ids[0], &Err("TCP_WRITE_TIMEOUT".into()), 28).unwrap();
    assert_eq!(s.action_get(&w, &ids[0]).unwrap()["state"], json!("UNKNOWN"));
    assert!(s.actions_pending(&w, 29).unwrap().is_empty());
    assert_eq!(s.action_resolve(&w, &ids[0], "OPENED", 30).unwrap()["state"], json!("CONFIRMED"));
    // Manual opening: reason + supervisor; the request id makes a double Enter the same action; no cash movement.
    let m = count(&s, "cash_movement");
    assert_eq!(s.drawer_manual(&w, &id(900), "cambio", None, 40).unwrap_err(), "SUPERVISOR_REQUIRED");
    assert_eq!(s.drawer_manual(&w, &id(900), "x", Some("sup"), 40).unwrap_err(), "REASON_REQUIRED");
    let a = s.drawer_manual(&w, &id(900), "cambio de billete", Some("sup"), 41).unwrap();
    let b = s.drawer_manual(&w, &id(900), "cambio de billete", Some("sup"), 42).unwrap();
    assert_eq!((a["replayed"].clone(), b["replayed"].clone()), (json!(false), json!(true)));
    assert_eq!(count(&s, "device_action"), 2);
    assert_eq!(m, count(&s, "cash_movement"));
    // An automatic pulse that waited too long is closed, never opened late.
    sell(&mut s, 2, 100);
    assert!(s.actions_pending(&w, 100 + 200_000).unwrap().len() <= 1);
    let stale: i64 = s.conn.query_row("SELECT COUNT(*) FROM device_action WHERE error='EXPIRED_NOT_SENT'", [], |r| r.get(0)).unwrap();
    assert_eq!(stale, 1);
    // A pulse that was SENDING when the process died is UNKNOWN on restart.
    let a3 = s.drawer_manual(&w, &id(901), "otra vez", Some("sup"), 300_000).unwrap()["actionId"].as_str().unwrap().to_string();
    s.action_claim(&w, &a3, 300_001).unwrap();
    drop(s);
    let s2 = open(&d);
    s2.action_recover().unwrap();
    assert_eq!(s2.action_get(&w, &a3).unwrap()["state"], json!("UNKNOWN"));
}

#[test]
fn resolving_an_uncertain_print_needs_a_supervisor_and_a_resend_is_a_new_linked_job() {
    let d = dir("resolve-auth");
    let mut s = setup(&d);
    let (w, sup) = (who("u1"), Who { is_supervisor: true, ..who("s1") });
    let p1 = tcp(&mut s, "Caja", 9101, 10);
    s.role_set(&w, "SALE", Some(&p1), None, 11).unwrap();
    let sale = sell(&mut s, 1, 20)["saleId"].as_str().unwrap().to_string();
    let j = s.job_enqueue(&w, "SALE", Some(&sale), "MANUAL", None, 21).unwrap();
    s.print_claim(&w, &j, 22).unwrap();
    s.print_finish(&w, &j, &Err("TCP_WRITE_TIMEOUT".into()), 23).unwrap();
    assert_eq!(s.job_get(&w, &j).unwrap()["state"], json!("UNKNOWN"));
    // Reading receipts is not deciding paper: an operator cannot resolve, cancel or resend an UNKNOWN job.
    for o in ["PRINTED", "NOT_PRINTED", "CANCEL"] { assert_eq!(s.print_resolve(&w, &j, o, 24).unwrap_err(), "SUPERVISOR_REQUIRED", "{o}"); }
    assert_eq!(s.job_replace(&w, &j, false, 24).unwrap_err(), "RESOLVE_FIRST");
    assert!(s.print_claim(&w, &j, 24).unwrap_err().starts_with("JOB_NOT_DISPATCHABLE:UNKNOWN"));
    // Another terminal never reaches this job, supervisor or not.
    let other = Who { terminal: "t2", ..sup };
    assert_eq!(s.print_resolve(&other, &j, "NOT_PRINTED", 25).unwrap_err(), "JOB_NOT_FOUND");
    assert_eq!(s.job_replace(&other, &j, false, 25).unwrap_err(), "JOB_NOT_FOUND");
    let before = effects(&s);
    // The supervisor's decision closes the job and prints nothing.
    let r = s.print_resolve(&sup, &j, "NOT_PRINTED", 26).unwrap();
    assert_eq!((r["state"].as_str(), r["error"].as_str(), r["resolvedBy"].as_str()), (Some("CANCELLED"), Some("RESOLVED_NOT_PRINTED"), Some("s1")));
    assert_eq!(count(&s, "print_job"), 1, "resolving creates no job and sends nothing");
    assert!(s.print_resolve(&sup, &j, "PRINTED", 27).unwrap_err().starts_with("INVALID_TRANSITION"), "a resolution is final");
    assert!(s.print_claim(&w, &j, 27).unwrap_err().starts_with("JOB_NOT_DISPATCHABLE"), "the closed job is never sent again");
    // The resend is explicit: a new job linked to the old one, once, as the original (nothing else may have printed).
    let nj = s.job_replace(&w, &j, false, 28).unwrap()["jobId"].as_str().unwrap().to_string();
    assert_eq!(s.job_replace(&w, &j, false, 29).unwrap_err(), "ALREADY_REPLACED");
    assert_eq!(s.job_get(&w, &j).unwrap()["replacedBy"].as_str(), Some(nj.as_str()), "the screen learns the resend is spent");
    assert!(s.job_get(&w, &nj).unwrap()["replacedBy"].is_null());
    let link: Option<String> = s.conn.query_row("SELECT replaces_job FROM print_job WHERE job_id=?1", [&nj], |r| r.get(0)).unwrap();
    assert_eq!(link.as_deref(), Some(j.as_str()));
    let t = s.print_claim(&w, &nj, 30).unwrap();
    assert_eq!(t.device_id.as_deref(), Some(p1.as_str()));
    assert!(s.job_get(&w, &nj).unwrap()["note"].as_str().unwrap_or("").starts_with("Reenvio del trabajo"));
    assert_eq!(before, effects(&s), "resolution and resend create no sale, payment, movement, folio or journal row");
    // The audit trail of the first job survives: resolver, reason and the row itself.
    assert_eq!(s.job_get(&w, &j).unwrap()["resolvedBy"], json!("s1"));
    assert!(s.conn.execute("DELETE FROM print_job WHERE job_id=?1", [&j]).is_err());
    // Visual confirmation of a SUBMITTED job stays with the operator; saying it did NOT come out does not.
    s.print_finish(&w, &nj, &Ok(1), 31).unwrap();
    assert_eq!(s.print_resolve(&w, &nj, "NOT_PRINTED", 32).unwrap_err(), "SUPERVISOR_REQUIRED");
    assert_eq!(s.print_resolve(&w, &nj, "PRINTED", 33).unwrap()["state"], json!("PRINTED_CONFIRMED"));
}
