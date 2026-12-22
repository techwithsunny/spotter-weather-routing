import Add from '@mui/icons-material/Add'
import Check from '@mui/icons-material/Check'
import Link from '@mui/icons-material/Link'
import Alert from '@mui/material/Alert'
import AlertTitle from '@mui/material/AlertTitle'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import ButtonBase from '@mui/material/ButtonBase'
import Skeleton from '@mui/material/Skeleton'
import Tab from '@mui/material/Tab'
import Tabs from '@mui/material/Tabs'
import Typography from '@mui/material/Typography'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, fetchHeatmap, fetchPlan, type LayerName, type RouteOption, type Trip } from './api'
import { CheckpointTable } from './components/CheckpointTable'
import { Departures } from './components/Departures'
import { HeatControls } from './components/HeatControls'
import { RouteCard } from './components/RouteCard'
import { Timeline } from './components/Timeline'
import { type Draft, TripForm } from './components/TripForm'
import { dateTime, fromLocalInput, localInput, wholeNumber } from './format'
import { HourStore, LAST_HOUR } from './hourStore'
import { DEFAULT_TRIP, makeDraft, PRESETS } from './presets'
import { tripFromQuery, tripToQuery } from './tripUrl'

// The map library is most of the download, so the form doesn't wait for it.
const RouteMap = lazy(() => import('./map/RouteMap').then((m) => ({ default: m.RouteMap })))

type View = 'routes' | 'later' | 'checkpoints'

const TITLE = document.title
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

const FRESH = 10 * 60_000
const NO_ERRORS: Record<string, string> = {}
const BUSY = 'Busy right now. Trying again in a moment.'
/** Only a rate limit that ends within a minute or so is worth waiting for. */
const canWait = (count: number, error: Error) =>
  count < 2 && error instanceof ApiError && (error.retryAfter ?? Infinity) <= 65
const wait = (_: number, error: Error) => ((error as ApiError).retryAfter ?? 1) * 1000

/** Hours from the start to a checkpoint. */
const hoursTo = ({ checkpoints }: RouteOption, index: number) =>
  (Date.parse(checkpoints[index].eta) - Date.parse(checkpoints[0].eta)) / 3_600_000

/** The form's version of a trip, in the origin's local time without the offset. */
const toDraft = (trip: Trip, timezone: string): Draft => ({
  ...trip,
  origin: timezone === trip.origin.timezone ? trip.origin : { ...trip.origin, timezone },
  loadLb: String(trip.loadLb),
  depart:
    trip.depart.length > 16 ? localInput(Date.parse(trip.depart), timezone) : trip.depart,
})

export default function App() {
  const [trip, setTrip] = useState(() => tripFromQuery(location.search))
  const [asked, setAsked] = useState(0)
  const [editing, setEditing] = useState(!trip)
  const [view, setView] = useState<View>('routes')
  const [pointed, setPointed] = useState<string | null>(null)
  const [copied, setCopied] = useState('')
  const [routeId, setRouteId] = useState<string | null>(null)
  const [checkpoint, setCheckpoint] = useState<number | null>(null)
  const [layer, setLayer] = useState<LayerName | null>('risk')
  const [hours] = useState(() => new HourStore())

  const client = useQueryClient()
  const link = trip ? tripToQuery(trip) : ''
  const planQuery = useQuery({
    queryKey: ['plan', link],
    queryFn: ({ signal }) => fetchPlan(trip!, signal),
    enabled: trip !== null,
    staleTime: FRESH,
    retry: canWait,
    retryDelay: wait,
  })
  const plan = planQuery.data
  // The server works out the zone from the place, so its answer beats the one in a link.
  const zone = plan?.origin_timezone ?? trip?.origin.timezone ?? 'UTC'
  const draft = useMemo(
    () => (trip ? toDraft(trip, zone) : makeDraft(DEFAULT_TRIP)),
    [trip, zone],
  )
  // Routes come first. The heatmap follows, and reuses the server's cached routes.
  const heatQuery = useQuery({
    queryKey: ['heatmap', link],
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
  const longerThanMap =
    selected !== undefined && hoursTo(selected, selected.checkpoints.length - 1) > LAST_HOUR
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

  /** Shows a trip, or the empty form for null. */
  const open = (next: Trip | null) => {
    hours.reset()
    setTrip(next)
    setAsked((count) => count + 1)
    setRouteId(null)
    setCheckpoint(null)
    setPointed(null)
    setCopied('')
    setView('routes')
    setEditing(!next)
  }
  const go = (next: Trip | null) => {
    const query = next ? tripToQuery(next) : ''
    if (query !== location.search) history.pushState(null, '', location.pathname + query)
    // Asking again gets the latest forecast. Back and Forward keep the answer they had.
    client.removeQueries({ queryKey: ['plan', query] })
    client.removeQueries({ queryKey: ['heatmap', query] })
    open(next)
  }
  // Back and Forward move between trips.
  const reopen = useRef(open)
  useEffect(() => {
    reopen.current = open
  })
  useEffect(() => {
    const onPop = () => reopen.current(tripFromQuery(location.search))
    addEventListener('popstate', onPop)
    return () => removeEventListener('popstate', onPop)
  }, [])
  useEffect(() => {
    document.title = trip ? `${trip.origin.label} to ${trip.destination.label} | Haulcast` : TITLE
  }, [trip])

  const tryExample = (choice: Draft) =>
    go({
      ...choice,
      origin: choice.origin!,
      destination: choice.destination!,
      loadLb: Number(choice.loadLb),
    })
  const submit = (next: Trip) => {
    // The form shows the departure without its offset, so an unchanged one keeps the exact moment.
    const same =
      trip &&
      next.depart === draft.depart &&
      next.origin === draft.origin &&
      next.destination === draft.destination
    go({
      ...next,
      depart: same ? trip.depart : next.depart,
      stormFrom: same && next.simulate && !fieldErrors.storm_from ? trip.stormFrom : undefined,
    })
  }
  const selectRoute = (id: string) => {
    setRouteId(id)
    setCheckpoint(null)
  }
  /** Opens a checkpoint and moves the clock to when the truck gets there. */
  const selectCheckpoint = (index: number | null) => {
    setCheckpoint(index)
    if (index === null || !selected) return
    setView('checkpoints')
    hours.pause()
    hours.set(hoursTo(selected, index)) // stops at the map's last hour
  }
  const copyLink = async () => {
    const url = location.origin + location.pathname + link
    try {
      await navigator.clipboard.writeText(url) // missing on a page without HTTPS
      setCopied(link)
    } catch {
      prompt('Copy this link', url)
    }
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
        gridTemplateRows: 'auto minmax(0, 1fr)',
        height: { md: '100dvh' },
        bgcolor: 'background.default',
      }}
    >
      <Box component="header" sx={{ px: 2.5, py: 2, bgcolor: 'primary.dark', color: '#ffffff' }}>
        <Typography variant="h1">
          <Box
            component="a"
            href="/"
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey) return
              event.preventDefault()
              if (trip) go(null)
            }}
            sx={{
              color: 'inherit',
              textDecoration: 'none',
              '&:focus-visible': { outline: '3px solid #ffffff', outlineOffset: 3 },
            }}
          >
            Haulcast
          </Box>
        </Typography>
        <Typography variant="body2" sx={{ color: '#c9dde2' }}>
          Truck routes, compared by the weather you'll meet.
        </Typography>
      </Box>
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
          {showForm && (
            <Box component="section" aria-labelledby="examples">
              <Typography id="examples" variant="h2" sx={{ mb: 1 }}>
                Or try an example
              </Typography>
              <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 1, overflow: 'hidden' }}>
                {PRESETS.map((preset, i) => (
                  <ButtonBase
                    key={preset.name}
                    onClick={() => tryExample(makeDraft(preset.trip))}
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
                    trip.depart.length > 16 ? trip.depart : fromLocalInput(trip.depart, zone),
                    zone,
                  )}
                  , {wholeNumber(trip.loadLb)} lb load, checked every {trip.intervalMi} mi
                </Typography>
                <Box sx={{ display: 'flex', gap: 1, mt: 0.5, ml: -0.75 }}>
                  <Button size="small" startIcon={copied === link ? <Check /> : <Link />} onClick={copyLink}>
                    <span aria-live="polite">{copied === link ? 'Link copied' : 'Copy link'}</span>
                  </Button>
                  <Button size="small" startIcon={<Add />} onClick={() => go(null)}>
                    New trip
                  </Button>
                </Box>
              </Box>
              {!showForm && (
                <Button variant="outlined" onClick={() => setEditing(true)}>
                  Edit
                </Button>
              )}
            </Box>
          )}

          {fieldErrors.storm_from && (
            <Alert severity="error">
              The simulated storm in this link doesn't fit its departure. Compare routes again to
              start a new one.
            </Alert>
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

              <Tabs
                value={view}
                onChange={(_, next: View) => setView(next)}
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
                        onSelect={() => selectRoute(route.id)}
                        onPoint={(pointing) => setPointed(pointing ? route.id : null)}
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
              )}

              {view === 'later' && (
                <Box {...panelProps('later')}>
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                    {plan.departures.length > 1
                      ? 'The best route for each departure over the next day. Pick one to plan it.'
                      : "The forecast doesn't reach far enough to compare later departures."}
                  </Typography>
                  <Departures
                    departures={plan.departures}
                    timezone={plan.origin_timezone}
                    onPick={(departure) =>
                      go({
                        ...trip!,
                        depart: departure.depart,
                        // Leaving later should dodge the storm, not bring it along.
                        stormFrom: plan.simulated
                          ? (trip!.stormFrom ?? plan.departures[0].depart)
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
                    onSelect={selectCheckpoint}
                  />
                </Box>
              )}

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
          gridColumn: 2,
          gridRow: '1 / 3',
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
              pointed={pointed}
              checkpoint={checkpoint}
              onSelectRoute={selectRoute}
              onSelectCheckpoint={selectCheckpoint}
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
