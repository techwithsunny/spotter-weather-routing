import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import type { Heatmap, LayerName } from '../api'
import { buildRamp, HeatRenderer, pastTop, toTierScale } from './heatRenderer'

const WIND = [25, 35, 45, 55]

test('threshold edges land exactly on whole tiers', () => {
  expect(WIND.map((edge) => toTierScale(edge, WIND))).toEqual([1, 2, 3, 4])
  expect(toTierScale(0, WIND)).toBe(0)
  expect(toTierScale(12.5, WIND)).toBe(0.5)
  expect(toTierScale(40, WIND)).toBe(2.5)
  expect(toTierScale(90, WIND)).toBe(4)
})

/** The [r, g, b, a] a ramp gives a real reading. */
const colorOf = (value: number, edges: number[]) => {
  const ramp = buildRamp(edges)
  const bytes = new Uint8Array(ramp.buffer)
  const i = Math.round((value / edges[3]) * (ramp.length - 1))
  return [...bytes.slice(i * 4, i * 4 + 4)]
}

test('readings get the color of the tier they fall in', () => {
  expect(colorOf(20, WIND).slice(0, 3)).toEqual([0x3a, 0x9d, 0x6b]) // low
  expect(colorOf(28, WIND).slice(0, 3)).toEqual([0xe8, 0xb9, 0x1c]) // moderate
  expect(colorOf(48, WIND).slice(0, 3)).toEqual([0xd0, 0x30, 0x3a]) // severe
  expect(colorOf(55, WIND).slice(0, 3)).toEqual([0x4a, 0x14, 0x50]) // no travel
})

test('exactly the top rain or snow threshold is severe, and just over it is no travel', () => {
  const ramp = pastTop([0.1, 0.25, 0.5, 1])
  const at = (value: number) => colorOf(Math.min(value, ramp[3]), ramp).slice(0, 3)
  expect(at(1)).toEqual([0xd0, 0x30, 0x3a])
  expect(at(1.01)).toEqual([0x4a, 0x14, 0x50])
})

test('low is fainter than the rest', () => {
  expect(colorOf(5, WIND)[3]).toBeLessThan(colorOf(28, WIND)[3])
})

describe('drawing', () => {
  // Just enough canvas to catch the pixels.
  let image: { data: Uint8ClampedArray }
  beforeAll(() => {
    const context = {
      createImageData: (width: number, height: number) =>
        (image = { data: new Uint8ClampedArray(width * height * 4) }),
      putImageData: () => {},
    }
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) })
  })
  afterAll(() => vi.unstubAllGlobals())

  const SIDE = 7
  const cells = Array.from({ length: SIDE * SIDE }, (_, i) => [Math.floor(i / SIDE), i % SIDE])
  const middleCell = (SIDE * SIDE - 1) / 2
  const fill = (value: number | null) => cells.map(() => value)

  /** The color some cells east of the middle, for hourly frames of one layer. */
  const middle = (
    frames: (number | null)[][],
    hour: number,
    layer: LayerName = 'wind',
    east = 0,
    inside = cells,
  ) => {
    const renderer = new HeatRenderer({
      grid: { south: 40, west: -100, step_lat: 0.1, step_lon: 0.1, rows: SIDE, columns: SIDE, cells: inside },
      layers: { risk: frames, wind: frames, rain: frames, snow: frames },
      scales: { wind: WIND, rain: WIND, snow: WIND },
    } as unknown as Heatmap)
    renderer.draw(layer, hour)
    const { width, height } = renderer.canvas
    const at = (Math.floor(height / 2) * width + Math.floor(width / 2 + (east * width) / (SIDE - 1))) * 4
    return [...image.data.slice(at, at + 4)]
  }

  test('half way from 0 to 40 mph is 20 mph, which is low', () => {
    expect(middle([fill(0), fill(40)], 0.5).slice(0, 3)).toEqual([0x3a, 0x9d, 0x6b])
  })

  test('the last known hour is drawn even when the next one has no forecast', () => {
    expect(middle([fill(30), fill(null)], 0)[3]).toBeGreaterThan(0)
    expect(middle([fill(30), fill(null)], 0.5)[3]).toBe(0)
  })

  test('a place with no forecast stays clear instead of taking its neighbours color', () => {
    const gap = fill(5).map((value, i) => (i === middleCell ? null : value))
    expect(middle([gap], 0)[3]).toBe(0)
  })

  // Low, severe and no travel on each layer's own scale. Rain and snow share the wind edges here.
  const LEVELS = [
    ['risk', 0.4, 3.99, 4],
    ['wind', 10, 54, 55],
    ['rain', 10, 55, 56],
    ['snow', 10, 55, 56],
  ] as const
  const GREEN = [0x3a, 0x9d, 0x6b]
  const PURPLE = [0x4a, 0x14, 0x50]
  /** One value in the middle cell and another everywhere else. */
  const around = (middleValue: number | null, others: number | null) =>
    cells.map((_, i) => (i === middleCell ? middleValue : others))

  describe.each(LEVELS)('%s', (layer, low, severe, noTravel) => {
    test('nothing below no travel is claimed where one of the readings is missing', () => {
      // 0.7 cells from the gap, so the known readings outweigh it.
      expect(middle([around(null, low)], 0, layer, 0.7)[3]).toBe(0)
      expect(middle([around(null, severe)], 0, layer, 0.7)[3]).toBe(0)
      expect(middle([around(null, low)], 0, layer, 1.5).slice(0, 3)).toEqual(GREEN)
    })

    test('no travel stands beside a missing reading, up to half way', () => {
      expect(middle([around(noTravel, null)], 0, layer, 0.3).slice(0, 3)).toEqual(PURPLE)
      expect(middle([around(noTravel, null)], 0, layer, 0.7)[3]).toBe(0)
    })

    test('a danger whose next hour is missing never turns into its low neighbours', () => {
      const frames = [around(noTravel, low), around(null, low)]
      expect(middle(frames, 0, layer, 0.6).slice(0, 3)).not.toEqual(GREEN)
      expect(middle(frames, 0.01, layer, 0.6)[3]).toBe(0)
    })
  })

  test('places outside the corridor are not missing readings', () => {
    const inside = cells.filter(([, column]) => column <= 3)
    const edge = middle([inside.map(() => 30)], 0, 'wind', 0.5, inside)
    expect(edge.slice(0, 3)).toEqual([0xe8, 0xb9, 0x1c])
    expect(edge[3]).toBeGreaterThan(0)
    expect(edge[3]).toBeLessThan(middle([fill(30)], 0)[3])
  })
})
