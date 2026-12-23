import type { Place, Trip } from './api'

const MAX_LABEL = 100
const LOCAL_TIME = /^20\d\d-\d\d-\d\dT\d\d:\d\d(:\d\d[+-]\d\d:\d\d)?$/

/** The trip as a query string, so that refresh, Back and a shared link all bring it back. */
export function tripToQuery(trip: Trip) {
  const query = new URLSearchParams({
    from: trip.origin.label,
    from_at: `${trip.origin.lat},${trip.origin.lon}`,
    from_tz: trip.origin.timezone,
    to: trip.destination.label,
    to_at: `${trip.destination.lat},${trip.destination.lon}`,
    to_tz: trip.destination.timezone,
    depart: trip.depart,
    load: String(trip.loadLb),
    every: String(trip.intervalMi),
  })
  if (trip.rest) query.set('rest', '1')
  if (trip.simulate) query.set('storm', '1')
  if (trip.stormFrom) query.set('storm_from', trip.stormFrom)
  return `?${query}`
}

function readPlace(query: URLSearchParams, key: 'from' | 'to'): Place | null {
  const label = query.get(key)?.trim().slice(0, MAX_LABEL)
  const at = query.get(`${key}_at`)?.match(/^(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)$/)
  const timezone = query.get(`${key}_tz`)
  if (!label || !at || !timezone) return null
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone })
  } catch {
    return null
  }
  const [lat, lon] = [Number(at[1]), Number(at[2])]
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null // the map refuses to draw these
  return { label, lat, lon, timezone }
}

/** Read back as UTC, because Date.parse turns 29 February 2026 into 1 March. */
export function isTime(value: string) {
  const local = value.slice(0, 16)
  const read = new Date(`${local}Z`)
  return (
    LOCAL_TIME.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    read.toISOString().slice(0, 16) === local
  )
}

/** This page with a trip's query. In full, because a path like //x alone would name another site. */
export const pageUrl = (query: string) => location.origin + location.pathname + query

/** Anyone can write a link, so a part that doesn't fit means no trip. The server checks again. */
export function tripFromQuery(search: string): Trip | null {
  const query = new URLSearchParams(search)
  const origin = readPlace(query, 'from')
  const destination = readPlace(query, 'to')
  const depart = query.get('depart') ?? ''
  const load = query.get('load') ?? ''
  const intervalMi = ([10, 25, 50] as const).find((miles) => String(miles) === query.get('every'))
  const stormFrom = query.get('storm_from') || undefined
  if (!origin || !destination || !intervalMi || !isTime(depart)) return null
  if (!/^\d{1,5}$/.test(load) || (stormFrom && !isTime(stormFrom))) return null
  return {
    origin,
    destination,
    depart,
    loadLb: Number(load),
    intervalMi,
    rest: query.get('rest') === '1',
    simulate: query.get('storm') === '1',
    stormFrom,
  }
}
