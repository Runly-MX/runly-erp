// Lab hygiene: print destinations for laboratories. Labs never pick one of the user's printers by discovery (first
// enumerated, port nul:, Windows default). Raw ESC/POS goes to LAB_SINK_PRINTER, which the runtime resolves only to the
// controlled sink (RUNLY_LR_RAW_SINK_DIR, debug/release-lab builds). A real-spooler scenario runs only against the printer
// the owner names in RUNLY_LAB_SPOOLER_PRINTER; without it the scenario is reported as NOT EXECUTED, never as passed.
// OneNote is refused even when named: its driver launches ONENOTE.EXE /insertdoc for every job, whatever the port.

/** Mirrors print::LAB_SINK_PRINTER in the runtime. */
export const LAB_SINK_PRINTER = 'Runly Lab RAW sink'

/**
 * The authorized real-spooler printer, or { skip } when none is configured. Throws when the named printer is missing,
 * is OneNote, is the Windows default or asks for a file: the scenario aborts instead of substituting another printer.
 */
export function authorizedSpoolerPrinter(printers, env = process.env) {
  const name = (env.RUNLY_LAB_SPOOLER_PRINTER ?? '').trim()
  if (!name) return { skip: 'no authorized lab printer (set RUNLY_LAB_SPOOLER_PRINTER to a lab printer you own)' }
  const p = (printers ?? []).find((x) => x.name === name)
  if (!p) throw new Error(`LAB_PRINTER_NOT_FOUND: ${name} (no substitute is chosen)`)
  if (/onenote/i.test(p.driver ?? '') || /onenote/i.test(p.name)) throw new Error(`LAB_PRINTER_REFUSED: ${name} is OneNote, never a test destination`)
  if (p.default) throw new Error(`LAB_PRINTER_REFUSED: ${name} is the Windows default printer`)
  if (p.needsDialog) throw new Error(`LAB_PRINTER_REFUSED: ${name} asks for a file name`)
  return { printer: p }
}
