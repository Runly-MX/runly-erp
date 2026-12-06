import { bootstrapDesktopRuntime } from './lib/desktopRuntime.js'
import { initializeNativeHost, native } from './native/index.js'
import { installPenInput } from './lib/penInput.js'
import { bootMark } from './lib/bootTrace.js'

bootMark('main-start')
installPenInput()

try {
  await initializeNativeHost()
  bootMark('host-ready')

  const runtimeState = await bootstrapDesktopRuntime().catch(() => ({
    initialServerUrl: null,
    requiresServerSetup: true,
    bootstrapError: 'No se pudo conectar. Verifica la URL e intenta de nuevo.',
  }))

  bootMark('runtime-ready')

  // Remote hosts recover locally when the web configuration is unavailable.
  if (native.isRemoteHost() && runtimeState.requiresServerSetup) throw new Error('NATIVE_WEB_CONFIGURATION_UNAVAILABLE')

  const { renderApp } = await import('./app/AppEntry.jsx')

  bootMark('app-entry-loaded')
  renderApp(runtimeState)
  bootMark('react-render')
} catch (error) {
  // Stale page after a deploy: the HTML points to chunks that no longer exist. Reload once (guarded, so it
  // can never loop); nothing local is cleared, pending offline changes live in IndexedDB.
  console.error('[boot]', error)
  // "Load failed" is WebKit's wording when the entry chunk request itself fails.
  const staleChunk = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Load failed/i.test(String(error?.message ?? error))
  const last = Number(sessionStorage.getItem('runly-chunk-reload') ?? 0)
  if (staleChunk && Date.now() - last > 30000) {
    sessionStorage.setItem('runly-chunk-reload', String(Date.now()))
    window.location.reload()
  } else {
    const { renderBootFailure } = await import('./app/BootFailure.jsx')
    renderBootFailure(error)
  }
}
