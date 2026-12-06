import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// SelectField (a Combobox) used to drop `aria-label` / `aria-labelledby`: a select without a visible label (a table cell, a
// toolbar) reached assistive technology as an unnamed button. Server-render the real component and read the trigger's markup.
const { build } = createRequire(new URL('../../../module-compiler/package.json', import.meta.url))('esbuild')
const entry = fileURLToPath(new URL('../components/FormFieldsDateSelect.jsx', import.meta.url))

async function renderer() {
  const out = await build({
    stdin: {
      contents: `
        import { renderToStaticMarkup } from 'react-dom/server';
        import { SelectField } from ${JSON.stringify(entry)};
        const options = [{ value: 'a', label: 'Alfa' }, { value: 'b', label: 'Beta' }];
        export const html = (props) => renderToStaticMarkup(<SelectField options={options} {...props} />);`,
      resolveDir: fileURLToPath(new URL('..', import.meta.url)), loader: 'jsx',
    },
    bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', loader: { '.css': 'empty', '.jsx': 'jsx' }, logLevel: 'silent',
  })
  const file = join(mkdtempSync(join(tmpdir(), 'select-a11y-')), 'bundle.cjs')
  writeFileSync(file, out.outputFiles[0].text)
  return createRequire(import.meta.url)(file).html
}

const trigger = (markup) => /<button[^>]*aria-haspopup="listbox"[^>]*>/.exec(markup)?.[0] ?? ''

test('SelectField puts aria-label on its trigger button', async () => {
  const html = await renderer()
  assert.match(trigger(html({ 'aria-label': 'Tipo de columna', value: 'a' })), /aria-label="Tipo de columna"/)
})

test('SelectField puts aria-labelledby on its trigger button', async () => {
  const html = await renderer()
  assert.match(trigger(html({ 'aria-labelledby': 'heading-1', value: 'a' })), /aria-labelledby="heading-1"/)
})

test('without aria props nothing changes: the visible label still names the control', async () => {
  const html = await renderer()
  const markup = html({ label: 'Hoja', value: 'a' })
  assert.doesNotMatch(trigger(markup), /aria-label|aria-labelledby/)
  assert.match(markup, /<label[^>]*>Hoja/)
})
