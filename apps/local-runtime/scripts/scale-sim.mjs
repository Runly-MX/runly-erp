// Controlled MT-SICS level-0 scale simulator for labs (loopback TCP only). The lab runtime maps its simulated ports LABSCALE1/2
// to this server through RUNLY_LR_SCALE_SIM: it sends "PORT|CMD\r\n" and reads one reply line, exactly as it would from a COM port.
// EVIDENCE KIND: SIMULATED. No serial port, no scale firmware, no real timing; physical scales stay uncertified.
import { createServer } from 'node:net'

/** mode: STABLE | DYNAMIC | BUSY | OVERLOAD | UNDERLOAD | RAW (reply `raw` verbatim) | FRAGMENTS (reply split in `parts`) | PARTIAL (no CR LF) | SILENT | DROP (close) */
const initial = () => ({ mode: 'STABLE', value: '0.000', unit: 'kg', tare: '0.000', raw: '', parts: 3, tareMode: 'OK' })

export async function startScaleSim() {
  const ports = new Map([['LABSCALE1', initial()], ['LABSCALE2', initial()]])
  const log = []
  const server = createServer((sock) => {
    let buf = ''
    sock.on('error', () => {})
    sock.on('data', (d) => {
      buf += d.toString('latin1')
      const i = buf.indexOf('\r\n'); if (i < 0) return
      const [port, cmd] = buf.slice(0, i).split('|'); buf = ''
      const s = ports.get(port)
      log.push({ port, cmd })
      if (!s) return sock.end()
      reply(sock, s, cmd)
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return {
    addr: `127.0.0.1:${server.address().port}`, log,
    set: (port, patch) => Object.assign(ports.get(port), patch),
    reset: (port) => ports.set(port, initial()),
    stop: () => new Promise((r) => server.close(r)),
  }
}

function reply(sock, s, cmd) {
  const send = (line) => sock.write(`${line}\r\n`)
  if (cmd === 'T') {
    if (s.tareMode === 'BUSY') return send('T I')
    if (s.mode === 'STABLE') { s.tare = s.value; s.value = '0.000'; return send(`T S ${s.tare.padStart(10)} ${s.unit}`) }
    return send('T I')
  }
  if (cmd === 'TA') return send(`TA A ${s.tare.padStart(10)} ${s.unit}`)
  if (cmd !== 'S' && cmd !== 'SI') return send('ES')
  const line = { STABLE: `S S ${s.value.padStart(10)} ${s.unit}`, DYNAMIC: cmd === 'SI' ? `S D ${s.value.padStart(10)} ${s.unit}` : 'S I', BUSY: 'S I', OVERLOAD: 'S +', UNDERLOAD: 'S -', RAW: s.raw }[s.mode]
  if (s.mode === 'SILENT') return
  if (s.mode === 'DROP') return sock.destroy()
  if (s.mode === 'PARTIAL') return sock.write(`S S ${s.value} ${s.unit}`)
  if (s.mode === 'FRAGMENTS') {
    const full = `S S ${s.value.padStart(10)} ${s.unit}\r\n`, n = Math.ceil(full.length / s.parts)
    let k = 0
    const next = () => { if (k >= full.length) return; sock.write(full.slice(k, k + n)); k += n; setTimeout(next, 60) }
    return next()
  }
  send(line)
}
