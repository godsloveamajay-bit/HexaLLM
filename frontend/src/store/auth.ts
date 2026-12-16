import { create } from 'zustand'
import api from '../lib/api'

interface SubscriptionBrief {
  id: number
  plan?: { id: number; name: string; slug: string }
  status: string
  interval: string
  current_period_end?: string
  cancel_at_period_end: boolean
}

interface User {
  id: number
  email: string
  username: string
  full_name?: string
  avatar_url?: string
  bio?: string
  is_admin: boolean
  created_at: string
  // AI preferences (Settings → AI Assistant)
  ai_instructions?: string | null
  ai_default_model?: string | null
  ai_temperature?: number | null
  ai_max_tokens?: number | null
  ai_default_kb_id?: number | null
  ai_reasoning?: boolean | null
  ai_personality?: Record<string, number> | null
  // Voice mode preferences (Settings → AI Assistant)
  voice_name?: string | null
  voice_streaming?: boolean | null
  // Billing
  plan_id?: number | null
  subscription?: SubscriptionBrief | null
}

interface AuthState {
  user: User | null
  token: string | null
  loading: boolean
  login: (email: string, password: string) => Promise<void>
  register: (data: { email: string; username: string; password: string; full_name?: string }) => Promise<void>
  loginWithToken: (token: string) => Promise<void>
  logout: () => void
  fetchMe: () => Promise<void>
}

export const useAuth = create<AuthState>((set) => ({
  user: JSON.parse(localStorage.getItem('user') || 'null'),
  token: localStorage.getItem('token'),
  loading: false,

  login: async (email, password) => {
    const { data } = await api.post('/auth/login', { email, password })
    localStorage.setItem('token', data.access_token)
    localStorage.setItem('user', JSON.stringify(data.user))
    set({ user: data.user, token: data.access_token })
  },

  register: async (formData) => {
    const { data } = await api.post('/auth/register', formData)
    localStorage.setItem('token', data.access_token)
    localStorage.setItem('user', JSON.stringify(data.user))
    set({ user: data.user, token: data.access_token })
  },

  loginWithToken: async (token) => {
    localStorage.setItem('token', token)
    const { data } = await api.get('/auth/me', { headers: { Authorization: `Bearer ${token}` } })
    localStorage.setItem('user', JSON.stringify(data))
    set({ user: data, token })
  },

  logout: () => {
    api.post('/auth/logout').catch(() => {})
    localStorage.removeItem('token')
    localStorage.removeItem('user')
    set({ user: null, token: null })
  },

  fetchMe: async () => {
    try {
      const { data } = await api.get('/auth/me')
      localStorage.setItem('user', JSON.stringify(data))
      set({ user: data })
    } catch (error: any) {
      const status = error?.response?.status
      if (status === 401 || status === 403) {
        localStorage.removeItem('token')
        localStorage.removeItem('user')
        set({ user: null, token: null })
      }
      // Keep existing session on transient/network errors.
    }
  },
}))
