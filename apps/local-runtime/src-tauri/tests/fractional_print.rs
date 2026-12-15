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

/// F05-B + R06 + F05-C0: a custom REFUND design applied to a CANCELLATION document keeps what the commercial contract
/// protects: the ORIGINAL sale folio, the CANCELADO state and the exact fractional quantity, on 58 and 80 mm.
#[test]
fn a_custom_design_over_a_cancellation_keeps_the_original_folio_state_and_fractional_quantity() {
    use runly_local_runtime_lib::receipt_template::layout_doc;
    let snap = json!({ "cancellation": true, "folio": { "text": "A-00000099" }, "saleFolio": "A-00000042", "refundId": "r-1", "currency": "MXN",
        "totals": { "netBase": "65.88", "taxAmount": "10.54", "totalAmount": "76.42" },
        "lines": [{ "quantity": "0.850", "unit": "KG", "taxAmount": "10.54", "amount": "76.42", "snapshot": { "name": "Jamon serrano", "unitPrice": "89.90", "tax": { "rate": "0.16" } } }],
        "payments": [{ "method": "CASH", "amount": "76.42" }], "presentation": {}, "header": {} });
    let tpl = json!({ "schema": "runly.receipt-template/v1", "documentType": "REFUND", "paper": 80, "blocks": [
        { "id": "t-1", "type": "text", "props": { "text": "Mi tienda" } }, { "id": "d-1", "type": "docTitle" }, { "id": "f-1", "type": "folio" },
        { "id": "r-1", "type": "refundReference" }, { "id": "i-1", "type": "items" }, { "id": "x-1", "type": "taxes" },
        { "id": "o-1", "type": "total" }, { "id": "p-1", "type": "payments" }, { "id": "n-1", "type": "notice" } ] });
    let o = DocOpts { copy: false, copy_note: None, local_time: None, sync_label: None };
    for cols in [32usize, 48] {
        let (lines, err) = layout_doc("REFUND", &snap, &o, cols, Some(&tpl));
        let text = receipt_text(&lines);
        assert!(err.is_none(), "{cols} cols: the design is valid: {err:?}");
        assert!(text.contains("VENTA CANCELADA") && text.contains("CANCELADO"), "{cols} cols: the cancelled state is shown\n{text}");
        assert!(text.contains("A-00000042"), "{cols} cols: the ORIGINAL sale folio is the visible one\n{text}");
        assert!(text.contains("0.850 kg x 89.90"), "{cols} cols: exact fractional quantity\n{text}");
    }
}
