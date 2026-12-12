import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { startAvailabilityChecks } from '../src/lib/availability-check'

const flush = () => new Promise<void>(resolve => setImmediate(resolve))
class Page extends EventTarget {
  visibilityState: DocumentVisibilityState = 'visible'
  change(state: DocumentVisibilityState) {
    this.visibilityState = state
    this.dispatchEvent(new Event('visibilitychange'))
  }
}

function setup(t: TestContext, fetcher: typeof fetch, reportOpen = false) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = new Page()
  const states: Array<[boolean, number | undefined]> = []
  const stop = startAvailabilityChecks({
    concertId: 'concert', adminPreview: true, reportOpen, page, fetcher,
    onStatus: (available, now) => states.push([available, now]),
  })
  t.after(stop)
  return { page, states, stop, tick: async (ms: number) => { t.mock.timers.tick(ms); await flush() } }
}

const status = (now: number, available = false) =>
  Response.json({ now, windowStart: 600_000, windowEnd: 8_000_000, available })

test('checks at the server opening time, then every 15 seconds until live or after a failure', async t => {
  const responses = [status(10_000), status(310_000), status(600_000), status(615_000, true),
    new Response(null, { status: 503 }), status(690_000, true)]
  const { tick, states } = setup(t, async () => responses.shift()!)
  await flush()
  await tick(299_999)
  assert.equal(states.length, 1)
  await tick(1)
  await tick(289_999)
  assert.equal(states.length, 2)
  await tick(1)
  await tick(15_000)
  await tick(59_999)
  assert.deepEqual(states, [[false, 10_000], [false, 310_000], [false, 600_000], [true, 615_000]])
  await tick(1)
  assert.deepEqual(states.at(-1), [false, undefined])
  await tick(15_000)
  assert.deepEqual(states.at(-1), [true, 690_000])
})

test('steady hour of visible status checks, including the initial check and excluding the endpoint', async t => {
  let now = 600_000
  const { tick, states } = setup(t, async () => status(now, true))
  await flush()
  for (let i = 1; i < 240; i++) {
    now += 15_000
    await tick(15_000)
  }
  assert.equal(states.length, 60)
})

test('live diagnostics keep the short interval while a report is open', async t => {
  const { tick, states } = setup(t, async () => status(700_000, true), true)
  await flush()
  await tick(15_000)
  assert.equal(states.length, 2)
})

test('checks once past the window boundary and backs off after closing', async t => {
  let calls = 0
  const { tick, states } = setup(t, async () => calls++ ? status(8_000_001) : status(7_999_000, true))
  await flush()
  await tick(1001)
  assert.equal(states.length, 2)
  await tick(299_999)
  assert.equal(states.length, 2)
  await tick(1)
  assert.equal(states.length, 3)
})

test('resuming a tab checks immediately without overlapping requests or leaking callbacks', async t => {
  const calls: string[] = []
  let finish!: (response: Response) => void
  let signal: AbortSignal | undefined | null
  const { page, tick, stop, states } = setup(t, async (url, init) => {
    calls.push(String(url))
    signal = init?.signal
    if (calls.length === 1) return status(0)
    return new Promise(resolve => { finish = resolve })
  })
  await flush()
  page.change('hidden')
  await tick(600_000)
  assert.deepEqual(calls, ['/api/concerts/concert?check=true&admin=true'])
  page.change('visible')
  page.change('hidden')
  page.change('visible')
  assert.equal(calls.length, 2)
  stop()
  assert.equal(signal?.aborted, true)
  finish(status(600_000, true))
  page.change('visible')
  await tick(600_000)
  assert.deepEqual(states, [[false, 0]])
  assert.equal(calls.length, 2)
})
