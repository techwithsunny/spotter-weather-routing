import type { Grid, Heatmap, LayerName } from '../api'
import { RISK, TIERS } from '../risk'

const MAX_SIDE = 360 // pixels. The GPU smooths this small canvas up to the map's size.
const RAMP_STEPS = 1024
const MISSING = -1

const mercatorY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))
const latitudeAt = (y: number) => (Math.atan(Math.exp(y)) * 360) / Math.PI - 90

type Corners = [[number, number], [number, number], [number, number], [number, number]]

/** Puts a raw value on the 0-4 tier scale: 1 is the first edge, 4 the last. */
export function toTierScale(value: number, edges: readonly number[]) {
  let low = 0
  for (let i = 0; i < edges.length; i++) {
    if (value < edges[i]) return i + (value - low) / (edges[i] - low)
    low = edges[i]
  }
  return edges.length
}

/**
 * Colors for values from 0 to the last edge. Each tier keeps its own color with a short blend at
 * the edge, so the map reads like a weather chart and always matches the legend. Low is faint and
 * builds towards its edge.
 */
export function buildRamp(edges: readonly number[], softTop = false) {
  const ramp = new Uint8ClampedArray(RAMP_STEPS * 4)
  const colors = TIERS.map((tier) => {
    const hex = parseInt(RISK[tier].color.slice(1), 16)
    return [hex >> 16, (hex >> 8) & 255, hex & 255]
  })
  for (let i = 0; i < RAMP_STEPS; i++) {
    const value = toTierScale((i / (RAMP_STEPS - 1)) * edges[edges.length - 1], edges)
    const tier = Math.min(Math.floor(value), 4)
    const next = Math.min(tier + 1, 4)
    // No blend into "no travel" on a real reading. That line is a rule, so it shows as a line.
    const width = tier < 3 ? 0.15 : softTop ? 0.1 : 0
    const blend = width && Math.max(0, (value - tier - 1 + width) / width)
    for (let c = 0; c < 3; c++) {
      ramp[i * 4 + c] = colors[tier][c] + (colors[next][c] - colors[tier][c]) * blend
    }
    ramp[i * 4 + 3] = value < 1 ? 26 + 104 * value ** 1.5 : 130 + 60 * Math.min((value - 1) / 2, 1)
  }
  return new Uint32Array(ramp.buffer)
}

/** "Over 1 inch" stops travel, so exactly 1 must still get the color of severe. */
export const pastTop = (edges: readonly number[]) => [...edges.slice(0, 3), edges[3] * 1.002]

/** Weight of a cubic B-spline, used only to feather the corridor's edge. */
function spline(distance: number) {
  const d = Math.abs(distance)
  if (d < 1) return 2 / 3 - d * d + (d * d * d) / 2
  return d < 2 ? (2 - d) ** 3 / 6 : 0
}

/**
 * Draws forecast values for any moment onto a small canvas.
 *
 * MapLibre's own heatmap layer shows how dense points are, not what they measure, so it can't draw
 * a forecast. This interpolates between the four nearest grid points and between the two nearest
 * hours, on the real readings, and only then picks a color. Everything that depends on position is
 * worked out once, so a frame is one pass over the pixels: eight lookups and a color each.
 */
export class HeatRenderer {
  readonly canvas = document.createElement('canvas')
  readonly corners: Corners
  private readonly context: CanvasRenderingContext2D
  private readonly image: ImageData
  private readonly pixels: Uint32Array
  private readonly ramps: Record<LayerName, { colors: Uint32Array; top: number }>
  private readonly frames: Record<LayerName, Float32Array[]>
  private readonly target: Uint32Array // which pixel each entry below describes
  private readonly corner: Uint16Array // four grid points per pixel
  private readonly weight: Float32Array // and their four weights
  private readonly fade: Uint8Array // alpha towards the corridor's edge

  constructor(heatmap: Heatmap) {
    const { grid } = heatmap
    const north = grid.south + grid.step_lat * (grid.rows - 1)
    const east = grid.west + grid.step_lon * (grid.columns - 1)
    this.corners = [
      [grid.west, north],
      [east, north],
      [east, grid.south],
      [grid.west, grid.south],
    ]
    const top = mercatorY(north)
    const height = top - mercatorY(grid.south)
    const width = ((east - grid.west) * Math.PI) / 180
    const scale = MAX_SIDE / Math.max(width, height)
    this.canvas.width = Math.max(2, Math.round(width * scale))
    this.canvas.height = Math.max(2, Math.round(height * scale))
    this.context = this.canvas.getContext('2d')!
    this.image = this.context.createImageData(this.canvas.width, this.canvas.height)
    this.pixels = new Uint32Array(this.image.data.buffer)

    const places = locatePixels(grid, this.canvas.width, this.canvas.height, (row) =>
      latitudeAt(top - (row / (this.canvas.height - 1)) * height),
    )
    this.target = Uint32Array.from(places.target)
    this.corner = Uint16Array.from(places.corner)
    this.weight = Float32Array.from(places.weight)
    this.fade = Uint8Array.from(places.fade)

    const packed = (values: (number | null)[][]) =>
      values.map((frame) => Float32Array.from(frame, (value) => value ?? MISSING))
    const ramp = (edges: readonly number[], softTop = false) => ({
      colors: buildRamp(edges, softTop),
      top: edges[3],
    })
    const { layers, scales } = heatmap
    this.frames = {
      // No travel counts as 5 here. At 4, only the middle of such an area would reach the purple,
      // and its outline would show the grid instead of a curve.
      risk: packed(layers.risk.map((frame) => frame.map((value) => (value === 4 ? 5 : value)))),
      wind: packed(layers.wind),
      rain: packed(layers.rain),
      snow: packed(layers.snow),
    }
    this.ramps = {
      risk: ramp([1, 2, 3, 4], true),
      wind: ramp(scales.wind),
      rain: ramp(pastTop(scales.rain)),
      snow: ramp(pastTop(scales.snow)),
    }
  }

  draw(layer: LayerName, hour: number) {
    const frames = this.frames[layer]
    const index = Math.min(Math.floor(hour), frames.length - 1)
    const now = frames[index]
    const later = hour - index
    // Exactly on the hour, the next hour isn't needed, and it may be past the end of the forecast.
    const next = later ? frames[index + 1] : now
    const { colors, top } = this.ramps[layer]
    const scale = (RAMP_STEPS - 1) / top
    const { target, corner, weight, fade, pixels } = this

    for (let i = 0; i < target.length; i++) {
      let sum = 0
      let total = 0
      let missing = 0
      for (let k = i * 4; k < i * 4 + 4; k++) {
        const w = weight[k]
        if (w === 0) continue
        const a = now[corner[k]]
        const b = next[corner[k]]
        if (a === MISSING || b === MISSING) {
          missing += w
          continue
        }
        sum += w * (a + (b - a) * later)
        total += w
      }
      const step = Math.min((sum / total) * scale + 0.5, RAMP_STEPS - 1) | 0
      // As in risk.py, a missing reading means unknown unless the known ones say no travel. Leaving
      // it clear is honest; borrowing the neighbours' color isn't.
      if (missing && (total <= missing || step < RAMP_STEPS - 1)) {
        pixels[target[i]] = 0
        continue
      }
      const color = colors[step]
      const alpha = ((color >>> 24) * fade[i]) >> 8
      pixels[target[i]] = (color & 0xffffff) | (alpha << 24)
    }
    this.context.putImageData(this.image, 0, 0)
  }
}

function locatePixels(
  grid: Grid,
  width: number,
  height: number,
  latitude: (row: number) => number,
) {
  const indexOf = new Map(grid.cells.map(([row, column], i) => [row * grid.columns + column, i]))
  const find = (row: number, column: number) =>
    row < 0 || column < 0 || row >= grid.rows || column >= grid.columns
      ? undefined
      : indexOf.get(row * grid.columns + column)
  const target: number[] = []
  const corner: number[] = []
  const weight: number[] = []
  const fade: number[] = []

  for (let y = 0; y < height; y++) {
    const gy = (latitude(y) - grid.south) / grid.step_lat
    const row = Math.min(Math.max(Math.floor(gy), 0), grid.rows - 2)
    for (let x = 0; x < width; x++) {
      const gx = (x / (width - 1)) * (grid.columns - 1)
      const column = Math.min(Math.floor(gx), grid.columns - 2)
      const fy = gy - row
      const fx = gx - column

      let coverage = 0
      for (let r = row - 1; r <= row + 2; r++) {
        for (let c = column - 1; c <= column + 2; c++) {
          if (find(r, c) !== undefined) coverage += spline(gy - r) * spline(gx - c)
        }
      }
      const opacity = Math.min(Math.max((coverage - 0.2) / 0.6, 0), 1)
      if (opacity === 0) continue

      const around = [
        [row, column, (1 - fy) * (1 - fx)],
        [row, column + 1, (1 - fy) * fx],
        [row + 1, column, fy * (1 - fx)],
        [row + 1, column + 1, fy * fx],
      ]
      const known = around.map(([r, c, w]) => [find(r, c), Math.max(w, 0)] as const)
      if (known.every(([index, w]) => index === undefined || w === 0)) continue
      target.push(y * width + x)
      fade.push(Math.round(opacity * 255))
      for (const [index, w] of known) {
        corner.push(index ?? 0)
        weight.push(index === undefined ? 0 : w)
      }
    }
  }
  return { target, corner, weight, fade }
}
