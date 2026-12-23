import ZoomOutMap from '@mui/icons-material/ZoomOutMap'
import Box from '@mui/material/Box'
import Fab from '@mui/material/Fab'
import Typography from '@mui/material/Typography'
import {
  type CanvasSource,
  LngLatBounds,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  Popup,
  setWorkerUrl,
} from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { type CSSProperties, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Heatmap, LayerName, Place, Plan, RouteOption } from '../api'
import { CheckpointDetail } from '../components/CheckpointDetail'
import { type HourStore, LAST_HOUR } from '../hourStore'
import { hoursTo, labelPosition, mileAtHour, positionAtMile } from './geometry'
import { HeatRenderer } from './heatRenderer'
import {
  addHeat,
  addTripLayers,
  removeHeat,
  setTripData,
  showPointed,
  showSelected,
} from './layers'
import './map.css'

setWorkerUrl(workerUrl) // Vite moves the file, so MapLibre can't find it on its own

const STYLE = 'https://tiles.openfreemap.org/styles/positron'
const TRUCK =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M20 8h-3V4H3a2 2 0 0 0-2 2v11h2a3 3 0 0 0 6 0h6a3 3 0 0 0 6 0h2v-5l-3-4ZM6 18.5a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm13.5-9 1.96 2.5H17V9.5h2.5ZM18 18.5a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Z"/></svg>'

/** How much of the map the panels and bars cover on each side, in pixels. */
export interface Inset {
  top: number
  right: number
  bottom: number
  left: number
}

interface Props {
  plan?: Plan
  /** Shown until there is a plan, so the map answers while the trip is still being typed. */
  origin?: Place | null
  destination?: Place | null
  waiting: boolean
  /** The panel is open over all of it, so nothing in here can be reached. */
  covered: boolean
  inset: Inset
  /** Opens a chosen checkpoint in a popup. A phone shows it in the panel. */
  popups: boolean
  heatmap?: Heatmap
  layer: LayerName | null
  hours: HourStore
  selected?: RouteOption
  pointed: string | null
  checkpoint: number | null
  onSelectRoute: (id: string) => void
  onSelectCheckpoint: (index: number | null) => void
}

export function RouteMap(props: Props) {
  const { plan, heatmap, layer, hours, selected, pointed, checkpoint } = props
  const { origin, destination, waiting, covered, popups } = props
  const { top, right, bottom, left } = props.inset
  const container = useRef<HTMLDivElement>(null)
  const [map, setMap] = useState<MapLibreMap | null>(null)
  const [canDraw] = useState(() => Boolean(document.createElement('canvas').getContext('webgl2')))
  const [offline, setOffline] = useState(false)
  /** The map stays where the user put it, until they ask for all of it again. */
  const [moved, setMoved] = useState(false)
  const [drawn, setDrawn] = useState(plan)
  if (plan !== drawn) {
    setDrawn(plan)
    setMoved(false)
  }
  const [popupBody] = useState(() => document.createElement('div'))
  const handlers = useRef(props)
  useEffect(() => {
    handlers.current = props
  })

  useEffect(() => {
    if (!canDraw) return
    const instance = new MapLibreMap({
      container: container.current!,
      style: STYLE,
      bounds: [-124, 25, -67, 49],
      fitBoundsOptions: { padding: 20 },
      attributionControl: {}, // folds itself away on a narrow screen
      dragRotate: false,
      pitchWithRotate: false,
    })
    instance.touchZoomRotate.disableRotation()
    instance.addControl(new NavigationControl({ showCompass: false }), 'top-right')
    instance.on('movestart', (event) => {
      if ('originalEvent' in event && event.originalEvent) setMoved(true)
    })
    instance.on('load', () => {
      addTripLayers(instance)
      setMap(instance)
      setOffline(false)
    })
    let retry = 0
    instance.on('error', () => {
      if (instance.getStyle()) return // one tile failed, and MapLibre copes with that
      setOffline(true)
      clearTimeout(retry)
      retry = window.setTimeout(() => instance.setStyle(STYLE), 5000)
    })

    instance.on('click', (event) => {
      const near = instance.getLayer('selected-checkpoints')
        ? instance.queryRenderedFeatures(
            [
              [event.point.x - 6, event.point.y - 6],
              [event.point.x + 6, event.point.y + 6],
            ],
            { layers: ['selected-checkpoints'] },
          )
        : []
      if (near.length) {
        // Zoomed out, checkpoints sit closer together than a fingertip. Take the nearest.
        const { id, checkpoints } = handlers.current.selected ?? { checkpoints: [] }
        const away = (index: number) => {
          const { lon, lat } = checkpoints[index]
          return instance.project([lon, lat]).dist(event.point)
        }
        // The map can still show the last route for a moment after another one is picked.
        const indexes = near
          .filter((point) => point.properties.route === id)
          .map((point) => point.properties.index as number)
          .filter((index) => index < checkpoints.length)
        if (!indexes.length) return
        return handlers.current.onSelectCheckpoint(
          indexes.reduce((best, index) => (away(index) < away(best) ? index : best)),
        )
      }
      const [line] = instance.getLayer('route-hit')
        ? instance.queryRenderedFeatures(event.point, { layers: ['route-hit'] })
        : []
      if (line) handlers.current.onSelectRoute(line.properties.route)
    })
    for (const id of ['selected-checkpoints', 'route-hit']) {
      instance.on('mouseenter', id, () => (instance.getCanvas().style.cursor = 'pointer'))
      instance.on('mouseleave', id, () => (instance.getCanvas().style.cursor = ''))
    }
    return () => {
      clearTimeout(retry)
      setMap(null)
      instance.remove()
    }
  }, [canDraw])

  // New plan: draw it. While one loads, the last trip comes off the map.
  useEffect(() => {
    if (!map) return
    setTripData(map, plan?.routes ?? [])
    if (!plan) return
    // On a narrow screen the credits have been read by now, and would cover a route. They fold into
    // their button, as they also do when the map is moved.
    const credits = map.getContainer().querySelector('.maplibregl-ctrl-attrib.maplibregl-compact')
    credits?.classList.remove('maplibregl-compact-show')
    credits?.removeAttribute('open')
  }, [map, plan])

  // Fit everything into the part of the map that nothing covers, and again when that part changes.
  useEffect(() => {
    if (!map || moved) return
    const points = plan
      ? plan.routes.flatMap((route) => route.geometry)
      : origin && destination // one place alone, while the other is being typed, moves nothing
        ? [origin, destination].map(({ lon, lat }): [number, number] => [lon, lat])
        : []
    if (!points.length) return
    const bounds = new LngLatBounds()
    for (const point of points) bounds.extend(point)
    const fit = (duration: number) => {
      const { clientWidth, clientHeight } = map.getContainer()
      // On a very short screen, let the panel cover a little rather than shrink the routes to a dot.
      const below = Math.max(Math.min(bottom, clientHeight - top - 110), 0)
      const room = clientHeight - top - below
      const around = Math.min(room / 4, plan ? 32 : 56)
      const aside = plan ? 32 : 76 // the names on the pins are wide
      if (around <= 0 || clientWidth - left - right - 2 * aside < 40) return // no room to fit it in
      map.fitBounds(bounds, {
        padding: {
          top: top + around,
          right: right + aside,
          bottom: below + around,
          left: left + aside,
        },
        maxZoom: 11,
        duration,
      })
    }
    // Turning a phone gets here before the map has noticed its new size.
    const { clientWidth, clientHeight } = map.getContainer()
    const canvas = map.getCanvas()
    if (canvas.clientWidth !== clientWidth || canvas.clientHeight !== clientHeight) map.resize()
    fit(matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 700)
    const onResize = () => fit(0)
    map.on('resize', onResize)
    return () => void map.off('resize', onResize)
  }, [map, plan, origin, destination, moved, top, right, bottom, left])

  // The two ends of the trip, until the routes between them are known.
  useEffect(() => {
    if (!map || plan) return
    const markers = [origin, destination].flatMap((place) => {
      if (!place) return []
      const element = document.createElement('div')
      element.className = waiting ? 'pin waiting' : 'pin'
      element.textContent = place.label.split(',')[0]
      return new Marker({ element, anchor: 'bottom' }).setLngLat([place.lon, place.lat]).addTo(map)
    })
    return () => markers.forEach((marker) => marker.remove())
  }, [map, plan, origin, destination, waiting])

  useEffect(() => {
    if (map && selected) showSelected(map, selected.id)
  }, [map, selected])

  useEffect(() => {
    if (map) showPointed(map, pointed)
  }, [map, pointed])

  // Route letters. Real buttons, so they work from the keyboard.
  const letters = useRef<HTMLButtonElement[]>([])
  useEffect(() => {
    if (!map || !plan) return
    const markers = plan.routes.map((route) => {
      const element = document.createElement('button')
      element.type = 'button'
      element.className = 'route-letter'
      element.textContent = route.id
      element.setAttribute('aria-label', `Show route ${route.id}`)
      element.addEventListener('click', (event) => {
        event.stopPropagation()
        handlers.current.onSelectRoute(route.id)
      })
      letters.current.push(element)
      const others = plan.routes.filter((other) => other !== route)
      return new Marker({ element }).setLngLat(labelPosition(route, others)).addTo(map)
    })
    return () => {
      markers.forEach((marker) => marker.remove())
      letters.current = []
    }
  }, [map, plan])
  useEffect(() => {
    for (const element of letters.current) {
      element.setAttribute('aria-pressed', String(element.textContent === selected?.id))
    }
  }, [map, plan, selected])

  // Heatmap. Every hour is already here, so moving the slider only repaints a small canvas.
  useEffect(() => {
    if (!map || !heatmap || !layer) return
    const renderer = new HeatRenderer(heatmap)
    renderer.draw(layer, hours.hour)
    addHeat(map, renderer.canvas, renderer.corners)
    let queued = 0
    const paint = () => {
      queued = 0
      renderer.draw(layer, hours.hour)
      const source = map.getSource<CanvasSource>('heat')
      // MapLibre re-reads the canvas while "playing", so this uploads exactly one frame.
      source?.play()
      source?.pause()
    }
    const unsubscribe = hours.subscribe(() => {
      queued ||= requestAnimationFrame(paint)
    })
    return () => {
      unsubscribe()
      cancelAnimationFrame(queued)
      if (map.style) removeHeat(map)
    }
  }, [map, heatmap, layer, hours])

  // The truck, at the slider's hour on the selected route.
  useEffect(() => {
    if (!map || !selected) return
    const element = document.createElement('div')
    element.className = 'truck'
    element.innerHTML = TRUCK
    const place = () => positionAtMile(selected, mileAtHour(selected, hours.hour))
    const marker = new Marker({ element }).setLngLat(place()).addTo(map)
    const unsubscribe = hours.subscribe(() => marker.setLngLat(place()))
    return () => {
      unsubscribe()
      marker.remove()
    }
  }, [map, selected, hours])

  const point = checkpoint === null ? undefined : selected?.checkpoints[checkpoint]
  const isOpen = popups && Boolean(point)
  const popup = useRef<Popup | null>(null)
  const opener = useRef<HTMLElement | null>(null)

  // One popup for as long as any checkpoint is open, so stepping through them keeps the focus in it.
  useEffect(() => {
    if (!map || !isOpen) return
    const shown = new Popup({
      offset: 24, // clear of the truck, which stops at the same place
      maxWidth: '300px',
      closeOnClick: false,
      focusAfterOpen: false, // moving the focus would make a phone's page jump
    }).setDOMContent(popupBody)
    popup.current = shown
    const close = () => {
      handlers.current.onSelectCheckpoint(null)
      opener.current?.focus({ preventScroll: true })
    }
    shown.on('close', close)
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && close()
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      shown.off('close', close) // removing it here isn't the user closing it
      shown.remove()
      popup.current = null
    }
  }, [map, isOpen, popupBody])

  useEffect(() => {
    if (!map || !point) return
    const center: [number, number] = [point.lon, point.lat]
    if (popup.current) {
      if (!popupBody.contains(document.activeElement)) {
        opener.current = document.activeElement as HTMLElement | null
      }
      popup.current.setLngLat(center)
      if (!popup.current.isOpen()) popup.current.addTo(map)
    }

    // Leave the map alone unless the stop is out of sight or behind a panel.
    const { clientWidth, clientHeight } = map.getContainer()
    const { x, y } = map.project(center)
    const aside = popups ? 166 : 16 // a popup is 300 wide, and opens above its stop
    if (
      x < left + aside ||
      x > clientWidth - right - aside ||
      y < (popups ? 230 : top + 16) ||
      y > clientHeight - bottom - 16
    ) {
      map.easeTo({
        center,
        offset: [(left - right) / 2, (top - bottom) / 2],
        animate: !matchMedia('(prefers-reduced-motion: reduce)').matches,
      })
    }
    // Only when another stop is picked. A panel that opens or closes doesn't move the map again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, point, popupBody, isOpen])

  // The truck stands at a picked stop, except past the last hour the map can show.
  const beyond = point && selected && hoursTo(selected, checkpoint!) > LAST_HOUR
  useEffect(() => {
    if (!map || !point || !beyond) return
    const element = document.createElement('div')
    element.className = 'stop'
    const marker = new Marker({ element }).setLngLat([point.lon, point.lat]).addTo(map)
    return () => void marker.remove()
  }, [map, point, beyond])

  const step = (by: number) => {
    const next = (checkpoint ?? 0) + by
    return selected?.checkpoints[next] ? () => props.onSelectCheckpoint(next) : undefined
  }

  return (
    <Box
      inert={covered}
      sx={{ position: 'absolute', inset: 0 }}
      style={{ '--covered': `${bottom}px` } as CSSProperties}
    >
      <Box
        ref={container}
        role="region"
        aria-label="Map of the routes, checkpoints and weather. The checkpoint table has the same data."
        sx={{ height: '100%', bgcolor: '#e8eced' }}
      />
      {!canDraw && (
        <Typography sx={{ position: 'absolute', inset: 0, p: 4, m: 'auto', height: 80 }}>
          This browser can't draw the map because WebGL is off. The routes and the checkpoint table
          still work.
        </Typography>
      )}
      {offline && (
        <Typography
          role="status"
          sx={{ position: 'absolute', inset: 0, p: 4, m: 'auto', height: 80 }}
        >
          The map can't load right now. Trying again. The routes and the checkpoint table still
          work.
        </Typography>
      )}
      {map && moved && (
        <Fab
          size="medium"
          aria-label={plan ? 'Show all routes' : 'Show the whole trip'}
          onClick={() => setMoved(false)}
          sx={{
            position: 'absolute',
            zIndex: 2, // under the panel
            right: 12,
            bottom: 'calc(var(--covered) + 40px)',
            color: 'primary.main',
            bgcolor: 'background.paper',
            '&:hover': { bgcolor: 'primary.light' },
          }}
        >
          <ZoomOutMap />
        </Fab>
      )}
      {isOpen &&
        point &&
        selected &&
        createPortal(
          <CheckpointDetail point={point} onPrevious={step(-1)} onNext={step(1)} />,
          popupBody,
        )}
    </Box>
  )
}
