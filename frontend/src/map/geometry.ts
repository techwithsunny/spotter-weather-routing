import type { RouteOption } from '../api'

type Position = [number, number]

/** y at x on a rising series, held flat past either end. */
function interpolate(x: number, xs: number[], ys: number[]) {
  let low = 0
  let high = xs.length - 1
  if (x <= xs[0]) return ys[0]
  if (x >= xs[high]) return ys[high]
  while (high - low > 1) {
    const middle = (low + high) >> 1
    if (xs[middle] <= x) low = middle
    else high = middle
  }
  const span = xs[high] - xs[low]
  return span ? ys[low] + ((ys[high] - ys[low]) * (x - xs[low])) / span : ys[low]
}

export function positionAtMile(route: RouteOption, mile: number): Position {
  const { miles, geometry } = route
  let low = 0
  let high = miles.length - 1
  while (high - low > 1) {
    const middle = (low + high) >> 1
    if (miles[middle] <= mile) low = middle
    else high = middle
  }
  const span = miles[high] - miles[low]
  const f = span ? Math.min(Math.max((mile - miles[low]) / span, 0), 1) : 0
  return [
    geometry[low][0] + (geometry[high][0] - geometry[low][0]) * f,
    geometry[low][1] + (geometry[high][1] - geometry[low][1]) * f,
  ]
}

/** The stretch of road between two distances. */
export function slice(route: RouteOption, from: number, to: number): Position[] {
  const inside = route.geometry.filter((_, i) => route.miles[i] > from && route.miles[i] < to)
  return [positionAtMile(route, from), ...inside, positionAtMile(route, to)]
}

/** How far along the truck is some hours after departure. It stands still while the driver rests. */
export function mileAtHour(route: RouteOption, hour: number) {
  return interpolate(
    hour * 3600,
    route.track.map(([seconds]) => seconds),
    route.track.map(([, mile]) => mile),
  )
}

/** Where to put a route's letter: the sampled point farthest from every other route. */
export function labelPosition(route: RouteOption, others: RouteOption[]): Position {
  const sample = (r: RouteOption, count: number) =>
    Array.from({ length: count }, (_, i) =>
      positionAtMile(r, (r.distance_mi * (i + 1)) / (count + 1)),
    )
  const crowd = others.flatMap((other) => sample(other, 40))
  let best = positionAtMile(route, route.distance_mi / 2)
  let widest = -1
  for (const point of sample(route, 24)) {
    const gap = Math.min(...crowd.map((c) => Math.hypot(c[0] - point[0], c[1] - point[1])))
    if (gap > widest && Number.isFinite(gap)) {
      widest = gap
      best = point
    }
  }
  return best
}
