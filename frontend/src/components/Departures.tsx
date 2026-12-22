import Box from '@mui/material/Box'
import ButtonBase from '@mui/material/ButtonBase'
import Typography from '@mui/material/Typography'
import type { Departure, Risk } from '../api'
import { dayClock } from '../format'
import { RISK, WORST_FIRST } from '../risk'

const worst = (departure: Departure): Risk =>
  WORST_FIRST.find((risk) => departure.miles_by_risk[risk] > 0) ?? 'low'

interface Props {
  departures: Departure[]
  timezone: string
  onPick: (departure: Departure) => void
}

/** The best route for each departure over the next day. */
export function Departures({ departures, timezone, onPick }: Props) {
  return (
    <Box
      component="ul"
      sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 1, m: 0, p: 0 }}
    >
      {departures.map((departure) => {
        const risk = worst(departure)
        const now = departure.hours_later === 0
        return (
          <Box component="li" key={departure.hours_later} sx={{ listStyle: 'none' }}>
            <ButtonBase
              disabled={now}
              onClick={() => onPick(departure)}
              sx={{
                width: '100%',
                height: '100%',
                display: 'block',
                textAlign: 'left',
                p: 1,
                borderRadius: 1,
                border: 1,
                borderColor: now ? 'primary.main' : 'divider',
                bgcolor: 'background.paper',
                '&:hover': { bgcolor: '#f0f6f7' },
                '&:focus-visible': { outline: '3px solid', outlineColor: 'primary.main' },
              }}
            >
              <Typography component="span" variant="body2" sx={{ display: 'block', fontWeight: 600 }}>
                {dayClock(departure.depart, timezone)}
              </Typography>
              <Typography component="span" variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                {now ? 'Your time' : `${departure.hours_later} h later`}, route {departure.route_id}
              </Typography>
              <Box component="span" sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mt: 0.5 }}>
                <Box
                  component="span"
                  sx={{ width: 10, height: 10, borderRadius: '2px', bgcolor: RISK[risk].color }}
                />
                <Typography component="span" variant="caption">
                  {risk === 'low'
                    ? 'All low'
                    : `${Math.max(1, Math.round(departure.miles_by_risk[risk]))} mi ${RISK[risk].label.toLowerCase()}`}
                </Typography>
              </Box>
            </ButtonBase>
          </Box>
        )
      })}
    </Box>
  )
}
