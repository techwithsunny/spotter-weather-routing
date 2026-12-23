import { expect, test } from 'vitest'
import type { RouteOption } from '../api'
import { checkpointAt, hourAtMile, hoursTo, mileAtHour, positionAtMile, slice } from './geometry'

const route = {
  distance_mi: 100,
  geometry: [
    [-100, 40],
    [-99, 40],
    [-99, 41],
  ],
  miles: [0, 50, 100],
  // Two hours of driving with a ten hour rest at mile 50.
  track: [
    [0, 0],
    [3600, 50],
    [11 * 3600, 50],
    [12 * 3600, 100],
  ],
} as unknown as RouteOption

test('the truck follows its track and stands still while the driver rests', () => {
  expect(mileAtHour(route, 0)).toBe(0)
  expect(mileAtHour(route, 0.5)).toBe(25)
  expect(mileAtHour(route, 6)).toBe(50)
  expect(mileAtHour(route, 11.5)).toBe(75)
  expect(mileAtHour(route, 48)).toBe(100)
})

test('the hour at a mile comes after the rest taken there', () => {
  expect(hourAtMile(route, 0)).toBe(0)
  expect(hourAtMile(route, 25)).toBe(0.5)
  expect(hourAtMile(route, 50)).toBe(11)
  expect(hourAtMile(route, 100)).toBe(12)
})

test('positions and slices follow the road', () => {
  expect(positionAtMile(route, 25)).toEqual([-99.5, 40])
  expect(positionAtMile(route, -5)).toEqual([-100, 40])
  expect(positionAtMile(route, 500)).toEqual([-99, 41])
  expect(slice(route, 25, 75)).toEqual([
    [-99.5, 40],
    [-99, 40],
    [-99, 40.5],
  ])
})

test('the stop at an hour is the one whose stretch the truck is on', () => {
  const checkpoints = [{ to_mi: 25 }, { to_mi: 75 }, { to_mi: 100 }]
  const trip = { ...route, checkpoints } as unknown as RouteOption
  expect(checkpointAt(trip, 0)).toBe(0)
  expect(checkpointAt(trip, 6)).toBe(1) // resting at mile 50
  expect(checkpointAt(trip, 11.9)).toBe(2)
  expect(checkpointAt(trip, 48)).toBe(2) // arrived
})

test('hours to a checkpoint are counted across time zones', () => {
  const checkpoints = [{ eta: '2026-12-23T08:00:00-07:00' }, { eta: '2026-12-23T11:30:00-06:00' }]
  expect(hoursTo({ checkpoints } as unknown as RouteOption, 1)).toBe(2.5)
})
