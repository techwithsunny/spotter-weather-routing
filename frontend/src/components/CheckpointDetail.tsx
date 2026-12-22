import ChevronLeft from '@mui/icons-material/ChevronLeft'
import ChevronRight from '@mui/icons-material/ChevronRight'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Typography from '@mui/material/Typography'
import type { Checkpoint } from '../api'
import { dayTime } from '../format'
import { RiskBadge } from './RiskBadge'

const reading = (value: number | null, unit: string) =>
  value === null ? 'No forecast' : `${value} ${unit}`

interface Props {
  point: Checkpoint
  onPrevious?: () => void
  onNext?: () => void
}

export function CheckpointDetail({ point, onPrevious, onNext }: Props) {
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
    <Box aria-live="polite" sx={{ minWidth: 220, color: 'text.primary' }}>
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
      <Box sx={{ display: 'flex', justifyContent: 'space-between', mt: 1, mx: -0.75 }}>
        {/* aria-disabled, because a disabled button would drop the keyboard's focus */}
        <Button
          size="small"
          startIcon={<ChevronLeft />}
          aria-disabled={!onPrevious}
          onClick={onPrevious}
          sx={{ '&[aria-disabled=true]': { opacity: 0.4, cursor: 'default' } }}
        >
          Previous
        </Button>
        <Button
          size="small"
          endIcon={<ChevronRight />}
          aria-disabled={!onNext}
          onClick={onNext}
          sx={{ '&[aria-disabled=true]': { opacity: 0.4, cursor: 'default' } }}
        >
          Next
        </Button>
      </Box>
    </Box>
  )
}
