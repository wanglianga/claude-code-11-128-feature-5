/**
 * Periodic gate timing model.
 *
 * A gate is a parent-task finite segment (`SegmentEntity` with a `gate`
 * config). Its collision state is a pure function of the absolute table clock
 * `t`:
 *
 *     phase = mod(t - φ, T)
 *     open  ⇔  phase ∈ [openStart, openEnd)   (left-closed, right-open)
 *
 * While open the gate is absent from collision; while closed it is an ordinary
 * mirror segment. All functions here are pure and deterministic — they never
 * read the wall clock, so save/restore and retry keep the same gate clock.
 *
 * Two equivalent organizations are provided:
 *  - merged segmented calendar (`buildMergedCalendar` / `gateBandSegments`):
 *    union all switch instants into constant-state intervals (the engine loop
 *    syncs to these boundaries);
 *  - per-gate query comparison (`planGateQueries`): for each gate compare the
 *    geometric intersection instant against the nearest relevant switch.
 * The engine uses the calendar event loop; the UI shows both the calendar
 * bands and the per-gate query verdict as a cross-check.
 */
import type {
  GateConfig,
  SegmentEntity,
  SimState,
  Table,
  UndeterminedCandidate,
  UndeterminedInfo,
} from './types'
import { isSegmentEntity } from './types'
import type { Vec2 } from './geometry'
import { raySegment } from './intersect'

/** Tolerance for treating two event times (contact vs switch) as simultaneous. */
export const GATE_EVENT_EPS = 1e-10

/** Euclidean modulo with result in [0, period); handles negative phase offsets. */
export function modPositive(n: number, period: number): number {
  const r = n % period
  return r < 0 ? r + period : r
}

/** Period-local phase of an absolute clock instant, in [0, T). */
export function gatePhaseAt(gate: GateConfig, tAbs: number): number {
  return modPositive(tAbs - gate.phase, gate.period)
}

/**
 * Open/closed state at an absolute instant. The half-open interval means a
 * phase exactly at `openStart` is open and a phase exactly at `openEnd` is
 * closed — so at a switch timestamp the *new* state already applies.
 */
export function isGateOpenAt(gate: GateConfig, tAbs: number): boolean {
  if (isAlwaysOpenGate(gate)) return true
  const p = gatePhaseAt(gate, tAbs)
  return p >= gate.openStart && p < gate.openEnd
}

/**
 * Boundary-tolerant variant for the engine's per-segment state classification.
 * Fixed-quantum time accumulation can land a few 1e-15 s on the wrong side of
 * an exact switch instant; snapping a phase within `snap` of an edge to that
 * exact edge preserves the left-closed/right-open convention (openStart is
 * inclusive, openEnd exclusive) while preventing a just-switched gate from
 * being misclassified. Exact adjudication at switch timestamps (including the
 * jam rule) still goes through the event-sync path with the raw schedule.
 */
export function isGateOpenAtSegment(gate: GateConfig, tAbs: number, snap: number = 1e-9): boolean {
  if (isAlwaysOpenGate(gate)) return true
  let p = gatePhaseAt(gate, tAbs)
  if (Math.abs(p - gate.openStart) <= snap) p = gate.openStart
  if (Math.abs(p - gate.openEnd) <= snap) p = gate.openEnd
  return p >= gate.openStart && p < gate.openEnd
}

/** A schedule covering the whole period is permanently open (no switches). */
export function isAlwaysOpenGate(gate: GateConfig): boolean {
  return gate.period > 0 && gate.openStart <= 0 && gate.openEnd >= gate.period
}

/** All gate segments of a table (segments carrying a GateConfig). */
export function gateSegments(table: Table): SegmentEntity[] {
  return table.obstacles.filter(
    (o): o is SegmentEntity => isSegmentEntity(o) && Boolean(o.gate),
  )
}

/** Validates authoring input; returns an error message or null. */
export function validateGateConfig(gate: GateConfig | undefined): string | null {
  if (!gate) return null
  const { period, phase, openStart, openEnd } = gate
  if (!Number.isFinite(period) || period <= 0) return '挡门周期 T 必须为正数'
  if (!Number.isFinite(phase)) return '相位 φ 必须是有限数值'
  if (!Number.isFinite(openStart) || !Number.isFinite(openEnd)) {
    return '开启区间端点必须是有限数值'
  }
  if (openStart < 0 || openEnd > period) {
    return `开启区间必须落在一个周期 [0, ${period}] 内`
  }
  if (!(openStart < openEnd)) {
    return '开启区间必须左闭右开且起点小于终点（[a, b)，a < b）'
  }
  return null
}

const DEFAULT_GATE_CONFIG: GateConfig = { period: 4, phase: 0, openStart: 1, openEnd: 3 }

/**
 * Merges a numeric patch onto a valid gate config, clamping/ordering fields so
 * the editor can never persist an invalid schedule (the NumberField already
 * clamps per field; this is the cross-field safety net).
 */
export function sanitizeGateConfig(
  patch: Partial<GateConfig>,
  prev: GateConfig = DEFAULT_GATE_CONFIG,
): GateConfig {
  const finite = (v: unknown, fallback: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? v : fallback
  const period = Math.min(1e6, Math.max(1e-6, finite(patch.period, prev.period)))
  const phase = Math.min(1e6, Math.max(-1e6, finite(patch.phase, prev.phase)))
  let openStart = Math.min(period, Math.max(0, finite(patch.openStart, prev.openStart)))
  let openEnd = Math.min(period, Math.max(0, finite(patch.openEnd, prev.openEnd)))
  if (!(openStart < openEnd)) {
    const span = Math.max(1e-3, period * 0.1)
    openEnd = Math.min(period, openStart + span)
    if (!(openStart < openEnd)) {
      openStart = Math.max(0, period - span)
      openEnd = period
    }
  }
  return { period, phase, openStart, openEnd }
}

export function defaultGateConfig(): GateConfig {
  return { ...DEFAULT_GATE_CONFIG }
}

export type GateSwitchKind = 'open' | 'close'

export interface GateSwitch {
  gateId: string
  gateName: string
  /** Absolute clock time of the transition. */
  time: number
  /**
   * 'open'  = open-start edge (closed → open, phase == openStart)
   * 'close' = open-end edge   (open → closed, phase == openEnd)
   */
  kind: GateSwitchKind
  /** Period-local phase at the switch (openStart or openEnd). */
  phase: number
}

/** Absolute times of one edge (`offset` in period-local phase) are t_k = φ + k·T + offset. */

function switchesForGateRange(
  gate: SegmentEntity,
  tLo: number,
  tHi: number,
  tol = 0,
): GateSwitch[] {
  const cfg = gate.gate
  if (!cfg || isAlwaysOpenGate(cfg)) return []
  const name = gate.name ?? '周期挡门'
  const out: GateSwitch[] = []
  const edges: Array<{ offset: number; kind: GateSwitchKind }> = [
    { offset: cfg.openStart, kind: 'open' },
    { offset: cfg.openEnd, kind: 'close' },
  ]
  for (const edge of edges) {
    const base = cfg.phase + edge.offset
    // Smallest/largest integer k whose event falls in [tLo - tol, tHi + tol].
    const kLo = Math.ceil((tLo - tol - base) / cfg.period)
    const kHi = Math.floor((tHi + tol - base) / cfg.period)
    for (let k = kLo; k <= kHi; k += 1) {
      const time = base + k * cfg.period
      if (time < tLo - tol || time > tHi + tol) continue
      out.push({ gateId: gate.id, gateName: name, time, kind: edge.kind, phase: edge.offset })
    }
  }
  return out.sort((a, b) => a.time - b.time)
}

/** All switches of every gate within [tLo, tHi] (inclusive), sorted by time. */
export function gateSwitchesInRange(table: Table, tLo: number, tHi: number): GateSwitch[] {
  const all: GateSwitch[] = []
  for (const gate of gateSegments(table)) {
    all.push(...switchesForGateRange(gate, tLo, tHi))
  }
  return all.sort((a, b) => a.time - b.time)
}

/**
 * Earliest switch strictly after `tAfter` (beyond `eps`). This is the next
 * calendar boundary the event loop must sync to before the contact query.
 */
export function nextGateSwitch(
  gates: Array<Pick<SegmentEntity, 'id' | 'name' | 'gate'>>,
  tAfter: number,
  eps: number = GATE_EVENT_EPS,
): GateSwitch | null {
  let best: GateSwitch | null = null
  for (const g of gates) {
    const cfg = g.gate
    if (!cfg || isAlwaysOpenGate(cfg)) continue
    const name = g.name ?? '周期挡门'
    for (const edge of [
      { offset: cfg.openStart, kind: 'open' as GateSwitchKind },
      { offset: cfg.openEnd, kind: 'close' as GateSwitchKind },
    ]) {
      const base = cfg.phase + edge.offset
      // Smallest k with base + k*T > tAfter + eps.
      let k = Math.floor((tAfter + eps - base) / cfg.period) + 1
      let time = base + k * cfg.period
      // Guard against floating-point nudges landing on the boundary we meant
      // to leave behind.
      let guard = 0
      while (time <= tAfter + eps && guard < 4) {
        k += 1
        time = base + k * cfg.period
        guard += 1
      }
      if (!best || time < best.time) {
        best = { gateId: g.id, gateName: name, time, kind: edge.kind, phase: edge.offset }
      }
    }
  }
  return best
}

/** All switches sharing one timestamp (within tol) — applied together. */
export function switchesAt(
  table: Table,
  t: number,
  tol: number = GATE_EVENT_EPS,
): GateSwitch[] {
  return gateSwitchesInRange(table, t - tol, t + tol)
}

export interface GateBand {
  start: number
  end: number
  open: boolean
}

/**
 * Per-gate state bands over [tStart, tEnd]: the segmented calendar for one
 * gate's row in the timeline visualization. Adjacent bands with equal state
 * are merged.
 */
export function gateBandSegments(gate: SegmentEntity, tStart: number, tEnd: number): GateBand[] {
  const cfg = gate.gate
  if (!cfg) return [{ start: tStart, end: tEnd, open: true }]
  if (isAlwaysOpenGate(cfg)) return [{ start: tStart, end: tEnd, open: true }]
  const events = switchesForGateRange(gate, tStart, tEnd)
  const breaks = [tStart, ...events.map((e) => e.time).filter((t) => t > tStart && t < tEnd), tEnd]
  const unique = breaks.filter((t, i) => i === 0 || Math.abs(t - breaks[i - 1]) > GATE_EVENT_EPS)
  const bands: GateBand[] = []
  for (let i = 0; i < unique.length - 1; i += 1) {
    const start = unique[i]
    const end = unique[i + 1]
    const open = isGateOpenAt(cfg, start)
    const last = bands[bands.length - 1]
    if (last && last.open === open && Math.abs(last.end - start) <= GATE_EVENT_EPS) {
      last.end = end
    } else {
      bands.push({ start, end, open })
    }
  }
  return bands
}

export interface CalendarSegment {
  start: number
  end: number
  /** Gate ids open for the whole [start, end) interval. */
  openIds: string[]
  /** Gate ids closed (mirror) for the whole interval. */
  closedIds: string[]
  /** Switches at `start` that produced this segment's state. */
  atStart: GateSwitch[]
}

/**
 * Merged segmented calendar: union of every gate's switch instants over the
 * window. Between two consecutive boundaries every gate's state is constant,
 * which is exactly the invariant the engine's event loop relies on.
 */
export function buildMergedCalendar(table: Table, tStart: number, tEnd: number): CalendarSegment[] {
  const gates = gateSegments(table)
  const events = gateSwitchesInRange(table, tStart, tEnd)
  const times = [tStart, ...events.map((e) => e.time), tEnd]
  const unique: number[] = []
  for (const t of times.sort((a, b) => a - b)) {
    if (unique.length === 0 || Math.abs(t - unique[unique.length - 1]) > GATE_EVENT_EPS) {
      unique.push(t)
    } else {
      unique[unique.length - 1] = (unique[unique.length - 1] + t) / 2
    }
  }
  const segments: CalendarSegment[] = []
  for (let i = 0; i < unique.length - 1; i += 1) {
    const start = unique[i]
    const end = unique[i + 1]
    const openIds: string[] = []
    const closedIds: string[] = []
    for (const gate of gates) {
      if (isGateOpenAt(gate.gate!, start)) openIds.push(gate.id)
      else closedIds.push(gate.id)
    }
    segments.push({
      start,
      end,
      openIds,
      closedIds,
      atStart: events.filter((e) => Math.abs(e.time - start) <= GATE_EVENT_EPS),
    })
  }
  return segments
}

/** Segment parameter u of p projected onto seg (0=A, 1=B), or null if degenerate. */
export function segmentParameter(p: Vec2, seg: SegmentEntity): number | null {
  const abx = seg.b.x - seg.a.x
  const aby = seg.b.y - seg.a.y
  const lenSq = abx * abx + aby * aby
  if (lenSq < 1e-18) return null
  return ((p.x - seg.a.x) * abx + (p.y - seg.a.y) * aby) / lenSq
}

/**
 * True when p lies in the *interior* (not endpoints) of the segment within a
 * geometric tolerance. Endpoint contacts are deliberately excluded: the parent
 * task's endpoint-undetermined rule still owns those.
 */
export function pointOnGateInterior(p: Vec2, seg: SegmentEntity): boolean {
  const u = segmentParameter(p, seg)
  if (u === null) return false
  if (u <= 1e-9 || u >= 1 - 1e-9) return false
  const q = { x: seg.a.x + (seg.b.x - seg.a.x) * u, y: seg.a.y + (seg.b.y - seg.a.y) * u }
  const len = Math.hypot(seg.b.x - seg.a.x, seg.b.y - seg.a.y)
  const tol = 1e-7 * Math.max(1, len)
  return Math.hypot(p.x - q.x, p.y - q.y) <= tol
}

/**
 * Builds the "jammed ball" undetermined record when one or more gates close
 * at the current instant while the marble is exactly inside their segment.
 * The ball is never teleported to either side.
 */
export function findGateJam(
  table: Table,
  state: SimState,
  atSwitches: GateSwitch[],
): UndeterminedInfo | null {
  const closeSwitches = atSwitches.filter((s) => s.kind === 'close')
  if (closeSwitches.length === 0) return null
  const candidates: UndeterminedCandidate[] = []
  for (const sw of closeSwitches) {
    const gate = table.obstacles.find(
      (o): o is SegmentEntity => isSegmentEntity(o) && o.id === sw.gateId && Boolean(o.gate),
    )
    if (gate && pointOnGateInterior(state.pos, gate)) {
      candidates.push({
        entityId: gate.id,
        entityKind: 'segment',
        entityName: gate.name ?? '周期挡门',
        time: 0,
        point: { x: state.pos.x, y: state.pos.y },
        normal: null,
        reason: '关门时刻弹珠恰在门线段内部（夹球未定，不裁决弹向哪一侧）',
        tangent: false,
      })
    }
  }
  if (candidates.length === 0) return null
  const clockNow = state.time + state.clockOffset
  return {
    time: state.time,
    reason: `周期挡门在门钟 t=${clockNow.toFixed(3)}s 由开启转为关闭的同一时刻，弹珠恰位于门线段内部：按规则暂停为「夹球未定」，不凭空判定反射方向；若命中的是门端点则仍按端点接触的父任务规则处理。`,
    windowSeconds: 0,
    candidates,
  }
}

export type GateQueryDecision = 'pass' | 'bounce' | 'jam' | 'endpoint' | 'no-crossing'

export interface GateQueryVerdict {
  gateId: string
  gateName: string
  /** Geometric crossing time in flight seconds from the query state (null). */
  hitT: number | null
  /** Absolute gate-clock instant of the crossing. */
  hitClock: number | null
  /** Segment parameter at the crossing (0..1). */
  u: number | null
  endpoint: boolean
  /** Gate state at the crossing instant (boundary convention applied). */
  openAtHit: boolean
  /** Nearest switch after the query clock, in flight seconds (null if none). */
  nextSwitchRel: number | null
  nextSwitchKind: GateSwitchKind | null
  nextSwitchClock: number | null
  /** True when a switch lies strictly before the geometric crossing. */
  switchBeforeHit: boolean
  decision: GateQueryDecision
  note: string
}

/**
 * Per-gate query organization: independently solve the spatial intersection
 * and the nearest schedule switch, then compare the two. This is the
 * cross-check counterpart of the calendar-driven engine loop and the data
 * behind the sidebar's "逐门查询" table.
 */
export function planGateQueries(table: Table, state: SimState): GateQueryVerdict[] {
  const clockNow = state.time + state.clockOffset
  const verdicts: GateQueryVerdict[] = []
  for (const gate of gateSegments(table)) {
    const cfg = gate.gate!
    const name = gate.name ?? '周期挡门'
    const swNext = nextGateSwitch([gate], clockNow)
    const base: GateQueryVerdict = {
      gateId: gate.id,
      gateName: name,
      hitT: null,
      hitClock: null,
      u: null,
      endpoint: false,
      openAtHit: isGateOpenAt(cfg, clockNow),
      nextSwitchRel: swNext ? swNext.time - clockNow : null,
      nextSwitchKind: swNext?.kind ?? null,
      nextSwitchClock: swNext?.time ?? null,
      switchBeforeHit: false,
      decision: 'no-crossing',
      note: '',
    }
    if (state.vel.x === 0 && state.vel.y === 0) {
      base.note = '弹珠静止，无相交轨迹'
      verdicts.push(base)
      continue
    }
    const hit = raySegment(state.pos, state.vel, gate, 0)
    if (!hit || hit.t < -GATE_EVENT_EPS) {
      base.note = '射线在前方不与该门线段相交'
      verdicts.push(base)
      continue
    }
    const hitT = Math.max(0, hit.t)
    const hitClock = clockNow + hitT
    const u = segmentParameter(hit.point, gate)
    const closeAtHit = switchesAt(table, hitClock).some(
      (s) => s.gateId === gate.id && s.kind === 'close',
    )
    base.hitT = hitT
    base.hitClock = hitClock
    base.u = u
    base.endpoint = hit.endpoint
    base.openAtHit = isGateOpenAt(cfg, hitClock)
    base.switchBeforeHit = swNext ? swNext.time < hitClock - GATE_EVENT_EPS : false

    if (hit.endpoint) {
      base.decision = 'endpoint'
      base.note = '命中门端点：法线不唯一，按父任务规则暂停为端点未定'
    } else if (closeAtHit && pointOnGateInterior(hit.point, gate)) {
      base.decision = 'jam'
      base.note = `几何相交与关门时刻 t=${hitClock.toFixed(3)}s 同刻，且命中线段内部 → 夹球未定`
    } else if (base.openAtHit) {
      base.decision = 'pass'
      base.note = `相交时刻 t=${hitClock.toFixed(3)}s 相位 ${gatePhaseAt(cfg, hitClock).toFixed(3)} 位于开启区间，门不参与碰撞 → 直通`
    } else {
      base.decision = 'bounce'
      base.note = `相交时刻 t=${hitClock.toFixed(3)}s 相位 ${gatePhaseAt(cfg, hitClock).toFixed(3)} 位于关闭区间，门是镜面 → 反射`
    }
    verdicts.push(base)
  }
  return verdicts.sort((a, b) => {
    if (a.hitT === null) return 1
    if (b.hitT === null) return -1
    return a.hitT - b.hitT
  })
}

/** Human-readable schedule summary used in labels and the UI. */
export function gateScheduleText(gate: GateConfig): string {
  return `T=${formatNum(gate.period)}s · φ=${formatNum(gate.phase)} · 开启[${formatNum(gate.openStart)}, ${formatNum(gate.openEnd)})`
}

export function formatNum(n: number, digits = 2): string {
  if (!Number.isFinite(n)) return String(n)
  return Number(n.toFixed(digits)).toString()
}

// Re-exported type convenience for consumers that want the switch shape.
export type { GateConfig }
