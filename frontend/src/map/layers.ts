import type {
  CanvasSourceSpecification,
  ExpressionSpecification,
  GeoJSONSource,
  Map as MapLibreMap,
} from 'maplibre-gl'
import type { Risk, RouteOption } from '../api'
import { RISK } from '../risk'
import { slice } from './geometry'

const byRisk = (key: 'color' | 'ink' | 'short') =>
  [
    'match',
    ['get', 'risk'],
    ...(Object.keys(RISK) as Risk[]).flatMap((risk) => [risk, RISK[risk][key]]),
    RISK.unknown[key],
  ] as unknown as ExpressionSpecification

const isRoute = (id: string) => ['==', ['get', 'route'], id] as ExpressionSpecification

const EMPTY = { type: 'FeatureCollection' as const, features: [] }

/** The first label layer, so routes sit under city names. */
const firstLabel = (map: MapLibreMap) =>
  map.getStyle().layers.find((layer) => layer.type === 'symbol')?.id

/** The first road layer, so the heatmap sits under roads as well as labels. */
const firstRoad = (map: MapLibreMap) =>
  map.getStyle().layers.find((layer) => /^(tunnel|highway|road)_/.test(layer.id))?.id

export function addTripLayers(map: MapLibreMap) {
  const under = firstLabel(map)
  map.addSource('routes', { type: 'geojson', data: EMPTY })
  map.addSource('checkpoints', { type: 'geojson', data: EMPTY })

  // Other routes, then the selected one on top. Each is a white casing plus risk-colored line.
  for (const group of ['other', 'selected'] as const) {
    const width = group === 'selected' ? 6 : 3.5
    const layout = { 'line-join': 'round', 'line-cap': 'round' } as const
    map.addLayer(
      {
        id: `${group}-casing`,
        type: 'line',
        source: 'routes',
        layout,
        paint: {
          'line-color': group === 'selected' ? '#10272d' : '#ffffff',
          'line-width': width + (group === 'selected' ? 4 : 3),
        },
      },
      under,
    )
    map.addLayer(
      {
        id: `${group}-line`,
        type: 'line',
        source: 'routes',
        layout,
        paint: { 'line-color': byRisk('color'), 'line-width': width },
      },
      under,
    )
  }
  // A wide invisible line makes the thin ones easy to click.
  map.addLayer({
    id: 'route-hit',
    type: 'line',
    source: 'routes',
    paint: { 'line-width': 22, 'line-opacity': 0 },
  })
  map.addLayer({
    id: 'other-checkpoints',
    type: 'circle',
    source: 'checkpoints',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 1.5, 8, 4],
      'circle-color': byRisk('color'),
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 1,
    },
  })
  map.addLayer({
    id: 'selected-checkpoints',
    type: 'circle',
    source: 'checkpoints',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 4, 6, 8, 9, 11],
      'circle-color': byRisk('color'),
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 2,
    },
  })
  // The tier's letter, so risk never depends on color alone.
  map.addLayer({
    id: 'checkpoint-letters',
    type: 'symbol',
    source: 'checkpoints',
    minzoom: 5,
    layout: {
      'text-field': byRisk('short'),
      'text-font': ['Noto Sans Bold'],
      'text-size': ['interpolate', ['linear'], ['zoom'], 5, 9, 9, 13],
      'text-allow-overlap': true,
    },
    paint: { 'text-color': byRisk('ink') },
  })
}

export function setTripData(map: MapLibreMap, routes: RouteOption[]) {
  map.getSource<GeoJSONSource>('routes')?.setData({
    type: 'FeatureCollection',
    features: routes.flatMap((route) =>
      route.checkpoints.map((point) => ({
        type: 'Feature' as const,
        properties: { route: route.id, risk: point.risk },
        geometry: {
          type: 'LineString' as const,
          coordinates: slice(route, point.from_mi, point.to_mi),
        },
      })),
    ),
  })
  map.getSource<GeoJSONSource>('checkpoints')?.setData({
    type: 'FeatureCollection',
    features: routes.flatMap((route) =>
      route.checkpoints.map((point, index) => ({
        type: 'Feature' as const,
        properties: { route: route.id, risk: point.risk, index },
        geometry: { type: 'Point' as const, coordinates: [point.lon, point.lat] },
      })),
    ),
  })
}

export function showSelected(map: MapLibreMap, id: string) {
  const other = ['!', isRoute(id)] as ExpressionSpecification
  map.setFilter('other-casing', other)
  map.setFilter('other-line', other)
  map.setFilter('other-checkpoints', other)
  map.setFilter('selected-casing', isRoute(id))
  map.setFilter('selected-line', isRoute(id))
  map.setFilter('selected-checkpoints', isRoute(id))
  map.setFilter('checkpoint-letters', isRoute(id))
}

/** Thickens the line of a route that's being pointed at in the list. */
export function showPointed(map: MapLibreMap, id: string | null) {
  const pointed = isRoute(id ?? '')
  map.setPaintProperty('other-line', 'line-width', ['case', pointed, 6, 3.5])
  map.setPaintProperty('other-casing', 'line-width', ['case', pointed, 10, 6.5])
}

export function addHeat(
  map: MapLibreMap,
  canvas: HTMLCanvasElement,
  coordinates: CanvasSourceSpecification['coordinates'],
) {
  removeHeat(map)
  map.addSource('heat', { type: 'canvas', canvas, coordinates, animate: false })
  map.addLayer(
    {
      id: 'heat',
      type: 'raster',
      source: 'heat',
      paint: { 'raster-resampling': 'linear', 'raster-fade-duration': 0 },
    },
    firstRoad(map) ?? firstLabel(map),
  )
}

export function removeHeat(map: MapLibreMap) {
  if (map.getLayer('heat')) map.removeLayer('heat')
  if (map.getSource('heat')) map.removeSource('heat')
}
