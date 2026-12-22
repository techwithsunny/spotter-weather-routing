import type { Place } from './api'
import type { Draft } from './components/TripForm'
import { localInput, nextQuarterHour } from './format'

const place = (label: string, lat: number, lon: number, timezone: string): Place => ({
  label,
  lat,
  lon,
  timezone,
})

const CHEYENNE = place('Cheyenne, Wyoming', 41.13998, -104.82025, 'America/Denver')
const SALT_LAKE = place('Salt Lake City, Utah', 40.7608, -111.891, 'America/Denver')
const CHICAGO = place('Chicago, Illinois', 41.87556, -87.62442, 'America/Chicago')
const MILWAUKEE = place('Milwaukee, Wisconsin', 43.03499, -87.92225, 'America/Chicago')
const NEW_YORK = place('New York', 40.71273, -74.00602, 'America/New_York')
const LOS_ANGELES = place('Los Angeles, California', 34.05369, -118.24277, 'America/Los_Angeles')

type Choice = Pick<Draft, 'origin' | 'destination' | 'loadLb'> & Partial<Draft>

export const makeDraft = (choice: Choice): Draft => ({
  depart: localInput(nextQuarterHour(), choice.origin!.timezone),
  intervalMi: 25,
  rest: false,
  simulate: false,
  ...choice,
})

export const DEFAULT_TRIP: Choice = {
  origin: CHEYENNE,
  destination: SALT_LAKE,
  loadLb: '42000',
}

export const PRESETS: { name: string; detail: string; trip: Choice }[] = [
  {
    name: 'Simulated storm, heavy load',
    detail: 'Cheyenne to Salt Lake City with 42,000 lb. Shows every risk level and the load rules.',
    trip: { ...DEFAULT_TRIP, simulate: true },
  },
  {
    name: 'Wyoming wind country',
    detail: 'The same trip on the live forecast. I-80 here is known for strong winter wind.',
    trip: DEFAULT_TRIP,
  },
  {
    name: 'Short haul',
    detail: 'Chicago to Milwaukee with 20,000 lb, checked every 10 miles.',
    trip: { origin: CHICAGO, destination: MILWAUKEE, loadLb: '20000', intervalMi: 10 },
  },
  {
    name: 'Coast to coast',
    detail: 'New York to Los Angeles with 35,000 lb, with required rest, checked every 50 miles.',
    trip: { origin: NEW_YORK, destination: LOS_ANGELES, loadLb: '35000', intervalMi: 50, rest: true },
  },
]
