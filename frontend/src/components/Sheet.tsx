import Box from '@mui/material/Box'
import ButtonBase from '@mui/material/ButtonBase'
import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react'
import { type Detent, type Heights, resist, restingPlace, spring, TAP } from '../sheetMotion'

interface Props {
  detent: Detent
  /** Space to leave above the sheet when it is fully open. */
  top: number
  lead: ReactNode
  /** What shows when the sheet is half open. It has to make sense without scrolling. */
  peek: ReactNode
  children?: ReactNode
  onDetent: (detent: Detent) => void
  onHeights: (heights: Heights) => void
}

/**
 * The phone's panel. It follows the finger from anywhere on it, and its content scrolls only once
 * it is fully open. Its position lives outside React, so dragging never re-renders the app.
 */
export function Sheet({ detent, top, lead, peek, children, onDetent, onHeights }: Props) {
  const sheet = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const first = useRef<HTMLDivElement>(null)
  const latest = useRef({ detent, onDetent, onHeights })
  const settle = useRef<(speed?: number) => void>(() => {})

  useLayoutEffect(() => {
    latest.current = { detent, onDetent, onHeights }
  })

  useLayoutEffect(() => {
    const panel = sheet.current!
    const scroller = body.current!
    const still = matchMedia('(prefers-reduced-motion: reduce)')
    let heights: Heights = { low: 0, mid: 0, full: 0 }
    let height = 0
    let stop = () => {}
    let finger: null | {
      x: number
      y: number
      height: number
      dragging: boolean
      trail: [number, number][] // (when, y), to work out the speed at release
    } = null

    const draw = (next: number) => {
      height = next
      panel.style.transform = `translateY(${heights.full - next}px)`
    }
    const isOpen = () => heights[latest.current.detent] >= heights.full - 1

    settle.current = (speed = 0) => {
      stop()
      const target = heights[latest.current.detent]
      scroller.style.overflowY = isOpen() ? 'auto' : 'hidden'
      if (!isOpen()) scroller.scrollTop = 0
      if (!height || still.matches) draw(target)
      else {
        stop = spring(height, target, speed, (next) => {
          draw(next)
          // An open list of places hangs off a field in here, and only follows it on a resize.
          if (next === target) dispatchEvent(new Event('resize'))
        })
      }
    }

    const measure = () => {
      const full = Math.max(panel.parentElement!.clientHeight - top, 0)
      const low = Math.min(head.current!.offsetHeight, full)
      const next = { low, mid: Math.min(low + first.current!.offsetHeight, full), full }
      if (next.low === heights.low && next.mid === heights.mid && next.full === heights.full) return
      heights = next
      panel.style.height = `${full}px`
      draw(height) // the same height on screen, whatever the panel's own size is now
      latest.current.onHeights(heights)
      if (!finger?.dragging) settle.current()
    }
    const sizes = new ResizeObserver(measure)
    for (const part of [panel.parentElement!, head.current!, first.current!]) sizes.observe(part)
    measure()

    const start = (x: number, y: number) => {
      stop() // catch it mid-flight
      finger = { x, y, height, dragging: false, trail: [[performance.now(), y]] }
    }
    /** Returns true once the sheet has taken over the gesture. */
    const move = (x: number, y: number, target: EventTarget | null) => {
      if (!finger) return false
      const down = y - finger.y
      if (!finger.dragging) {
        if (Math.hypot(x - finger.x, down) < TAP) return false
        const scrolls =
          isOpen() && scroller.contains(target as Node) && (scroller.scrollTop > 0 || down < 0)
        if (Math.abs(x - finger.x) > Math.abs(down) || scrolls) {
          finger = null
          settle.current()
          return false
        }
        finger = { ...finger, y, dragging: true }
      }
      finger.trail = [...finger.trail.slice(-5), [performance.now(), y]]
      draw(resist(finger.height + finger.y - y, heights.low, heights.full))
      return true
    }
    const end = () => {
      if (!finger) return
      const { dragging, trail } = finger
      finger = null
      if (!dragging) return settle.current()
      const now = performance.now()
      const [when, y] = trail[0]
      const [, lastY] = trail[trail.length - 1]
      const paused = now - trail[trail.length - 1][0] > 80 // held still before letting go
      const speed = paused ? 0 : (y - lastY) / Math.max(now - when, 1)
      const next = restingPlace(height, speed, heights)
      const changed = next !== latest.current.detent
      latest.current.detent = next
      settle.current(speed)
      if (changed) latest.current.onDetent(next)
    }

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length > 1) return
      start(event.touches[0].clientX, event.touches[0].clientY)
    }
    const onTouchMove = (event: TouchEvent) => {
      const { clientX, clientY } = event.touches[0]
      if (move(clientX, clientY, event.target) && event.cancelable) event.preventDefault()
    }
    let letGo = () => {}
    // A mouse drags it by the top edge, for a narrow window on a computer.
    const onMouseDown = (event: MouseEvent) => {
      if (event.button || !head.current!.contains(event.target as Node)) return
      start(event.clientX, event.clientY)
      let dragged = false
      const onMove = (moved: MouseEvent) => {
        dragged = move(moved.clientX, moved.clientY, moved.target) || dragged
      }
      const onUp = () => {
        letGo()
        end()
        // The click that ends a drag isn't a press on whatever is under the pointer.
        const swallow = (click: MouseEvent) => click.stopPropagation()
        if (dragged) {
          addEventListener('click', swallow, { capture: true, once: true })
          setTimeout(() => removeEventListener('click', swallow, { capture: true }))
        }
      }
      letGo = () => {
        removeEventListener('mousemove', onMove)
        removeEventListener('mouseup', onUp)
      }
      addEventListener('mousemove', onMove)
      addEventListener('mouseup', onUp)
    }
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY > 0 && !isOpen()) latest.current.onDetent('full')
    }
    panel.addEventListener('touchstart', onTouchStart, { passive: true })
    panel.addEventListener('touchmove', onTouchMove, { passive: false })
    panel.addEventListener('touchend', end)
    panel.addEventListener('touchcancel', end)
    panel.addEventListener('mousedown', onMouseDown)
    panel.addEventListener('wheel', onWheel, { passive: true })
    return () => {
      stop()
      letGo()
      sizes.disconnect()
      panel.removeEventListener('touchstart', onTouchStart)
      panel.removeEventListener('touchmove', onTouchMove)
      panel.removeEventListener('touchend', end)
      panel.removeEventListener('touchcancel', end)
      panel.removeEventListener('mousedown', onMouseDown)
      panel.removeEventListener('wheel', onWheel)
    }
  }, [top])

  useEffect(() => settle.current(), [detent])

  return (
    <Box
      ref={sheet}
      sx={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 5,
        display: 'flex',
        flexDirection: 'column',
        maxWidth: 720,
        mx: 'auto',
        borderRadius: '18px 18px 0 0',
        overflow: 'hidden',
        bgcolor: 'background.paper',
        boxShadow: '0 -6px 28px rgb(5 63 76 / 0.24)',
        willChange: 'transform',
      }}
    >
      <Box ref={head} sx={{ flexShrink: 0, position: 'relative', touchAction: 'none' }}>
        <ButtonBase
          aria-label={detent === 'full' ? 'Show less' : 'Show more'}
          aria-expanded={detent === 'full'}
          onClick={() => onDetent(detent === 'mid' ? 'full' : 'mid')}
          sx={{
            position: 'absolute',
            top: 0,
            left: '50%',
            ml: '-44px',
            width: 88,
            height: 24,
            zIndex: 1,
            '&::after': {
              content: '""',
              width: 40,
              height: 5,
              borderRadius: 3,
              bgcolor: 'rgb(255 255 255 / 0.6)',
            },
          }}
        />
        {lead}
      </Box>
      <Box
        ref={body}
        inert={detent === 'low'}
        onFocus={(event) => {
          // The keyboard can reach things below the edge of the screen, so open up for it.
          if (detent !== 'full' && event.target.matches(':focus-visible')) onDetent('full')
        }}
        sx={{ flex: 1, minHeight: 0, overscrollBehavior: 'contain' }}
      >
        <Box ref={first} sx={{ display: 'flow-root' }}>
          {peek}
        </Box>
        {children}
      </Box>
    </Box>
  )
}
