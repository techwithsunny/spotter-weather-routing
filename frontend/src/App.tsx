import Add from '@mui/icons-material/Add'
import Check from '@mui/icons-material/Check'
import Close from '@mui/icons-material/Close'
import Link from '@mui/icons-material/Link'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import IconButton from '@mui/material/IconButton'
import Skeleton from '@mui/material/Skeleton'
import Typography from '@mui/material/Typography'
import useMediaQuery from '@mui/material/useMediaQuery'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import {
  ApiError,
  BUSY,
  canWait,
  fetchHeatmap,
  fetchPlan,
  type LayerName,
  type RouteOption,
  retryDelay,
  type Trip,
} from './api'
import { Examples } from './components/Examples'
import { HeatControls } from './components/HeatControls'
import { ResultsMore, ResultsPanel, ResultsPeek, type View, ViewTabs } from './components/Results'
import { Sheet } from './components/Sheet'
import { Timeline } from './components/Timeline'
import { TripBar } from './components/TripBar'
import { type Draft, TripForm } from './components/TripForm'
import { SimulatedTag, Verdict } from './components/Verdict'
import { dateTime, fromLocalInput, localInput, wholeNumber } from './format'
import { HourStore } from './hourStore'
import { hoursTo } from './map/geometry'
import { DEFAULT_TRIP, makeDraft } from './presets'
import type { Detent, Heights } from './sheetMotion'
import { pageUrl, tripFromQuery, tripToQuery } from './tripUrl'

// The map library is most of the download, so the form doesn't wait for it.
const RouteMap = lazy(() => import('./map/RouteMap').then((m) => ({ default: m.RouteMap })))

const TITLE = document.title
const FRESH = 10 * 60_000
const NO_ERRORS: Record<string, string> = {}

/** Room for a panel beside the map: a computer, a tablet, or a phone held sideways. */
const WIDE =
  '(min-width: 900px), (orientation: landscape) and (max-height: 520px) and (min-width: 560px)'
const SHORT = '(max-height: 520px)'
/** The phone's trip bar and color key, which the open panel and the routes stay clear of. */
const TRIP_BAR = 62
const TOP_BARS = 134
const GAP = 16

const card = {
  borderRadius: 2,
  bgcolor: 'background.paper',
  boxShadow: '0 4px 24px rgb(5 63 76 / 0.2)',
} as const

/** The form's version of a trip, in the origin's local time without the offset. */
const toDraft = (trip: Trip, timezone: string): Draft => ({
  ...trip,
  origin: timezone === trip.origin.timezone ? trip.origin : { ...trip.origin, timezone },
  loadLb: String(trip.loadLb),
  depart: trip.depart.length > 16 ? localInput(Date.parse(trip.depart), timezone) : trip.depart,
})

export default function App() {
  const [trip, setTrip] = useState(() => tripFromQuery(location.search))
  const [asked, setAsked] = useState(0)
  const [editing, setEditing] = useState(!trip)
  const [view, setView] = useState<View>('routes')
  const [pointed, setPointed] = useState<string | null>(null)
  const [copied, setCopied] = useState('')
  const [routeId, setRouteId] = useState<string | null>(null)
  const [stop, setStop] = useState<{ route: RouteOption; index: number } | null>(null)
  const [layer, setLayer] = useState<LayerName | null>('risk')
  const [hours] = useState(() => new HourStore())
  const [typed, setTyped] = useState<Draft | null>(null) // kept here, so turning a phone keeps it
  const wide = useMediaQuery(WIDE, { noSsr: true })
  const short = useMediaQuery(SHORT, { noSsr: true })
  const [detent, setDetent] = useState<Detent>('mid')
  const [heights, setHeights] = useState<Heights>({ low: 0, mid: 0, full: 0 })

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
  const draft = useMemo(() => (trip ? toDraft(trip, zone) : makeDraft(DEFAULT_TRIP)), [trip, zone])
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
  // A stop belongs to one answer. A fresh forecast can change the route it was picked on.
  const checkpoint = stop && stop.route === selected ? stop.index : null
  const waiting = planQuery.isFetching && !plan
  const fieldErrors = planQuery.error instanceof ApiError ? planQuery.error.fields : NO_ERRORS
  const showForm = editing || !trip || Object.keys(fieldErrors).length > 0

  // The form is gone after a submit, so hand the focus to the answer.
  const answer = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (asked) answer.current?.focus({ preventScroll: true })
  }, [asked])

  /** Shows a trip, or the empty form for null. */
  const open = (next: Trip | null) => {
    hours.reset()
    setTrip(next)
    setAsked((count) => count + 1)
    setRouteId(null)
    setStop(null)
    setPointed(null)
    setCopied('')
    setView('routes')
    setTyped(null)
    setDetent('mid')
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
    setStop(null)
  }
  /** Opens a checkpoint and moves the clock to when the truck gets there. */
  const selectCheckpoint = (index: number | null) => {
    if (index === null || !selected) return setStop(null)
    setStop({ route: selected, index })
    setView('checkpoints')
    if (detent === 'low') setDetent('mid')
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

  const edit = () => {
    setEditing(true)
    setDetent('mid')
  }
  const { origin, destination } = typed ?? draft
  const start = trip
    ? trip.depart.length > 16
      ? Date.parse(trip.depart)
      : fromLocalInput(trip.depart, zone)
    : 0

  const form = showForm && (
    <Box sx={{ display: 'grid', gap: 2, p: 2 }}>
      <TripForm
        key={JSON.stringify(draft)}
        initial={typed ?? draft}
        busy={waiting}
        errors={fieldErrors}
        onChange={setTyped}
        onSubmit={submit}
      />
      <Examples strip={!wide} onPick={tryExample} />
    </Box>
  )
  const trouble = (fieldErrors.storm_from || (planQuery.error && !planQuery.isFetching)) && (
    <Box sx={{ p: 2, pb: 0 }}>
      {fieldErrors.storm_from ? (
        <Alert severity="error">
          The simulated storm in this link doesn't fit its departure. Compare routes again to start
          a new one.
        </Alert>
      ) : (
        !Object.keys(fieldErrors).length && (
          <Alert
            severity="error"
            action={
              <Button color="inherit" onClick={() => planQuery.refetch()}>
                Try again
              </Button>
            }
          >
            {planQuery.error!.message}
          </Alert>
        )
      )}
    </Box>
  )
  const progress = waiting && !showForm && (
    <Box role="status" sx={{ display: 'grid', gap: 1.5, p: 2 }}>
      <Typography variant="body2">
        {planQuery.failureCount
          ? BUSY
          : 'Finding three routes and the weather at each checkpoint. Long trips can take half a minute.'}
      </Typography>
      <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: wide ? '1fr' : 'repeat(3, 1fr)' }}>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} variant="rounded" height={104} />
        ))}
      </Box>
    </Box>
  )

  const showing = plan && selected && !showForm ? { plan, selected } : null
  const results = showing && {
    ...showing,
    trip: trip!,
    checkpoint,
    view,
    layer,
    hours,
    onSelectRoute: selectRoute,
    onSelectCheckpoint: selectCheckpoint,
    onPoint: setPointed,
    onOpen: go,
  }

  const brand = (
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
  )
  const pitch = (
    <Typography variant="body2" sx={{ color: '#c9dde2' }}>
      Truck routes, compared by the weather you'll meet.
    </Typography>
  )
  const closeForm = plan && editing && (
    <IconButton
      aria-label="Back to the results"
      color="inherit"
      onClick={() => {
        setEditing(false)
        setTyped(null)
      }}
    >
      <Close />
    </IconButton>
  )

  // The open panel hides the map and its controls, so the keyboard skips them too.
  const covered = !wide && heights.full > 0 && heights[detent] >= heights.full - 1
  const panelWidth = short ? 330 : 408
  const inset = wide
    ? {
        top: short ? 80 : 88,
        right: GAP,
        bottom: plan ? (short ? 76 : 112) : GAP,
        left: panelWidth + GAP,
      }
    : {
        top: plan ? TOP_BARS : trip ? TRIP_BAR : 0,
        right: 0,
        bottom: heights[detent === 'low' ? 'low' : 'mid'],
        left: 0,
      }

  const tripBar = trip && (
    <TripBar
      trip={trip}
      start={start}
      zone={zone}
      copied={copied === link}
      onNew={() => go(null)}
      onEdit={edit}
      onCopy={copyLink}
    />
  )
  const controls = plan && (
    <HeatControls
      layer={layer}
      scales={heatQuery.data?.scales}
      status={heatStatus}
      loading={heatQuery.isFetching}
      onRetry={heatQuery.error && !heatQuery.isFetching ? () => heatQuery.refetch() : undefined}
      onChange={setLayer}
    />
  )
  const timeline = plan && selected && (
    <Timeline
      hours={hours}
      route={selected}
      timezone={plan.origin_timezone}
      slim={!wide || short}
      onMove={() => setStop(null)}
    />
  )

  return (
    <Box
      sx={{
        position: 'fixed',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        bgcolor: 'background.default',
      }}
    >
      {/* The map keeps its place in here whatever the layout, so turning a phone doesn't reload it. */}
      <Box sx={{ position: 'relative', flex: 1, minHeight: 0, overflow: 'hidden' }}>
        {wide ? (
          <Box
            sx={{
              ...card,
              position: 'absolute',
              zIndex: 5,
              top: short ? 8 : GAP,
              maxHeight: `calc(100% - ${short ? 16 : 2 * GAP}px)`,
              left: `max(${short ? 8 : GAP}px, env(safe-area-inset-left))`,
              width: panelWidth - GAP,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            }}
          >
            {short && trip && !showForm ? (
              <Box component="header" sx={{ borderBottom: 1, borderColor: 'divider' }}>
                {tripBar}
              </Box>
            ) : (
              <Box
                component="header"
                sx={{
                  display: 'flex',
                  flexShrink: 0,
                  alignItems: 'center',
                  gap: 0.5,
                  px: 2,
                  py: 1.25,
                  minHeight: short ? 48 : 60,
                  bgcolor: 'primary.dark',
                  color: '#ffffff',
                }}
              >
                <Box sx={{ flex: 1 }}>
                  {brand}
                  {!trip && !short && pitch}
                </Box>
                {trip && !showForm && (
                  <>
                    <Button
                      color="inherit"
                      size="small"
                      startIcon={copied === link ? <Check /> : <Link />}
                      onClick={copyLink}
                    >
                      <span aria-live="polite">{copied === link ? 'Copied' : 'Copy link'}</span>
                    </Button>
                    <Button
                      color="inherit"
                      size="small"
                      startIcon={<Add />}
                      onClick={() => go(null)}
                    >
                      New trip
                    </Button>
                  </>
                )}
                {closeForm}
              </Box>
            )}
            <Box
              component="main"
              key={showForm ? 'form' : link}
              sx={{ minHeight: 0, overflow: 'hidden auto', overscrollBehavior: 'contain' }}
            >
              {trouble}
              {form}
              {short && showing && (
                <Box ref={answer} tabIndex={-1} sx={{ outline: 'none' }}>
                  <Verdict plan={showing.plan} route={showing.selected} brief />
                </Box>
              )}
              {!short && trip && !showForm && (
                <Box ref={answer} tabIndex={-1} sx={{ p: 2, pb: 1, outline: 'none' }}>
                  <Box sx={{ display: 'flex', alignItems: 'start', gap: 1 }}>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography variant="h2">
                        {trip.origin.label} to {trip.destination.label}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        {dateTime(start, zone)}, {wholeNumber(trip.loadLb)} lb
                      </Typography>
                    </Box>
                    <Button size="small" variant="outlined" onClick={edit}>
                      Edit
                    </Button>
                  </Box>
                  {showing && (
                    <Box sx={{ mt: 1.5 }}>
                      <Verdict plan={showing.plan} route={showing.selected} />
                    </Box>
                  )}
                </Box>
              )}
              {progress}
              {results && (
                <>
                  <Box sx={{ position: 'sticky', top: 0, zIndex: 3, bgcolor: 'background.paper' }}>
                    <ViewTabs view={view} onPick={setView} />
                  </Box>
                  {short ? (
                    <>
                      <ResultsPeek {...results} />
                      <ResultsMore
                        {...results}
                        onSelectCheckpoint={(index) => {
                          selectCheckpoint(index)
                          document.getElementById('panel-checkpoints')?.scrollIntoView() // its readings
                        }}
                      />
                    </>
                  ) : (
                    <ResultsPanel {...results} />
                  )}
                </>
              )}
            </Box>
          </Box>
        ) : (
          trip && (
            <Box
              component="header"
              sx={{ position: 'absolute', zIndex: 4, top: 6, left: 8, right: 8 }}
            >
              <Box sx={{ ...card, borderRadius: 25 }}>{tripBar}</Box>
            </Box>
          )
        )}

        {controls && (
          <Box
            inert={covered}
            sx={{
              position: 'absolute',
              zIndex: 3,
              ...(wide
                ? {
                    top: short ? 8 : GAP,
                    left: `calc(${panelWidth + GAP}px + env(safe-area-inset-left))`,
                    width: `min(360px, calc(100% - ${panelWidth + 80}px))`,
                  }
                : { top: TRIP_BAR, left: 8, right: 8, maxWidth: 440, mx: 'auto' }),
            }}
          >
            {controls}
            {plan.simulated && (wide || showForm) && (
              <Box sx={{ mt: 1, width: 'max-content' }}>
                <SimulatedTag />
              </Box>
            )}
          </Box>
        )}

        <Suspense fallback={null}>
          <RouteMap
            covered={covered}
            plan={plan}
            origin={origin}
            destination={destination}
            waiting={waiting}
            inset={inset}
            popups={wide && !short}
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

        {wide && timeline && (
          <Box
            sx={{
              ...card,
              position: 'absolute',
              zIndex: 3,
              right: GAP,
              bottom: short ? 8 : GAP + 12,
              left: `calc(${panelWidth + GAP}px + env(safe-area-inset-left))`,
              px: 2,
              pt: short ? 0.75 : 1.25,
              pb: short ? 0.5 : 1.25,
            }}
          >
            {timeline}
          </Box>
        )}

        {!wide && (
          <Sheet
            detent={detent}
            top={trip ? TRIP_BAR : 24}
            onDetent={setDetent}
            onHeights={setHeights}
            lead={
              <Box ref={answer} tabIndex={-1} sx={{ outline: 'none' }}>
                {showing ? (
                  <Verdict plan={showing.plan} route={showing.selected} brief />
                ) : (
                  <Box
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      px: 2,
                      pt: 2.5,
                      pb: 1.25,
                      bgcolor: 'primary.dark',
                      color: '#ffffff',
                    }}
                  >
                    <Box sx={{ flex: 1 }}>
                      {trip ? (
                        <Typography component="h1" sx={{ fontSize: '1.1875rem', fontWeight: 600 }}>
                          {showForm ? 'Edit trip' : waiting ? 'Comparing routes' : 'No answer yet'}
                        </Typography>
                      ) : (
                        <>
                          {brand}
                          {pitch}
                        </>
                      )}
                    </Box>
                    {closeForm}
                  </Box>
                )}
              </Box>
            }
            peek={
              <Box component="main" sx={{ pb: plan ? 0 : 'env(safe-area-inset-bottom)' }}>
                {trouble}
                {form}
                {progress}
                {results && <ResultsPeek {...results} />}
              </Box>
            }
          >
            {results && (
              <ResultsMore
                {...results}
                onSelectCheckpoint={(index) => {
                  selectCheckpoint(index)
                  setDetent('mid') // the table covers the map it points at
                  answer.current?.focus({ preventScroll: true }) // the row is out of sight now
                }}
              />
            )}
          </Sheet>
        )}
      </Box>

      {!wide && results && (
        <Box
          sx={{
            zIndex: 6,
            bgcolor: 'background.paper',
            borderTop: 1,
            borderColor: 'divider',
            pb: 'env(safe-area-inset-bottom)',
          }}
        >
          <Box sx={{ px: 2, pt: 0.25, borderBottom: 1, borderColor: 'divider' }}>{timeline}</Box>
          <ViewTabs
            bar
            view={view}
            onPick={(next) => {
              setDetent(next === view && detent !== 'low' ? 'low' : 'mid')
              setView(next)
            }}
          />
        </Box>
      )}
    </Box>
  )
}
