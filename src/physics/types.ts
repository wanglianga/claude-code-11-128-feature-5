import type { Vec2 } from './geometry'

export type EntityKind = 'wall' | 'segment' | 'disc' | 'exit'

/**
 * Periodic gate timing. A gate is a parent-task finite segment whose
 * collidability toggles on an absolute physical clock.
 *
 * Physical time `t` is judged by `phase = mod(t - phaseOffset, period)`; the
 * gate is open exactly when `phase ∈ [openStart, openEnd)` (left-closed,
 * right-open). While open it participates in no collision; while closed it is
 * an ordinary mirror segment.
 */
export interface GateConfig {
  /** Positive period T in seconds. */
  period: number
  /** Phase offset φ in the absolute-clock formula (t - φ) mod T. */
  phase: number
  /** Left edge of the open interval inside one period (inclusive). */
  openStart: number
  /** Right edge of the open interval inside one period (exclusive); <= period. */
  openEnd: number
}

/** A finite, solid line segment. Walls and user obstacles share this shape. */
export interface SegmentEntity {
  id: string
  kind: 'wall' | 'segment'
  a: Vec2
  b: Vec2
  name?: string
  /**
   * Present on periodic barrier gates: the same segment shape as a parent
   * segment obstacle, but its collision state is driven by this schedule.
   * Absent on ordinary static segments/walls.
   */
  gate?: GateConfig
}

/** A solid disc. The exit is a disc too, but it absorbs instead of reflecting. */
export interface DiscEntity {
  id: string
  kind: 'disc' | 'exit'
  center: Vec2
  radius: number
  name?: string
}

export type Obstacle = SegmentEntity | DiscEntity

export type AnyEntity = SegmentEntity | DiscEntity

export function isSegmentEntity(entity: AnyEntity): entity is SegmentEntity {
  return entity.kind === 'wall' || entity.kind === 'segment'
}

export function isDiscEntity(entity: AnyEntity): entity is DiscEntity {
  return entity.kind === 'disc' || entity.kind === 'exit'
}

export interface EmitterSettings {
  x: number
  y: number
  angleDeg: number
  speed: number
}

export interface Table {
  width: number
  height: number
  obstacles: Obstacle[]
  exit: { center: Vec2; radius: number }
}

export interface Level {
  id: string
  name: string
  version: number
  description: string
  tag: 'direct' | 'bank' | 'dense' | 'gates'
  table: Table
  emitter: EmitterSettings
}

export interface Project {
  id: 'current'
  levelId: string
  levels: Level[]
  updatedAt: number
}

export interface ContactRecord {
  /** Serial contact index, starting at 0 for the first contact of a shot. */
  index: number
  time: number
  entityId: string
  entityKind: EntityKind
  entityName: string
  point: Vec2
  normal: Vec2
  incoming: Vec2
  outgoing: Vec2
  tangent: boolean
  /** True when the contact ended the run successfully at the exit. */
  success: boolean
  /** Exact segment/disc intersection tests spent finding this contact. */
  exactTests: number
  /** Candidate entities visited by the broad phase. */
  broadPhaseCandidates: number
  /**
   * Absolute gate-clock time of the contact (`state.time + clockOffset`).
   * For gate hits this is the instant whose phase decides open/closed.
   */
  clockTime?: number
}

export interface UndeterminedCandidate {
  entityId: string
  entityKind: EntityKind
  entityName: string
  time: number
  point: Vec2 | null
  normal: Vec2 | null
  reason: string
  tangent: boolean
}

export interface UndeterminedInfo {
  time: number
  reason: string
  candidates: UndeterminedCandidate[]
  /** Relative time span between the earliest and latest candidate (seconds). */
  windowSeconds: number
}

export type SimStatus = 'flying' | 'undetermined' | 'won' | 'contact-limit'

export interface SolverStats {
  exactTests: number
  broadPhaseCandidates: number
  events: number
  /** Number of gate switch instants the event loop synced through (grouped). */
  gateSwitches: number
}

export interface SimState {
  /** Flight-elapsed physical time since this shot's launch (seconds). */
  time: number
  /**
   * Absolute gate-clock value at flight time 0, i.e. the chosen launch moment
   * t* on the shared table clock. Gate phase is evaluated at
   * `clockOffset + time`, never at a wall-clock page time, so save/restore and
   * retry keep the table-wide gate clock instead of restarting periods.
   */
  clockOffset: number
  pos: Vec2
  vel: Vec2
  status: SimStatus
  contacts: ContactRecord[]
  nextContactIndex: number
  undetermined: UndeterminedInfo | null
  stats: SolverStats
  /** Exclusion of the zero-time re-contact right after a reflection/tangent. */
  skipEntityId: string | null
  skipAtTime: number
  /** Same-surface re-contact is ignored only inside this time window (seconds). */
  skipWindow: number
  /** True when the shot begins strictly inside the exit and wins at t = 0. */
  startedInExit: boolean
  /** Set when the advance safety valve tripped. */
  limitReason: string | null
}

export type BroadPhase = 'scan' | 'bvh'

export interface EngineOptions {
  broadPhase: BroadPhase
  /** Fixed physical-time quantum used by play/step. Rendering never dictates physics. */
  tickSeconds: number
  /** Safety valve, not part of the physical model. */
  maxContactsPerTick: number
}

export const DEFAULT_ENGINE_OPTIONS: EngineOptions = {
  broadPhase: 'bvh',
  tickSeconds: 1 / 240,
  maxContactsPerTick: 1024,
}

/** The contact time window from the task specification. */
export const CONTACT_TIME_TOLERANCE = 1e-9
/** Geometric tolerance used for boundary/endpoint/tangency classification. */
export const GEOMETRY_EPS = 1e-9
/** Parameter/time tolerance that identifies a re-contact at the same instant. */
export const ZERO_TIME_EPS = 1e-12

export interface ShotSummary {
  levelId: string
  levelName: string
  levelVersion: number
  time: number
  status: SimStatus
  contactCount: number
  stats: SolverStats
}

export interface SaveRecord {
  id: string
  createdAt: number
  label: string
  levelId: string
  levelName: string
  levelVersion: number
  table: Table
  emitter: EmitterSettings
  state: SimState
  options: EngineOptions
  /**
   * Absolute gate-clock launch moment carried at save time (mirrors
   * `state.clockOffset`). Together with `state.time` and the frozen table's
   * gate phases this restores the exact absolute phase after page reload.
   */
  clockOffset?: number
  /** Absolute gate-clock time at the saved instant (`clockOffset + state.time`). */
  absoluteTime?: number
  /** Explicit flag: persisting a static layout is rejected because a shot snapshots the table at start. */
  snapshotFrozen: true
}

export interface ValidationIssue {
  severity: 'error' | 'warning'
  message: string
  entityId?: string
}

export function wallEntities(table: Table): SegmentEntity[] {
  const w = table.width
  const h = table.height
  return [
    { id: 'wall-top', kind: 'wall', name: '上边界', a: { x: 0, y: 0 }, b: { x: w, y: 0 } },
    { id: 'wall-right', kind: 'wall', name: '右边界', a: { x: w, y: 0 }, b: { x: w, y: h } },
    { id: 'wall-bottom', kind: 'wall', name: '下边界', a: { x: w, y: h }, b: { x: 0, y: h } },
    { id: 'wall-left', kind: 'wall', name: '左边界', a: { x: 0, y: h }, b: { x: 0, y: 0 } },
  ]
}

export function allEntities(table: Table): Array<SegmentEntity | DiscEntity> {
  const exitEntity: DiscEntity = {
    id: 'exit',
    kind: 'exit',
    name: '出口',
    center: table.exit.center,
    radius: table.exit.radius,
  }
  return [...wallEntities(table), ...table.obstacles, exitEntity]
}

export function entityName(entity: SegmentEntity | DiscEntity): string {
  if (entity.name) return entity.name
  return entity.kind === 'wall' ? entity.id : entity.id
}

export function cloneTable(table: Table): Table {
  return {
    width: table.width,
    height: table.height,
    exit: { center: { ...table.exit.center }, radius: table.exit.radius },
    obstacles: table.obstacles.map((o) =>
      isSegmentEntity(o)
        ? { ...o, a: { ...o.a }, b: { ...o.b } }
        : { ...o, center: { ...o.center } },
    ),
  }
}

export function cloneEmitter(emitter: EmitterSettings): EmitterSettings {
  return { ...emitter }
}

export function cloneSimState(state: SimState): SimState {
  return {
    time: state.time,
    clockOffset: state.clockOffset ?? 0,
    pos: { ...state.pos },
    vel: { ...state.vel },
    status: state.status,
    contacts: state.contacts.map((c) => ({
      ...c,
      point: { ...c.point },
      normal: { ...c.normal },
      incoming: { ...c.incoming },
      outgoing: { ...c.outgoing },
    })),
    nextContactIndex: state.nextContactIndex,
    undetermined: state.undetermined
      ? {
          ...state.undetermined,
          candidates: state.undetermined.candidates.map((c) => ({
            ...c,
            point: c.point ? { ...c.point } : null,
            normal: c.normal ? { ...c.normal } : null,
          })),
        }
      : null,
    stats: { ...state.stats },
    skipEntityId: state.skipEntityId,
    skipAtTime: state.skipAtTime,
    skipWindow: state.skipWindow,
    startedInExit: state.startedInExit,
    limitReason: state.limitReason,
  }
}
