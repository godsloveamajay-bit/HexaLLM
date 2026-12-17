import { useState, useEffect } from 'react'
import { User, Save, Loader2, Shield, RefreshCw, CheckCircle2, Smartphone, ExternalLink, Lock, Palette, Sun, Moon, MonitorSmartphone, Sparkles, CreditCard, Zap, AudioLines, Download, Upload, Globe } from 'lucide-react'
import { useAuth } from '../store/auth'
import api, { baseURL } from '../lib/api'
import { setSlangMode, slangMode } from '../lib/slang'
import toast from 'react-hot-toast'
import { useNavigate } from 'react-router-dom'
import { isTauri, isCapacitor } from '../lib/platform'
import { useTheme, type Theme } from '../lib/theme'
import UserAvatar from '../components/ui/UserAvatar'

// Curated subset of edge-tts' free Microsoft neural voices (ShortName = value).
// The backend validates the value against the full live catalog before use.
const TTS_VOICES: { id: string; label: string }[] = [
  { id: 'en-US-JennyNeural', label: 'Jenny — US female' },
  { id: 'en-US-AriaNeural', label: 'Aria — US female' },
  { id: 'en-US-GuyNeural', label: 'Guy — US male' },
  { id: 'en-US-ChristopherNeural', label: 'Christopher — US male' },
  { id: 'en-US-EmmaMultilingualNeural', label: 'Emma — US multilingual' },
  { id: 'en-GB-SoniaNeural', label: 'Sonia — UK female' },
  { id: 'en-GB-RyanNeural', label: 'Ryan — UK male' },
  { id: 'en-AU-NatashaNeural', label: 'Natasha — AU female' },
  { id: 'en-CA-ClaraNeural', label: 'Clara — CA female' },
  { id: 'en-IN-NeerjaNeural', label: 'Neerja — IN female' },
  { id: 'de-DE-KatjaNeural', label: 'Katja — German female' },
  { id: 'es-ES-ElviraNeural', label: 'Elvira — Spanish female' },
  { id: 'fr-FR-DeniseNeural', label: 'Denise — French female' },
  { id: 'it-IT-ElsaNeural', label: 'Elsa — Italian female' },
  { id: 'pt-BR-FranciscaNeural', label: 'Francisca — Brazilian female' },
  { id: 'ja-JP-NanamiNeural', label: 'Nanami — Japanese female' },
  { id: 'zh-CN-XiaoxiaoNeural', label: 'Xiaoxiao — Mandarin female' },
]

const THEME_OPTIONS: { value: Theme; label: string; icon: typeof Sun; hint: string }[] = [
  { value: 'light', label: 'Light', icon: Sun, hint: 'Warm cream' },
  { value: 'dark', label: 'Dark', icon: Moon, hint: 'Warm charcoal' },
  { value: 'auto', label: 'System', icon: MonitorSmartphone, hint: 'Follow OS' },
]

type UpdateStatus = 'idle' | 'checking' | 'found' | 'none' | 'error'

export default function SettingsPage() {
  const { user, fetchMe } = useAuth()
  const navigate = useNavigate()
  const [theme, setTheme, resolvedTheme] = useTheme()
  const [form, setForm] = useState({
    full_name: user?.full_name || '',
    bio: user?.bio || '',
    avatar_url: user?.avatar_url || '',
  })
  const [saving, setSaving] = useState(false)
  const [pwForm, setPwForm] = useState({ current: '', next: '', confirm: '' })
  const [pwSaving, setPwSaving] = useState(false)
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus>('idle')
  const [slang, setSlang] = useState(slangMode())
  const [updateVersion, setUpdateVersion] = useState<string | null>(null)
  const [videoReady, setVideoReady] = useState<boolean | null>(null)
  const [appVersion, setAppVersion] = useState<string>('')

  // AI preferences
  const [variants, setVariants] = useState<{ id: string; label: string; ready: boolean }[]>([])
  const [aiForm, setAiForm] = useState({
    ai_instructions: user?.ai_instructions || '',
    ai_default_model: user?.ai_default_model || '',
    ai_temperature: typeof user?.ai_temperature === 'number' ? user!.ai_temperature! : 0.7,
    ai_max_tokens: typeof user?.ai_max_tokens === 'number' ? user!.ai_max_tokens! : 0, // 0 = model default
    ai_reasoning: user?.ai_reasoning !== false,                                         // default on
    voice_name: user?.voice_name || '',                                                 // '' = server default
    voice_streaming: user?.voice_streaming === true,
  })
  const [aiSaving, setAiSaving] = useState(false)

  const refreshVideoStatus = async () => {
    try {
      const { data } = await api.get('/video/models')
      const models = data?.json2video || []
      setVideoReady(models.some((m: any) => m.available))
    } catch {
      setVideoReady(false)
    }
  }

  useEffect(() => {
    let mounted = true
    api.get('/models/hexallm/variants').then(({ data }) => { if (mounted) setVariants(data.variants || []) }).catch(() => {})
    ;(async () => {
      try {
        const { data } = await api.get('/video/models')
        if (!mounted) return
        const models = data?.json2video || []
        setVideoReady(models.some((m: any) => m.available))
      } catch {
        if (mounted) setVideoReady(false)
      }
    })()
    if (isTauri()) {
      import('@tauri-apps/api/app').then(({ getVersion }) => getVersion()).then((v) => { if (mounted) setAppVersion(v) }).catch(() => {})
    }
    return () => { mounted = false }
  }, [])

  const saveAI = async (e: React.FormEvent) => {
    e.preventDefault()
    setAiSaving(true)
    try {
      await api.patch('/auth/me', {
        ai_instructions: aiForm.ai_instructions,
        ai_default_model: aiForm.ai_default_model,
        ai_temperature: aiForm.ai_temperature,
        ai_max_tokens: aiForm.ai_max_tokens || null,        // 0 → model default
        ai_reasoning: aiForm.ai_reasoning,
        voice_name: aiForm.voice_name || null,
        voice_streaming: aiForm.voice_streaming,
      })
      await fetchMe()
      toast.success('AI settings saved!')
    } catch {
      toast.error('Failed to save AI settings')
    } finally { setAiSaving(false) }
  }


  const exportChats = async () => {
    try {
      const res = await api.post('/export-import/export', { format: 'zip' }, { responseType: 'blob' })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url
      a.download = 'hexallm_chats.zip'
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 0)
      toast.success('Chats exported')
    } catch {
      toast.error('Export failed')
    }
  }

  const importChats = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const fd = new FormData()
    fd.append('file', file)
    try {
      const { data } = await api.post('/export-import/import', fd)
      toast.success(`Imported ${data.imported_sessions} sessions (${data.skipped_sessions} skipped)`)
    } catch {
      toast.error('Import failed')
    } finally {
      e.target.value = ''
    }
  }

  const LENGTH_PRESETS: { value: number; label: string }[] = [
    { value: 0, label: 'Model default' },
    { value: 256, label: 'Short (~200 words)' },
    { value: 512, label: 'Medium (~400 words)' },
    { value: 1024, label: 'Long (~800 words)' },
    { value: 2048, label: 'Very long (~1500 words)' },
    { value: 4096, label: 'Maximum' },
  ]

  const checkForUpdate = async () => {
    // ── Mobile (Capacitor) ────────────────────────────────────────────────
    if (isCapacitor()) {
      window.open('https://github.com/godsloveamajay-bit/hexallm/releases/latest', '_system')
      return
    }

    // ── Web browser ───────────────────────────────────────────────────────
    if (!isTauri()) {
      toast('Refresh the page to get the latest web version.', { icon: 'ℹ️' })
      return
    }

    // ── Desktop (Tauri) ───────────────────────────────────────────────────
    setUpdateStatus('checking')
    setUpdateVersion(null)
    try {
      const { check } = await import('@tauri-apps/plugin-updater')
      const { relaunch } = await import('@tauri-apps/plugin-process')
      const update = await check()
      if (!update) {
        setUpdateStatus('none')
        toast.success('You are on the latest version', { id: 'manual-update' })
        return
      }
      setUpdateStatus('found')
      setUpdateVersion(update.version)
      toast.loading(`Downloading ${update.version}…`, { id: 'manual-update', duration: Infinity })
      await update.downloadAndInstall()
      toast.success('Update ready — restarting…', { id: 'manual-update', duration: 3000 })
      setTimeout(() => { void relaunch() }, 3000)
    } catch (err: any) {
      const msg = typeof err?.message === 'string' && err.message ? err.message : 'Update check failed'
      setUpdateStatus('error')
      toast.error(msg, { id: 'manual-update' })
    }
  }

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (pwForm.next !== pwForm.confirm) { toast.error('New passwords do not match'); return }
    if (pwForm.next.length < 8) { toast.error('Password must be at least 8 characters'); return }
    setPwSaving(true)
    try {
      await api.post('/auth/me/password', { current_password: pwForm.current, new_password: pwForm.next })
      toast.success('Password changed!')
      setPwForm({ current: '', next: '', confirm: '' })
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed to change password')
    } finally { setPwSaving(false) }
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.patch('/auth/me', form)
      await fetchMe()
      toast.success('Profile updated!')
    } catch {
      toast.error('Failed to save')
    } finally { setSaving(false) }
  }

  return (
    <div className="p-4 sm:p-6 max-w-2xl mx-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-100">Settings</h1>
        <p className="text-gray-400 mt-1">Manage your account and preferences</p>
      </div>

      {/* Connection */}
      <div className="card mb-5">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-8 h-8 rounded-lg bg-primary-600/20 flex items-center justify-center">
            <Globe className="w-4 h-4 text-primary-400" />
          </div>
          <h2 className="font-semibold text-gray-100">Connection</h2>
        </div>
        <dl className="space-y-3">
          <div className="flex items-center justify-between py-1 border-b border-gray-800">
            <dt className="text-sm text-gray-500">API endpoint</dt>
            <dd className="text-sm text-gray-200 font-mono break-all text-right">{baseURL}</dd>
          </div>
          <div className="flex items-center justify-between py-1 border-b border-gray-800">
            <dt className="text-sm text-gray-500">Desktop backend</dt>
            <dd className="text-sm text-gray-200">{isTauri() ? `Built-in local backend${appVersion ? ` (v${appVersion})` : ''}` : 'Server / web backend'}</dd>
          </div>
          <div className="flex items-center justify-between py-1 gap-3">
            <dt className="text-sm text-gray-500">Video generation</dt>
            <dd className="flex items-center gap-2">
              <span className={"text-sm " + (videoReady === null ? 'text-gray-400' : videoReady ? 'text-green-400' : 'text-amber-400')}>
                {videoReady === null ? 'Checking…' : videoReady ? 'Ready (json2video)' : 'Needs JSON2VIDEO_API_KEY on server'}
              </span>
              <button type="button" onClick={() => { setVideoReady(null); void refreshVideoStatus() }} className="text-xs text-gray-500 hover:text-gray-300">Refresh</button>
            </dd>
          </div>
        </dl>
      </div>

      <p className="text-xs text-gray-500 -mt-2 mb-5">If a feature says “not configured”, the server admin must set the related API key (e.g. <span className="font-mono">JSON2VIDEO_API_KEY</span>) and restart the backend.</p>

      {/* Profile */}
      <div className="card mb-5">
        <div className="flex items-center gap-3 mb-5">
          <div className="w-8 h-8 rounded-lg bg-primary-600/20 flex items-center justify-center">
            <User className="w-4 h-4 text-primary-400" />
          </div>
          <h2 className="font-semibold text-gray-100">Profile</h2>
        </div>

        <div className="flex items-center gap-4 mb-6">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-primary-500 to-primary-700
                          flex items-center justify-center text-xl font-bold text-white shadow-lg shadow-primary-900/30">
            {user?.username?.[0]?.toUpperCase()}
          </div>
          <div>
            <p className="font-semibold text-gray-100">{user?.username}</p>
            <p className="text-sm text-gray-500">{user?.email}</p>
            {user?.is_admin && (
              <span className="badge bg-primary-900/40 text-primary-300 mt-1.5 gap-1">
                <Shield className="w-3 h-3" />Admin
              </span>
            )}
          </div>
        </div>

        <form onSubmit={save} className="space-y-4">
          <div>
            <label className="label">Full Name</label>
            <input className="input" value={form.full_name}
              onChange={(e) => setForm((f) => ({ ...f, full_name: e.target.value }))}
              placeholder="Your full name" />
          </div>
          <div>
            <label className="label">Bio</label>
            <textarea className="input resize-none" rows={3} value={form.bio}
              onChange={(e) => setForm((f) => ({ ...f, bio: e.target.value }))}
              placeholder="A short bio..." />
          </div>
          <div>
            <label className="label">Avatar URL</label>
            <div className="flex items-center gap-3">
              <UserAvatar user={{ username: user?.username, avatar_url: form.avatar_url }} size={40} />
              <input className="input flex-1" value={form.avatar_url}
                onChange={(e) => setForm((f) => ({ ...f, avatar_url: e.target.value }))}
                placeholder="https://..." />
            </div>
          </div>
          <button type="submit" disabled={saving} className="btn-primary">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            Save Changes
          </button>
        </form>
      </div>

      {/* Appearance */}
      <div className="card mb-5">
        <div className="flex items-center gap-3 mb-5">
          <div className="w-8 h-8 rounded-lg bg-primary-600/20 flex items-center justify-center">
            <Palette className="w-4 h-4 text-primary-400" />
          </div>
          <h2 className="font-semibold text-gray-100">Appearance</h2>
        </div>
        <div className="grid grid-cols-3 gap-3">
          {THEME_OPTIONS.map(({ value, label, icon: Icon, hint }) => {
            const active = theme === value
            return (
              <button
                key={value}
                onClick={() => setTheme(value)}
                aria-pressed={active}
                className={`flex flex-col items-center gap-1.5 rounded-xl border p-4 transition-colors ${
                  active
                    ? 'border-primary-500 bg-primary-600/10 text-primary-300'
                    : 'border-gray-700/60 text-gray-400 hover:border-gray-600 hover:text-gray-200'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-sm font-medium">{label}</span>
                <span className="text-[11px] text-gray-500">{hint}</span>
              </button>
            )
          })}
        </div>
        {theme === 'auto' && (
          <p className="mt-3 text-xs text-gray-500">
            Following your system setting — currently <span className="text-gray-300">{resolvedTheme}</span>.
          </p>
        )}
      </div>

      {/* AI Assistant */}
      <div className="card mb-5">
        <div className="flex items-center gap-3 mb-5">
          <div className="w-8 h-8 rounded-lg bg-primary-600/20 flex items-center justify-center">
            <Sparkles className="w-4 h-4 text-primary-400" />
          </div>
          <h2 className="font-semibold text-gray-100">AI Assistant</h2>
        </div>

        <form onSubmit={saveAI} className="space-y-5">
          <div>
            <label className="label">Custom instructions</label>
            <textarea
              className="input resize-none"
              rows={5}
              value={aiForm.ai_instructions}
              onChange={(e) => setAiForm((f) => ({ ...f, ai_instructions: e.target.value }))}
              placeholder="e.g. Be concise and direct. I'm a TypeScript developer — prefer TS examples. Always explain your reasoning briefly."
              maxLength={4000}
            />
            <p className="text-xs text-gray-500 mt-1">
              Applied to <span className="text-gray-400">every</span> chat — tell the AI how to respond, your
              preferences, who you are. Leave blank for none.
            </p>
          </div>

          <div>
            <label className="label">Default model for new chats</label>
            <select
              className="input"
              value={aiForm.ai_default_model}
              onChange={(e) => setAiForm((f) => ({ ...f, ai_default_model: e.target.value }))}
            >
              <option value="">Smart default (first available)</option>
              {variants.map((v) => (
                <option key={v.id} value={v.id} disabled={!v.ready}>
                  {v.label}{v.ready ? '' : ' (unavailable)'}
                </option>
              ))}
            </select>
            <p className="text-xs text-gray-500 mt-1">New conversations start with this model. You can still switch per-chat.</p>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className="label mb-0">Response creativity</label>
              <span className="text-xs font-mono text-primary-300">{aiForm.ai_temperature.toFixed(1)}</span>
            </div>
            <input
              type="range" min={0} max={1} step={0.1}
              value={aiForm.ai_temperature}
              onChange={(e) => setAiForm((f) => ({ ...f, ai_temperature: parseFloat(e.target.value) }))}
              className="w-full mt-2 accent-primary-500"
            />
            <div className="flex justify-between text-xs text-gray-500 mt-1">
              <span>Precise</span><span>Balanced</span><span>Creative</span>
            </div>
          </div>

          <div>
            <label className="label">Max response length</label>
            <select
              className="input"
              value={aiForm.ai_max_tokens}
              onChange={(e) => setAiForm((f) => ({ ...f, ai_max_tokens: parseInt(e.target.value) }))}
            >
              {LENGTH_PRESETS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
            <p className="text-xs text-gray-500 mt-1">Caps how long replies can get. Leave on “Model default” for reasoning models — a low cap can cut off their thinking.</p>
          </div>

          <div className="flex items-center justify-between gap-4">
            <div>
              <label className="label mb-0">Extended thinking</label>
              <p className="text-xs text-gray-500 mt-0.5">Let the AI show its step-by-step thinking on reasoning tasks. Off = faster, direct answers.</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={aiForm.ai_reasoning}
              onClick={() => setAiForm((f) => ({ ...f, ai_reasoning: !f.ai_reasoning }))}
              className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors ${aiForm.ai_reasoning ? 'bg-primary-600' : 'bg-gray-600'}`}
            >
              <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${aiForm.ai_reasoning ? 'translate-x-6' : 'translate-x-1'}`} />
            </button>
          </div>

          <div className="pt-4 border-t border-gray-800">
            <div className="flex items-center gap-2 mb-1">
              <AudioLines className="w-4 h-4 text-primary-400" />
              <h3 className="text-sm font-semibold text-gray-100">Voice mode</h3>
            </div>
            <div className="mt-4">
              <label className="label">Assistant voice</label>
              <select
                className="input"
                value={aiForm.voice_name}
                onChange={(e) => setAiForm((f) => ({ ...f, voice_name: e.target.value }))}
              >
                <option value="">Default (Jenny, US female)</option>
                {TTS_VOICES.map((v) => (
                  <option key={v.id} value={v.id}>{v.label}</option>
                ))}
              </select>
              <p className="text-xs text-gray-500 mt-1">
                The voice spoken aloud in Chat's voice mode. Free Microsoft neural voices — no downloads.
              </p>
            </div>
            <div className="flex items-center justify-between gap-4 mt-4">
              <div>
                <label className="label mb-0">Stream speech</label>
                <p className="text-xs text-gray-500 mt-0.5">
                  Start talking as soon as the first audio arrives instead of waiting for the whole reply.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={aiForm.voice_streaming}
                onClick={() => setAiForm((f) => ({ ...f, voice_streaming: !f.voice_streaming }))}
                className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors ${aiForm.voice_streaming ? 'bg-primary-600' : 'bg-gray-600'}`}
              >
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${aiForm.voice_streaming ? 'translate-x-6' : 'translate-x-1'}`} />
              </button>
            </div>
          </div>

          <button type="submit" disabled={aiSaving} className="btn-primary">
            {aiSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            Save AI Settings
          </button>
        </form>
      </div>

      {/* Password */}
      <div className="card mb-5">
        <div className="flex items-center gap-3 mb-5">
          <div className="w-8 h-8 rounded-lg bg-primary-600/20 flex items-center justify-center">
            <Lock className="w-4 h-4 text-primary-400" />
          </div>
          <h2 className="font-semibold text-gray-100">Change Password</h2>
        </div>
        <form onSubmit={changePassword} className="space-y-4">
          <div>
            <label className="label">Current Password</label>
            <input type="password" className="input" placeholder="••••••••"
              value={pwForm.current} onChange={e => setPwForm(f => ({ ...f, current: e.target.value }))} required />
          </div>
          <div>
            <label className="label">New Password</label>
            <input type="password" className="input" placeholder="Min. 8 characters"
              value={pwForm.next} onChange={e => setPwForm(f => ({ ...f, next: e.target.value }))} required minLength={8} />
          </div>
          <div>
            <label className="label">Confirm New Password</label>
            <input type="password" className="input" placeholder="••••••••"
              value={pwForm.confirm} onChange={e => setPwForm(f => ({ ...f, confirm: e.target.value }))} required />
          </div>
          <button type="submit" disabled={pwSaving} className="btn-primary">
            {pwSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
            Update Password
          </button>
        </form>
      </div>

      {/* Updates */}
      <div className="card mb-5">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-8 h-8 rounded-lg bg-primary-600/20 flex items-center justify-center">
            <RefreshCw className="w-4 h-4 text-primary-400" />
          </div>
          <h2 className="font-semibold text-gray-100">Updates</h2>
        </div>

        {isCapacitor() ? (
          /* Mobile: direct to GitHub releases */
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2 text-sm text-gray-400">
              <Smartphone className="w-4 h-4 text-gray-500" />
              Download the latest APK from GitHub Releases
            </div>
            <button onClick={checkForUpdate} className="btn-secondary flex-shrink-0 gap-1.5">
              <ExternalLink className="w-4 h-4" />
              Releases
            </button>
          </div>
        ) : isTauri() ? (
          /* Desktop: in-app updater */
          <div className="flex items-center justify-between gap-4">
            <div className="text-sm">
              {updateStatus === 'none' && (
                <div className="flex items-center gap-2 text-green-400">
                  <CheckCircle2 className="w-4 h-4" />
                  You're on the latest version
                </div>
              )}
              {updateStatus === 'found' && updateVersion && (
                <div className="flex items-center gap-2 text-primary-400">
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  Installing {updateVersion}…
                </div>
              )}
              {updateStatus === 'error' && (
                <p className="text-red-400">Couldn't check for updates. Try again.</p>
              )}
              {updateStatus === 'idle' && (
                <p className="text-gray-500">Check if a newer version is available</p>
              )}
              {updateStatus === 'checking' && (
                <div className="flex items-center gap-2 text-gray-400">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Checking…
                </div>
              )}
            </div>
            <button
              onClick={checkForUpdate}
              disabled={updateStatus === 'checking' || updateStatus === 'found'}
              className="btn-secondary flex-shrink-0"
            >
              <RefreshCw className={`w-4 h-4 ${updateStatus === 'checking' ? 'animate-spin' : ''}`} />
              Check for Updates
            </button>
          </div>
        ) : (
          /* Web */
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm text-gray-500">Reload the page to get the latest web version.</p>
            <button onClick={() => window.location.reload()} className="btn-secondary flex-shrink-0">
              <RefreshCw className="w-4 h-4" />
              Reload
            </button>
          </div>
        )}
      </div>

      {/* Plan / Billing */}
      <div className="card">
        <h2 className="font-semibold text-gray-100 mb-4">Money moves</h2>
        <p className="text-sm text-gray-500 mb-4">
          {user?.subscription
            ? "You're on the " + (user.subscription.plan?.name || 'Hyper') + ' plan (' + user.subscription.status + ').'
            : 'You are on the Free plan.'}
        </p>
        <button onClick={() => navigate('/billing')} className="btn-secondary">
          <CreditCard className="w-4 h-4" />
          Manage Billing
        </button>
        <button onClick={() => navigate('/pricing')} className="btn-secondary ml-2">
          <Zap className="w-4 h-4" />
          View Plans
        </button>
      </div>


      {/* Data (export / import) */}
      <div className="card">
        <h2 className="font-semibold text-gray-100 mb-4">Your stuff</h2>
        <p className="text-sm text-gray-500 mb-4">
          Export all your chats as a ZIP (JSONL + Markdown) or import a previously exported archive.
        </p>
        <div className="flex flex-wrap gap-3">
          <button onClick={exportChats} className="btn-secondary">
            <Download className="w-4 h-4" />
            Export chats (ZIP)
          </button>
          <label className="btn-secondary cursor-pointer">
            <Upload className="w-4 h-4" />
            Import chats (ZIP/JSONL/MD)
            <input type="file" accept=".zip,.jsonl,.md" className="hidden" onChange={importChats} />
          </label>
        </div>
      </div>


      {/* Playful wording */}
      <div className="card">
        <h2 className="font-semibold text-gray-100 mb-4">Playful wording</h2>
        <p className="text-sm text-gray-500 mb-4">
          Show slang-style error messages across the app.
        </p>
        <label className="flex items-center gap-3 text-sm text-gray-200">
          <input type="checkbox" checked={slang} onChange={(e) => { setSlang(e.target.checked); setSlangMode(e.target.checked) }} />
          Enable playful slang messages
        </label>
      </div>

      {/* Account info */}
      <div className="card">
        <h2 className="font-semibold text-gray-100 mb-4">Your stats</h2>
        <dl className="space-y-3">
          {[
            { label: 'Username', value: user?.username },
            { label: 'Email', value: user?.email },
            { label: 'Member since', value: user?.created_at ? new Date(user.created_at).toLocaleDateString() : '—' },
            { label: 'Role', value: user?.is_admin ? 'Administrator' : 'Member' },
          ].map(({ label, value }) => (
            <div key={label} className="flex items-center justify-between py-1 border-b border-gray-800 last:border-0">
              <dt className="text-sm text-gray-500">{label}</dt>
              <dd className="text-sm text-gray-200 font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  )
}
