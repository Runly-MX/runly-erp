// Runly Bump online state for the game shell (F04 spec §5, F05 spec §3): server access, the room session, pending
// invitations (list, live notifications, links) and the calls that change them. The server decides everything; this hook
// only mirrors it. One room session at a time; leaving or closing the game always leaves the room.
import { useCallback, useEffect, useRef, useState } from "react";
import { runly } from "../../../lib/runly";
import { useRealtimeContext } from "../../../providers/RealtimeProvider";
import { createBumpConnection } from "./connection.js";
import { createOnlineSession } from "./onlineSession.js";
import { peekPendingInvite, subscribePendingInvite, takePendingInvite } from "./invite.js";

export const apiError = (err, fallback) => err?.body?.error ?? err?.data?.error ?? (typeof err?.message === "string" && !/^HTTP|fetch/i.test(err.message) ? err.message : fallback);

export function useBumpOnline({ token, companyId }) {
  const { on } = useRealtimeContext();
  const sessionRef = useRef(null);
  const [net, setNet] = useState(null); // { status, reason, room, me, notice }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [access, setAccess] = useState(null); // GET /games/bump/access
  const [invitations, setInvitations] = useState([]);
  const [highlight, setHighlight] = useState(() => peekPendingInvite()); // invitation link being shown
  const [incoming, setIncoming] = useState(null); // live invitation for the banner: { code, title }

  const refreshInvitations = useCallback(async () => {
    if (!token) return;
    try { setInvitations((await runly.games.invitations(token)).items ?? []); } catch { /* keep the last list */ }
  }, [token]);

  useEffect(() => {
    if (!token) return undefined;
    let alive = true;
    setInvitations([]); setIncoming(null);
    runly.games.access(token).then((a) => { if (alive) setAccess(a); }).catch(() => { if (alive) setAccess({ online: false, reason: "off" }); });
    refreshInvitations();
    return () => { alive = false; };
  }, [token, companyId, refreshInvitations]);

  // Live: a notification for a Bump invitation (the global toast is suppressed while Bump is open) and links clicked
  // while the game is already open.
  useEffect(() => on("notification.new", (p) => {
    if (p?.eventType !== "games.bump.invite" || !p.sourceId) return;
    setIncoming({ code: p.sourceId, title: p.title ?? "Te invitaron a una sala" });
    refreshInvitations();
  }), [on, refreshInvitations]);
  useEffect(() => subscribePendingInvite((code) => { setHighlight(code); refreshInvitations(); }), [refreshInvitations]);

  const alive = useRef(true);
  const enterRoom = useCallback((code) => {
    if (!alive.current) return; // a room created after the game closed: never open a socket for it
    sessionRef.current?.dispose();
    setError(null);
    const games = runly.games;
    const session = createOnlineSession({
      connect: (onMessage, onStatus) => createBumpConnection({
        getTicket: () => games.ticket(code, token).catch((err) => { throw Object.assign(new Error(apiError(err, "No se pudo entrar a la sala.")), { status: err?.status ?? 0 }); }),
        socketUrl: (wsPath) => games.socketUrl(wsPath), onMessage, onStatus,
      }),
    });
    sessionRef.current = session;
    setNet(session.state);
    session.subscribe((v) => setNet(v));
    if (peekPendingInvite() === code) takePendingInvite();
    setHighlight((h) => (h === code ? null : h));
    setIncoming((i) => (i?.code === code ? null : i));
    setInvitations((list) => list.filter((x) => x.code !== code));
  }, [token]);

  const createRoom = useCallback(async () => {
    setBusy(true); setError(null);
    try { const out = await runly.games.createRoom(token); enterRoom(out.code); } catch (err) { setError(apiError(err, "No se pudo crear la sala.")); }
    setBusy(false);
  }, [token, enterRoom]);

  const leaveRoom = useCallback(() => { sessionRef.current?.leave(); sessionRef.current = null; setNet(null); }, []);
  // The socket closed for good (room gone, revoked, switched off): drop the session and show why.
  const dropClosed = useCallback((reason) => { sessionRef.current?.dispose(); sessionRef.current = null; setNet(null); setError(reason); refreshInvitations(); }, [refreshInvitations]);

  const decline = useCallback(async (code) => {
    setInvitations((list) => list.filter((x) => x.code !== code));
    if (peekPendingInvite() === code) takePendingInvite();
    setHighlight((h) => (h === code ? null : h));
    setIncoming((i) => (i?.code === code ? null : i));
    try { await runly.games.decline(code, token); } catch { /* the invitation expires anyway */ }
  }, [token]);

  // -> { invited, skipped } or { error }
  const invite = useCallback(async (userIds) => {
    const code = sessionRef.current?.state.room?.code;
    if (!code) return { error: "No estás en una sala." };
    try { return await runly.games.invite(code, userIds, token); } catch (err) { return { error: apiError(err, "No se pudo enviar la invitación.") }; }
  }, [token]);

  useEffect(() => { alive.current = true; return () => { alive.current = false; sessionRef.current?.leave(); sessionRef.current = null; }; }, []);

  return {
    session: sessionRef, net, busy, error, setError, access, invitations, highlight, incoming,
    dismissIncoming: () => setIncoming(null), refreshInvitations, enterRoom, createRoom, leaveRoom, dropClosed, decline, invite,
  };
}
