//! F02-D: real Windows printing through the spooler, on the "Microsoft Print to PDF" virtual printer with an explicit
//! output file (no dialog). Ignored by default (needs the Windows component); run: cargo test --test print_win -- --ignored
#![cfg(windows)]
use runly_local_runtime_lib::print::{print, printers};
use runly_local_runtime_lib::receipt::{layout_sale, DocOpts, Line};
use runly_local_runtime_lib::store::docs::PrintTask;
use serde_json::Value;

fn vectors() -> Vec<Value> { serde_json::from_str(include_str!("receipt_vectors.json")).unwrap() }

#[test]
#[ignore]
fn prints_a_receipt_with_logo_to_the_virtual_pdf_printer_without_a_dialog() {
    let list = printers().unwrap();
    let pdf = list["printers"].as_array().unwrap().iter().find(|p| p["virtualPdf"] == true).expect("Microsoft Print to PDF is installed")["name"].as_str().unwrap().to_string();
    assert!(list["printers"].as_array().unwrap().iter().any(|p| p["name"] == pdf.as_str() && p["needsDialog"] == true), "a PORTPROMPT printer is flagged");
    let v = vectors().into_iter().find(|v| v["name"] == "v2-full" && v["columns"] == 48).unwrap();
    let mut lines = layout_sale(&v["snapshot"], &DocOpts::default(), 48);
    assert!(matches!(lines.first(), Some(Line::Logo { .. })));
    let mut png_bytes = vec![];
    { let mut e = png::Encoder::new(&mut png_bytes, 96, 32); e.set_color(png::ColorType::Grayscale); e.set_depth(png::BitDepth::Eight);
      e.write_header().unwrap().write_image_data(&(0..96 * 32).map(|i| if (i / 8) % 2 == 0 { 0 } else { 255 }).collect::<Vec<u8>>()).unwrap(); }
    let out = std::env::temp_dir().join(format!("runly-f02d-print-{}.pdf", std::process::id()));
    let _ = std::fs::remove_file(&out);
    let mut task = PrintTask { job_id: "t".into(), printer: pdf.clone(), title: "Prueba F02-D".into(), lines: lines.clone(), logo_png: Some(png_bytes), columns: 48, paper_mm: 80, margin_mm: 0 };
    assert_eq!(print(&task, None).unwrap_err(), "PRINTER_NEEDS_DIALOG", "never silently opens a Save As dialog");
    let job = print(&task, Some(&out)).unwrap();
    assert!(job > 0);
    for _ in 0..100 { if out.metadata().map(|m| m.len() > 1000).unwrap_or(false) { break; } std::thread::sleep(std::time::Duration::from_millis(100)); }
    let pdf_bytes = std::fs::read(&out).expect("the spooler wrote the PDF");
    assert!(pdf_bytes.starts_with(b"%PDF"));
    // A long receipt paginates instead of being cut.
    lines.extend(vectors().into_iter().find(|v| v["name"] == "v2-many" && v["columns"] == 48).map(|v| layout_sale(&v["snapshot"], &DocOpts::default(), 48)).unwrap());
    task.lines = lines;
    task.paper_mm = 58;
    let out2 = out.with_extension("long.pdf");
    assert!(print(&task, Some(&out2)).unwrap() > 0);
    task.printer = "Impresora que no existe".into();
    assert_eq!(print(&task, Some(&out2)).unwrap_err(), "PRINTER_NOT_FOUND");
    std::thread::sleep(std::time::Duration::from_secs(2));
    let _ = std::fs::remove_file(&out);
    let _ = std::fs::remove_file(&out2);
}
