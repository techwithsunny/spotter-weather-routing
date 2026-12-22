import type { Risk } from './api'

/** How each tier looks and reads. The rules that assign tiers live in the backend. */
export const RISK: Record<Risk, { label: string; short: string; color: string; ink: string }> = {
  low: { label: 'Low', short: 'L', color: '#3a9d6b', ink: '#04180d' },
  moderate: { label: 'Moderate', short: 'M', color: '#e8b91c', ink: '#1d1a08' },
  high: { label: 'High', short: 'H', color: '#ee7a2b', ink: '#1f0f03' },
  severe: { label: 'Severe', short: 'S', color: '#d0303a', ink: '#ffffff' },
  no_travel: { label: 'No travel', short: 'X', color: '#4a1450', ink: '#ffffff' },
  unknown: { label: 'Unknown', short: '?', color: '#7b8794', ink: '#0b1116' },
}

export const TIERS: Risk[] = ['low', 'moderate', 'high', 'severe', 'no_travel']
/** Worst first, for summaries. */
export const WORST_FIRST: Risk[] = ['no_travel', 'severe', 'unknown', 'high', 'moderate', 'low']
