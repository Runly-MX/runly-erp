//! F05-C0: a kilogram sale prints its exact quantity and unit through the real layout and ESC/POS renderer
//! (58 and 80 mm): "0.850 kg x 89.90", the reference of the original sale on a refund, never truncated.
use runly_local_runtime_lib::escpos::{default_profile, from_lines, render};
use runly_local_runtime_lib::receipt::{layout_sale, receipt_text, DocOpts};
use serde_json::json;

fn sale() -> serde_json::Value {
    json!({ "folio": { "text": "A-00000042" }, "presentation": { "thanks": "Gracias" }, "totals": { "totalAmount": "76.42" },
        "lines": [{ "quantity": "0.850", "unit": "KG", "discountAmount": "0.00", "taxAmount": "10.54", "totalAmount": "76.42",
            "snapshot": { "name": "Jamon serrano extra largo", "unitPrice": "89.90", "sku": "JAM-1", "tax": { "rate": "0.16" } } }] })
}

#[test]
fn a_kilogram_line_keeps_quantity_unit_price_and_total_on_58_and_80_mm() {
    let o = DocOpts { copy: false, copy_note: None, local_time: None, sync_label: None };
    for (paper, cols) in [(58i64, 32usize), (80, 48)] {
        let lines = layout_sale(&sale(), &o, cols);
        let text = receipt_text(&lines);
        assert!(text.contains("0.850 kg x 89.90"), "{paper} mm: quantity, unit and price intact\n{text}");
        assert!(text.contains("76.42"), "{paper} mm: line total present\n{text}");
        assert!(text.lines().all(|l| l.chars().count() <= cols), "{paper} mm: no line exceeds {cols} columns\n{text}");
        let r = render(default_profile(paper), &from_lines(&lines, None)).unwrap();
        assert!(r.bytes.windows(16).any(|w| w == b"0.850 kg x 89.90"), "{paper} mm: the ESC/POS bytes carry the exact quantity");
    }
}
