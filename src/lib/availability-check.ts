const RETRY_MS = 15_000
const LIVE_MS = 60_000
const CLOSED_MS = 5 * 60_000

type Status = { available: boolean; now: number; windowStart: number; windowEnd: number }

function nextDelay({ available, now, windowStart, windowEnd }: Status, reportOpen: boolean) {
  if (!Number.isFinite(now) || !Number.isFinite(windowStart) || !Number.isFinite(windowEnd)) return RETRY_MS
  if (now < windowStart) return Math.min(CLOSED_MS, windowStart - now)
  if (now > windowEnd) return CLOSED_MS
  // Once live, the player handles recovery. Keep support diagnostics fresh while reporting.
  return Math.min(available && !reportOpen ? LIVE_MS : RETRY_MS, windowEnd - now + 1)
}

export function startAvailabilityChecks({
  concertId, adminPreview, reportOpen, onStatus, fetcher = fetch, page = document,
}: {
  concertId: string
  adminPreview: boolean
  reportOpen: boolean
  onStatus: (available: boolean, now?: number) => void
  fetcher?: typeof fetch
  page?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>
}) {
  const url = `/api/concerts/${encodeURIComponent(concertId)}?check=true${adminPreview ? '&admin=true' : ''}`
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let request: AbortController | undefined

  async function check() {
    if (stopped || request || page.visibilityState === 'hidden') return
    const controller = new AbortController()
    request = controller
    const timeout = setTimeout(() => controller.abort(), 5000)
    let delay = RETRY_MS
    try {
      const response = await fetcher(url, { cache: 'no-store', signal: controller.signal })
      if (!response.ok) throw new Error('Status unavailable')
      const data: Status = await response.json()
      if (stopped) return
      delay = nextDelay(data, reportOpen)
      onStatus(Boolean(data.available), Number.isFinite(data.now) ? data.now : undefined)
    } catch {
      if (!stopped) onStatus(false)
    } finally {
      clearTimeout(timeout)
      request = undefined
      if (!stopped) timer = setTimeout(check, delay)
    }
  }

  function visibilityChanged() {
    clearTimeout(timer)
    void check()
  }

  page.addEventListener('visibilitychange', visibilityChanged)
  void check()
  return () => {
    stopped = true
    page.removeEventListener('visibilitychange', visibilityChanged)
    clearTimeout(timer)
    request?.abort()
  }
}
