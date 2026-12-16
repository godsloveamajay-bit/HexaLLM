import { useEffect } from 'react'
import toast from 'react-hot-toast'
import { isTauri } from '../lib/platform'

export function useAutoUpdate() {
  useEffect(() => {
    if (!isTauri()) return

    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    ;(async () => {
      try {
        const { check } = await import('@tauri-apps/plugin-updater')
        const { relaunch } = await import('@tauri-apps/plugin-process')

        const update = await check()
        if (cancelled || !update) return

        toast.loading(`Downloading update ${update.version}…`, { id: 'auto-update', duration: Infinity })
        await update.downloadAndInstall()
        if (cancelled) return

        toast.success('Update ready — restarting…', { id: 'auto-update', duration: 3000 })
        timer = setTimeout(() => { void relaunch() }, 3000)
      } catch {
        toast.dismiss('auto-update')
      }
    })()

    return () => { cancelled = true; if (timer) clearTimeout(timer) }
  }, [])
}
