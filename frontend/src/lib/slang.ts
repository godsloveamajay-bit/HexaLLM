// Playful, Discord-style error wording for common auth failures. The backend
// keeps its canonical messages; this only rewrites what the UI shows.
export function slangifyAuthError(err: any, fallback: string): string {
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
  }
  if (status === 429) return "Slow down — you're going too fast."
  if (status === 403) return "You don't have the keys to that."
  return text || fallback
}
