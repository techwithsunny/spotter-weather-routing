import Box from '@mui/material/Box'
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
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Heatmap, LayerName, Plan, RouteOption } from '../api'
import { CheckpointDetail } from '../components/CheckpointDetail'
import type { HourStore } from '../hourStore'
import { labelPosition, mileAtHour, positionAtMile } from './geometry'
import { HeatRenderer } from './heatRenderer'
import { addHeat, addTripLayers, removeHeat, setTripData, showPointed, showSelected } from './layers'
import './map.css'

setWorkerUrl(workerUrl) // Vite moves the file, so MapLibre can't find it on its own

const STYLE = 'https://tiles.openfreemap.org/styles/positron'
const TRUCK =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M20 8h-3V4H3a2 2 0 0 0-2 2v11h2a3 3 0 0 0 6 0h6a3 3 0 0 0 6 0h2v-5l-3-4ZM6 18.5a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm13.5-9 1.96 2.5H17V9.5h2.5ZM18 18.5a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Z"/></svg>'

interface Props {
  plan?: Plan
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
  const container = useRef<HTMLDivElement>(null)
  const [map, setMap] = useState<MapLibreMap | null>(null)
  const [canDraw] = useState(() => Boolean(document.createElement('canvas').getContext('webgl2')))
  const [offline, setOffline] = useState(false)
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
      attributionControl: { compact: false },
      cooperativeGestures: matchMedia('(pointer: coarse)').matches,
      dragRotate: false,
      pitchWithRotate: false,
    })
    instance.touchZoomRotate.disableRotation()
    instance.addControl(new NavigationControl({ showCompass: false }), 'top-right')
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

  // New plan: draw it and bring it into view. While one loads, the last trip comes off the map.
  useEffect(() => {
    if (!map) return
    setTripData(map, plan?.routes ?? [])
    if (!plan) return
    const bounds = new LngLatBounds()
    for (const route of plan.routes) for (const point of route.geometry) bounds.extend(point)
    const { clientWidth, clientHeight } = map.getContainer()
    const roomy = clientWidth > 700
    // On a phone the color key wraps to two lines and would cover the northern route.
    const key = Math.min(130, clientHeight / 2)
    map.fitBounds(bounds, {
      padding: roomy
        ? { top: 70, right: 60, bottom: 60, left: 60 }
        : { top: key, right: 36, bottom: 36, left: 36 },
      duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 900,
    })
  }, [map, plan])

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
  const isOpen = Boolean(point)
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
    if (!map || !point || !popup.current) return
    const center: [number, number] = [point.lon, point.lat]
    if (!popupBody.contains(document.activeElement)) {
      opener.current = document.activeElement as HTMLElement | null
    }
    popup.current.setLngLat(center)
    if (!popup.current.isOpen()) popup.current.addTo(map)

    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    if (map.getContainer().clientWidth < 600) {
      // On a phone the table is a long way below the map, and the popup needs the space under the
      // controls to itself.
      map.getContainer().scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' })
      map.easeTo({ center, offset: [0, Math.min(168, map.getContainer().clientHeight * 0.36)], animate: !still })
    } else if (!map.getBounds().contains(center)) {
      map.easeTo({ center, animate: !still })
    }
  }, [map, point, popupBody])

  const step = (by: number) => {
    const next = (checkpoint ?? 0) + by
    return selected?.checkpoints[next] ? () => props.onSelectCheckpoint(next) : undefined
  }

  return (
    <Box sx={{ position: 'absolute', inset: 0 }}>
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
        <Typography role="status" sx={{ position: 'absolute', inset: 0, p: 4, m: 'auto', height: 80 }}>
          The map can't load right now. Trying again. The routes and the checkpoint table still work.
        </Typography>
      )}
      {point && selected && createPortal(
        <CheckpointDetail point={point} onPrevious={step(-1)} onNext={step(1)} />,
        popupBody,
      )}
    </Box>
  )
}
