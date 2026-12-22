import Alert from '@mui/material/Alert'
import AlertTitle from '@mui/material/AlertTitle'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import ButtonBase from '@mui/material/ButtonBase'
import Skeleton from '@mui/material/Skeleton'
import Typography from '@mui/material/Typography'
import { useQuery } from '@tanstack/react-query'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ApiError, fetchHeatmap, fetchPlan, type LayerName, type Trip } from './api'
import { CheckpointTable } from './components/CheckpointTable'
import { Departures } from './components/Departures'
import { HeatControls } from './components/HeatControls'
import { RouteCard } from './components/RouteCard'
import { Timeline } from './components/Timeline'
import { type Draft, TripForm } from './components/TripForm'
import { dateTime, fromLocalInput, localInput, wholeNumber } from './format'
import { HourStore } from './hourStore'
import { DEFAULT_TRIP, makeDraft, PRESETS } from './presets'

// The map library is most of the download, so the form doesn't wait for it.
const RouteMap = lazy(() => import('./map/RouteMap').then((m) => ({ default: m.RouteMap })))

const FRESH = 10 * 60_000
const NO_ERRORS = {}
const BUSY = 'Busy right now. Trying again in a moment.'
/** Only a rate limit that ends within a minute or so is worth waiting for. */
const canWait = (count: number, error: Error) =>
  count < 2 && error instanceof ApiError && (error.retryAfter ?? Infinity) <= 65
const wait = (_: number, error: Error) => ((error as ApiError).retryAfter ?? 1) * 1000

export default function App() {
  const [draft, setDraft] = useState<Draft>(() => makeDraft(DEFAULT_TRIP))
  const [trip, setTrip] = useState<Trip | null>(null)
  const [asked, setAsked] = useState(0) // so asking again always gets the latest forecast
  const [editing, setEditing] = useState(true)
  const [routeId, setRouteId] = useState<string | null>(null)
  const [checkpoint, setCheckpoint] = useState<number | null>(null)
  const [layer, setLayer] = useState<LayerName | null>('risk')
  const [hours] = useState(() => new HourStore())

  const planQuery = useQuery({
    queryKey: ['plan', trip, asked],
    queryFn: ({ signal }) => fetchPlan(trip!, signal),
    enabled: trip !== null,
    staleTime: FRESH,
    retry: canWait,
    retryDelay: wait,
  })
  const plan = planQuery.data
  // Routes come first. The heatmap follows, and reuses the server's cached routes.
  const heatQuery = useQuery({
    queryKey: ['heatmap', trip, asked],
    queryFn: ({ signal }) => fetchHeatmap(trip!, signal),
    enabled: plan !== undefined,
    staleTime: FRESH,
    retry: canWait,
    retryDelay: wait,
  })

  const selected =
    plan?.routes.find((route) => route.id === routeId) ??
    plan?.routes.find((route) => route.id === plan.recommendation.route_id)
  const waiting = planQuery.isFetching && !plan
  const fieldErrors = planQuery.error instanceof ApiError ? planQuery.error.fields : NO_ERRORS
  const showForm = editing || !trip || Object.keys(fieldErrors).length > 0

  // The form is gone after a submit, so bring the answer into view and hand it the focus.
  const panel = useRef<HTMLDivElement>(null)
  const summary = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!asked) return
    window.scrollTo(0, 0)
    panel.current?.scrollTo(0, 0)
    summary.current?.focus({ preventScroll: true })
  }, [asked])

  const start = (next: Trip) => {
    hours.reset()
    setTrip(next)
    setAsked((count) => count + 1)
    setRouteId(null)
    setCheckpoint(null)
    setEditing(false)
  }
  const run = (choice: Draft, exact?: Pick<Trip, 'depart' | 'stormFrom'>) => {
    setDraft(choice)
    const { origin, destination } = choice
    if (origin && destination) {
      start({ ...choice, origin, destination, loadLb: Number(choice.loadLb), ...exact })
    }
  }
  const submit = (next: Trip) => {
    // The form shows the departure without its offset, so an unchanged one keeps the exact moment.
    const same =
      trip &&
      next.depart === draft.depart &&
      next.origin === draft.origin &&
      next.destination === draft.destination
    run(
      { ...next, loadLb: String(next.loadLb) },
      same ? { depart: trip.depart, stormFrom: next.simulate ? trip.stormFrom : undefined } : undefined,
    )
  }
  const selectRoute = (id: string) => {
    setRouteId(id)
    setCheckpoint(null)
  }

  const heatStatus = !plan
    ? null
    : heatQuery.data
      ? null
      : heatQuery.failureCount && heatQuery.isFetching
        ? BUSY
        : heatQuery.isFetching
          ? 'Loading 48 hours of weather'
          : (heatQuery.error?.message ?? null)

  return (
    <Box
      sx={{
        display: { xs: 'flex', md: 'grid' },
        flexDirection: 'column',
        gridTemplateColumns: '420px minmax(0, 1fr)',
        height: { md: '100dvh' },
        bgcolor: 'background.default',
      }}
    >
      <Box
        component="main"
        ref={panel}
        sx={{
          order: { xs: plan || waiting ? 2 : 1, md: 1 },
          display: 'flex',
          flexDirection: 'column',
          minHeight: 0,
          overflowY: { md: 'auto' },
          bgcolor: 'background.paper',
          borderRight: { md: 1 },
          borderColor: { md: 'divider' },
        }}
      >
        <Box component="header" sx={{ px: 2.5, py: 2, bgcolor: 'primary.dark', color: '#ffffff' }}>
          <Typography variant="h1">Haulcast</Typography>
          <Typography variant="body2" sx={{ color: '#c9dde2' }}>
            Truck routes, compared by the weather you'll meet.
          </Typography>
        </Box>

        <Box sx={{ display: 'grid', gap: 3, p: 2.5, minWidth: 0 }}>
          {showForm && (
            <TripForm
              key={JSON.stringify(draft)}
              initial={draft}
              busy={waiting}
              errors={fieldErrors}
              onSubmit={submit}
            />
          )}
          {trip && (plan || !showForm) && (
            <Box
              ref={summary}
              tabIndex={-1}
              sx={{ display: 'flex', alignItems: 'start', gap: 2, outline: 'none' }}
            >
              <Box sx={{ flex: 1, minWidth: 0 }}>
                {showForm && (
                  <Typography variant="body2" color="text.secondary">
                    The results below are for
                  </Typography>
                )}
                <Typography variant="h2" component="p">
                  {trip.origin.label} to {trip.destination.label}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {dateTime(
                    trip.depart.length > 16
                      ? trip.depart
                      : fromLocalInput(trip.depart, trip.origin.timezone),
                    trip.origin.timezone,
                  )}
                  , {wholeNumber(trip.loadLb)} lb load, checked every {trip.intervalMi} mi
                </Typography>
              </Box>
              {!showForm && (
                <Button variant="outlined" onClick={() => setEditing(true)}>
                  Edit
                </Button>
              )}
            </Box>
          )}

          {!trip && (
            <Box component="section" aria-labelledby="examples">
              <Typography id="examples" variant="h2" sx={{ mb: 1 }}>
                Or try an example
              </Typography>
              <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 1, overflow: 'hidden' }}>
                {PRESETS.map((preset, i) => (
                  <ButtonBase
                    key={preset.name}
                    onClick={() => run(makeDraft(preset.trip))}
                    sx={{
                      display: 'block',
                      width: '100%',
                      textAlign: 'left',
                      px: 1.5,
                      py: 1.25,
                      borderTop: i ? 1 : 0,
                      borderColor: 'divider',
                      '&:hover, &:focus-visible': { bgcolor: '#f0f6f7' },
                    }}
                  >
                    <Typography component="span" sx={{ display: 'block', fontWeight: 600 }}>
                      {preset.name}
                    </Typography>
                    <Typography component="span" variant="body2" color="text.secondary">
                      {preset.detail}
                    </Typography>
                  </ButtonBase>
                ))}
              </Box>
            </Box>
          )}

          {planQuery.error && !planQuery.isFetching && !Object.keys(fieldErrors).length && (
            <Alert
              severity="error"
              action={
                <Button color="inherit" onClick={() => planQuery.refetch()}>
                  Try again
                </Button>
              }
            >
              {planQuery.error.message}
            </Alert>
          )}

          {waiting && (
            <Box sx={{ display: 'grid', gap: 1.5 }} role="status">
              <Typography variant="body2">
                {planQuery.failureCount
                  ? BUSY
                  : 'Finding three routes and the weather at each checkpoint. This takes a few seconds.'}
              </Typography>
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} variant="rounded" height={138} />
              ))}
            </Box>
          )}

          {plan && selected && (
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

              <Box component="section" aria-label="Routes" sx={{ display: 'grid', gap: 1.5 }}>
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
                      onSelect={() => selectRoute(route.id)}
                    />
                  ))}
                <Typography variant="body2" color="text.secondary">
                  {trip!.rest
                    ? 'Times include 30 minutes off after 8 hours of driving and 10 hours off after 11.'
                    : 'Times are driving time only. They leave out rest breaks.'}
                </Typography>
                {plan.notices.map((notice) => (
                  <Alert key={notice} severity="info">
                    {notice}
                  </Alert>
                ))}
              </Box>

              {plan.departures.length > 1 && (
                <Box component="section" aria-labelledby="later">
                  <Typography id="later" variant="h2">
                    Leave later?
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                    The best route for each departure, and the worst weather on it.
                  </Typography>
                  <Departures
                    departures={plan.departures}
                    timezone={plan.origin_timezone}
                    onPick={(departure) =>
                      run(
                        {
                          ...draft,
                          depart: localInput(Date.parse(departure.depart), plan.origin_timezone),
                        },
                        {
                          depart: departure.depart,
                          // Leaving later should dodge the storm, not bring it along.
                          stormFrom: plan.simulated
                            ? (trip!.stormFrom ?? plan.departures[0].depart)
                            : undefined,
                        },
                      )
                    }
                  />
                </Box>
              )}

              <Box component="section" aria-labelledby="checkpoints" sx={{ minWidth: 0 }}>
                <Typography id="checkpoints" variant="h2" sx={{ mb: 1 }}>
                  Checkpoints on route {selected.id}
                </Typography>
                <CheckpointTable
                  route={selected}
                  checkpoint={checkpoint}
                  onSelect={setCheckpoint}
                />
              </Box>

              <Typography variant="caption" color="text.secondary">
                Routes from {plan.routing_provider}, for a gross weight of{' '}
                {wholeNumber(plan.gross_lb)} lb (your load plus a 35,000 lb truck).{' '}
                {!plan.simulated && 'Weather from Open-Meteo.com, CC BY 4.0.'}
              </Typography>
            </>
          )}
        </Box>
      </Box>

      <Box
        sx={{
          order: { xs: plan || waiting ? 1 : 2, md: 2 },
          display: 'flex',
          flexDirection: 'column',
          minWidth: 0,
          minHeight: 0,
        }}
      >
        <Box sx={{ position: 'relative', flex: { md: 1 }, height: { xs: '56dvh', md: 'auto' } }}>
          <Suspense fallback={null}>
            <RouteMap
              plan={plan}
              heatmap={heatQuery.data}
              layer={layer}
              hours={hours}
              selected={selected}
              checkpoint={checkpoint}
              onSelectRoute={selectRoute}
              onSelectCheckpoint={setCheckpoint}
            />
          </Suspense>
          {plan && (
            <HeatControls
              layer={layer}
              scales={heatQuery.data?.scales}
              status={heatStatus}
              loading={heatQuery.isFetching}
              onRetry={
                heatQuery.error && !heatQuery.isFetching ? () => heatQuery.refetch() : undefined
              }
              onChange={setLayer}
            />
          )}
        </Box>
        {plan && selected && (
          <Box
            sx={{
              px: { xs: 2, md: 3 },
              pt: 1.5,
              bgcolor: 'background.paper',
              borderTop: 1,
              borderColor: 'divider',
            }}
          >
            <Timeline hours={hours} route={selected} timezone={plan.origin_timezone} />
          </Box>
        )}
      </Box>
    </Box>
  )
}
