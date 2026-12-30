// Camera scanning for phones and tablets (F07): the WebView camera + the platform BarcodeDetector feed the SAME scan engine as
// the keyboard wedge (origin CAMERA), so duplicates, blocking during payments/PINs and the sale context behave identically.
// Offered only where the platform supports both; nothing leaves the device and no frame is stored.
(() => {
  const supported = !!(navigator.mediaDevices?.getUserMedia && 'BarcodeDetector' in window)
  if (!supported) return
  const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code']
  const $ = (id) => document.getElementById(id)
  const el = (tag, props = {}, ...kids) => {
    const e = document.createElement(tag)
    for (const [k, v] of Object.entries(props)) k.includes('-') ? e.setAttribute(k, v) : (e[k] = v)
    e.append(...kids); return e
  }
  let stream = null, timer = null, overlay = null
  const stop = () => { clearInterval(timer); timer = null; stream?.getTracks().forEach((t) => t.stop()); stream = null; overlay?.remove(); overlay = null }
  async function start() {
    if (overlay) return
    const say = (t, k = 'bad') => window.runlyPos?.say(t, k)
    try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false }) } catch (e) { return say(e?.name === 'NotAllowedError' ? 'Permite el acceso a la cámara para escanear.' : 'No se pudo abrir la cámara.') }
    let formats = FORMATS
    try { const have = await BarcodeDetector.getSupportedFormats(); formats = FORMATS.filter((f) => have.includes(f)); if (!formats.length) throw new Error('none') } catch { stop(); return say('Este equipo no puede leer códigos con la cámara.') }
    const det = new BarcodeDetector({ formats })
    const video = el('video', { autoplay: true, muted: true, playsInline: true, srcObject: stream, style: 'flex:1;min-height:0;width:100%;object-fit:cover;border-radius:20px;background:#000' })
    overlay = el('div', { role: 'dialog', 'aria-label': 'Escanear con la cámara', style: 'position:fixed;inset:0;z-index:50;background:#0b1220;display:flex;flex-direction:column;gap:12px;padding:16px' },
      video, el('div', { className: 'sub', textContent: 'Apunta al código de barras. Se agrega solo.', style: 'color:#fff;text-align:center;font-size:16px' }), el('button', { type: 'button', textContent: 'Cerrar cámara', onclick: stop, style: 'min-height:52px;border:0;border-radius:16px;background:#fff;color:#0f172a;font:650 17px/1 inherit;font-family:inherit' }))
    document.body.append(overlay)
    let last = '', lastAt = 0, busy = false
    timer = setInterval(async () => {
      if (busy || video.readyState < 2) return
      busy = true
      try {
        const [hit] = await det.detect(video)
        const raw = hit?.rawValue
        if (raw && (raw !== last || Date.now() - lastAt > 2000)) { last = raw; lastAt = Date.now(); window.runlyScan.engine.submit({ raw, origin: 'CAMERA', transport: 'CAMERA' }) }
      } catch { /* a frame that cannot be read is skipped */ } finally { busy = false }
    }, 250)
  }
  const row = $('scan')?.parentElement
  // rc.4: an icon button (AirFlow): the text label covered the search field on a phone.
  if (row) {
    const b = el('button', { type: 'button', id: 'scanCamera', className: 'iconbtn', title: 'Escanear con la cámara', 'aria-label': 'Escanear con la cámara', onclick: start })
    if (window.RunlyPosUI?.icon) b.append(window.RunlyPosUI.icon('camera', 22)); else b.textContent = 'Cámara'
    row.append(b)
  }
})()
