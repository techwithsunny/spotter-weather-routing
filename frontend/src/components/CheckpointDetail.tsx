import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import type { Checkpoint } from '../api'
import { dayTime } from '../format'
import { RiskBadge } from './RiskBadge'

const reading = (value: number | null, unit: string) =>
  value === null ? 'No forecast' : `${value} ${unit}`

export function CheckpointDetail({ point }: { point: Checkpoint }) {
  const rows = [
    ['Arrive', dayTime(point.eta, point.timezone)],
    [
      'Wind',
      reading(point.wind_mph, 'mph') +
        (point.gust_mph === null ? '' : `, gusts ${Math.round(point.gust_mph)}`),
    ],
    ['Rain', reading(point.rain_in_hr, 'in/hr')],
    ['Snow', reading(point.snow_in_hr, 'in/hr')],
  ]
  return (
    <Box sx={{ minWidth: 220, color: 'text.primary' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, pr: 3, mb: 1 }}>
        <Typography variant="h3" component="p">
          Mile {Math.round(point.mile)}
        </Typography>
        <RiskBadge risk={point.risk} />
      </Box>
      <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '2px 16px' }}>
        {rows.map(([name, value]) => (
          <Box key={name} sx={{ display: 'contents' }}>
            <Typography component="dt" variant="body2" color="text.secondary">
              {name}
            </Typography>
            <Typography component="dd" variant="body2" sx={{ m: 0 }}>
              {value}
            </Typography>
          </Box>
        ))}
      </Box>
      <Typography variant="body2" sx={{ mt: 1 }}>
        {point.reason}.
      </Typography>
    </Box>
  )
}
