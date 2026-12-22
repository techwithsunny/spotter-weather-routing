import Add from '@mui/icons-material/Add'
import Check from '@mui/icons-material/Check'
import Link from '@mui/icons-material/Link'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Skeleton from '@mui/material/Skeleton'
import Typography from '@mui/material/Typography'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import {
  ApiError,
  BUSY,
  canWait,
  fetchHeatmap,
  fetchPlan,
  type LayerName,
  retryDelay,
  type Trip,
} from './api'
import { Examples } from './components/Examples'
import { HeatControls } from './components/HeatControls'
import { Results, type View } from './components/Results'
import { Timeline } from './components/Timeline'
import { type Draft, TripForm } from './components/TripForm'
import { dateTime, fromLocalInput, localInput, wholeNumber } from './format'
import { HourStore } from './hourStore'
import { hoursTo } from './map/geometry'
import { DEFAULT_TRIP, makeDraft } from './presets'
import { pageUrl, tripFromQuery, tripToQuery } from './tripUrl'

// The map library is most of the download, so the form doesn't wait for it.
const RouteMap = lazy(() => import('./map/RouteMap').then((m) => ({ default: m.RouteMap })))

const TITLE = document.title
const FRESH = 10 * 60_000
const NO_ERRORS: Record<string, string> = {}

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
    retryDelay,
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
    retryDelay,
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
    if (query !== location.search) history.pushState(null, '', pageUrl(query))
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
    const url = pageUrl(link)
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
          {showForm && <Examples onPick={tryExample} />}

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
                  : 'Finding three routes and the weather at each checkpoint. Long trips can take half a minute.'}
              </Typography>
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} variant="rounded" height={138} />
              ))}
            </Box>
          )}

          {plan && selected && (
            <Results
              trip={trip!}
              plan={plan}
              selected={selected}
              checkpoint={checkpoint}
              view={view}
              onView={setView}
              onSelectRoute={selectRoute}
              onSelectCheckpoint={selectCheckpoint}
              onPoint={setPointed}
              onOpen={go}
            />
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
