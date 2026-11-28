import axios from 'axios'
import { slangifyHttpError, slangMode } from './slang'

// In Tauri production builds set VITE_API_URL to your hosted backend, e.g.:
//   VITE_API_URL=https://api.yourserver.com/api/v1
// In web dev the Vite proxy rewrites /api → localhost:8000, so no env var is needed.
export const baseURL = import.meta.env.VITE_API_URL || '/api/v1'

export const api = axios.create({
  baseURL,
  headers: { 'Content-Type': 'application/json' },
})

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
