import { afterEach, expect, test, vi } from 'vitest'
import type { Trip } from './api'
import { isTime, pageUrl, tripFromQuery, tripToQuery } from './tripUrl'

const TRIP: Trip = {
  origin: { label: 'Cheyenne, Wyoming', lat: 41.13998, lon: -104.82025, timezone: 'America/Denver' },
  destination: { label: 'Doña Ana & <b>Co</b>', lat: 32.4, lon: -106.8, timezone: 'America/Denver' },
  depart: '2026-12-23T09:00:00-07:00',
  loadLb: 42000,
  intervalMi: 25,
  rest: true,
  simulate: true,
  stormFrom: '2026-12-23T06:00:00-07:00',
}

test('a trip survives the trip through a link', () => {
  expect(tripFromQuery(tripToQuery(TRIP))).toEqual(TRIP)
  const plain = { ...TRIP, depart: '2026-12-23T09:00', rest: false, simulate: false, stormFrom: undefined }
  expect(tripFromQuery(tripToQuery(plain))).toEqual(plain)
})

test.each([
  ['from_at', '91x,0'],
  ['from_at', '91,0'],
  ['to_at', '40,181'],
  ['from_tz', 'Mars/Olympus'],
  ['to', ''],
  ['depart', 'tomorrow'],
  ['depart', '2026-99-99T99:99'],
  ['depart', '2026-02-29T08:00:00-07:00'],
  ['depart', '2026-12-23T24:00'],
  ['depart', '0500-01-01T08:00'],
  ['depart', '2026-12-23T08:00:00+99:99'],
  ['load', '-5'],
  ['every', '1'],
  ['storm_from', 'javascript:alert(1)'],
  ['storm_from', '2026-13-01T00:00'],
  ['storm_from', '0500-01-01T08:00'],
])('a link with a bad %s opens the empty form', (key, value) => {
  const query = new URLSearchParams(tripToQuery(TRIP))
  query.set(key, value)
  expect(tripFromQuery(`?${query}`)).toBeNull()
})

test('an empty storm time in a link counts as none', () => {
  const query = new URLSearchParams(tripToQuery(TRIP))
  query.set('storm_from', '')
  expect(tripFromQuery(`?${query}`)?.stormFrom).toBeUndefined()
})

test('the form only accepts a departure that a link can carry', () => {
  expect(isTime('2026-12-23T08:00')).toBe(true)
  for (const typed of ['', '0002-12-23T08:00', '20260-12-23T08:00']) expect(isTime(typed)).toBe(false)
})

afterEach(() => vi.unstubAllGlobals())

test('a page path with two slashes stays on this site', () => {
  vi.stubGlobal('location', { origin: 'https://haulcast.test', pathname: '//evil.test/x' })
  const url = new URL(pageUrl('?load=1'), 'https://haulcast.test//evil.test/x')
  expect(url.href).toBe('https://haulcast.test//evil.test/x?load=1')
})
