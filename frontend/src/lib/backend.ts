import { isTauri } from './platform'
import { native } from './tauri'
import { setApiBaseURL } from './api'

let pending: Promise<void> | null = null

/**
 * Desktop only: launch the bundled backend sidecar and point the API client at
 * its loopback port. No-op on the web. Idempotent — the Rust side returns the
 * existing port if the backend is already healthy.
 */
export function initLocalBackend(): Promise<void> {
  if (!isTauri()) return Promise.resolve()
  if (pending) return pending

  pending = (async () => {
    try {
      const port = await native.backend.start()
      if (port) setApiBaseURL(`http://127.0.0.1:${port}/api/v1`)
    } catch (err) {
      // The startup hook may have already launched it; probe before giving up.
      try {
        const status = await native.backend.status()
        if (status.running && status.port) {
          setApiBaseURL(`http://127.0.0.1:${status.port}/api/v1`)
          return
        }
      } catch {
        /* fall through */
      }
      console.error('Local backend failed to start', err)
    }
  })()

  return pending
}
