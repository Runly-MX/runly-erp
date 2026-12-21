import { Button, SelectField } from '@runly/ui'
import { CheckCircle2, FileEdit, Plus } from 'lucide-react'

// One selector for any number of themes (long names wrap inside the control instead of building rows of buttons).
// The theme chosen for the draft carries its stage, shown below the control so it never depends on the option label.
export function ThemePicker({ themes, activeThemeId, appliedThemeId, appliedStage = 'draft', onSelect, onCreate }) {
  const applied = themes.find((t) => t.id === appliedThemeId)
  const options = themes.map((t) => ({ value: t.id, label: t.id === appliedThemeId ? `${t.name} (${appliedStage === 'published' ? 'publicado' : 'en el borrador'})` : t.name }))
  return (
    <div className="space-y-2" aria-label="Temas">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <SelectField label={`Tema (${themes.length})`} value={activeThemeId ?? ''} onChange={(value) => value && onSelect(value)} options={options} />
        </div>
        {onCreate && <Button type="button" variant="outline" onClick={onCreate} aria-label="Nuevo tema" className="shrink-0"><Plus className="h-4 w-4 sm:mr-1.5" aria-hidden /><span className="hidden sm:inline">Nuevo</span></Button>}
      </div>
      {applied && (
        <p className={`inline-flex max-w-full items-start gap-1.5 text-xs ${appliedStage === 'published' ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-800 dark:text-amber-300'}`}>
          {appliedStage === 'published' ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> : <FileEdit className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />}
          <span className="break-words">{appliedStage === 'published' ? 'Publicado' : 'Elegido en el borrador, se publica al publicar'}: {applied.name}</span>
        </p>
      )}
    </div>
  )
}
