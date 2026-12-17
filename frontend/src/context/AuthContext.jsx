import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import {
  clearAccessToken,
  fetchAuthSession,
  loginAccount,
  logoutAccount,
  registerAccount,
  subscribeAuthEvents,
} from '../services/authApi'

const DEFAULT_FALLBACK_AUTH = {
  user: null,
  status: 'unauthenticated',
  isAuthenticated: false,
  sessionNotice: '',
  login: async () => {},
  register: async () => {},
  logout: async () => {},
  clearNotice: () => {},
}

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [status, setStatus] = useState('loading')
  const [sessionNotice, setSessionNotice] = useState('')

  useEffect(() => {
    let active = true
    fetchAuthSession()
      .then((session) => {
        if (!active) return
        if (session?.authenticated && session.user) {
          setUser(session.user)
          setStatus('authenticated')
        } else {
          clearAccessToken()
          setUser(null)
          setStatus('unauthenticated')
        }
      })
      .catch(() => {
        if (active) {
          clearAccessToken()
          setUser(null)
          setStatus('unauthenticated')
        }
      })

    const unsub = subscribeAuthEvents((event) => {
      if (!active) return
      if (event.type === 'refreshed' && event.user) {
        setUser(event.user)
        setStatus('authenticated')
      } else if (event.type === 'expired') {
        setUser((prev) => {
          if (prev !== null) {
            setSessionNotice('Your session has expired. Please sign in again.')
          }
          return null
        })
        setStatus('unauthenticated')
      }
    })

    return () => {
      active = false
      unsub()
    }
  }, [])

  const login = useCallback(async ({ email, password }) => {
    setSessionNotice('')
    const data = await loginAccount({ email, password })
    setUser(data.user)
    setStatus('authenticated')
    return data.user
  }, [])

  const register = useCallback(async ({ email, password, displayName }) => {
    setSessionNotice('')
    const data = await registerAccount({ email, password, displayName })
    setUser(data.user)
    setStatus('authenticated')
    return data.user
  }, [])

  const logout = useCallback(async () => {
    await logoutAccount()
    setUser(null)
    setStatus('unauthenticated')
    setSessionNotice('')
  }, [])

  const clearNotice = useCallback(() => setSessionNotice(''), [])

  return (
    <AuthContext.Provider
      value={{
        user,
        status,
        isAuthenticated: status === 'authenticated' && Boolean(user),
        sessionNotice,
        login,
        register,
        logout,
        clearNotice,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  return ctx ?? DEFAULT_FALLBACK_AUTH
}
