import { expect, test } from 'vitest'
import { dayTime, duration, fromLocalInput, localInput, zoneName } from './format'

const NOON_UTC = Date.UTC(2026, 11, 23, 12)

test('times are shown in the zone they belong to, not the browser zone', () => {
  expect(localInput(NOON_UTC, 'America/Denver')).toBe('2026-12-23T05:00')
  expect(localInput(Date.UTC(2026, 11, 23, 5), 'America/New_York')).toBe('2026-12-23T00:00')
  expect(dayTime(NOON_UTC, 'America/Chicago')).toMatch(/Wed.*6:00\sAM CST/)
})

test('a typed departure is read in its own zone, on both sides of a clock change', () => {
  const zone = 'America/Denver'
  const nameAt = (value: string) => zoneName(zone, fromLocalInput(value, zone))
  expect(fromLocalInput('2026-12-23T05:00', zone)).toBe(NOON_UTC)
  expect(nameAt('2027-03-14T01:30')).toBe('MST')
  expect(nameAt('2027-03-14T03:30')).toBe('MDT')
  expect(fromLocalInput('', zone)).toBeNaN()
})

test('a year that is still being typed is read without an error', () => {
  for (const year of ['0002', '0020', '0202']) {
    expect(fromLocalInput(`${year}-12-23T08:00`, 'America/Denver')).toBeLessThan(0)
  }
})

test('durations', () => {
  expect(duration(59 * 60)).toBe('59 min')
  expect(duration(3 * 3600 + 5 * 60)).toBe('3 h 05 min')
  expect(duration(3599)).toBe('1 h 00 min')
})
