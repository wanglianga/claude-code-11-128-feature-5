import type { AnyEntity, DiscEntity, SegmentEntity } from './types'
import { GEOMETRY_EPS, ZERO_TIME_EPS } from './types'
import type { Vec2 } from './geometry'
import { dot, perp, sub, isSegmentLike } from './geometry'

export interface RayHit {
  /** Ray parameter in seconds (not arc length): p(t) = origin + vel * t. */
  t: number
  /** Hit point. */
  point: Vec2
  /** Unit normal pointing away from the solid (the direction the marble is pushed). */
  normal: Vec2
  /** True when the ray touches the surface without crossing it (grazing disc). */
  tangent: boolean
  /** True when the hit is exactly at a segment endpoint (normal undetermined). */
  endpoint: boolean
  /** True when the trajectory runs along the segment line (no unique instant). */
  collinear: boolean
  /** True when no unique normal can be produced (e.g. a degenerate disc hit). */
  indeterminateNormal: boolean
}

/**
 * Ray vs finite segment. The marble is a radius-less point, so the segment is
 * a solid double-sided barrier. Returns the first positive-time crossing,
 * with an exact intersection solve (never a sampled-position test).
 *
 * A ray that runs exactly along the segment's line, or that strikes an
 * endpoint, yields an "undetermined" hit: the caller must pause rather than
 * invent a normal/ordering.
 */
export function raySegment(
  origin: Vec2,
  vel: Vec2,
  seg: SegmentEntity,
  minT: number,
): RayHit | null {
  const ab = sub(seg.b, seg.a)
  const abLenSq = dot(ab, ab)
  if (abLenSq === 0) return null

  const n = perp(ab)
  const nLen = Math.sqrt(abLenSq)
  const unitN: Vec2 = { x: n.x / nLen, y: n.y / nLen }
  const distToLine = dot(sub(seg.a, origin), unitN)
  const denom = dot(vel, unitN)

  if (Math.abs(denom) < 1e-15) {
    // Motion parallel to the segment line. Only a collinear trajectory can
    // interact; then the contact instant is not uniquely defined.
    if (Math.abs(distToLine) > GEOMETRY_EPS) return null
    const du = dot(vel, ab) / abLenSq // parameter units per second
    if (du === 0) return null
    const u0 = dot(sub(origin, seg.a), ab) / abLenSq
    const tA = (0 - u0) / du
    const tB = (1 - u0) / du
    const tLo = Math.min(tA, tB)
    const tHi = Math.max(tA, tB)
    if (tHi < minT - ZERO_TIME_EPS) return null
    const t = Math.max(minT, tLo)
    if (t > tHi + ZERO_TIME_EPS) return null
    return {
      t,
      point: { x: origin.x + vel.x * t, y: origin.y + vel.y * t },
      normal: unitN,
      tangent: false,
      endpoint: false,
      collinear: true,
      indeterminateNormal: true,
    }
  }

  const t = distToLine / denom
  if (!(t >= minT - ZERO_TIME_EPS)) return null

  const hit = { x: origin.x + vel.x * t, y: origin.y + vel.y * t }
  const u = dot(sub(hit, seg.a), ab) / abLenSq
  const sceneScale = Math.max(1, Math.sqrt(abLenSq))
  if (u < -1e-12 || u > 1 + 1e-12) return null

  // Outward direction opposes the incoming motion so the marble actually
  // leaves the barrier after the spec's mirror reflection.
  const normal: Vec2 = denom > 0 ? { x: -unitN.x, y: -unitN.y } : unitN

  const hitTol = 1e-9 * sceneScale
  const endpoint = u <= 1e-12 || u >= 1 - 1e-12
  let point: Vec2 = hit
  if (endpoint) {
    const dA = Math.hypot(hit.x - seg.a.x, hit.y - seg.a.y)
    const dB = Math.hypot(hit.x - seg.b.x, hit.y - seg.b.y)
    if (dA <= hitTol) point = { x: seg.a.x, y: seg.a.y }
    else if (dB <= hitTol) point = { x: seg.b.x, y: seg.b.y }
    else return null
  }

  return {
    t,
    point,
    normal,
    tangent: false,
    endpoint,
    collinear: false,
    indeterminateNormal: false,
  }
}

/**
 * Ray vs solid disc, solved by the quadratic |o + vt - c|^2 = r^2.
 *
 * Only boundary *entries* are contacts: after a contact the marble reflects
 * outward, so the exit root of the same chord is never a fresh event.
 * A double root is classified as a grazing touch: it is recorded but the
 * velocity is unchanged. Launch-inside cases are rejected by validation, so
 * they are only a numerical guard here.
 */
export function rayDisc(
  origin: Vec2,
  vel: Vec2,
  disc: DiscEntity,
  minT: number,
): RayHit | null {
  if (!(disc.radius > 0)) return null
  const cx = disc.center.x
  const cy = disc.center.y
  const ox = origin.x - cx
  const oy = origin.y - cy
  const vv = vel.x * vel.x + vel.y * vel.y
  if (vv === 0) return null

  const b = 2 * (ox * vel.x + oy * vel.y)
  const c = ox * ox + oy * oy - disc.radius * disc.radius

  // Closest approach along the (infinite) ray line.
  const tClose = -b / (2 * vv)
  const qx = ox + vel.x * tClose
  const qy = oy + vel.y * tClose
  const dmin2 = qx * qx + qy * qy
  const r2 = disc.radius * disc.radius
  const tolG = 1e-9 * Math.max(1, r2)

  if (Math.abs(dmin2 - r2) <= tolG) {
    // Grazing touch: classified as tangent. Contact at the closest point,
    // if that instant is still ahead of us.
    if (tClose < minT - ZERO_TIME_EPS) return null
    const t = Math.max(tClose, minT)
    const px = ox + vel.x * t
    const py = oy + vel.y * t
    const nlen = Math.hypot(px, py)
    if (nlen === 0 || !(nlen > 0)) {
      return {
        t,
        point: { x: cx + px, y: cy + py },
        normal: { x: 0, y: 0 },
        tangent: true,
        endpoint: false,
        collinear: false,
        indeterminateNormal: true,
      }
    }
    return {
      t,
      point: { x: cx + px, y: cy + py },
      normal: { x: px / nlen, y: py / nlen },
      tangent: true,
      endpoint: false,
      collinear: false,
      indeterminateNormal: false,
    }
  }

  if (dmin2 < r2) {
    const disc4 = b * b - 4 * vv * c
    const sq = Math.sqrt(Math.max(0, disc4))
    const q = -0.5 * (b + (b >= 0 ? sq : -sq))
    const r1 = q === 0 ? 0 : c / q
    const r2root = q === 0 ? 0 : q / vv
    const roots: [number, number] = r1 < r2root ? [r1, r2root] : [r2root, r1]
    for (const t of roots) {
      if (!(t >= minT - ZERO_TIME_EPS)) continue
      const tt = Math.max(t, minT)
      const px = ox + vel.x * tt
      const py = oy + vel.y * tt
      const nx = px / disc.radius
      const ny = py / disc.radius
      // Entry test: the boundary normal must oppose the motion.
      if (vel.x * nx + vel.y * ny < 0) {
        return {
          t: tt,
          point: { x: cx + px, y: cy + py },
          normal: { x: nx, y: ny },
          tangent: false,
          endpoint: false,
          collinear: false,
          indeterminateNormal: false,
        }
      }
    }
    return null
  }

  return null
}

/** True when p is inside or on the boundary of a solid entity. */
export function insideEntity(p: Vec2, entity: AnyEntity): boolean {
  if (!isSegmentLike(entity)) {
    const d = Math.hypot(p.x - entity.center.x, p.y - entity.center.y)
    return d <= entity.radius + GEOMETRY_EPS
  }
  const a = entity.a
  const b = entity.b
  const abx = b.x - a.x
  const aby = b.y - a.y
  const lenSq = abx * abx + aby * aby
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y) <= GEOMETRY_EPS
  const u = ((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq
  if (u < 0 || u > 1) return false
  const qx = a.x + abx * u
  const qy = a.y + aby * u
  return Math.hypot(p.x - qx, p.y - qy) <= GEOMETRY_EPS
}

/** True when a point lies exactly on a boundary within geometric tolerance. */
export function onEntityBoundary(p: Vec2, entity: AnyEntity): boolean {
  if (!isSegmentLike(entity)) {
    const d = Math.hypot(p.x - entity.center.x, p.y - entity.center.y)
    return Math.abs(d - entity.radius) <= GEOMETRY_EPS
  }
  const a = entity.a
  const b = entity.b
  const abx = b.x - a.x
  const aby = b.y - a.y
  const lenSq = abx * abx + aby * aby
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y) <= GEOMETRY_EPS
  const u = ((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq
  if (u < 0 || u > 1) return false
  const qx = a.x + abx * u
  const qy = a.y + aby * u
  return Math.hypot(p.x - qx, p.y - qy) <= GEOMETRY_EPS
}

/** Mirrors v about a unit normal: v' = v - 2(v·n)n. */
export function reflect(v: Vec2, n: Vec2): Vec2 {
  const d = dot(v, n)
  return { x: v.x - 2 * d * n.x, y: v.y - 2 * d * n.y }
}
