import { expect, test } from 'vitest'
import { resist, restingPlace } from './sheetMotion'

const HEIGHTS = { low: 70, mid: 230, full: 640 }

test('a sheet let go gently settles at the nearest height', () => {
  expect(restingPlace(200, 0, HEIGHTS)).toBe('mid')
  expect(restingPlace(100, 0, HEIGHTS)).toBe('low')
  expect(restingPlace(600, 0, HEIGHTS)).toBe('full')
})

test('a flick carries it on, in the direction of the finger', () => {
  expect(restingPlace(240, 1, HEIGHTS)).toBe('full')
  expect(restingPlace(220, -0.5, HEIGHTS)).toBe('low')
})

test('past its limits the sheet follows less than the finger, and never runs away', () => {
  expect(resist(300, 70, 640)).toBe(300)
  const over = resist(700, 70, 640)
  expect(over).toBeGreaterThan(640)
  expect(over).toBeLessThan(700)
  expect(resist(100_000, 70, 640)).toBeLessThan(640 + 200)
  expect(resist(20, 70, 640)).toBeLessThan(70)
})
