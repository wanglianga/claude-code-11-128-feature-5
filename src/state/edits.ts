import type { Level, Obstacle, Table, EmitterSettings, SegmentEntity, DiscEntity, GateConfig } from '../physics/types'
import { cloneTable, isSegmentEntity } from '../physics/types'
import type { Vec2 } from '../physics/geometry'
import { uid } from '../physics/geometry'
import { defaultGateConfig, sanitizeGateConfig } from '../physics/gates'

export function cloneLevel(level: Level): Level {
  return {
    ...level,
    table: cloneTable(level.table),
    emitter: { ...level.emitter },
  }
}

/** Bumps the level version so saved shots can be recognized as older. */
export function bumpVersion(level: Level): Level {
  return { ...level, version: level.version + 1 }
}

export function findObstacle(level: Level, id: string): Obstacle | undefined {
  return level.table.obstacles.find((o) => o.id === id)
}

export function updateObstacle(level: Level, id: string, patch: Record<string, unknown>): Level {
  return {
    ...level,
    table: {
      ...level.table,
      obstacles: level.table.obstacles.map((obstacle) =>
        obstacle.id === id ? ({ ...obstacle, ...patch } as Obstacle) : obstacle,
      ),
    },
  }
}

export function moveObstacleBy(level: Level, id: string, dx: number, dy: number): Level {
  return {
    ...level,
    table: {
      ...level.table,
      obstacles: level.table.obstacles.map((obstacle) => {
        if (obstacle.id !== id) return obstacle
        if (isSegmentEntity(obstacle)) {
          return {
            ...obstacle,
            a: { x: obstacle.a.x + dx, y: obstacle.a.y + dy },
            b: { x: obstacle.b.x + dx, y: obstacle.b.y + dy },
          }
        }
        return { ...obstacle, center: { x: obstacle.center.x + dx, y: obstacle.center.y + dy } }
      }),
    },
  }
}

export function clampPointToTable(p: Vec2, table: Table): Vec2 {
  return {
    x: Math.min(table.width, Math.max(0, p.x)),
    y: Math.min(table.height, Math.max(0, p.y)),
  }
}

export function addSegment(level: Level, a: Vec2, b: Vec2): { level: Level; id: string } {
  const id = uid()
  const seg: SegmentEntity = {
    id,
    kind: 'segment',
    name: '线段',
    a: clampPointToTable(a, level.table),
    b: clampPointToTable(b, level.table),
  }
  return {
    id,
    level: {
      ...level,
      table: { ...level.table, obstacles: [...level.table.obstacles, seg] },
    },
  }
}

/**
 * Adds a periodic gate: a parent-task segment carrying the canonical gate
 * schedule (T=4, φ=0, open [1,3)) so the author only has to tune timing.
 */
export function addGate(level: Level, a: Vec2, b: Vec2): { level: Level; id: string } {
  const id = uid()
  const seg: SegmentEntity = {
    id,
    kind: 'segment',
    name: '周期挡门',
    a: clampPointToTable(a, level.table),
    b: clampPointToTable(b, level.table),
    gate: defaultGateConfig(),
  }
  return {
    id,
    level: {
      ...level,
      table: { ...level.table, obstacles: [...level.table.obstacles, seg] },
    },
  }
}

/**
 * Sets (or removes, when `cfg` is null) the timing config of a segment gate.
 * Patches are sanitized so T>0 and the half-open interval stay valid.
 */
export function setGateConfig(
  level: Level,
  id: string,
  cfg: GateConfig | null | Partial<GateConfig>,
): Level {
  return {
    ...level,
    table: {
      ...level.table,
      obstacles: level.table.obstacles.map((obstacle) => {
        if (obstacle.id !== id || !isSegmentEntity(obstacle)) return obstacle
        if (cfg === null) {
          const next = { ...obstacle }
          delete next.gate
          return next
        }
        const nextConfig =
          'period' in cfg || 'phase' in cfg || 'openStart' in cfg || 'openEnd' in cfg
            ? sanitizeGateConfig(cfg as Partial<GateConfig>, obstacle.gate ?? defaultGateConfig())
            : (cfg as GateConfig)
        return { ...obstacle, gate: nextConfig }
      }),
    },
  }
}

export function addDisc(level: Level, center: Vec2, radius: number): { level: Level; id: string } {
  const id = uid()
  const disc: DiscEntity = {
    id,
    kind: 'disc',
    name: '圆盘',
    center: clampPointToTable(center, level.table),
    radius: Math.max(1, radius),
  }
  return {
    id,
    level: {
      ...level,
      table: { ...level.table, obstacles: [...level.table.obstacles, disc] },
    },
  }
}

export function removeObstacle(level: Level, id: string): Level {
  return {
    ...level,
    table: { ...level.table, obstacles: level.table.obstacles.filter((o) => o.id !== id) },
  }
}

export function setEmitter(level: Level, emitter: EmitterSettings): Level {
  const next = clampEmitter(emitter, level.table)
  if (
    next.x === level.emitter.x &&
    next.y === level.emitter.y &&
    next.angleDeg === level.emitter.angleDeg &&
    next.speed === level.emitter.speed
  ) {
    return level
  }
  return { ...level, emitter: next }
}

export function clampEmitter(emitter: EmitterSettings, table: Table): EmitterSettings {
  const p = clampPointToTable({ x: emitter.x, y: emitter.y }, table)
  return {
    x: round1(p.x),
    y: round1(p.y),
    angleDeg: round1(normalizeAngle(emitter.angleDeg)),
    speed: round1(Math.min(4000, Math.max(1, emitter.speed))),
  }
}

function round1(n: number): number {
  return Math.round(n * 10) / 10
}

export function normalizeAngle(deg: number): number {
  let d = deg % 360
  if (d < 0) d += 360
  return d
}

export function setExit(level: Level, center: Vec2, radius: number): Level {
  return {
    ...level,
    table: {
      ...level.table,
      exit: { center: clampPointToTable(center, level.table), radius: Math.max(1, radius) },
    },
  }
}

export function renameLevel(level: Level, name: string): Level {
  return { ...level, name }
}

export interface HitResult {
  type:
    | 'endpoint-a'
    | 'endpoint-b'
    | 'segment-body'
    | 'disc-center'
    | 'disc-radius'
    | 'exit'
    | 'emitter'
    | 'emitter-angle'
    | 'none'
  id?: string
}

/** Hit test in desk coordinates. `handleR` is expressed in desk units. */
export function hitTest(
  level: Level,
  p: Vec2,
  handleR: number,
  selection: { type: string; id?: string },
): HitResult {
  const emitter = level.emitter
  const rad = (emitter.angleDeg * Math.PI) / 180
  const angleHandle = {
    x: emitter.x + Math.cos(rad) * 90,
    y: emitter.y + Math.sin(rad) * 90,
  }
  if (Math.hypot(p.x - angleHandle.x, p.y - angleHandle.y) <= handleR) {
    return { type: 'emitter-angle' }
  }
  if (Math.hypot(p.x - emitter.x, p.y - emitter.y) <= Math.max(handleR, 9)) {
    return { type: 'emitter' }
  }

  if (selection.id) {
    const selected = findObstacle(level, selection.id)
    if (selected && isSegmentEntity(selected)) {
      if (Math.hypot(p.x - selected.a.x, p.y - selected.a.y) <= handleR) {
        return { type: 'endpoint-a', id: selected.id }
      }
      if (Math.hypot(p.x - selected.b.x, p.y - selected.b.y) <= handleR) {
        return { type: 'endpoint-b', id: selected.id }
      }
    }
    if (selected && !isSegmentEntity(selected)) {
      const hx = selected.center.x + selected.radius
      if (Math.hypot(p.x - hx, p.y - selected.center.y) <= handleR) {
        return { type: 'disc-radius', id: selected.id }
      }
    }
    if (selection.type === 'exit') {
      if (Math.hypot(p.x - level.table.exit.center.x, p.y - level.table.exit.center.y) <= Math.max(handleR, 10)) {
        return { type: 'exit' }
      }
    }
  }

  for (let i = level.table.obstacles.length - 1; i >= 0; i -= 1) {
    const obstacle = level.table.obstacles[i]
    if (isSegmentEntity(obstacle)) {
      const d = segmentDistance(p, obstacle.a, obstacle.b)
      if (d <= Math.max(8, handleR)) return { type: 'segment-body', id: obstacle.id }
    } else {
      const d = Math.hypot(p.x - obstacle.center.x, p.y - obstacle.center.y)
      if (d <= obstacle.radius + Math.max(4, handleR / 2)) return { type: 'disc-center', id: obstacle.id }
    }
  }

  if (Math.hypot(p.x - level.table.exit.center.x, p.y - level.table.exit.center.y) <= level.table.exit.radius) {
    return { type: 'exit' }
  }
  return { type: 'none' }
}

export function segmentDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const abx = b.x - a.x
  const aby = b.y - a.y
  const len2 = abx * abx + aby * aby
  if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y)
  let t = ((p.x - a.x) * abx + (p.y - a.y) * aby) / len2
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + aby * t))
}

export function uniqueLevelName(levels: Level[], base: string): string {
  let name = base
  let n = 2
  while (levels.some((l) => l.name === name)) {
    name = `${base} ${n}`
    n += 1
  }
  return name
}
