// Packaged local UI. The lab drives the same functions through window.runly.
const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args)
const $ = (id) => document.getElementById(id)
async function call(cmd, args) {
  try {
    const result = await invoke(cmd, args)
    $('out').textContent = JSON.stringify(result, null, 2)
    return result
  } catch (err) {
    $('out').textContent = `Error: ${err}`
    throw err
  } finally {
    refresh()
  }
}
async function refresh() {
  try { $('status').textContent = JSON.stringify(await invoke('identity_status'), null, 2) } catch (err) { $('status').textContent = `Error: ${err}` }
}
window.runly = { invoke, call, refresh }
$('login').onclick = () => call('identity_login', { userId: $('user').value.trim(), pin: $('pin').value })
$('logout').onclick = () => call('identity_logout')
$('catalog').onclick = () => call('local_catalog')
$('create').onclick = () => call('local_note_create', { text: $('note').value })
$('recover').onclick = () => call('identity_recover_export')
refresh()
