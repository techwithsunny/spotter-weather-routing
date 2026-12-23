import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import { explain } from '../advice'
import type { Plan, RouteOption } from '../api'
import { duration, wholeNumber } from '../format'

interface Props {
  plan: Plan
  route: RouteOption
  /** Leaves the reason out, where there's room for one line only. */
  brief?: boolean
}

/** Shown for as long as made-up weather is on the screen. */
export const SimulatedTag = () => (
  <Box
    sx={{
      px: 1,
      py: 0.5,
      borderRadius: 0.75,
      bgcolor: '#f7c52b',
      color: '#1d1a08',
      fontSize: '0.8125rem',
      fontWeight: 700,
      lineHeight: 1.15,
      textAlign: 'center',
    }}
  >
    Simulated
    <br />
    storm
  </Box>
)

/** The answer, laid out like the sign over a highway. Red when the advice is not to leave. */
export function Verdict({ plan, route, brief }: Props) {
  const { recommendation: advice } = plan
  const best = plan.routes.find(({ id }) => id === advice.route_id)!
  const recommended = route === best
  const facts = `${duration(route.elapsed_s)}, ${wholeNumber(route.distance_mi)} mi`
  return (
    <Box
      component="section"
      aria-live="polite"
      sx={{
        color: '#ffffff',
        bgcolor: advice.depart_ok ? 'primary.dark' : 'error.dark',
        transition: 'background-color 200ms',
        ...(brief
          ? { px: 2, pt: 2.25, pb: 1.25 }
          : { p: 2.25, borderRadius: 1.75, outline: '2px solid #ffffff', outlineOffset: '-7px' }),
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
        <Box
          aria-hidden="true"
          sx={{
            display: 'grid',
            placeItems: 'center',
            flexShrink: 0,
            width: 40,
            height: 40,
            borderRadius: '50%',
            bgcolor: '#ffffff',
            color: 'primary.dark',
            fontSize: '1.5rem',
            fontWeight: 700,
          }}
        >
          {route.id}
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography
            component="h2"
            sx={{ fontSize: '1.3125rem', fontWeight: 700, lineHeight: 1.15 }}
          >
            {recommended || !advice.depart_ok ? advice.headline : `Route ${route.id}`}
          </Typography>
          <Typography variant="body2" noWrap sx={{ color: '#dcebee' }}>
            {facts}
          </Typography>
        </Box>
        {plan.simulated && <SimulatedTag />}
      </Box>
      {!brief && (
        <Typography variant="body2" sx={{ mt: 1.25 }}>
          {explain(plan, route)}
        </Typography>
      )}
    </Box>
  )
}
