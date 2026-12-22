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
