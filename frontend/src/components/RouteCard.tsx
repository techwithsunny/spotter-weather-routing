import Box from '@mui/material/Box'
import ButtonBase from '@mui/material/ButtonBase'
import Typography from '@mui/material/Typography'
import type { RouteOption } from '../api'
import { duration, wholeNumber } from '../format'
import { RISK, WORST_FIRST } from '../risk'
import { RiskStrip } from './RiskStrip'
import { RoadSign } from './RoadSign'

interface Props {
  route: RouteOption
  longest: number
  selected: boolean
  tag?: string
  onSelect: () => void
  onPoint: (pointing: boolean) => void
}

/** Miles at each risk level, worst first. */
export function RiskMiles({ route }: { route: RouteOption }) {
  return (
    <Box
      component="ul"
      aria-label="Miles at each risk level"
      sx={{ display: 'flex', flexWrap: 'wrap', gap: '2px 14px', m: 0, p: 0 }}
    >
      {WORST_FIRST.filter((risk) => route.miles_by_risk[risk] > 0).map((risk) => (
        <Typography
          key={risk}
          component="li"
          variant="body2"
          sx={{ display: 'flex', alignItems: 'center', gap: 0.75, listStyle: 'none' }}
        >
          <Box
            component="span"
            sx={{ width: 10, height: 10, borderRadius: '2px', bgcolor: RISK[risk].color }}
          />
          {RISK[risk].label} {Math.max(1, Math.round(route.miles_by_risk[risk]))} mi
        </Typography>
      ))}
    </Box>
  )
}

export function RouteCard({ route, longest, selected, tag, onSelect, onPoint }: Props) {
  return (
    <ButtonBase
      onClick={onSelect}
      onMouseEnter={() => onPoint(true)}
      onMouseLeave={() => onPoint(false)}
      onFocus={() => onPoint(true)}
      onBlur={() => onPoint(false)}
      aria-pressed={selected}
      sx={{
        display: 'block',
        width: '100%',
        textAlign: 'left',
        p: 1.5,
        borderRadius: 1.25,
        bgcolor: selected ? '#f0f6f7' : 'background.paper',
        boxShadow: (t) =>
          selected ? `0 0 0 2px ${t.palette.primary.main}` : `0 0 0 1px ${t.palette.divider}`,
        transition: 'background-color 150ms, box-shadow 150ms',
        '&:hover': { bgcolor: '#f0f6f7' },
        '&:focus-visible': { outline: '3px solid', outlineColor: 'primary.main', outlineOffset: 3 },
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minHeight: 28 }}>
        <Typography variant="h2" component="span" sx={{ mr: 0.5 }}>
          Route {route.id}
        </Typography>
        {route.roads.map((road) => (
          <RoadSign key={road} road={road} />
        ))}
        {tag && (
          <Typography
            component="span"
            sx={{
              ml: 'auto',
              px: 1,
              py: 0.25,
              borderRadius: 1,
              bgcolor: 'primary.main',
              color: 'primary.contrastText',
              fontSize: '0.8125rem',
              fontWeight: 600,
            }}
          >
            {tag}
          </Typography>
        )}
      </Box>

      <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1.5, mt: 1, mb: 1 }}>
        <Typography component="span" sx={{ fontSize: '1.25rem', fontWeight: 600, lineHeight: 1.2 }}>
          {duration(route.elapsed_s)}
        </Typography>
        <Typography component="span" variant="body2" color="text.secondary">
          {wholeNumber(route.distance_mi)} mi
        </Typography>
        <Typography component="span" variant="body2" color="text.secondary" sx={{ ml: 'auto' }}>
          Average risk {route.average_risk.toFixed(1)} of 4
        </Typography>
      </Box>

      <RiskStrip route={route} longest={longest} />

      <Box sx={{ mt: 1 }}>
        <RiskMiles route={route} />
      </Box>
    </ButtonBase>
  )
}
