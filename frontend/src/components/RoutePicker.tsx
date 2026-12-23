import Box from '@mui/material/Box'
import ButtonBase from '@mui/material/ButtonBase'
import Typography from '@mui/material/Typography'
import type { Plan, RouteOption } from '../api'
import { duration, wholeNumber } from '../format'
import { RISK, WORST_FIRST } from '../risk'
import { RiskStrip } from './RiskStrip'

interface Props {
  plan: Plan
  selected: RouteOption
  onSelect: (id: string) => void
}

const NARROW = '@container (max-width: 320px)'

/** The routes side by side, so a phone can compare them without scrolling. */
export function RoutePicker({ plan, selected, onSelect }: Props) {
  const routes = [...plan.routes].sort((a, b) => a.rank - b.rank)
  return (
    <Box sx={{ containerType: 'inline-size' }}>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: `repeat(${routes.length}, minmax(0, 1fr))`,
          gap: 0.75,
        }}
      >
        {routes.map((route) => {
          const worst = WORST_FIRST.find((risk) => route.miles_by_risk[risk] > 0) ?? 'unknown'
          const chosen = route === selected
          return (
            <ButtonBase
              key={route.id}
              aria-pressed={chosen}
              onClick={() => onSelect(route.id)}
              sx={{
                display: 'grid',
                gap: 0.5,
                justifyItems: 'stretch',
                p: 1.125,
                [NARROW]: { px: 0.75 },
                textAlign: 'left',
                borderRadius: 1.25,
                bgcolor: chosen ? 'primary.light' : 'background.default',
                boxShadow: (t) =>
                  `inset 0 0 0 2px ${chosen ? t.palette.primary.main : 'transparent'}`,
              }}
            >
              <Box
                component="span"
                sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}
              >
                <Typography component="span" noWrap sx={{ fontWeight: 700 }}>
                  <Box component="span" sx={{ [NARROW]: { fontSize: '0.875rem' } }}>
                    Route {route.id}
                  </Box>
                </Typography>
                {route.rank === 1 && plan.recommendation.depart_ok && (
                  <Typography
                    component="span"
                    variant="caption"
                    sx={{ fontWeight: 700, color: 'primary.main' }}
                  >
                    Best
                  </Typography>
                )}
              </Box>
              <Typography component="span" variant="body2" sx={{ whiteSpace: 'nowrap' }}>
                {duration(route.elapsed_s)}
              </Typography>
              <RiskStrip route={route} longest={route.distance_mi} />
              <Typography
                component="span"
                variant="caption"
                color="text.secondary"
                noWrap
                sx={{ [NARROW]: { fontSize: '0.75rem', letterSpacing: '-0.02em' } }}
              >
                {worst === 'low'
                  ? 'All low risk'
                  : `${wholeNumber(Math.max(1, route.miles_by_risk[worst]))} mi ${RISK[worst].label.toLowerCase()}`}
              </Typography>
            </ButtonBase>
          )
        })}
      </Box>
    </Box>
  )
}
