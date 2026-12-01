import type { AnyEntity, Table, BroadPhase } from './types'
import type { Vec2 } from './geometry'
import { isSegmentEntity, wallEntities } from './types'

/**
 * Broad phase. Exact intersection remains the job of intersect.ts; the index
 * only narrows the set of entities whose axis-aligned bounds can be reached
 * by the marble during the requested time window. The candidate count is
 * reported in the UI so a plain scan and a grouped index can be compared on
 * both sparse and dense tables.
 */
export interface BroadPhaseIndex {
  readonly kind: BroadPhase
  candidates(origin: Vec2, vel: Vec2, horizon: number): AnyEntity[]
}

export function tableEntities(table: Table): AnyEntity[] {
  return [
    ...wallEntities(table),
    ...table.obstacles,
    {
      id: 'exit',
      kind: 'exit',
      name: '出口',
      center: table.exit.center,
      radius: table.exit.radius,
    },
  ]
}

/** Plain sequential scan: every entity becomes an exact-test candidate. */
export class ScanIndex implements BroadPhaseIndex {
  readonly kind = 'scan' as const
  private entities: AnyEntity[]

  constructor(entities: AnyEntity[]) {
    this.entities = entities
  }

  candidates(): AnyEntity[] {
    return this.entities
  }
}

interface Aabb {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export function entityAabb(entity: AnyEntity, pad = 1e-6): Aabb {
  if (!isSegmentEntity(entity)) {
    return {
      minX: entity.center.x - entity.radius - pad,
      minY: entity.center.y - entity.radius - pad,
      maxX: entity.center.x + entity.radius + pad,
      maxY: entity.center.y + entity.radius + pad,
    }
  }
  return {
    minX: Math.min(entity.a.x, entity.b.x) - pad,
    minY: Math.min(entity.a.y, entity.b.y) - pad,
    maxX: Math.max(entity.a.x, entity.b.x) + pad,
    maxY: Math.max(entity.a.y, entity.b.y) + pad,
  }
}

/**
 * Uniform spatial grid. Cells are rebuilt from the table's AABBs on every
 * rebuild; that is what guarantees dragged obstacles never leave stale
 * bounds behind (the dense-table variant would be invalid otherwise).
 */
export class SpatialGridIndex implements BroadPhaseIndex {
  readonly kind = 'bvh' as const
  private entities: AnyEntity[] = []
  private cellSize = 64
  private cols = 1
  private rows = 1
  private cells: number[][] = []
  private stamps: number[] = []

  constructor(table: Table) {
    this.rebuild(table)
  }

  rebuild(table: Table): void {
    const entities = tableEntities(table)
    this.entities = entities
    const diag = Math.hypot(table.width, table.height)
    // Aim for roughly a 16×16..24×24 grid while keeping cells meaningful.
    this.cellSize = Math.max(16, diag / 20)
    this.cols = Math.max(1, Math.ceil(table.width / this.cellSize))
    this.rows = Math.max(1, Math.ceil(table.height / this.cellSize))
    const cellCount = this.cols * this.rows
    this.cells = new Array(cellCount)
    for (let i = 0; i < cellCount; i += 1) this.cells[i] = []
    entities.forEach((entity, index) => {
      const box = entityAabb(entity)
      const x0 = this.clampCell(Math.floor(box.minX / this.cellSize), this.cols)
      const x1 = this.clampCell(Math.floor(box.maxX / this.cellSize), this.cols)
      const y0 = this.clampCell(Math.floor(box.minY / this.cellSize), this.rows)
      const y1 = this.clampCell(Math.floor(box.maxY / this.cellSize), this.rows)
      for (let y = y0; y <= y1; y += 1) {
        for (let x = x0; x <= x1; x += 1) {
          this.cells[y * this.cols + x].push(index)
        }
      }
    })
    this.stamps = new Array(entities.length).fill(-1)
  }

  private clampCell(v: number, n: number): number {
    return Math.min(n - 1, Math.max(0, v))
  }

  candidates(origin: Vec2, vel: Vec2, horizon: number): AnyEntity[] {
    const stamp = nextStamp()
    const end = Number.isFinite(horizon) && horizon > 0
      ? { x: origin.x + vel.x * horizon, y: origin.y + vel.y * horizon }
      : origin
    const x0 = this.clampCell(Math.floor(Math.min(origin.x, end.x) / this.cellSize), this.cols)
    const x1 = this.clampCell(Math.floor(Math.max(origin.x, end.x) / this.cellSize), this.cols)
    const y0 = this.clampCell(Math.floor(Math.min(origin.y, end.y) / this.cellSize), this.rows)
    const y1 = this.clampCell(Math.floor(Math.max(origin.y, end.y) / this.cellSize), this.rows)

    const out: AnyEntity[] = []
    // Only cells actually crossed by the swept segment are visited. This is
    // the cheap filter that keeps dense layouts from paying every exact test.
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const cell = this.cells[y * this.cols + x]
        if (cell.length === 0) continue
        const box = {
          minX: x * this.cellSize,
          minY: y * this.cellSize,
          maxX: (x + 1) * this.cellSize,
          maxY: (y + 1) * this.cellSize,
        }
        if (!segmentCrossesBox(origin, end, box)) continue
        for (const index of cell) {
          if (this.stamps[index] === stamp) continue
          this.stamps[index] = stamp
          const entity = this.entities[index]
          // Final conservative filter against the entity's own bounds, so
          // candidate counts are comparable with exact tests.
          if (rayMayHitAabb(origin, vel, entityAabb(entity), horizon)) out.push(entity)
        }
      }
    }
    return out
  }
}

let stampCounter = 0
function nextStamp(): number {
  stampCounter += 1
  if (stampCounter > 2 ** 30) {
    stampCounter = 1
  }
  return stampCounter
}

/** Exact segment vs AABB overlap (slab clipping on the parameter s in [0, 1]). */
export function segmentCrossesBox(start: Vec2, end: Vec2, box: Aabb): boolean {
  let t0 = 0
  let t1 = 1
  const dx = end.x - start.x
  const dy = end.y - start.y
  // X slab
  if (Math.abs(dx) < 1e-15) {
    if (start.x < box.minX || start.x > box.maxX) return false
  } else {
    const a = (box.minX - start.x) / dx
    const b = (box.maxX - start.x) / dx
    const lo = Math.min(a, b)
    const hi = Math.max(a, b)
    if (lo > t0) t0 = lo
    if (hi < t1) t1 = hi
    if (t0 > t1) return false
  }
  // Y slab
  if (Math.abs(dy) < 1e-15) {
    if (start.y < box.minY || start.y > box.maxY) return false
  } else {
    const a = (box.minY - start.y) / dy
    const b = (box.maxY - start.y) / dy
    const lo = Math.min(a, b)
    const hi = Math.max(a, b)
    if (lo > t0) t0 = lo
    if (hi < t1) t1 = hi
    if (t0 > t1) return false
  }
  return true
}

/**
 * Conservative ray/AABB overlap over [0, horizon]. Slab test on the box.
 */
export function rayMayHitAabb(
  origin: Vec2,
  vel: Vec2,
  box: Aabb,
  horizon: number,
): boolean {
  const h = Number.isFinite(horizon) ? horizon : Infinity
  let tmin = 0
  let tmax = h
  if (Math.abs(vel.x) >= 1e-15) {
    const t1 = (box.minX - origin.x) / vel.x
    const t2 = (box.maxX - origin.x) / vel.x
    tmin = Math.max(tmin, Math.min(t1, t2))
    tmax = Math.min(tmax, Math.max(t1, t2))
  } else if (origin.x < box.minX || origin.x > box.maxX) return false
  if (Math.abs(vel.y) >= 1e-15) {
    const t1 = (box.minY - origin.y) / vel.y
    const t2 = (box.maxY - origin.y) / vel.y
    tmin = Math.max(tmin, Math.min(t1, t2))
    tmax = Math.min(tmax, Math.max(t1, t2))
  } else if (origin.y < box.minY || origin.y > box.maxY) return false
  return tmin <= tmax && tmin <= h
}

export function buildIndex(table: Table, kind: BroadPhase): BroadPhaseIndex {
  if (kind === 'scan') return new ScanIndex(tableEntities(table))
  return new SpatialGridIndex(table)
}

export function indexEntityCount(table: Table): number {
  return tableEntities(table).length
}
