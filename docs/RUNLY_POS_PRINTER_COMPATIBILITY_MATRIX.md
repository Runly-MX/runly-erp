# Runly POS - printer compatibility matrix (R09, technical, not a physical certification)

Status: technical matrix from the Device Hub transports that exist in code and from manufacturer protocol families.
Nothing here is physically verified on a Epson, Star or CLine/EC Line unit; per-model certification stays in F08.
Verify the manufacturer's current command reference before adding a model-specific profile.

| Family | Protocol the printer must speak | Runly transport that exists today | Connection | Verified in this repository |
|---|---|---|---|---|
| Epson TM series (58/80 mm) | ESC/POS (Epson's own command set) | `ESCPOS_RAW` through the Windows spooler (RAW datatype), TCP raw socket (port 9100 class), serial/COM | USB via Windows driver, LAN, COM | Byte generation and transport against synthetic sinks only |
| Star (mC-Print, TSP series) | Star models support several emulations (Star Line Mode / StarPRNT / ESC/POS emulation, selected on the printer). Runly emits ESC/POS only | `ESCPOS_RAW` works only if the unit is set to ESC/POS emulation; native StarPRNT/Line Mode is NOT implemented | USB via driver, LAN | Not verified; StarPRNT profile not implemented |
| CLine / EC Line | Unconfirmed: the identification (EC Line vs another vendor) is not confirmed by the owner; most EC Line models document ESC/POS compatibility | `ESCPOS_RAW` assumed only after the model is identified and its manual confirms ESC/POS | USB via driver, LAN | Not verified |
| Any Windows printer | Windows GDI | Existing driver-drawn path (PDF/virtual printers used in labs) | USB, LAN, shared | Windows virtual PDF printer only |

## Capability checklist per model (to fill during F08, never assumed)

Paper 58 / 80 mm; Spanish characters (code page selection); logo (raster image command); barcodes; QR; cutter; cash drawer kick; status/diagnostic readout (ASB/real-time status). Bluetooth: not implemented in the Device Hub; do not claim it.

## Rules the code already enforces

- Spooler acceptance is reported as SUBMITTED, never as physical output; physical confirmation is unsupported.
- An unknown result is never re-sent automatically to a fallback printer.
- Lab runs never print to OneNote or a personal physical printer.
