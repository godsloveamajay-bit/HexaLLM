import axios from 'axios'
import { slangifyHttpError, slangMode } from './slang'

// In Tauri production builds the bundled backend is started on a loopback port
// and `setApiBaseURL` points requests at it at runtime (see lib/backend.ts).
// On the web, set VITE_API_URL to a hosted backend, or rely on the Vite proxy
// which rewrites /api → localhost:8000.
export let baseURL = import.meta.env.VITE_API_URL || '/api/v1'

export const api = axios.create({
  baseURL,
  headers: { 'Content-Type': 'application/json' },
})

/**
 * Point all requests (axios and the many `fetch(`${baseURL}…`)` call sites)
 * at a runtime-discovered base URL — used by the desktop app to talk to its
 * embedded loopback backend. `baseURL` is a live ES module binding, so existing
 * importers pick up the new value automatically.
 */
export function setApiBaseURL(url: string) {
  baseURL = url.replace(/\/+$/, '')
  api.defaults.baseURL = baseURL
}

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token')
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

api.interceptors.response.use(
  (r) => r,
  (error) => {
    const url = error.config?.url ?? ''
    const isAuthEndpoint = url.includes('/auth/')
    // Only bounce to /login when an existing session expired — a token-less
    // guest hitting a protected endpoint should stay where they are.
    if (error.response?.status === 401 && !isAuthEndpoint && localStorage.getItem('token')) {
      localStorage.removeItem('token')
      localStorage.removeItem('user')
      window.location.href = '/login'
    }
    // Playful slang wording, when enabled. Mutate the response detail so every
    // caller's existing parseApiError picks it up without per-page changes.
    if (slangMode() && error.response?.data) {
      const fallback = error.message || 'Something went sideways.'
      error.response.data.detail = slangifyHttpError(error, fallback)
      error.message = error.response.data.detail
    }
    return Promise.reject(error)
  }
)

export default api
