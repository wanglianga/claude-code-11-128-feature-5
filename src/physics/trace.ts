import type { SimState } from './types'
import type { Vec2 } from './geometry'

/**
 * Reconstructs the polyline the marble has flown so far: launch point -> each
 * contact point -> current position. Uses only recorded physics data (contact
 * instants and exact hit points), never interpolation between render frames.
 */
export function buildTrace(state: SimState, start: Vec2): Vec2[] {
  const points: Vec2[] = [{ x: start.x, y: start.y }]
  for (const contact of state.contacts) points.push({ x: contact.point.x, y: contact.point.y })
  const last = points[points.length - 1]
  if (Math.abs(state.pos.x - last.x) > 1e-9 || Math.abs(state.pos.y - last.y) > 1e-9) {
    points.push({ x: state.pos.x, y: state.pos.y })
  }
  return points
}
