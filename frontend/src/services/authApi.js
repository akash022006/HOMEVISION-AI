import { API_BASE_URL } from './floorPlanAnalysisApi'

let inMemoryAccessToken = ''
let inFlightRefresh = null
const authEventListeners = new Set()

export function getAccessToken() {
  return inMemoryAccessToken
}

export function setAccessToken(token) {
  inMemoryAccessToken = token || ''
}

export function clearAccessToken() {
  inMemoryAccessToken = ''
}

export function subscribeAuthEvents(listener) {
  authEventListeners.add(listener)
  return () => authEventListeners.delete(listener)
}

function notifyAuthEvent(event) {
  authEventListeners.forEach((listener) => {
    try {
      listener(event)
    } catch {
      // ignore subscriber errors
    }
  })
}

export function getCsrfTokenFromCookie() {
  if (typeof document === 'undefined') return ''
  const cookies = document.cookie ? document.cookie.split(';') : []
  for (const part of cookies) {
    const trimmed = part.trim()
    if (trimmed.startsWith('hv_csrf_token=')) {
      return decodeURIComponent(trimmed.slice('hv_csrf_token='.length))
    }
  }
  return ''
}

export async function refreshAccessSession() {
  if (inFlightRefresh) {
    return inFlightRefresh
  }
  inFlightRefresh = (async () => {
    const csrf = getCsrfTokenFromCookie()
    const headers = {}
    if (csrf) {
      headers['X-CSRF-Token'] = csrf
    }
    const response = await fetch(`${API_BASE_URL}/api/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers,
    })
    if (!response.ok) {
      clearAccessToken()
      notifyAuthEvent({ type: 'expired' })
      throw new Error('Session expired. Please sign in again.')
    }
    const data = await response.json()
    setAccessToken(data.access_token)
    notifyAuthEvent({ type: 'refreshed', user: data.user })
    return data
  })()

  try {
    return await inFlightRefresh
  } finally {
    inFlightRefresh = null
  }
}

export async function authFetch(url, options = {}) {
  const { _retry = false, ...fetchOpts } = options
  const method = (fetchOpts.method || 'GET').toUpperCase()
  const headers = new Headers(fetchOpts.headers || {})

  const token = getAccessToken()
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`)
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const csrf = getCsrfTokenFromCookie()
    if (csrf && !headers.has('X-CSRF-Token')) {
      headers.set('X-CSRF-Token', csrf)
    }
  }

  const response = await fetch(url, {
    ...fetchOpts,
    headers,
    credentials: 'include',
  })

  const isAuthPublicEndpoint =
    url.includes('/api/auth/login') ||
    url.includes('/api/auth/register') ||
    url.includes('/api/auth/refresh')

  if (response.status === 401 && !_retry && !isAuthPublicEndpoint) {
    try {
      await refreshAccessSession()
      return authFetch(url, { ...options, _retry: true })
    } catch {
      return response
    }
  }

  return response
}

function parseErrorDetail(payload, fallback) {
  if (!payload) return fallback
  if (typeof payload.detail === 'string') return payload.detail
  if (Array.isArray(payload.detail)) {
    return payload.detail.map((d) => d.msg || String(d)).join(' ')
  }
  if (payload.detail?.message) return payload.detail.message
  return fallback
}

export async function registerAccount({ email, password, displayName }) {
  const response = await fetch(`${API_BASE_URL}/api/auth/register`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      password,
      display_name: displayName,
    }),
  })
  if (!response.ok) {
    let payload = null
    try {
      payload = await response.json()
    } catch {
      // ignore non-json error
    }
    throw new Error(parseErrorDetail(payload, `Registration failed (HTTP ${response.status}).`))
  }
  const data = await response.json()
  setAccessToken(data.access_token)
  return data
}

export async function loginAccount({ email, password }) {
  const response = await fetch(`${API_BASE_URL}/api/auth/login`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  if (!response.ok) {
    let payload = null
    try {
      payload = await response.json()
    } catch {
      // ignore
    }
    throw new Error(parseErrorDetail(payload, `Sign in failed (HTTP ${response.status}).`))
  }
  const data = await response.json()
  setAccessToken(data.access_token)
  return data
}

export async function logoutAccount() {
  const headers = {}
  const csrf = getCsrfTokenFromCookie()
  if (csrf) headers['X-CSRF-Token'] = csrf
  if (getAccessToken()) headers['Authorization'] = `Bearer ${getAccessToken()}`
  try {
    await fetch(`${API_BASE_URL}/api/auth/logout`, {
      method: 'POST',
      credentials: 'include',
      headers,
    })
  } finally {
    clearAccessToken()
  }
}

export async function fetchCurrentUser() {
  const response = await authFetch(`${API_BASE_URL}/api/auth/me`)
  if (!response.ok) {
    throw new Error(`Not authenticated (HTTP ${response.status}).`)
  }
  return response.json()
}

export async function fetchAuthSession() {
  const response = await fetch(`${API_BASE_URL}/api/auth/session`, {
    method: 'GET',
    credentials: 'include',
  })
  if (!response.ok) {
    return { authenticated: false, user: null, can_refresh: false }
  }
  const session = await response.json()
  if (session.authenticated && session.user) {
    return session
  }
  if (session.can_refresh) {
    try {
      const refreshed = await refreshAccessSession()
      return { authenticated: true, user: refreshed.user, can_refresh: false }
    } catch {
      return { authenticated: false, user: null, can_refresh: false }
    }
  }
  return { authenticated: false, user: null, can_refresh: false }
}
