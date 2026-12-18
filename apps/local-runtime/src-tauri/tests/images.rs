//! AirFlow D2 photos on real SQLite: the projection keeps each row's image ref; the cache stores only verified WebP,
//! serves data: URLs, drops damaged entries, forgets photos the catalog no longer names and respects its cap.
use runly_local_runtime_lib::store::Store;
use serde_json::json;
use std::path::{Path, PathBuf};

const MASTER: [u8; 32] = [9u8; 32];
const REF_A: &str = "11111111-1111-4111-8111-111111111111.3";
const REF_B: &str = "22222222-2222-4222-8222-222222222222.1";
fn dir(name: &str) -> PathBuf { let d = std::env::temp_dir().join(format!("runly-img-{name}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap(); d }
fn hexsha(b: &[u8]) -> String { ring::digest::digest(&ring::digest::SHA256, b).as_ref().iter().map(|x| format!("{x:02x}")).collect() }
fn webp(n: usize) -> Vec<u8> { let mut b = b"RIFF\0\0\0\0WEBPVP8 ".to_vec(); b.resize(n, 7); b }

fn setup(d: &Path, refs: &[(&str, Option<&str>)]) -> Store {
    let mut s = Store::open(&d.join("store.db"), &MASTER).unwrap();
    let items: Vec<_> = refs.iter().map(|(p, r)| json!({ "productId": p, "rows": [{ "id": p, "productId": p, "sku": p, "name": p, "priceMinor": 100, "price": "1.00", "currency": "MXN",
        "tax": { "rate": "0.0000", "included": false }, "priceVersion": 1, "active": true, "trackStock": false, "imageRef": r }] })).collect();
    let (g, f) = s.projection_begin("co", 1).unwrap();
    s.apply_projection_page("co", &items, "c", g, 2).unwrap();
    let mut ids: Vec<&str> = refs.iter().map(|(p, _)| *p).collect(); ids.sort();
    s.projection_finish("co", &json!({ "count": refs.len(), "digest": hexsha(ids.join(",").as_bytes()), "variantCount": 0, "variantDigest": hexsha(b"") }), f, g, &json!({ "projectionVersion": 1, "outletId": "o1", "currency": "MXN" }), 3).unwrap();
    s
}

#[test]
fn verified_cache_serves_photos_and_refuses_bad_bytes() {
    let d = dir("cache");
    let mut s = setup(&d, &[("pa", Some(REF_A)), ("pb", Some(REF_B)), ("pc", Some("../etc/passwd")), ("pd", None)]);
    let found = s.catalog_search("co", "pa", 5, None).unwrap();
    assert_eq!(found["items"][0]["imageRef"], REF_A, "the search returns the row's image ref");
    // A malformed ref never reaches the catalog, so it is never requested.
    assert_eq!(s.missing_image_refs("co", 10, 50).unwrap(), vec![REF_A.to_string(), REF_B.to_string()]);

    let good = webp(2000);
    assert_eq!(s.image_put("co", REF_B, &good, &"0".repeat(64), 10).unwrap_err(), "IMAGE_HASH_MISMATCH");
    assert_eq!(s.image_put("co", REF_B, b"<svg/>.......", &hexsha(b"<svg/>......."), 10).unwrap_err(), "IMAGE_NOT_WEBP");
    let big = webp(300 * 1024);
    assert_eq!(s.image_put("co", REF_B, &big, &hexsha(&big), 10).unwrap_err(), "IMAGE_TOO_LARGE");
    assert_eq!(s.missing_image_refs("co", 11, 50).unwrap(), vec![REF_A.to_string()], "a refused photo waits before it is asked for again");

    s.image_put("co", REF_A, &good, &hexsha(&good), 12).unwrap();
    let got = s.images_get("co", &[REF_A.to_string(), REF_B.to_string()], 13).unwrap();
    assert!(got[REF_A].as_str().unwrap().starts_with("data:image/webp;base64,UklGR"));
    assert!(got.get(REF_B).is_none());

    // A damaged entry is dropped on read and requested again, never shown.
    s.conn.execute("UPDATE catalog_image SET bytes=?1", [webp(1999)]).unwrap();
    assert!(s.images_get("co", &[REF_A.to_string()], 14).unwrap().get(REF_A).is_none());
    assert!(s.missing_image_refs("co", 15, 50).unwrap().contains(&REF_A.to_string()));
}

#[test]
fn prune_forgets_unreferenced_photos_and_keeps_the_cap() {
    let d = dir("prune");
    let mut s = setup(&d, &[("pa", Some(REF_A)), ("pb", Some(REF_B))]);
    let (a, b) = (webp(4000), webp(5000));
    s.image_put("co", REF_A, &a, &hexsha(&a), 10).unwrap();
    s.image_put("co", REF_B, &b, &hexsha(&b), 20).unwrap();
    // Over a 6000-byte cap the least recently shown (A) goes first.
    let r = s.image_prune("co", 6000).unwrap();
    assert_eq!((r["evicted"].as_i64(), r["bytes"].as_i64()), (Some(1), Some(5000)));
    // The catalog no longer names B: its photo goes.
    s.conn.execute("UPDATE catalog_item SET image_ref=NULL WHERE id='pb'", []).unwrap();
    assert_eq!(s.image_prune("co", 1 << 30).unwrap()["orphans"], 1);
}
