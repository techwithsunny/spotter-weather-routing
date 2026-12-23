import { useSyncExternalStore } from 'react'
import type { RouteOption } from './api'
import { checkpointAt } from './map/geometry'

export const LAST_HOUR = 48
const HOURS_PER_SECOND = 4

/**
 * The slider's hour, kept outside React state. Dragging re-renders only the timeline; the heatmap
 * and the truck listen directly and draw in the same frame.
 */
export class HourStore {
  hour = 0
  playing = false
  private listeners = new Set<() => void>()
  private frame = 0

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emit() {
    for (const listener of this.listeners) listener()
  }

  set(hour: number) {
    const next = Math.min(Math.max(hour, 0), LAST_HOUR)
    if (next === this.hour) return
    this.hour = next
    this.emit()
  }

  play() {
    if (this.playing) return
    if (this.hour >= LAST_HOUR) this.hour = 0
    this.playing = true
    let last = performance.now()
    const tick = (now: number) => {
      if (!this.playing) return
      this.set(this.hour + ((now - last) / 1000) * HOURS_PER_SECOND)
      last = now
      if (this.hour >= LAST_HOUR) this.pause()
      else this.frame = requestAnimationFrame(tick)
    }
    this.frame = requestAnimationFrame(tick)
    this.emit()
  }

  pause() {
    if (!this.playing) return
    this.playing = false
    cancelAnimationFrame(this.frame)
    this.emit()
  }

  reset() {
    this.pause()
    this.set(0)
  }
}

export const useHour = (store: HourStore) => useSyncExternalStore(store.subscribe, () => store.hour)
/** The stop whose stretch the truck is on. Re-renders only when the truck reaches another one. */
export const usePassing = (store: HourStore, route: RouteOption) =>
  useSyncExternalStore(store.subscribe, () => checkpointAt(route, store.hour))
export const usePlaying = (store: HourStore) =>
  useSyncExternalStore(store.subscribe, () => store.playing)
