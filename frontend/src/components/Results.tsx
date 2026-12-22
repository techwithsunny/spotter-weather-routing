import Alert from '@mui/material/Alert'
import AlertTitle from '@mui/material/AlertTitle'
import Box from '@mui/material/Box'
import Tab from '@mui/material/Tab'
import Tabs from '@mui/material/Tabs'
import Typography from '@mui/material/Typography'
import type { Plan, RouteOption, Trip } from '../api'
import { wholeNumber } from '../format'
import { LAST_HOUR } from '../hourStore'
import { hoursTo } from '../map/geometry'
import { CheckpointTable } from './CheckpointTable'
import { Departures } from './Departures'
import { RouteCard } from './RouteCard'

export type View = 'routes' | 'later' | 'checkpoints'

const TABS: { value: View; label: string }[] = [
  { value: 'routes', label: 'Routes' },
  { value: 'later', label: 'Leave later' },
  { value: 'checkpoints', label: 'Checkpoints' },
]
const panelProps = (view: View) => ({
  role: 'tabpanel',
  id: `panel-${view}`,
  'aria-labelledby': `tab-${view}`,
})

interface Props {
  trip: Trip
  plan: Plan
  selected: RouteOption
  checkpoint: number | null
  view: View
  onView: (view: View) => void
  onSelectRoute: (id: string) => void
  onSelectCheckpoint: (index: number) => void
  onPoint: (id: string | null) => void
  onOpen: (trip: Trip) => void
}

/** The answer: the recommendation, then a tab each for routes, later departures and checkpoints. */
export function Results(props: Props) {
  const { trip, plan, selected, checkpoint, view } = props
  const { onView, onSelectRoute, onSelectCheckpoint, onPoint, onOpen } = props
  const longerThanMap = hoursTo(selected, selected.checkpoints.length - 1) > LAST_HOUR
  return (
    <>
      {plan.simulated && (
        <Alert severity="warning">
          Simulated storm. This weather is made up, not a forecast.
        </Alert>
      )}
      <Box component="section" aria-live="polite">
        <Alert
          severity={plan.recommendation.depart_ok ? 'success' : 'error'}
          variant={plan.recommendation.depart_ok ? 'standard' : 'filled'}
        >
          <AlertTitle sx={{ fontSize: '1.125rem', fontWeight: 600 }}>
            {plan.recommendation.headline}
          </AlertTitle>
          {plan.recommendation.reason}
        </Alert>
      </Box>

      <Tabs
        value={view}
        onChange={(_, next: View) => onView(next)}
        variant="fullWidth"
        aria-label="Trip details"
        sx={{
          position: { md: 'sticky' },
          top: 0,
          zIndex: 3,
          mx: -2.5,
          mb: -1,
          bgcolor: 'background.paper',
          borderBottom: 1,
          borderColor: 'divider',
          '& .MuiTab-root': { minWidth: 0, px: 1 },
        }}
      >
        {TABS.map(({ value, label }) => (
          <Tab
            key={value}
            value={value}
            label={label}
            id={`tab-${value}`}
            aria-controls={view === value ? `panel-${value}` : undefined}
          />
        ))}
      </Tabs>

      {view === 'routes' && (
        <Box {...panelProps('routes')} sx={{ display: 'grid', gap: 1.5 }}>
          {[...plan.routes]
            .sort((a, b) => a.rank - b.rank)
            .map((route) => (
              <RouteCard
                key={route.id}
                route={route}
                longest={Math.max(...plan.routes.map((r) => r.distance_mi))}
                selected={route === selected}
                tag={
                  route.rank > 1
                    ? undefined
                    : plan.recommendation.depart_ok
                      ? 'Recommended'
                      : route.miles_by_risk.no_travel > 0
                        ? 'Least bad'
                        : undefined
                }
                onSelect={() => onSelectRoute(route.id)}
                onPoint={(pointing) => onPoint(pointing ? route.id : null)}
              />
            ))}
          <Typography variant="body2" color="text.secondary">
            {trip.rest
              ? 'Times include 30 minutes off after 8 hours of driving and 10 hours off after 11.'
              : 'Times are driving time only. They leave out rest breaks.'}
          </Typography>
          {plan.notices.map((notice) => (
            <Alert key={notice} severity="info">
              {notice}
            </Alert>
          ))}
        </Box>
      )}

      {view === 'later' && (
        // Focusable when it holds no button to press, so that the keyboard reaches its text.
        <Box {...panelProps('later')} tabIndex={plan.departures.length > 1 ? undefined : 0}>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {plan.departures.length > 1
              ? 'The best route for each departure over the next day. Pick one to plan it.'
              : "The forecast doesn't reach far enough to compare later departures."}
          </Typography>
          <Departures
            departures={plan.departures}
            timezone={plan.origin_timezone}
            onPick={(departure) =>
              onOpen({
                ...trip,
                depart: departure.depart,
                // Leaving later should dodge the storm, not bring it along.
                stormFrom: plan.simulated
                  ? (trip.stormFrom ?? plan.departures[0].depart)
                  : undefined,
              })
            }
          />
        </Box>
      )}

      {view === 'checkpoints' && (
        <Box {...panelProps('checkpoints')} sx={{ minWidth: 0 }}>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            Every stop on route {selected.id}. Pick one to see it on the map at the time the
            truck gets there{longerThanMap && ', up to 48 hours in'}.
          </Typography>
          <CheckpointTable
            route={selected}
            checkpoint={checkpoint}
            onSelect={onSelectCheckpoint}
          />
        </Box>
      )}

      <Typography variant="caption" color="text.secondary">
        Routes from {plan.routing_provider}, for a gross weight of{' '}
        {wholeNumber(plan.gross_lb)} lb (your load plus a{' '}
        {wholeNumber(plan.gross_lb - trip.loadLb)} lb truck).{' '}
        {!plan.simulated && 'Weather from Open-Meteo.com, CC BY 4.0.'}
      </Typography>
    </>
  )
}
