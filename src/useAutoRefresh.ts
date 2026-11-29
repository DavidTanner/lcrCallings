import { useEffect, useEffectEvent } from 'react'

/** How often the sheet is loaded again on its own, to show others' changes */
export const AUTO_REFRESH_MS = 60_000

/** Calls `refresh` every minute while `doc` is showing */
export function useAutoRefresh(doc: Document, refresh: () => void) {
  const tick = useEffectEvent(() => {
    if (doc.visibilityState === 'visible') refresh()
  })
  useEffect(() => {
    const id = setInterval(tick, AUTO_REFRESH_MS)
    return () => {
      clearInterval(id)
    }
  }, [])
}
