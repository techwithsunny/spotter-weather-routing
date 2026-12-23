import Box from '@mui/material/Box'
import ButtonBase from '@mui/material/ButtonBase'
import Typography from '@mui/material/Typography'
import type { Departure } from '../api'
import { clock, duration, weekday } from '../format'
import { RISK, WORST_FIRST } from '../risk'

interface Props {
  departures: Departure[]
  timezone: string
  /** Side by side, to swipe through. Otherwise a grid. */
  strip: boolean
  onPick: (departure: Departure) => void
}

/** The best route for each departure over the next day. The bars show how its miles split by risk. */
export function Departures({ departures, timezone, strip, onPick }: Props) {
  return (
    <Box
      component="ul"
      sx={{
        display: 'grid',
        gap: 1,
        m: 0,
        p: 0,
        ...(strip
          ? {
              gridAutoFlow: 'column',
              gridAutoColumns: 112,
              mx: -2,
              px: 2,
              py: 0.5,
              overflowX: 'auto',
              scrollPaddingInline: 16,
              scrollSnapType: 'x proximity',
              scrollbarWidth: 'none',
            }
          : { gridTemplateColumns: 'repeat(auto-fill, minmax(104px, 1fr))' }),
      }}
    >
      {departures.map((departure) => {
        const now = departure.hours_later === 0
        const tiers = WORST_FIRST.filter((risk) => departure.miles_by_risk[risk] > 0)
        const worst = tiers[0] ?? 'unknown'
        return (
          <Box
            component="li"
            key={departure.hours_later}
            sx={{ listStyle: 'none', scrollSnapAlign: 'start' }}
          >
            <ButtonBase
              disabled={now}
              onClick={() => onPick(departure)}
              sx={{
                display: 'block',
                width: '100%',
                p: 1.25,
                textAlign: 'left',
                borderRadius: 1.25,
                bgcolor: now ? 'primary.light' : 'background.default',
              }}
            >
              <Typography
                component="span"
                variant="caption"
                color="text.secondary"
                sx={{ display: 'block' }}
              >
                {now ? 'Your time' : `${departure.hours_later} h later`}
              </Typography>
              <Typography
                component="span"
                sx={{ display: 'block', fontWeight: 700, whiteSpace: 'nowrap' }}
              >
                {weekday(departure.depart, timezone)}{' '}
                {clock(departure.depart, timezone).replace(':00', '')}
              </Typography>
              <Box
                component="span"
                aria-hidden="true"
                sx={{
                  display: 'flex',
                  gap: '1px',
                  height: 10,
                  my: 0.75,
                  borderRadius: 0.5,
                  overflow: 'hidden',
                }}
              >
                {tiers.map((risk) => (
                  <Box
                    key={risk}
                    component="span"
                    sx={{ flexGrow: departure.miles_by_risk[risk], bgcolor: RISK[risk].color }}
                  />
                ))}
              </Box>
              <Typography
                component="span"
                variant="caption"
                sx={{ display: 'block', whiteSpace: 'nowrap' }}
              >
                {worst === 'low'
                  ? 'All low'
                  : `${Math.max(1, Math.round(departure.miles_by_risk[worst]))} mi ${RISK[worst].label.toLowerCase()}`}
              </Typography>
              <Typography
                component="span"
                variant="caption"
                color="text.secondary"
                sx={{ display: 'block', whiteSpace: 'nowrap' }}
              >
                Route {departure.route_id}
                <br />
                {duration(departure.elapsed_s)}
              </Typography>
            </ButtonBase>
          </Box>
        )
      })}
    </Box>
  )
}
