// Camera scanning for phones and tablets (F07): the WebView camera + the platform BarcodeDetector feed the SAME scan engine as
// the keyboard wedge (origin CAMERA), so duplicates, blocking during payments/PINs and the sale context behave identically.
// Offered only where the platform supports both; nothing leaves the device and no frame is stored. Only the area inside the
// frame is decoded (scan-area.js): with several codes in view, the ones outside it do not exist for the scanner.
(() => {
  const supported = !!(navigator.mediaDevices?.getUserMedia && 'BarcodeDetector' in window)
  if (!supported) return
  const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code', 'data_matrix']
  const AIM = 'Pon el código de barras o QR dentro del recuadro', HELP = 'Acércalo o aléjalo hasta que se vea nítido. Ayuda tener buena luz.'
  const { crop, nearest, gate } = window.runlyScanArea
  const { h, icon } = window.RunlyPosUI
  const $ = (id) => document.getElementById(id)
  let stream = null, timer = null, overlay = null, opening = false, unlisten = null
  const stop = () => { clearInterval(timer); timer = null; stream?.getTracks().forEach((t) => t.stop()); stream = null; overlay?.remove(); overlay = null; unlisten?.(); unlisten = null }
  async function start() {
    if (overlay || opening) return
    opening = true
    try { await open() } finally { opening = false }
  }
  async function open() {
    const say = (t, k = 'bad') => window.runlyPos?.say(t, k)
    try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false }) } catch (e) { return say(e?.name === 'NotAllowedError' ? 'Permite el acceso a la cámara para escanear.' : 'No se pudo abrir la cámara.') }
    let formats = FORMATS
    try { const have = await BarcodeDetector.getSupportedFormats(); formats = FORMATS.filter((f) => have.includes(f)); if (!formats.length) throw new Error('none') } catch { stop(); return say('Este equipo no puede leer códigos con la cámara.') }
    const det = new BarcodeDetector({ formats })
    const [track] = stream.getVideoTracks(), can = track.getCapabilities?.() ?? {}
    if (can.focusMode?.includes('continuous')) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {})
    track.onended = stop
    const video = h('video', { autoplay: true, onplaying: () => { video.dataset.live = '' }, muted: true, playsInline: true, srcObject: stream })
    const frame = h('div.cam-frame', {}, h('i'), h('i'), h('i'), h('i')), hint = h('p.cam-hint', {}, AIM)
    const close = h('button.cam-btn', { type: 'button', onclick: stop }, icon('x', 20), 'Cerrar cámara')
    const light = can.torch ? h('button.cam-btn', { type: 'button', attrs: { 'aria-pressed': 'false' }, onclick: async () => {
      const on = light.getAttribute('aria-pressed') !== 'true'
      try { await track.applyConstraints({ advanced: [{ torch: on }] }); light.setAttribute('aria-pressed', String(on)) } catch { light.remove() }
    } }, icon('flashlight', 20), 'Luz') : null
    overlay = h('div.cam', { onkeydown: (e) => { if (e.key === 'Escape') { e.stopPropagation(); stop() } }, attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Escanear con la cámara' } }, video, h('div.cam-aim', {}, frame, hint), h('div.cam-top', {}, close, light))
    $('app').append(overlay); close.focus()
    // The frame itself answers each read; the words come from the sale, over the camera.
    let flash = null
    unlisten = window.runlyScan.onResult((ev, r) => {
      if (ev?.origin !== 'CAMERA') return
      frame.dataset.read = ['ADDED', 'FOUND', 'ACCEPTED'].includes(r.status) ? 'ok' : 'bad'
      clearTimeout(flash); flash = setTimeout(() => { delete frame.dataset.read }, 900)
    })
    const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true }), accept = gate()
    let busy = false, sawAt = Date.now()
    timer = setInterval(async () => {
      if (busy || video.readyState < 2 || document.hidden) return
      busy = true
      try {
        const r = crop(video.videoWidth, video.videoHeight, video.getBoundingClientRect(), frame.getBoundingClientRect())
        canvas.width = r.w; canvas.height = r.h
        ctx.drawImage(video, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h)
        const hit = nearest(await det.detect(canvas), r.w, r.h), now = Date.now()
        if (!overlay) return // closed while this frame was being read
        if (hit) sawAt = now
        hint.textContent = now - sawAt > 8000 ? HELP : AIM
        const raw = accept(hit?.rawValue, now)
        if (raw) window.runlyScan.engine.submit({ raw, origin: 'CAMERA', transport: 'CAMERA' })
      } catch { /* a frame that cannot be read is skipped */ } finally { busy = false }
    }, 120)
  }
  const row = $('scan')?.parentElement
  // rc.4: an icon button (AirFlow): the text label covered the search field on a phone.
  if (row) row.append(h('button.iconbtn', { type: 'button', id: 'scanCamera', title: 'Escanear con la cámara', onclick: start, attrs: { 'aria-label': 'Escanear con la cámara' } }, icon('camera', 22)))
})()
