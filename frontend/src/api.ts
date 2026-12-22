export type Risk = 'low' | 'moderate' | 'high' | 'severe' | 'no_travel' | 'unknown'
export type LayerName = 'risk' | 'wind' | 'rain' | 'snow'

export interface Place {
  label: string
  lat: number
  lon: number
  timezone: string
}

export interface Trip {
  origin: Place
  destination: Place
  depart: string // the origin's local time, "2026-12-23T08:00", with an offset if it was picked from Leave later
  loadLb: number
  intervalMi: 10 | 25 | 50
  rest: boolean
  simulate: boolean
  stormFrom?: string // the departure the simulated storm was placed for
}

export interface Checkpoint {
  mile: number
  from_mi: number
  to_mi: number
  lat: number
  lon: number
  eta: string
  timezone: string
  wind_mph: number | null
  gust_mph: number | null
  rain_in_hr: number | null
  snow_in_hr: number | null
  risk: Risk
  reason: string
  load_rule: boolean
}

interface Summary {
  distance_mi: number
  elapsed_s: number
  average_risk: number
  miles_by_risk: Record<Risk, number>
}

export interface RouteOption extends Summary {
  id: string
  rank: number
  roads: string[]
  geometry: [number, number][] // lon, lat
  miles: number[] // running distance at each geometry point
  drive_s: number
  track: [number, number][] // seconds since departure, mile. Flat while the driver rests
  checkpoints: Checkpoint[]
}

export interface Departure extends Summary {
  hours_later: number
  depart: string
  route_id: string
  depart_ok: boolean
}

export interface Plan {
  routes: RouteOption[]
  recommendation: { route_id: string; depart_ok: boolean; headline: string; reason: string }
  departures: Departure[]
  gross_lb: number
  origin_timezone: string
  simulated: boolean
  routing_provider: string
  notices: string[]
}

export interface Grid {
  south: number
  west: number
  step_lat: number
  step_lon: number
  rows: number
  columns: number
  cells: [number, number][]
}

export interface Heatmap {
  grid: Grid
  start: string
  scales: Record<Exclude<LayerName, 'risk'>, [number, number, number, number]>
  layers: Record<LayerName, (number | null)[][]>
  simulated: boolean
}

export class ApiError extends Error {
  fields: Record<string, string>
  retryAfter?: number

  constructor(message: string, fields: Record<string, string> = {}, retryAfter?: number) {
    super(message)
    this.fields = fields
    this.retryAfter = retryAfter
  }
}

async function get<T>(path: string, params: Record<string, string>, signal: AbortSignal) {
  let response: Response
  try {
    response = await fetch(`/api/${path}?${new URLSearchParams(params)}`, { signal })
  } catch (error) {
    if (signal.aborted) throw error
    throw new ApiError("Can't reach the server. Check your connection and try again.")
  }
  const body = await response.json().catch(() => null)
  if (response.ok && body) return body as T
  const problem = body?.error
  throw new ApiError(
    problem?.message ?? 'The server had a problem. Try again in a minute.',
    problem?.fields,
    problem?.retry_after,
  )
}

const tripParams = (trip: Trip) => ({
  origin: `${trip.origin.lat},${trip.origin.lon}`,
  destination: `${trip.destination.lat},${trip.destination.lon}`,
  depart: trip.depart,
  load_lb: String(trip.loadLb),
  interval_mi: String(trip.intervalMi),
  rest: String(trip.rest),
  simulate: String(trip.simulate),
  ...(trip.stormFrom && { storm_from: trip.stormFrom }),
})

export const fetchPlaces = (query: string, signal: AbortSignal) =>
  get<{ places: Place[] }>('geocode', { q: query }, signal).then((body) => body.places)
export const fetchPlan = (trip: Trip, signal: AbortSignal) =>
  get<Plan>('plan', tripParams(trip), signal)
export const fetchHeatmap = (trip: Trip, signal: AbortSignal) =>
  get<Heatmap>('heatmap', tripParams(trip), signal)
