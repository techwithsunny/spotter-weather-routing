import { expect, test } from 'vitest'
import type { Trip } from './api'
import { tripFromQuery, tripToQuery } from './tripUrl'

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
  ['from_tz', 'Mars/Olympus'],
  ['to', ''],
  ['depart', 'tomorrow'],
  ['depart', '2026-99-99T99:99'],
  ['load', '-5'],
  ['every', '1'],
  ['storm_from', 'javascript:alert(1)'],
  ['storm_from', '2026-13-01T00:00'],
])('a link with a bad %s opens the empty form', (key, value) => {
  const query = new URLSearchParams(tripToQuery(TRIP))
  query.set(key, value)
  expect(tripFromQuery(`?${query}`)).toBeNull()
})
