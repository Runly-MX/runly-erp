// Contexts of the app-wide providers, alone in a file that imports only React:
// inside the provider files, a hot reload created a second context and every
// screen failed with "must be used inside ...Provider" until a manual refresh.
import { createContext } from 'react'

export const AuthContext = createContext(null)
export const ActiveCompanyContext = createContext(null)
export const RealtimeContext = createContext(null)
export const CallsContext = createContext(null)
