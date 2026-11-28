// Playful, Discord-style wording for common failures. The backend keeps its
// canonical messages; this only rewrites what the UI shows when slang mode is on.
const KEY = 'hexallm:slangMode'

export function slangMode(): boolean {
  try {
    const v = localStorage.getItem(KEY)
    return v === null ? true : v === '1'
  } catch {
    return true
  }
}

export function setSlangMode(on: boolean) {
  try { localStorage.setItem(KEY, on ? '1' : '0') } catch {}
}

export function slangifyHttpError(err: any, fallback = 'Something went sideways.'): string {
  const status = err?.response?.status
  const detail = err?.response?.data?.detail
  const text = typeof detail === 'string'
    ? detail
    : Array.isArray(detail)
      ? detail[0]?.msg ?? ''
      : ''

  const lower = (text || '').toLowerCase()

  if (status === 401) {
    if (lower.includes('invalid credentials')) return "Never heard of you. Who are you? Never seen you before."
    if (lower.includes('disabled')) return "Your account's been put on ice."
    return "Nope — that didn't check out."
  }
  if (status === 400) {
    if (lower.includes('email already')) return "That email's already taken. Try another or sign in."
    if (lower.includes('username') && lower.includes('taken')) return "That username's claimed. Pick a new one."
    if (lower.includes('password')) return "Password's not cutting it. Make it stronger."
    return text || "That didn't work. Try again."
  }
  if (status === 403) return "You don't have the keys to that."
  if (status === 404) return "Gone. Vanished. Not found."
  if (status === 409) return "That's already a thing."
  if (status === 422) return "That input's a little off."
  if (status === 429) return "Slow down — you're going too fast."
  if (status === 500) return "Something broke on our end. Try again."
  if (status === 502 || status === 503) return "The server's napping. Try again in a moment."
  return text || fallback
}
