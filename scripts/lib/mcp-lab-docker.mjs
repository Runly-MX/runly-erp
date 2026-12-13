import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';

// Test-only local engine transport. Never opens a Docker TCP listener or changes
// Desktop/WSL state. The socket fallback is explicitly selected by the operator.
export function createLabDocker({ owner, socket = process.env.RUNLY_LAB_ENGINE === 'desktop-linux-socket' } = {}) {
  if (!owner) throw new Error('Lab owner required');
  let pid;
  if (socket) {
    if (process.platform !== 'win32') throw new Error('Desktop socket mode requires Windows');
    const result = spawnSync('wsl', ['-d', 'docker-desktop', '-u', 'root', '--', 'pidof', 'dockerd'], { encoding: 'utf8', timeout: 7000, windowsHide: true });
    pid = result.stdout?.trim();
    if (result.status !== 0 || !/^\d+$/.test(pid)) throw new Error('Local Desktop engine unavailable');
  }
  async function request(method, path, value, timeout = 20000) {
    if (!socket) throw new Error('Set RUNLY_LAB_ENGINE=desktop-linux-socket for the diagnosed Windows API outage');
    const body = value === undefined ? '' : JSON.stringify(value);
    const input = `${method} ${path} HTTP/1.0\r\nHost: localhost\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
    return new Promise((resolve, reject) => {
      const child = spawn('wsl', ['-d', 'docker-desktop', '-u', 'root', '--', 'nsenter', '-t', pid, '-m', '--', 'socat', 'STDIO,ignoreeof', 'UNIX-CONNECT:/var/run/docker.raw.sock'], { windowsHide: true });
      const chunks = []; let bytes = 0, failed = false;
      const timer = setTimeout(() => { failed = true; child.kill(); reject(new Error('Local engine request timed out')); }, timeout);
      child.stdout.on('data', b => { bytes += b.length; if (bytes > 8 * 1024 * 1024) { failed = true; child.kill(); reject(new Error('Engine reply limit')); } else chunks.push(b); });
      child.stderr.resume(); child.on('error', e => { clearTimeout(timer); reject(e); });
      child.on('close', code => {
        clearTimeout(timer); if (failed) return;
        if (code !== 0) return reject(new Error('Local engine transport failed'));
        const output = Buffer.concat(chunks), end = output.indexOf('\r\n\r\n');
        if (end < 0) return reject(new Error('Invalid engine response'));
        const status = Number(output.subarray(0, end).toString().split(' ')[1]), data = output.subarray(end + 4);
        resolve({ status, bytes: data, json: () => JSON.parse(data.toString()) });
      });
      child.stdin.end(input);
    });
  }
  async function remove(id, type = 'containers') {
    const found = await request('GET', `/${type}/${id}${type === 'containers' ? '/json' : ''}`);
    if (found.status === 404) return;
    if (found.status !== 200) throw new Error('Cleanup ownership could not be read');
    const data = found.json(), labels = data.Config?.Labels ?? data.Labels;
    if (labels?.['runly.session'] !== owner) throw new Error('Refusing cleanup of another owner');
    const removed = await request('DELETE', `/${type}/${id}${type === 'containers' ? '?force=true&v=true' : ''}`);
    if (![204, 404].includes(removed.status)) throw new Error('Lab removal failed');
    const check = await request('GET', `/${type}/${id}${type === 'containers' ? '/json' : ''}`);
    if (check.status !== 404) throw new Error('Lab removal not verified');
  }
  async function bridge(ip, port, localPort = 0) {
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip) || !Number.isInteger(port)) throw new Error('Invalid owned lab endpoint');
    const children = new Set(), sockets = new Set();
    const server = net.createServer(client => {
      if (sockets.size >= 32) return client.destroy();
      sockets.add(client); client.setNoDelay(true);
      // A closed upstream is expected during readiness probes and teardown.
      // Handle the client reset so the owner can still reach finally cleanup.
      client.on('error',()=>client.destroy());
      const child = spawn('wsl', ['-d','docker-desktop','-u','root','--','nsenter','-t',pid,'-n','-m','--','socat','STDIO',`TCP:${ip}:${port}`],{windowsHide:true});
      children.add(child); child.stderr.resume(); child.stdin.on('error',()=>client.destroy());
      client.pipe(child.stdin); child.stdout.pipe(client);
      child.on('error',()=>client.destroy()); child.on('close',()=>{children.delete(child);client.destroy();});
      client.on('close',()=>{sockets.delete(client);child.kill();});
    });
    if (!Number.isInteger(localPort) || localPort < 0 || localPort > 65535) throw new Error('Invalid local lab port');
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(localPort,'127.0.0.1',resolve);});
    return {port:server.address().port,close:async()=>{for(const s of sockets)s.destroy();for(const c of children)c.kill();await new Promise(resolve=>server.close(resolve));}};
  }
  return { request, remove, bridge };
}
