import { useEffect, useRef } from 'react'

/**
 * Rendering loop. It only requests frames and reports elapsed wall time; the
 * simulation is advanced by the caller using fixed physical quanta. Keeping
 * these separate is what makes "pause + step" exact and rendering FPS-independent.
 */
export function useAnimationTick(callback: (deltaMs: number) => void, active: boolean): void {
  const callbackRef = useRef(callback)
  callbackRef.current = callback
  useEffect(() => {
    if (!active) return
    let raf = 0
    let last = 0
    const frame = (now: number) => {
      if (last === 0) last = now
      const delta = now - last
      last = now
      callbackRef.current(delta)
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [active])
}
