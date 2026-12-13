import { createHash } from 'node:crypto';

const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Only an unchanged, explicitly reviewed line can receive an exception. Build
// the literal regex in a temporary config so fixture tokens are not duplicated
// in tracked allowlists. Keep all upstream rules and the project's base config.
export function reviewedSecretConfig({ baseConfig, entries, readFile }) {
  const additions = [];
  for (const entry of entries) {
    if (!/^[a-f0-9]{64}$/.test(entry.lineSha256) || !/^[a-z0-9-]+$/.test(entry.rule)
      || entry.file.startsWith('/') || entry.file.includes('..') || entry.file.includes('\\')) throw new Error('Invalid secret fixture record');
    let source;
    try { source = readFile(entry.file); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    const lines = String(source).split(/\r?\n/);
    let line = lines.find(value => createHash('sha256').update(value).digest('hex') === entry.lineSha256);
    if (line === undefined && entry.sourceHashFor) {
      if (!/^[\w./-]+$/.test(entry.sourceHashFor) || entry.sourceHashFor.includes('..') || entry.sourceHashFor.startsWith('/')) throw new Error('Invalid source digest proof');
      const digest = createHash('sha256').update(readFile(entry.sourceHashFor)).digest('hex');
      line = lines.find(value => {
        const match = value.match(/^\s*"([^"]+)"\s*:\s*"([a-f0-9]{64})",?\s*$/);
        return match && match[1] === entry.sourceHashFor && match[2] === digest;
      });
    }
    if (line === undefined) continue;
    let target = 'line', literal = line;
    if (entry.projection) {
      // Gitleaks decodes these signed offline-grant vectors. Bind only the
      // reviewed synthetic device binding to its unchanged physical line.
      if (entry.projection.kind !== 'offline-grant-device-binding') throw new Error('Invalid fixture projection');
      const record = JSON.parse('{' + line.trim().replace(/,$/, '') + '}');
      const token = Object.values(record)[0];
      if (typeof token !== 'string' || token.length > 8192 || token.split('.').length !== 2) throw new Error('Invalid fixture token');
      const payload = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'));
      if (!['runly.offline-grant/v0','runly.offline-grant/v1'].includes(entry.projection.version) || payload.v !== entry.projection.version || !/^[A-Za-z0-9_-]{43}$/.test(payload.deviceKey)) throw new Error('Invalid projected fixture');
      literal = 'deviceKey":' + JSON.stringify(payload.deviceKey);
      target = 'match';
    }
    const filePattern = '(?:^|[/\\\\])' + entry.file.split('/').map(escape).join('[/\\\\]') + '$';
    additions.push([
      '[[allowlists]]',
      'description = ' + JSON.stringify(entry.reason),
      'targetRules = [' + JSON.stringify(entry.rule) + ']',
      'condition = "AND"',
      'regexTarget = ' + JSON.stringify(target),
      'paths = [' + JSON.stringify(filePattern) + ']',
      'regexes = [' + JSON.stringify(target === 'line' ? '^(?:\\r?\\n)?' + escape(literal) + '\\r?$' : '^' + escape(literal) + '$') + ']',
    ].join('\n'));
  }
  return baseConfig + '\n' + additions.join('\n\n') + '\n';
}
