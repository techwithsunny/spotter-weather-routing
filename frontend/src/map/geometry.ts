import type { RouteOption } from '../api'

type Position = [number, number]

/** y at x on a rising series, held flat past either end. */
function interpolate(x: number, xs: number[], y: (index: number) => number) {
  let low = 0
  let high = xs.length - 1
  if (x <= xs[0]) return y(0)
  if (x >= xs[high]) return y(high)
  while (high - low > 1) {
    const middle = (low + high) >> 1
    if (xs[middle] <= x) low = middle
    else high = middle
  }
  const span = xs[high] - xs[low]
  return span ? y(low) + ((y(high) - y(low)) * (x - xs[low])) / span : y(low)
}

export const positionAtMile = ({ miles, geometry }: RouteOption, mile: number): Position => [
  interpolate(mile, miles, (i) => geometry[i][0]),
  interpolate(mile, miles, (i) => geometry[i][1]),
]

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
    (i) => route.track[i][1],
  )
}

/** Hours from the start until the truck drives on past a mile, so after any rest there. */
export function hourAtMile(route: RouteOption, mile: number) {
  return interpolate(
    mile,
    route.track.map(([, at]) => at),
    (i) => route.track[i][0] / 3600,
  )
}

/** Hours from the start to a checkpoint. */
export const hoursTo = ({ checkpoints }: RouteOption, index: number) =>
  (Date.parse(checkpoints[index].eta) - Date.parse(checkpoints[0].eta)) / 3_600_000

/** The checkpoint whose stretch of road the truck is on. */
export function checkpointAt(route: RouteOption, hour: number) {
  const mile = mileAtHour(route, hour)
  const index = route.checkpoints.findIndex((point) => mile <= point.to_mi)
  return index < 0 ? route.checkpoints.length - 1 : index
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
