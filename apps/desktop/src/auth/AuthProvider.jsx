import { createContext, useContext, useState, useEffect, useRef } from 'react'
import { cancelTrackedMiraiTurns } from '../lib/miraiTurns.js'
import { supabase } from '../lib/supabase'
import { runly } from '../lib/runly'
import { bindWorkSession, resetWorkSession, workSessionId } from '../lib/universal/workSession.js'
import { requestOfflineWipe } from '@runly/offline'
import { isSessionFresh } from './sessionFreshness.js'
import { requestWithRetry } from '../lib/withTimeout.js'
import { bootMark } from '../lib/bootTrace.js'
import { fetchMemberships, membershipsQueryKey } from '../company/membershipsQuery.js'
import { useQueryClient } from '@tanstack/react-query'
import { useChatFloatStore } from '../modules/runly.chat/store/chatFloatStore.js'
import { setActiveCompanyId, getActiveCompanyId } from '../lib/runly'

// Exported so a register opened by link can provide its cashier session.
export const AuthContext = createContext(null)

// hydrateSession() and onAuthStateChange(SIGNED_IN) fire together on page load and ask for the
// same profile: share the in-flight request. Only concurrent callers share it, nothing is cached.
const meInflight = new Map()
function fetchMeOnce(token) {
  const key = token + "|" + (getActiveCompanyId() ?? "")
  if (!meInflight.has(key)) meInflight.set(key, requestWithRetry(() => runly.auth.me(token), { ms: 12000, label: 'perfil' }).finally(() => meInflight.delete(key)))
  return meInflight.get(key)
}

export function AuthProvider({ children }) {
  const queryClient = useQueryClient()
  const [session, setSession] = useState(null)
  const [userProfile, setUserProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  // True once the first /auth/me for the current identity resolved or failed.
  // Screens gate on permissions from userProfile, so rendering them before this
  // flashes "Sin acceso" / "no encontrado" until the profile arrives.
  const [profileSettled, setProfileSettled] = useState(false)
  // Active company the last settled profile refresh was requested for. The
  // first /me can run before a company is picked (no permissions), so the
  // company gate waits until this matches the active company.
  const [profileCompanyId, setProfileCompanyId] = useState(null)
  const currentIdentityRef = useRef(null)
  const profileIdRef = useRef(null)
  useEffect(() => { profileIdRef.current = userProfile?.id ?? null }, [userProfile])

  useEffect(() => {
    let mounted = true
    let profileLoadedForAuthUserId = null
    let currentAuthId = null

    function changeIdentity(nextId) {
      if (currentAuthId === nextId) return
      // Same person after a reload keeps their Home work session (temporary recognitions); anybody else starts clean.
      bindWorkSession(nextId)
      // The previous identity's synced data must not outlive it (logout or switch to another user).
      requestOfflineWipe(profileIdRef.current)
      window.dispatchEvent(new Event('runly:identity-change')) // frees the MirAI audio of the previous identity
      currentAuthId = nextId
      currentIdentityRef.current = nextId
      queryClient.cancelQueries()
      queryClient.clear()
      setUserProfile(null)
      setProfileSettled(false)
      setProfileCompanyId(null)
      setActiveCompanyId(null)
      useChatFloatStore.setState({ openChats: [], isOpen: false })
      supabase.removeAllChannels().catch(() => {})
    }

    // Guards against a refresh/retry loop when the API keeps rejecting tokens
    // Supabase considers valid (e.g. API misconfigured against another project).
    let refreshRetriedForAuthId = null

    async function forceLogout(rejectedToken) {
      // Re-check the shared session BEFORE attempting our own refresh —
      // another module window may have already rotated the (single-use)
      // refresh token and written a fresh session into shared storage.
      // Attempting our own refreshSession() first would be destructive
      // here: Supabase treats a reused/stale refresh token as an
      // unambiguous "invalid_grant" failure and signs the session out
      // globally, including a cross-tab broadcast that logs out every
      // other window — exactly the outcome this function exists to avoid.
      // Checking first means we never make that call in the case we're
      // trying to protect against.
      const { data: freshData } = await supabase.auth.getSession().catch(() => ({ data: null }))
      const freshSession = freshData?.session ?? null
      // Retrying with the exact token the API just rejected would fail again.
      if (isSessionFresh(freshSession) && freshSession.access_token !== rejectedToken) {
        if (!mounted) return
        setSession(freshSession)
        await refreshProfile(freshSession)
        return
      }

      // No usable session already available — try refreshing ourselves, once
      // per identity. A 401 from the API can be transient (network blip, token
      // rotation race). Only sign out if the refresh token itself is also dead
      // or the API still rejects the refreshed token.
      if (refreshRetriedForAuthId !== currentAuthId) {
        refreshRetriedForAuthId = currentAuthId
        const { error: refreshError } = await supabase.auth.refreshSession().catch(() => ({
          error: new Error('refresh_unavailable'),
        }))
        if (!refreshError) {
          // Refresh succeeded — TOKEN_REFRESHED fires and re-requests /me.
          return
        }
      }

      try {
        await supabase.auth.signOut()
      } catch {}
      if (!mounted) return
      setSession(null)
      setUserProfile(null)
      profileLoadedForAuthUserId = null
    }

    function shouldForceLogout(error) {
      // Never force logout on a plain 401 — that's often a transient issue
      // or a token rotation race that the Supabase client will self-heal.
      // Only trigger on errors that unambiguously mean the session is dead.
      const message = String(error?.message ?? '').toLowerCase()
      return (
        message.includes('jwt expired') ||
        message.includes('invalid jwt') ||
        message.includes('token invalido') ||
        message.includes('token inválido') ||
        message.includes('profile not found')
      )
    }

    async function hydrateSession() {
      try {
        bootMark('session-start')
        // A refresh that cannot reach the server is not a logout: the stored session is intact. Keep the
        // boot loader up (it offers a retry after a while) and ask again instead of showing the login screen.
        let result = await supabase.auth.getSession()
        for (let wait = 3000; mounted && result.error?.name === 'AuthRetryableFetchError'; wait = Math.min(wait * 2, 15000)) {
          await new Promise((resolve) => setTimeout(resolve, wait))
          result = await supabase.auth.getSession()
        }
        const { data } = result
        bootMark('session-end')
        if (!mounted) return
        const currentSession = data?.session ?? null
        changeIdentity(currentSession?.user?.id ?? null)
        setSession(currentSession)
        if (currentSession) {

          // Memberships do not depend on the profile: start them now so the company gate finds them
          // cached instead of waiting for /me and the shell chunk first (one round trip off the boot path).
          queryClient.prefetchQuery({ queryKey: membershipsQueryKey(currentSession.user.id), queryFn: () => fetchMemberships(currentSession.access_token), staleTime: 10_000 })
          const requestedCompanyId = getActiveCompanyId()
          fetchMeOnce(currentSession.access_token)
            .then(profile => {
              bootMark('profile-end')
              if (!mounted || currentAuthId !== currentSession?.user?.id || requestedCompanyId !== getActiveCompanyId()) return
              setUserProfile(profile)
              setProfileSettled(true)
              profileLoadedForAuthUserId = currentSession?.user?.id ?? null
            })
            .catch(async (error) => {
              if (shouldForceLogout(error)) {
                await forceLogout(currentSession.access_token)
                return
              }
              if (mounted) setProfileSettled(true)
            })
        } else {
          setUserProfile(null)
        }
      } catch {
        if (mounted) {
          setSession(null)
          setUserProfile(null)
        }
      } finally {
        if (mounted) setLoading(false)
      }
    }

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return
      changeIdentity(session?.user?.id ?? null)
      setSession(session)
      setLoading(false)
      if (session) {

        const eventName = String(event ?? '').toUpperCase()
        const authUserId = session?.user?.id ?? null
        // On token rotation we keep current profile to avoid noisy /me requests
        // and prevent view churn while users are editing forms.
        if (eventName === 'TOKEN_REFRESHED' && authUserId && profileLoadedForAuthUserId === authUserId) {
          return
        }
        // hydrateSession() already loads the profile for the initial session.
        if (eventName === 'INITIAL_SESSION') return
        const requestedCompanyId = getActiveCompanyId()
        fetchMeOnce(session.access_token)
          .then(profile => {
            if (!mounted || currentAuthId !== authUserId || requestedCompanyId !== getActiveCompanyId()) return
            setUserProfile(profile)
            setProfileSettled(true)
            profileLoadedForAuthUserId = authUserId
          })
          .catch(async (error) => {
            if (shouldForceLogout(error)) {
              await forceLogout(session.access_token)
              return
            }
            if (mounted) setProfileSettled(true)
          })
      } else {
        setUserProfile(null)
        profileLoadedForAuthUserId = null
      }
    })

    hydrateSession()

    return () => {
      mounted = false
      subscription.unsubscribe()
    }
  }, [queryClient])

  useEffect(() => {
    function handleVisibilityChange() {
      if (document.visibilityState !== 'visible') return
      if (!session) return
      if (isSessionFresh(session)) return
      // Window regained focus and the session we last knew about is at/near
      // expiry — refresh proactively instead of waiting for the next API
      // call to fail first.
      supabase.auth.refreshSession().catch(() => {})
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange)
  }, [session])

  async function refreshProfile(activeSession = session) {
    if (!activeSession?.access_token) return null
    const requestedCompanyId = getActiveCompanyId()
    try {
      const profile = await fetchMeOnce(activeSession.access_token)
      if (currentIdentityRef.current !== activeSession.user?.id || requestedCompanyId !== getActiveCompanyId()) return null
      setUserProfile(profile)
      setProfileSettled(true)
      setProfileCompanyId(requestedCompanyId)
      return profile
    } catch {
      // Settle anyway so the boot loader / ActiveCompanyGate never wait forever.
      if (currentIdentityRef.current === activeSession.user?.id && requestedCompanyId === getActiveCompanyId()) {
        setProfileSettled(true)
        setProfileCompanyId(requestedCompanyId)
      }
      return null
    }
  }

  return (
    <AuthContext.Provider value={{
      session,
      userProfile,
      loading,
      profileLoading: Boolean(session) && !userProfile && !profileSettled,
      profileCompanyId,
      refreshProfile,
      // Cancel the running MirAI turns first: after sign-out there is no token to do it with.
      logout: async () => {
        await cancelTrackedMiraiTurns();
        // Discard every temporary recognition of this work session while the token still works, then retire the session id.
        if (session?.access_token) await runly.home.tempDiscard(null, workSessionId(), session.access_token).catch(() => {});
        resetWorkSession();
        return supabase.auth.signOut();
      }
    }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
