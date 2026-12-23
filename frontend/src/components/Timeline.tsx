import Pause from '@mui/icons-material/Pause'
import PlayArrow from '@mui/icons-material/PlayArrow'
import Box from '@mui/material/Box'
import IconButton from '@mui/material/IconButton'
import Slider from '@mui/material/Slider'
import Typography from '@mui/material/Typography'
import { useMemo } from 'react'
import type { RouteOption } from '../api'
import { dateTime, dayTime, wholeNumber } from '../format'
import { type HourStore, LAST_HOUR, useHour, usePlaying } from '../hourStore'
import { hourAtMile, mileAtHour } from '../map/geometry'
import { RISK } from '../risk'

const MARKS = [0, 12, 24, 36, 48].map((value) => ({
  value,
  label: value ? `+${value} h` : 'Depart',
}))
const STEP = 0.25
const PARKED = '#d5dfe1'

const offset = (hour: number) => {
  const minutes = Math.round(hour * 60)
  return minutes % 60 ? `+${Math.floor(minutes / 60)} h ${minutes % 60} min` : `+${minutes / 60} h`
}

const arrival = (route: RouteOption) => route.track[route.track.length - 1][0] / 3600

const percent = (hour: number) => `${(hour / LAST_HOUR) * 100}%`

/** The rail, colored by the risk on each stretch as the truck drives it, and plain after arrival. */
function railColors(route: RouteOption) {
  const stops = route.checkpoints.map(
    ({ risk, from_mi, to_mi }) =>
      `${RISK[risk].color} ${percent(hourAtMile(route, from_mi))} ${percent(hourAtMile(route, to_mi))}`,
  )
  return `linear-gradient(90deg, ${stops.join(', ')}, ${PARKED} 0)`
}

interface Props {
  hours: HourStore
  route: RouteOption
  timezone: string
  /** One slim row, for a phone. */
  slim: boolean
  /** The clock is being moved by hand or played, so it no longer sits at a chosen stop. */
  onMove: () => void
}

export function Timeline({ hours, route, timezone, slim, onMove }: Props) {
  const hour = useHour(hours)
  const playing = usePlaying(hours)
  const rail = useMemo(() => railColors(route), [route])
  // Labels move in quarter hours while the forecast plays, so they stay readable.
  const shown = playing ? Math.floor(hour * 4) / 4 : Math.round(hour * 60) / 60
  const start = Date.parse(route.checkpoints[0].eta)
  const label = (slim ? dayTime : dateTime)(start + shown * 3_600_000, timezone)
  const mile = mileAtHour(route, hour)
  // By the clock, because a rest can start within sight of the end.
  const arrived = hour >= arrival(route)
  const size = slim ? 44 : 48

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: slim ? 1.5 : 2 }}>
      <IconButton
        onClick={() => {
          if (playing) return hours.pause()
          onMove()
          hours.play()
        }}
        aria-label={playing ? 'Pause the forecast' : 'Play the forecast'}
        sx={{
          width: size,
          height: size,
          bgcolor: 'primary.main',
          color: 'primary.contrastText',
          '&:hover': { bgcolor: 'primary.dark' },
        }}
      >
        {playing ? <Pause /> : <PlayArrow />}
      </IconButton>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'baseline', whiteSpace: 'nowrap' }}>
          <Typography component="p" variant={slim ? 'body2' : 'body1'} sx={{ fontWeight: 600 }}>
            {label}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {offset(shown)}
          </Typography>
          <Typography variant="body2" color="text.secondary" noWrap sx={{ ml: 'auto' }}>
            {arrived
              ? 'Arrived'
              : slim
                ? `Mile ${wholeNumber(mile)}`
                : `Mile ${wholeNumber(mile)} of ${wholeNumber(route.distance_mi)} on route ${route.id}`}
          </Typography>
        </Box>
        <Box sx={{ px: 1 }}>
          <Slider
            aria-label="Forecast hour"
            value={hour}
            min={0}
            max={LAST_HOUR}
            step={STEP}
            shiftStep={6}
            track={false}
            marks={slim ? undefined : MARKS}
            getAriaValueText={() => `${label}, ${offset(shown)}`}
            onChange={(_, value) => {
              onMove()
              hours.pause()
              hours.set(value as number)
            }}
            style={{ '--rail': rail } as React.CSSProperties}
            sx={{
              display: 'block',
              py: slim ? 1 : 1.25,
              mb: slim ? 0 : 2,
              '@media (pointer: coarse)': { py: slim ? 1.25 : 1.5 },
              '& .MuiSlider-rail': { height: 8, opacity: 1, background: 'var(--rail)' },
              '& .MuiSlider-thumb': {
                transition: 'box-shadow 150ms',
                border: '3px solid #ffffff',
                boxShadow: '0 1px 5px rgb(5 63 76 / 0.5)',
              },
              '& .MuiSlider-mark': { display: 'none' },
              '& .MuiSlider-markLabel': { top: 28, fontSize: '0.75rem', color: 'text.secondary' },
              // Kept inside the bar, where centering them would push them past its ends.
              '& .MuiSlider-markLabel[data-index="0"]': { transform: 'translateX(-8px)' },
              '& .MuiSlider-markLabel[data-index="4"]': { transform: 'translateX(-28px)' },
            }}
          />
        </Box>
      </Box>
    </Box>
  )
}
