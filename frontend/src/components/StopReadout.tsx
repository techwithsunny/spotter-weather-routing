import ChevronLeft from '@mui/icons-material/ChevronLeft'
import ChevronRight from '@mui/icons-material/ChevronRight'
import Box from '@mui/material/Box'
import IconButton from '@mui/material/IconButton'
import Typography from '@mui/material/Typography'
import type { RouteOption } from '../api'
import { dayTime, wholeNumber } from '../format'
import { type HourStore, LAST_HOUR, usePassing } from '../hourStore'
import { hoursTo } from '../map/geometry'
import { RiskBadge } from './RiskBadge'

interface Props {
  route: RouteOption
  hours: HourStore
  checkpoint: number | null
  onSelect: (index: number) => void
}

/** The stop that was picked, or the one the truck is at. It changes as the forecast plays. */
export function StopReadout({ route, hours, checkpoint, onSelect }: Props) {
  const passing = usePassing(hours, route)
  const index = checkpoint ?? passing
  const stop = route.checkpoints[index]
  const readings = [
    ['Wind', stop.wind_mph, 'mph'],
    ['Gusts', stop.gust_mph === null ? null : Math.round(stop.gust_mph), 'mph'],
    ['Rain', stop.rain_in_hr, 'in/hr'],
    ['Snow', stop.snow_in_hr, 'in/hr'],
  ]
  return (
    <Box sx={{ containerType: 'inline-size' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Typography component="h3" sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
          Mile {wholeNumber(stop.mile)}
        </Typography>
        <RiskBadge risk={stop.risk} />
        <Typography
          variant="body2"
          color="text.secondary"
          noWrap
          // Too narrow for it, the timeline has the same time.
          sx={{ flex: 1, '@container (max-width: 300px)': { visibility: 'hidden' } }}
        >
          {dayTime(stop.eta, stop.timezone)}
        </Typography>
        <IconButton
          size="small"
          sx={{ width: 40, height: 36 }}
          aria-label="Previous stop"
          disabled={index === 0}
          onClick={() => onSelect(index - 1)}
        >
          <ChevronLeft />
        </IconButton>
        <IconButton
          aria-label="Next stop"
          size="small"
          sx={{ width: 40, height: 36 }}
          disabled={index === route.checkpoints.length - 1}
          onClick={() => onSelect(index + 1)}
        >
          <ChevronRight />
        </IconButton>
      </Box>
      <Box
        component="dl"
        sx={{
          m: 0,
          display: 'grid',
          gridTemplateColumns: 'repeat(4, auto)',
          justifyContent: 'space-between',
          columnGap: 1,
        }}
      >
        {readings.map(([name, value, unit]) => (
          <Box key={name}>
            <Typography component="dt" variant="caption" color="text.secondary">
              {name}
            </Typography>
            <Typography component="dd" sx={{ m: 0, fontWeight: 600, lineHeight: 1.2 }}>
              {value ?? '?'}{' '}
              <Typography component="span" variant="caption">
                {unit}
              </Typography>
            </Typography>
          </Box>
        ))}
      </Box>
      <Typography variant="body2" sx={{ mt: 0.5 }}>
        {stop.reason}.
        {hoursTo(route, index) > LAST_HOUR &&
          ` This is past hour ${LAST_HOUR}, so the truck and the weather on the map stop earlier.`}
      </Typography>
    </Box>
  )
}
