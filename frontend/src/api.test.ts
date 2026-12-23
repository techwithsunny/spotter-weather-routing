import { afterEach, expect, test, vi } from 'vitest'
import { ApiError, canWait, fetchPlaces, retryDelay } from './api'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

test('a busy place search is tried again twice, then says why', async () => {
  const error = { code: 'busy', message: 'Try again in a few seconds.', retry_after: 5 }
  vi.stubGlobal('fetch', async () => Response.json({ error }, { status: 503 }))
  const failure = await fetchPlaces('Denver', new AbortController().signal).catch((e) => e)
  expect(failure.message).toBe('Try again in a few seconds.')
  expect([0, 1, 2].map((count) => canWait(count, failure))).toEqual([true, true, false])
})

test.each(['Too many requests', '{"error":{"code":"429","message":"Too Many Requests"}}'])(
  "a refusal by the host's own limit waits a minute: %s",
  async (body) => {
    vi.stubGlobal('fetch', async () => new Response(body, { status: 429 }))
    const failure = await fetchPlaces('Denver', new AbortController().signal).catch((e) => e)
    expect(failure.message).toBe("That's a lot of requests at once. Try again in a minute.")
    expect(failure.retryAfter).toBe(60)
    expect(canWait(0, failure)).toBe(true)
  },
)

test("the host's own wait is used when it gives one", async () => {
  const headers = { 'Retry-After': '120' }
  vi.stubGlobal('fetch', async () => new Response('', { status: 429, headers }))
  const failure = await fetchPlaces('Denver', new AbortController().signal).catch((e) => e)
  expect(failure.retryAfter).toBe(120)
  expect(canWait(0, failure)).toBe(false)
})

test('only a short, stated wait is worth it', () => {
  expect(canWait(0, new ApiError('Busy', {}, 65))).toBe(true)
  expect(canWait(0, new ApiError('Busy', {}, 66))).toBe(false)
  expect(canWait(0, new ApiError('No route'))).toBe(false)
})

test('waiting pages come back up to 3 seconds apart, and never early', () => {
  const busy = new ApiError('Busy', {}, 5)
  const random = vi.spyOn(Math, 'random')
  random.mockReturnValue(0)
  expect(retryDelay(0, busy)).toBe(5000)
  random.mockReturnValue(0.5)
  expect(retryDelay(0, busy)).toBe(6500)
})
