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
    let mut task = PrintTask { job_id: "t".into(), printer: pdf.clone(), title: "Prueba F02-D".into(), lines: lines.clone(), logo_png: Some(png_bytes), columns: 48, paper_mm: 80, margin_mm: 0, adapter: "WINDOWS_GDI".into(), bytes: None , device_id: None, target: String::new(), port: 0, connect_ms: 3000, write_ms: 5000 };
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

/// F04-A: the RAW datatype path against the real Windows spooler. Lab hygiene: the job goes ONLY to the printer named in
/// RUNLY_LAB_SPOOLER_PRINTER (a lab printer the owner authorized); without it the spooler send is skipped and says so.
/// Never discovered, never the Windows default, never OneNote: a `nul:` port does not make OneNote silent, its driver
/// launches ONENOTE.EXE /insertdoc for every job (demonstrated 2026-12-11).
/// This proves the OpenPrinter/StartDocPrinter(RAW)/WritePrinter sequence and its refusals, NOT thermal output.
#[test]
#[ignore]
fn raw_escpos_goes_through_the_real_spooler_with_the_raw_datatype() {
    use runly_local_runtime_lib::escpos::{from_lines, profile, render};
    let list = printers().unwrap();
    let all = list["printers"].as_array().unwrap();
    let lines = vec![Line::Text { t: "Ni\u{f1}o RAW".into(), b: 1 }];
    let bytes = render(profile("generic-80").unwrap(), &from_lines(&lines, None)).unwrap().bytes;
    let mk = |printer: &str| PrintTask { job_id: "t-raw".into(), printer: printer.into(), title: "Prueba RAW F04-A".into(), lines: lines.clone(), logo_png: None, columns: 48, paper_mm: 80, margin_mm: 0, adapter: "ESCPOS_RAW".into(), bytes: Some(bytes.clone()) , device_id: None, target: String::new(), port: 0, connect_ms: 3000, write_ms: 5000 };
    // The virtual PDF printer asks for a file name: refused before anything reaches the spooler.
    let pdf = all.iter().find(|p| p["virtualPdf"] == true).expect("Microsoft Print to PDF")["name"].as_str().unwrap().to_string();
    assert_eq!(print(&mk(&pdf), None).unwrap_err(), "PRINTER_NEEDS_DIALOG");
    assert_eq!(print(&mk("Impresora que no existe"), None).unwrap_err(), "PRINTER_NOT_FOUND");
    let mut empty = mk(&pdf); empty.bytes = None;
    assert!(print(&empty, None).is_err());
    let Some(name) = std::env::var("RUNLY_LAB_SPOOLER_PRINTER").ok().filter(|s| !s.is_empty()) else { println!("SKIPPED (not executed): no authorized lab printer in RUNLY_LAB_SPOOLER_PRINTER"); return };
    let p = all.iter().find(|p| p["name"] == name.as_str()).unwrap_or_else(|| panic!("LAB_PRINTER_NOT_FOUND: {name}"));
    assert!(!p["driver"].as_str().unwrap_or("").to_ascii_lowercase().contains("onenote"), "LAB_PRINTER_REFUSED: OneNote is never a test destination");
    assert!(p["default"] != true, "LAB_PRINTER_REFUSED: the Windows default printer is never a test destination");
    let name = name.as_str();
    let r = print(&mk(name), None);
    println!("RAW to {name}: {r:?}");
    let job = r.expect("the real spooler accepts a RAW job on a nul: port");
    assert!(job > 0, "a real spooler job id, not the lab sink");
}
