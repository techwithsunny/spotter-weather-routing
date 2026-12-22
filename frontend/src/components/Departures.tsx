import Box from '@mui/material/Box'
import ButtonBase from '@mui/material/ButtonBase'
import Typography from '@mui/material/Typography'
import type { Departure } from '../api'
import { dayClock, duration } from '../format'
import { RISK, WORST_FIRST } from '../risk'

interface Props {
  departures: Departure[]
  timezone: string
  onPick: (departure: Departure) => void
}

/** The best route for each departure over the next day. The bars show how its miles split by risk. */
export function Departures({ departures, timezone, onPick }: Props) {
  return (
    <Box
      component="ul"
      sx={{ m: 0, p: 0, border: 1, borderColor: 'divider', borderRadius: 1, overflow: 'hidden' }}
    >
      {departures.map((departure, i) => {
        const now = departure.hours_later === 0
        const tiers = WORST_FIRST.filter((risk) => departure.miles_by_risk[risk] > 0)
        const worst = tiers[0] ?? 'low'
        return (
          <Box
            component="li"
            key={departure.hours_later}
            sx={{ listStyle: 'none', borderTop: i ? 1 : 0, borderColor: 'divider' }}
          >
            <ButtonBase
              disabled={now}
              onClick={() => onPick(departure)}
              sx={{
                display: 'grid',
                gridTemplateColumns: '96px minmax(0, 1fr) auto',
                columnGap: 1.5,
                width: '100%',
                minHeight: 56,
                px: 1.5,
                py: 1,
                textAlign: 'left',
                bgcolor: now ? '#f0f6f7' : 'background.paper',
                '&:hover': { bgcolor: '#f0f6f7' },
                '&:focus-visible': { outlineOffset: -3 },
              }}
            >
              <span>
                <Typography component="span" variant="body2" sx={{ display: 'block', fontWeight: 600 }}>
                  {dayClock(departure.depart, timezone)}
                </Typography>
                <Typography component="span" variant="caption" color="text.secondary">
                  {now ? 'Your time' : `${departure.hours_later} h later`}
                </Typography>
              </span>
              <span>
                <Box
                  component="span"
                  aria-hidden="true"
                  sx={{ display: 'flex', gap: '1px', height: 8, borderRadius: 0.5, overflow: 'hidden' }}
                >
                  {tiers.map((risk) => (
                    <Box
                      key={risk}
                      component="span"
                      sx={{ flexGrow: departure.miles_by_risk[risk], bgcolor: RISK[risk].color }}
                    />
                  ))}
                </Box>
                <Typography component="span" variant="caption" sx={{ display: 'block', mt: 0.5 }}>
                  {worst === 'low'
                    ? 'All low'
                    : `${Math.max(1, Math.round(departure.miles_by_risk[worst]))} mi ${RISK[worst].label.toLowerCase()}`}
                </Typography>
              </span>
              <Box component="span" sx={{ textAlign: 'right' }}>
                <Typography component="span" variant="body2" sx={{ display: 'block', fontWeight: 600 }}>
                  Route {departure.route_id}
                </Typography>
                <Typography component="span" variant="caption" color="text.secondary">
                  {duration(departure.elapsed_s)}
                </Typography>
              </Box>
            </ButtonBase>
          </Box>
        )
      })}
    </Box>
  )
}
