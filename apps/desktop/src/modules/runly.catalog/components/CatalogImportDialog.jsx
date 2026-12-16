// Commerce Pro catalog import/export: pick a CSV/XLSX, review the dry-run (create/update/unchanged/errors per row), then confirm.
import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Badge, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@runly/ui'
import { Download, FileSpreadsheet, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { runly } from '../../../lib/runly.js'

const TONE = { CREATE: 'success', UPDATE: 'info', UNCHANGED: 'secondary', ERROR: 'destructive' }
const LABEL = { CREATE: 'Nuevo', UPDATE: 'Actualiza', UNCHANGED: 'Sin cambios', ERROR: 'Error' }

async function save(res, name) {
  const url = URL.createObjectURL(res.blob)
  const a = document.createElement('a')
  a.href = url; a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  if (res.headers?.get('X-Export-Truncated') === 'true') toast.warning('La exportación se limitó a 5000 productos.', { description: 'Filtra o divide el catálogo para obtener el resto.' })
}

export default function CatalogImportDialog({ open, onOpenChange, token, canCost }) {
  const input = useRef(null)
  const qc = useQueryClient()
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState(null)
  const [busy, setBusy] = useState(false)
  const reset = () => { setFile(null); setPreview(null) }
  const run = async (fn) => { setBusy(true); try { await fn() } catch (e) { toast.error(e?.message ?? 'No se pudo completar la operación.') } finally { setBusy(false) } }
  const cost = canCost ? { cost: 'true' } : {}

  const pick = (f) => { if (!f) return; setFile(f); run(async () => setPreview((await runly.catalogCommerce.importPreview(f, token)).data)) }
  const apply = () => run(async () => {
    const r = (await runly.catalogCommerce.importApply(file, { skipErrors: Boolean(preview.summary.ERROR) }, token)).data
    toast.success(`${r.created} nuevos, ${r.updated} actualizados${r.skipped ? `, ${r.skipped} omitidos` : ''}.`)
    qc.invalidateQueries({ queryKey: ['catalog'] })
    reset(); onOpenChange(false)
  })
  const s = preview?.summary
  const changes = (s?.CREATE ?? 0) + (s?.UPDATE ?? 0)

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) reset(); onOpenChange(o) }}>
      <DialogContent size="lg">
        <DialogHeader icon={FileSpreadsheet}>
          <DialogTitle>Importar y exportar catálogo</DialogTitle>
          <DialogDescription>Los productos se identifican por SKU. Nada se guarda hasta que revises y confirmes.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => run(async () => save(await runly.catalogCommerce.importTemplate({ format: 'xlsx', ...cost }, token), 'catalogo-plantilla.xlsx'))}><Download className="h-4 w-4" aria-hidden="true" />Plantilla</Button>
            <Button type="button" variant="outline" onClick={() => run(async () => save(await runly.catalogCommerce.exportCatalog({ format: 'xlsx', ...cost }, token), 'catalogo.xlsx'))}><Download className="h-4 w-4" aria-hidden="true" />Exportar XLSX</Button>
            <Button type="button" variant="outline" onClick={() => run(async () => save(await runly.catalogCommerce.exportCatalog({ format: 'csv', ...cost }, token), 'catalogo.csv'))}><Download className="h-4 w-4" aria-hidden="true" />Exportar CSV</Button>
            <input ref={input} type="file" accept=".csv,.xlsx" className="hidden" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }} />
            <Button type="button" onClick={() => input.current?.click()} disabled={busy}><Upload className="h-4 w-4" aria-hidden="true" />{file ? 'Cambiar archivo' : 'Elegir archivo'}</Button>
          </div>
          {!canCost && <p className="text-xs text-muted-foreground">La columna Costo solo se importa y exporta con permiso de administración de costos.</p>}
          {preview && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2" aria-live="polite">
                {Object.keys(LABEL).map((k) => <Badge key={k} variant={TONE[k]}>{LABEL[k]}: {s[k]}</Badge>)}
              </div>
              <div className="max-h-72 overflow-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-muted text-left text-xs"><tr><th className="p-2">Fila</th><th className="p-2">SKU</th><th className="p-2">Nombre</th><th className="p-2">Resultado</th></tr></thead>
                  <tbody>
                    {preview.rows.filter((r) => r.action !== 'UNCHANGED').map((r) => (
                      <tr key={r.line} className="border-t align-top">
                        <td className="p-2 tabular-nums">{r.line}</td><td className="p-2">{r.sku}</td><td className="p-2">{r.name}</td>
                        <td className="p-2"><Badge variant={TONE[r.action]}>{LABEL[r.action]}</Badge>{r.errors.length > 0 && <ul className="mt-1 list-disc pl-4 text-xs text-destructive">{r.errors.map((e) => <li key={e}>{e}</li>)}</ul>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {preview.truncated && <p className="text-xs text-muted-foreground">Se muestran las primeras 1000 filas; la importación procesa todas.</p>}
              {s.ERROR > 0 && <p className="text-sm text-destructive">Las {s.ERROR} filas con error se omitirán; el resto se importa.</p>}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cerrar</Button>
          <Button type="button" onClick={apply} disabled={busy || !preview || changes === 0}>Confirmar importación{changes ? ` (${changes})` : ''}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
