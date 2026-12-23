import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import { type KeyboardEvent, type PointerEvent, useEffect, useRef } from 'react'
import type { Checkpoint, LayerName, RouteOption } from '../api'
import { wholeNumber } from '../format'
import { type HourStore, usePassing } from '../hourStore'
import { mileAtHour } from '../map/geometry'
import { RISK } from '../risk'
import { TAP } from '../sheetMotion'

/** What the bars show, for each weather on the map. The scale never zooms in on calm weather. */
const MEASURES = {
  wind: { name: 'Wind', unit: 'mph', floor: 40, read: (p: Checkpoint) => p.wind_mph },
  rain: { name: 'Rain', unit: 'in/hr', floor: 1, read: (p: Checkpoint) => p.rain_in_hr },
  snow: { name: 'Snow', unit: 'in/hr', floor: 1, read: (p: Checkpoint) => p.snow_in_hr },
}

interface Props {
  route: RouteOption
  hours: HourStore
  layer: LayerName | null
  checkpoint: number | null
  onSelect: (index: number) => void
}

/** The weather along the road. Slide along it to move the truck. */
export function DriveProfile({ route, hours, layer, checkpoint, onSelect }: Props) {
  const { name, unit, floor, read } = MEASURES[layer && layer !== 'risk' ? layer : 'wind']
  const { checkpoints, distance_mi: distance } = route
  const values = checkpoints.map(read)
  const known = values.filter((value) => value !== null)
  const top = Math.max(...known, floor)

  // The line follows the clock on its own, so playing the forecast doesn't redraw the bars.
  const line = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const place = () => {
      // A stop past the slider's last hour has no hour to follow.
      const mile =
        checkpoint === null ? mileAtHour(route, hours.hour) : checkpoints[checkpoint].mile
      line.current!.style.left = `${(mile / distance) * 100}%`
    }
    place()
    return hours.subscribe(place)
  }, [route, hours, distance, checkpoint, checkpoints])

  // A finger that moves up or down is after the panel, so a touch picks a stop only once it goes
  // sideways or lifts. A mouse picks at once.
  const press = useRef<null | { x: number; y: number; sliding: boolean; index: number }>(null)
  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect()
    const mile = ((event.clientX - left) / width) * distance
    const found = checkpoints.findIndex((stop) => mile <= stop.to_mi)
    const index = found < 0 ? checkpoints.length - 1 : found
    if (index !== press.current!.index) onSelect((press.current!.index = index))
  }
  const onDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || event.button) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const sliding = event.pointerType === 'mouse'
    press.current = { x: event.clientX, y: event.clientY, sliding, index: -1 }
    if (sliding) pick(event)
  }
  const onMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || !press.current) return
    const across = Math.abs(event.clientX - press.current.x)
    const down = Math.abs(event.clientY - press.current.y)
    if (!press.current.sliding) {
      if (Math.hypot(across, down) < TAP) return
      if (down >= across) return void (press.current = null)
      press.current.sliding = true
    }
    pick(event)
  }
  const onUp = (event: PointerEvent<HTMLDivElement>) => {
    if (event.isPrimary && press.current) pick(event)
    press.current = null
  }
  const passing = usePassing(hours, route)
  const at = checkpoint ?? passing
  const onKey = (event: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key]
    const next =
      event.key === 'Home' ? 0 : event.key === 'End' ? checkpoints.length - 1 : step && at + step
    if (next === undefined) return
    event.preventDefault()
    if (checkpoints[next]) onSelect(next)
  }

  return (
    <Box>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2 }}>
        <Typography variant="caption" sx={{ fontWeight: 600 }}>
          {name} along route {route.id}, {unit}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {known.length ? `Most ${Math.max(...known)}` : 'No forecast'}
        </Typography>
      </Box>
      <Box
        role="slider"
        tabIndex={0}
        aria-label={`Stop along route ${route.id}`}
        aria-valuemin={0}
        aria-valuemax={checkpoints.length - 1}
        aria-valuenow={at}
        aria-valuetext={`Mile ${wholeNumber(checkpoints[at].mile)}, ${name.toLowerCase()} ${values[at] ?? 'unknown'} ${unit}, ${RISK[checkpoints[at].risk].label} risk`}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => (press.current = null)}
        onKeyDown={onKey}
        sx={{
          position: 'relative',
          height: 54,
          mt: 0.5,
          borderRadius: 0.75,
          bgcolor: 'background.default',
          cursor: 'ew-resize',
          touchAction: 'pan-y',
          userSelect: 'none',
          WebkitUserSelect: 'none',
          '&:focus-visible': {
            outline: '3px solid',
            outlineColor: 'primary.main',
            outlineOffset: 2,
          },
        }}
      >
        <Box
          component="svg"
          viewBox={`0 0 ${distance} 100`}
          preserveAspectRatio="none"
          aria-hidden="true"
          sx={{ display: 'block', width: '100%', height: '100%' }}
        >
          {checkpoints.map((stop, i) => {
            const width = stop.to_mi - stop.from_mi
            const height = 6 + ((values[i] ?? 0) / top) * 90
            return (
              <rect
                key={stop.mile}
                x={stop.from_mi}
                y={100 - height}
                width={width * 0.88}
                height={height}
                fill={RISK[stop.risk].color}
              />
            )
          })}
        </Box>
        <Box
          ref={line}
          sx={{
            position: 'absolute',
            top: -4,
            bottom: -4,
            width: 3,
            ml: '-1.5px',
            borderRadius: 1,
            bgcolor: 'text.primary',
            boxShadow: '0 0 0 2px #ffffff',
            pointerEvents: 'none',
          }}
        />
      </Box>
    </Box>
  )
}
