export type Detent = 'low' | 'mid' | 'full'
export type Heights = Record<Detent, number>

/** Pixels a finger can wander and still count as a tap. It never holds perfectly still. */
export const TAP = 6

/** Where a flick would come to rest, by the same slow-down as a scrolling page. Speed in px/ms. */
export const project = (height: number, speed: number) => height + (speed * 0.998) / (1 - 0.998)

/** The resting height a released sheet should go to. A flick counts, not only where it was let go. */
export function restingPlace(height: number, speed: number, heights: Heights): Detent {
  const end = project(height, speed)
  const away = (detent: Detent) => Math.abs(heights[detent] - end)
  return (['low', 'mid', 'full'] as const).reduce((best, next) =>
    away(next) < away(best) ? next : best,
  )
}

/** Past its limits the sheet follows less and less, instead of stopping dead. */
export function resist(height: number, low: number, high: number) {
  const over = height > high ? height - high : height < low ? height - low : 0
  const give = (Math.abs(over) * 0.55 * 200) / (200 + 0.55 * Math.abs(over))
  return over ? (over > 0 ? high : low) + Math.sign(over) * give : height
}

/** A spring that starts from the current position and speed, so it can be caught and turned round. */
export function spring(
  from: number,
  to: number,
  speed: number, // px/ms
  draw: (value: number) => void,
) {
  const pull = (2 * Math.PI) / 0.34
  const damping = Math.abs(speed) > 0.3 ? 0.84 : 1 // only a flick earns some bounce
  let value = from
  let velocity = speed * 1000
  let last = performance.now()
  let frame = requestAnimationFrame(function tick(now) {
    for (let left = Math.min((now - last) / 1000, 0.05); left > 0; left -= 0.004) {
      const step = Math.min(left, 0.004)
      velocity += (pull * pull * (to - value) - 2 * damping * pull * velocity) * step
      value += velocity * step
    }
    last = now
    if (Math.abs(to - value) < 0.4 && Math.abs(velocity) < 10) return draw(to)
    draw(value)
    frame = requestAnimationFrame(tick)
  })
  return () => cancelAnimationFrame(frame)
}
