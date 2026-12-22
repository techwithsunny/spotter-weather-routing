import Pause from '@mui/icons-material/Pause'
import PlayArrow from '@mui/icons-material/PlayArrow'
import Box from '@mui/material/Box'
import IconButton from '@mui/material/IconButton'
import Slider from '@mui/material/Slider'
import Typography from '@mui/material/Typography'
import type { RouteOption } from '../api'
import { dateTime, wholeNumber } from '../format'
import { type HourStore, LAST_HOUR, useHour, usePlaying } from '../hourStore'
import { mileAtHour } from '../map/geometry'

const MARKS = [0, 12, 24, 36, 48].map((value) => ({ value, label: value ? `+${value} h` : 'Depart' }))

const offset = (hour: number) => {
  const minutes = Math.round(hour * 60)
  return minutes % 60 ? `+${Math.floor(minutes / 60)} h ${minutes % 60} min` : `+${minutes / 60} h`
}

interface Props {
  hours: HourStore
  route: RouteOption
  timezone: string
}

export function Timeline({ hours, route, timezone }: Props) {
  const hour = useHour(hours)
  const playing = usePlaying(hours)
  // Labels move in quarter hours, so they stay readable while the forecast plays.
  const shown = Math.floor(hour * 4) / 4
  const start = Date.parse(route.checkpoints[0].eta)
  const label = dateTime(start + shown * 3_600_000, timezone)
  const mile = mileAtHour(route, hour)
  // By the clock, because a rest can start within sight of the end.
  const arrived = hour * 3600 >= route.track[route.track.length - 1][0]

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: { xs: 1.5, sm: 2.5 } }}>
      <IconButton
        onClick={() => (playing ? hours.pause() : hours.play())}
        aria-label={playing ? 'Pause the forecast' : 'Play the forecast'}
        sx={{
          width: 48,
          height: 48,
          bgcolor: 'primary.main',
          color: 'primary.contrastText',
          '&:hover': { bgcolor: 'primary.dark' },
        }}
      >
        {playing ? <Pause /> : <PlayArrow />}
      </IconButton>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 2, alignItems: 'baseline' }}>
          <Typography variant="h3" component="p">
            {label}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {offset(shown)}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ ml: { sm: 'auto' } }}>
            {arrived
              ? `Truck has arrived on route ${route.id}`
              : `Truck at mile ${wholeNumber(mile)} of ${wholeNumber(route.distance_mi)} on route ${route.id}`}
          </Typography>
        </Box>
        <Box sx={{ px: 1 }}>
          <Slider
            aria-label="Forecast hour"
            value={hour}
            min={0}
            max={LAST_HOUR}
            step={0.25}
            shiftStep={6}
            marks={MARKS}
            getAriaValueText={() => `${label}, ${offset(shown)}`}
            onChange={(_, value) => {
              hours.pause()
              hours.set(value as number)
            }}
            sx={{
              display: 'block',
              mb: 2.5,
              '& .MuiSlider-thumb, & .MuiSlider-track': { transition: 'none' },
              '& .MuiSlider-markLabel': { fontSize: '0.8125rem' },
            }}
          />
        </Box>
      </Box>
    </Box>
  )
}
