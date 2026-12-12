//! Lab hygiene: the lab raw destination resolves only to the controlled sink; it never reaches a Windows printer.
use runly_local_runtime_lib::print::{is_virtual, print, LAB_SINK_PRINTER};
use runly_local_runtime_lib::receipt::Line;
use runly_local_runtime_lib::store::docs::PrintTask;

fn task(printer: &str) -> PrintTask {
    PrintTask { job_id: format!("lab-{}", std::process::id()), printer: printer.into(), title: "lab".into(), lines: vec![Line::Text { t: "x".into(), b: 0 }], logo_png: None, columns: 48, paper_mm: 80, margin_mm: 0,
        adapter: "ESCPOS_RAW".into(), bytes: Some(vec![0x1b, 0x40, b'x', b'\n']), device_id: None, target: String::new(), port: 0, connect_ms: 3000, write_ms: 5000 }
}

#[test]
fn lab_destination_is_the_sink_or_nothing() {
    // Without the sink the lab name is just a missing printer: no fallback to any installed or default printer.
    std::env::remove_var("RUNLY_LR_RAW_SINK_DIR");
    let r = print(&task(LAB_SINK_PRINTER), None);
    assert!(matches!(r.as_ref().map_err(String::as_str), Err("PRINTER_NOT_FOUND") | Err("PRINTING_UNSUPPORTED_PLATFORM")), "{r:?}");
    let dir = std::env::temp_dir().join(format!("runly-lab-sink-test-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    std::env::set_var("RUNLY_LR_RAW_SINK_DIR", &dir);
    let t = task(LAB_SINK_PRINTER);
    assert_eq!(print(&t, None), Ok(-1), "no spooler job id: the bytes went to the sink");
    assert_eq!(std::fs::read(dir.join(format!("{}.bin", t.job_id))).unwrap(), t.bytes.clone().unwrap());
    std::env::remove_var("RUNLY_LR_RAW_SINK_DIR");
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn virtual_printers_are_labelled() {
    assert!(is_virtual("Send to Microsoft OneNote 16 Driver", "nul:"));
    assert!(is_virtual("Microsoft Print To PDF", "PORTPROMPT:"));
    assert!(is_virtual("Microsoft XPS Document Writer v4", "PORTPROMPT:"));
    assert!(!is_virtual("EPSON TM-T20III Receipt", "USB001"));
    assert!(!is_virtual("Generic / Text Only", "192.168.1.50"));
}
