/**
 * Small, dependency-free 2D geometry helpers used by the marble solver.
 * All coordinates are in "desk units"; physics time is always in seconds.
 * The origin is top-left and +y points down (canvas convention).
 */

export interface Vec2 {
  x: number
  y: number
}

/** Structural test for segment-shaped values (keeps geometry import-free). */
export function isSegmentLike(v: unknown): v is { a: Vec2; b: Vec2 } {
  if (!v || typeof v !== 'object') return false
  const o = v as Record<string, unknown>
  return 'a' in o && 'b' in o
}

export function v2(x: number, y: number): Vec2 {
  return { x, y }
}

export function add(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y }
}

export function sub(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y }
}

export function scale(a: Vec2, s: number): Vec2 {
  return { x: a.x * s, y: a.y * s }
}

export function dot(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y
}

export function cross(a: Vec2, b: Vec2): number {
  return a.x * b.y - a.y * b.x
}

export function perp(a: Vec2): Vec2 {
  return { x: -a.y, y: a.x }
}

export function length(a: Vec2): number {
  return Math.hypot(a.x, a.y)
}

export function lengthSq(a: Vec2): number {
  return a.x * a.x + a.y * a.y
}

export function normalize(a: Vec2): Vec2 {
  const l = length(a)
  if (l === 0) return { x: 0, y: 0 }
  return { x: a.x / l, y: a.y / l }
}

export function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

export function distanceSq(a: Vec2, b: Vec2): number {
  const dx = a.x - b.x
  const dy = a.y - b.y
  return dx * dx + dy * dy
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n))
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

/** Squared distance from point p to segment [a, b]. */
export function segmentDistanceSq(p: Vec2, a: Vec2, b: Vec2): number {
  const abx = b.x - a.x
  const aby = b.y - a.y
  const apx = p.x - a.x
  const apy = p.y - a.y
  const lenSq = abx * abx + aby * aby
  let t = lenSq === 0 ? 0 : (apx * abx + apy * aby) / lenSq
  t = clamp(t, 0, 1)
  const qx = a.x + abx * t
  const qy = a.y + aby * t
  return (p.x - qx) * (p.x - qx) + (p.y - qy) * (p.y - qy)
}

/** Signed distance from segment line (not clamped to endpoints), relative to normal n. */
export function segmentProjection(p: Vec2, a: Vec2, n: Vec2): number {
  return dot(sub(p, a), n)
}

export function formatNumber(n: number, digits = 6): string {
  if (Number.isNaN(n)) return 'NaN'
  if (!Number.isFinite(n)) return n > 0 ? '∞' : '-∞'
  return n.toFixed(digits)
}

export function angleDegrees(v: Vec2): number {
  return (Math.atan2(v.y, v.x) * 180) / Math.PI
}

export function fromAngle(deg: number, speed: number): Vec2 {
  const rad = (deg * Math.PI) / 180
  return { x: Math.cos(rad) * speed, y: Math.sin(rad) * speed }
}

/** Solves the quadratic a*t^2 + b*t + c = 0, returning the two roots sorted ascending (null when degenerate). */
export function quadraticRoots(a: number, b: number, c: number): [number, number] | null {
  if (a === 0) {
    if (b === 0) return null
    const r = -c / b
    return [r, r]
  }
  const disc = b * b - 4 * a * c
  if (!(disc >= 0)) return null
  const s = Math.sqrt(disc)
  // Stable formulation to avoid catastrophic cancellation.
  const q = -0.5 * (b + (b >= 0 ? s : -s))
  const r1 = q / a
  const r2 = q === 0 ? 0 : c / q
  return r1 < r2 ? [r1, r2] : [r2, r1]
}

export function isFiniteNumber(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n)
}

export function nearlyEqual(a: number, b: number, eps = 1e-9): boolean {
  return Math.abs(a - b) <= eps
}

let idCounter = 0
export function nextId(prefix: string): string {
  idCounter += 1
  return `${prefix}-${Math.floor(Date.now() % 1e7)}-${idCounter}`
}

export function uid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Math.floor(Math.random() * 1e9).toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`
}
