// TAP prints failed/skipped suite containers as well as the counted tests.
export function tapDiagnostics(output) {
  const lines = output.split(/\r?\n/)
  const failures = [], skipped = [], suiteContainers = []
  for (let index = 0; index < lines.length; index++) {
    const match = /^\s*(not ok|ok) \d+ - (.+?)(?:\s+# (SKIP|TODO)\b\s*(.*))?$/i.exec(lines[index])
    if (!match || (match[1] === 'ok' && match[3]?.toUpperCase() !== 'SKIP')) continue
    const type = lines.slice(index + 1, index + 7).join('\n').match(/type: '(test|suite)'/)?.[1] ?? 'unknown'
    const entry = { name: match[2].trim(), type, ...(match[4] ? { reason: match[4].trim() } : {}) }
    if (match[1] === 'not ok') failures.push(entry)
    else if (type === 'suite') suiteContainers.push(entry)
    else skipped.push(entry)
  }
  return { failures, skipped, skippedSuiteContainers: suiteContainers }
}
