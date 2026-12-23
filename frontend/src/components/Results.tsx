import AltRoute from '@mui/icons-material/AltRoute'
import Schedule from '@mui/icons-material/Schedule'
import ShowChart from '@mui/icons-material/ShowChart'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Tab from '@mui/material/Tab'
import Tabs from '@mui/material/Tabs'
import Typography from '@mui/material/Typography'
import { explain } from '../advice'
import type { LayerName, Plan, RouteOption, Trip } from '../api'
import { wholeNumber } from '../format'
import type { HourStore } from '../hourStore'
import { CheckpointTable } from './CheckpointTable'
import { Departures } from './Departures'
import { DriveProfile } from './DriveProfile'
import { RoadSign } from './RoadSign'
import { RiskMiles, RouteCard } from './RouteCard'
import { RoutePicker } from './RoutePicker'
import { StopReadout } from './StopReadout'

export type View = 'routes' | 'later' | 'checkpoints'

/** So little height that the map needs the space the reason would take. It moves further down. */
const TIGHT = '@media (orientation: portrait) and (max-height: 600px)'

/** One height for every tab, so the map stays put when you switch between them. */
const PEEK = 204

const TABS = [
  { value: 'routes', label: 'Routes', icon: <AltRoute /> },
  { value: 'later', label: 'Leave later', icon: <Schedule /> },
  { value: 'checkpoints', label: 'Checkpoints', icon: <ShowChart /> },
] as const

interface TabsProps {
  view: View
  /** The phone's bar along the bottom, with icons. */
  bar?: boolean
  /** Also called for the tab that's already open, so a phone can use it to fold the panel. */
  onPick: (view: View) => void
}

export function ViewTabs({ view, bar, onPick }: TabsProps) {
  return (
    <Tabs
      value={view}
      variant="fullWidth"
      aria-label="Trip details"
      sx={
        bar
          ? {
              minHeight: 52,
              '& .MuiTab-root': { minWidth: 0, minHeight: 52, p: 0.25, fontSize: '0.8125rem' },
              '& .MuiTab-icon': { mb: 0 },
              '& .MuiTabs-indicator': { display: 'none' },
            }
          : { borderBottom: 1, borderColor: 'divider', '& .MuiTab-root': { minWidth: 0, px: 0.75 } }
      }
    >
      {TABS.map(({ value, label, icon }) => (
        <Tab
          key={value}
          value={value}
          label={label}
          icon={bar ? icon : undefined}
          id={`tab-${value}`}
          aria-controls={view === value ? `panel-${value}` : undefined}
          onClick={() => onPick(value)}
        />
      ))}
    </Tabs>
  )
}

interface Props {
  trip: Trip
  plan: Plan
  selected: RouteOption
  checkpoint: number | null
  view: View
  layer: LayerName | null
  hours: HourStore
  onSelectRoute: (id: string) => void
  onSelectCheckpoint: (index: number) => void
  onPoint: (id: string | null) => void
  onOpen: (trip: Trip) => void
}

const panelProps = (view: View) => ({
  role: 'tabpanel',
  id: `panel-${view}`,
  'aria-labelledby': `tab-${view}`,
})

function LaterDepartures({ trip, plan, onOpen, strip }: Props & { strip: boolean }) {
  return (
    <>
      <Typography
        variant="body2"
        color="text.secondary"
        sx={{
          mb: 0.5,
          [TIGHT]: { display: strip && plan.departures.length > 1 ? 'none' : 'block' },
        }}
      >
        {plan.departures.length > 1
          ? 'The best route for each departure. Pick one to plan it.'
          : "The forecast doesn't reach far enough to compare later departures."}
      </Typography>
      <Departures
        strip={strip}
        departures={plan.departures}
        timezone={plan.origin_timezone}
        onPick={(departure) =>
          onOpen({
            ...trip,
            depart: departure.depart,
            // Leaving later should dodge the storm, not bring it along.
            stormFrom: plan.simulated ? (trip.stormFrom ?? plan.departures[0].depart) : undefined,
          })
        }
      />
    </>
  )
}

/** What a phone shows with its panel half open. Each tab makes its point without scrolling. */
export function ResultsPeek(props: Props) {
  const { plan, selected, view, layer, hours, checkpoint, onSelectRoute, onSelectCheckpoint } =
    props
  return (
    <Box
      {...panelProps(view)}
      sx={{
        px: 2,
        py: 1.25,
        boxSizing: 'border-box',
        minHeight: PEEK,
        [TIGHT]: { minHeight: 0 },
        scrollMarginTop: 48, // clear of the tabs, beside a phone's map
      }}
    >
      {view === 'routes' && (
        <>
          <RoutePicker plan={plan} selected={selected} onSelect={onSelectRoute} />
          <Typography
            variant="body2"
            sx={{ mt: 1, lineHeight: 1.35, [TIGHT]: { display: 'none' } }}
          >
            {explain(plan, selected)}
          </Typography>
        </>
      )}
      {view === 'later' && <LaterDepartures {...props} strip />}
      {view === 'checkpoints' && (
        <>
          <DriveProfile
            route={selected}
            hours={hours}
            layer={layer}
            checkpoint={checkpoint}
            onSelect={onSelectCheckpoint}
          />
          <Box sx={{ mt: 0.75 }}>
            <StopReadout
              route={selected}
              hours={hours}
              checkpoint={checkpoint}
              onSelect={onSelectCheckpoint}
            />
          </Box>
        </>
      )}
    </Box>
  )
}

/** The rest of a phone's panel, for whoever pulls it all the way up. */
export function ResultsMore(props: Props) {
  const { plan, selected, view, checkpoint, onSelectCheckpoint } = props
  return (
    <Box sx={{ display: 'grid', gap: 2, p: 2, pt: 0 }}>
      {view === 'routes' && (
        <Box sx={{ display: 'grid', gap: 1 }}>
          <Typography variant="body2" sx={{ display: 'none', [TIGHT]: { display: 'block' } }}>
            {explain(plan, selected)}
          </Typography>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1 }}>
            <Typography component="h3" sx={{ fontWeight: 700 }}>
              Route {selected.id}
            </Typography>
            {selected.roads.map((road) => (
              <RoadSign key={road} road={road} />
            ))}
          </Box>
          <RiskMiles route={selected} />
        </Box>
      )}
      {view === 'checkpoints' && (
        <CheckpointTable
          boxed={false}
          route={selected}
          checkpoint={checkpoint}
          onSelect={onSelectCheckpoint}
        />
      )}
      <FinePrint {...props} />
    </Box>
  )
}

/** Everything about the open tab, for the panel beside the map. */
export function ResultsPanel(props: Props) {
  const {
    plan,
    selected,
    view,
    layer,
    hours,
    checkpoint,
    onSelectRoute,
    onSelectCheckpoint,
    onPoint,
  } = props
  return (
    <Box {...panelProps(view)} sx={{ display: 'grid', gap: 1.5, p: 2, minWidth: 0 }}>
      {view === 'routes' &&
        [...plan.routes]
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
      {view === 'later' && (
        <div>
          <LaterDepartures {...props} strip={false} />
        </div>
      )}
      {view === 'checkpoints' && (
        <>
          <DriveProfile
            route={selected}
            hours={hours}
            layer={layer}
            checkpoint={checkpoint}
            onSelect={onSelectCheckpoint}
          />
          <StopReadout
            route={selected}
            hours={hours}
            checkpoint={checkpoint}
            onSelect={onSelectCheckpoint}
          />
          <CheckpointTable
            boxed
            route={selected}
            checkpoint={checkpoint}
            onSelect={onSelectCheckpoint}
          />
        </>
      )}
      <FinePrint {...props} />
    </Box>
  )
}

function FinePrint({ trip, plan, view }: Props) {
  return (
    <Box sx={{ display: 'grid', gap: 1 }}>
      {view === 'routes' &&
        plan.notices.map((notice) => (
          <Alert key={notice} severity="info">
            {notice}
          </Alert>
        ))}
      <Typography variant="caption" color="text.secondary">
        {trip.rest
          ? 'Times include 30 minutes off after 8 hours of driving and 10 hours off after 11.'
          : 'Times are driving time only. They leave out rest breaks.'}{' '}
        Routes from {plan.routing_provider}, for a gross weight of {wholeNumber(plan.gross_lb)} lb
        (your load plus a {wholeNumber(plan.gross_lb - trip.loadLb)} lb truck).{' '}
        {plan.simulated
          ? 'The weather is made up, not a forecast.'
          : 'Weather from Open-Meteo.com, CC BY 4.0.'}
      </Typography>
    </Box>
  )
}
