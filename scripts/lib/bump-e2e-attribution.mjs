// Runly Bump E2E cleanup attribution (scripts/bump-e2e-cleanup.mjs). Pure, so the rule is tested without a database.
// Pure attribution rules (exported for the test): a record counts only when every person in it is a test user.
export function attributable({ results, notifications, prefs }, testIds, testNames) {
  const humans = (r) => (Array.isArray(r.participants) ? r.participants.filter((p) => p && !p.bot && p.userId) : null);
  const matchOk = (r) => { const h = humans(r); return Boolean(h?.length) && h.every((p) => testIds.has(p.userId)); };
  const senderOk = (n) => { const m = /^(.*) te invita a Runly Bump$/.exec(n.title ?? ""); return Boolean(m) && testNames.has(m[1]); };
  return {
    results: results.filter(matchOk),
    notifications: notifications.filter((n) => n.eventType === "games.bump.invite" && testIds.has(n.userId) && senderOk(n)),
    prefs: prefs.filter((p) => testIds.has(p.userId)),
  };
}
