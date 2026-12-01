import type {
  AnyEntity,
  BroadPhase,
  ContactRecord,
  DiscEntity,
  EngineOptions,
  SegmentEntity,
  SimState,
  SolverStats,
  Table,
  UndeterminedCandidate,
  UndeterminedInfo,
} from './types'
import {
  CONTACT_TIME_TOLERANCE,
  GEOMETRY_EPS,
  ZERO_TIME_EPS,
  allEntities,
} from './types'
import type { BroadPhaseIndex } from './space'
import { buildIndex } from './space'
import type { Vec2 } from './geometry'
import { distanceSq, length } from './geometry'
import type { RayHit } from './intersect'
import { isSegmentEntity } from './types'
import { insideEntity, rayDisc, raySegment, reflect } from './intersect'
import {
  GATE_EVENT_EPS,
  findGateJam,
  gateSegments,
  isGateOpenAtSegment,
  nextGateSwitch,
  switchesAt,
  validateGateConfig,
} from './gates'

export interface Engine {
  table: Table
  readonly options: EngineOptions
  index: BroadPhaseIndex
  state: SimState
  /** Rebuild the spatial index after the table's geometry changed. */
  rebuildIndex(): void
  /** Swap the geometry wholesale and rebuild index bounds (drag/edit safe). */
  replaceTable(nextTable: Table): void
}

export function createEngine(
  table: Table,
  state: SimState,
  options: Partial<EngineOptions> = {},
): Engine {
  const merged: EngineOptions = {
    broadPhase: options.broadPhase ?? 'bvh',
    tickSeconds: options.tickSeconds ?? 1 / 240,
    maxContactsPerTick: options.maxContactsPerTick ?? 1024,
  }
  const engine: Engine = {
    table,
    options: merged,
    index: buildIndex(table, merged.broadPhase),
    state,
    rebuildIndex() {
      engine.index = buildIndex(engine.table, engine.options.broadPhase)
    },
    replaceTable(nextTable: Table) {
      engine.table = nextTable
      engine.index = buildIndex(engine.table, engine.options.broadPhase)
    },
  }
  return engine
}

export function createInitialState(position: Vec2, velocity: Vec2, clockOffset = 0): SimState {
  return {
    time: 0,
    clockOffset,
    pos: { x: position.x, y: position.y },
    vel: { x: velocity.x, y: velocity.y },
    status: 'flying',
    contacts: [],
    nextContactIndex: 0,
    undetermined: null,
    stats: { exactTests: 0, broadPhaseCandidates: 0, events: 0, gateSwitches: 0 },
    skipEntityId: null,
    skipAtTime: -Infinity,
    skipWindow: ZERO_TIME_EPS,
    startedInExit: false,
    limitReason: null,
  }
}

interface HitCandidate {
  entity: AnyEntity
  hit: RayHit
  /** True for an excluded zero-time re-contact of the just-hit surface. */
  recontact: boolean
}

export interface NextContactResult {
  next: HitCandidate | null
  undetermined: UndeterminedInfo | null
  exactTests: number
  candidates: number
}

export interface FindContactOptions {
  /**
   * Only accept hits whose ray parameter (flight seconds from `state.pos`) is
   * within this horizon. Used by the gate event loop to stay inside one
   * constant-state calendar segment.
   */
  horizon?: number
  /**
   * Gate segment ids that are closed (solid mirrors) for the upcoming
   * interval. Gate entities absent from this set are open and skipped. When
   * omitted, every segment — including gates — is tested as a static surface
   * (legacy direct-query behaviour).
   */
  solidGateIds?: ReadonlySet<string>
}

/**
 * Exact next-contact query. Every entity that the broad phase considers
 * possible is tested with an analytic ray/surface solve, so a fast marble can
 * never cross a thin barrier between two sampled positions. The earliest
 * contact wins unless several surfaces are touched within CONTACT_TIME_TOLERANCE,
 * in which case the query returns "undetermined" instead of picking an order.
 *
 * The one-shot `skipEntityId` excludes the immediately preceding surface's
 * zero-time re-contact (the marble starts exactly on it after a reflection).
 */
export function findNextContact(
  table: Table,
  state: SimState,
  index: BroadPhaseIndex,
  options: FindContactOptions = {},
): NextContactResult {
  const origin = state.pos
  const vel = state.vel
  if (vel.x === 0 && vel.y === 0) {
    return { next: null, undetermined: null, exactTests: 0, candidates: 0 }
  }
  const fullHorizon = computeHorizon(table, origin, vel)
  const horizon =
    options.horizon !== undefined && Number.isFinite(options.horizon)
      ? Math.min(fullHorizon, Math.max(0, options.horizon))
      : fullHorizon
  const broad = index.candidates(origin, vel, horizon)
  let exactTests = 0
  const real: HitCandidate[] = []
  const excluded: HitCandidate[] = []

  // The zero-time re-contact exclusion applies only while the marble still
  // sits on the surface it just left. Once the origin has moved off the
  // surface (any non-collinear departure), the recorded surface is a normal
  // target again. This makes a bounce exactly on a quantum boundary safe:
  // the next tick's first query starts at the surface and still excludes it.
  let skipEntityId: string | null = state.skipEntityId
  if (skipEntityId) {
    const skipEntity = allEntities(table).find((e) => e.id === skipEntityId)
    if (!skipEntity || !pointOnSurface(origin, skipEntity)) skipEntityId = null
  }

  for (const entity of broad) {
    // Time-varying gates: inside a calendar segment their state is constant;
    // open gates simply do not exist for collision in this interval.
    if (
      isSegmentEntity(entity) &&
      entity.gate &&
      options.solidGateIds &&
      !options.solidGateIds.has(entity.id)
    ) {
      continue
    }
    exactTests += 1
    const hit = solveEntity(entity, origin, vel)
    if (!hit) continue
    // Query starts at t=0: hits slightly before 0 are floating-point
    // re-detections of the surface we are standing on.
    if (hit.t < -ZERO_TIME_EPS) continue
    if (hit.t < 0) hit.t = 0
    // The event loop only asks for contacts inside the current segment.
    if (options.horizon !== undefined && hit.t > options.horizon + CONTACT_TIME_TOLERANCE) {
      continue
    }
    if (skipEntityId === entity.id) {
      excluded.push({ entity, hit, recontact: true })
      continue
    }
    real.push({ entity, hit, recontact: false })
  }

  if (real.length === 0) {
    return { next: null, undetermined: null, exactTests, candidates: broad.length }
  }

  real.sort((a, b) => a.hit.t - b.hit.t)
  const nearest = real[0]
  const t0 = nearest.hit.t
  const nearSet = real.filter((h) => h.hit.t - t0 <= CONTACT_TIME_TOLERANCE)

  const reasons: string[] = []
  for (const h of nearSet) {
    if (h.hit.endpoint) reasons.push('线段端点命中：命中的是端点，法线方向不能确定')
    if (h.hit.indeterminateNormal) reasons.push('法线不能确定（共线或退化接触）')
  }
  const hasAmbiguous = nearSet.some((h) => h.hit.endpoint || h.hit.indeterminateNormal)

  if (nearSet.length > 1 && !hasAmbiguous) {
    reasons.push(
      `同一时刻（时间差 ≤ ${CONTACT_TIME_TOLERANCE} 秒）有 ${nearSet.length} 处接触，先后顺序未定`,
    )
  }

  // If the just-hit surface would be touched again at this same instant,
  // the only legally excludable one is that re-contact. Any *other* real
  // surface within 1e-9 s of the previous contact is a simultaneity case.
  if (excluded.length > 0 && t0 <= CONTACT_TIME_TOLERANCE) {
    reasons.push('上一处接触后 1e-9 秒内又发生接触，顺序不能确定')
    nearSet.push(...excluded)
  }

  if (reasons.length > 0) {
    const all = [...nearSet].sort((a, b) => a.hit.t - b.hit.t)
    const undetermined: UndeterminedInfo = {
      time: Math.min(...all.map((h) => h.hit.t)),
      reason: reasons[0],
      windowSeconds: Math.max(...all.map((h) => h.hit.t)) - Math.min(...all.map((h) => h.hit.t)),
      candidates: all.map<UndeterminedCandidate>((h) => ({
        entityId: h.entity.id,
        entityKind: h.entity.kind,
        entityName: labelOf(h.entity),
        time: h.hit.t,
        point: h.hit.point,
        normal: h.hit.normal,
        reason: h.recontact ? '刚发生的零时间接触（已按规则排除）' : reasons[0],
        tangent: h.hit.tangent,
      })),
    }
    return { next: null, undetermined, exactTests, candidates: broad.length }
  }

  return { next: nearest, undetermined: null, exactTests, candidates: broad.length }
}

/** True when the point lies on the surface of the entity (boundary). */
function pointOnSurface(p: Vec2, entity: AnyEntity): boolean {
  if (!isSegmentEntity(entity)) {
    const d = Math.hypot(p.x - entity.center.x, p.y - entity.center.y)
    return Math.abs(d - entity.radius) <= 1e-7
  }
  const abx = entity.b.x - entity.a.x
  const aby = entity.b.y - entity.a.y
  const len = Math.hypot(abx, aby)
  if (len === 0) return false
  const u = ((p.x - entity.a.x) * abx + (p.y - entity.a.y) * aby) / (len * len)
  if (u < -1e-9 || u > 1 + 1e-9) return false
  const qx = entity.a.x + abx * u
  const qy = entity.a.y + aby * u
  return Math.hypot(p.x - qx, p.y - qy) <= 1e-7
}

function solveEntity(entity: AnyEntity, origin: Vec2, vel: Vec2): RayHit | null {
  if (entity.kind === 'wall' || entity.kind === 'segment') {
    return raySegment(origin, vel, entity as SegmentEntity, 0)
  }
  return rayDisc(origin, vel, entity as DiscEntity, 0)
}

function computeHorizon(table: Table, origin: Vec2, vel: Vec2): number {
  const speed = length(vel)
  if (speed === 0) return 0
  const diag = Math.hypot(table.width, table.height)
  const d = Math.hypot(origin.x - table.width / 2, origin.y - table.height / 2) + diag
  return (1.5 * d) / speed
}

function labelOf(entity: AnyEntity): string {
  if (entity.name) return entity.name
  if (entity.kind === 'wall') return '边界'
  if (entity.kind === 'exit') return '出口'
  if (entity.kind === 'disc') return '圆盘'
  return '线段'
}

export interface AdvanceResult {
  contact: ContactRecord | null
  undetermined: UndeterminedInfo | null
}

/**
 * Advances physical time by exactly dt seconds. Contacts are resolved at
 * their exact instants; the marble never tunnels through a thin segment,
 * because intersection is solved analytically rather than sampled.
 *
 * The render loop is irrelevant here: the caller supplies fixed physical
 * quanta. Repeated single-step requests advance the same total amount.
 */
export function advanceBy(engine: Engine, dt: number): AdvanceResult {
  const state = engine.state
  if (!(dt >= 0)) throw new Error('advanceBy requires dt >= 0')
  if (state.status === 'won' || state.status === 'undetermined' || state.status === 'contact-limit') {
    return { contact: null, undetermined: state.undetermined }
  }
  if (dt === 0) return { contact: null, undetermined: null }

  const budget = engine.options.maxContactsPerTick
  const targetTime = state.time + dt
  const targetClock = targetTime + state.clockOffset
  const gates = gateSegments(engine.table)
  let lastContact: ContactRecord | null = null
  let contactsThisTick = 0
  let eventIterations = 0

  while (true) {
    const remaining = targetTime - state.time
    if (remaining <= ZERO_TIME_EPS) {
      // Finish the quantum without losing the sub-epsilon remainder. The
      // render loop never decides physics; only fixed quanta do. A switch sync
      // may have anchored state.time to an exact event a hair past the quantum
      // target in float, so never move the clock backwards.
      if (remaining > 0) state.pos = pointAhead(state.pos, state.vel, remaining)
      state.time = Math.max(state.time, targetTime)
      return { contact: lastContact, undetermined: null }
    }

    const clockNow = state.time + state.clockOffset

    // Compare the next spatial contact (resolved below) against the next
    // relevant gate state change. The union of all gate switch instants splits
    // the timeline into calendar segments inside which every gate's open/closed
    // state is constant, so the contact query can be horizon-capped and only
    // closed gates are offered as solid surfaces.
    const nextSw = gates.length > 0 ? nextGateSwitch(gates, clockNow) : null
    const switchWithinTarget = nextSw !== null && nextSw.time <= targetClock + GATE_EVENT_EPS
    const segmentEndClock = switchWithinTarget && nextSw ? nextSw.time : targetClock
    const segmentHorizon = Math.max(0, segmentEndClock - clockNow)

    // Gates closed at the segment start are mirrors for the whole interval.
    // The snapped predicate absorbs ~1e-15 drift from quantum accumulation so
    // a gate that just switched open at the boundary is not treated as solid.
    const solidGateIds = new Set<string>()
    for (const gate of gates) {
      if (!isGateOpenAtSegment(gate.gate!, clockNow)) solidGateIds.add(gate.id)
    }

    const result = findNextContact(engine.table, state, engine.index, {
      horizon: segmentHorizon,
      solidGateIds,
    })
    // The re-contact exclusion is released by the next query automatically
    // (findNextContact drops it as soon as the marble has left the surface),
    // so no unconditional clearing happens here.
    state.stats.exactTests += result.exactTests
    state.stats.broadPhaseCandidates += result.candidates

    if (result.undetermined) {
      state.pos = pointAhead(state.pos, state.vel, result.undetermined.time)
      state.time += result.undetermined.time
      state.status = 'undetermined'
      state.undetermined = result.undetermined
      return { contact: lastContact, undetermined: result.undetermined }
    }

    const contactT = result.next?.hit.t ?? null
    const contactTiedToSwitch =
      nextSw !== null &&
      switchWithinTarget &&
      contactT !== null &&
      Math.abs(contactT - segmentHorizon) <= CONTACT_TIME_TOLERANCE
    const contactBeyondSegment =
      contactT !== null && contactT > segmentHorizon + CONTACT_TIME_TOLERANCE

    // A gate switch is the next event when no spatial contact occurs inside
    // the current segment, or when a contact is tied with the switch instant.
    // Rule at equal timestamps: apply ALL gate state changes first, then
    // adjudicate the ball contact. This is also where a door closing on a
    // marble exactly inside its segment becomes "jammed, undetermined".
    if (
      nextSw !== null &&
      switchWithinTarget &&
      (contactT === null || contactTiedToSwitch || contactBeyondSegment)
    ) {
      const delta = nextSw.time - clockNow
      if (delta > ZERO_TIME_EPS) {
        state.pos = pointAhead(state.pos, state.vel, delta)
        state.time = nextSw.time - state.clockOffset
      }
      const at = switchesAt(engine.table, nextSw.time)
      state.stats.gateSwitches += at.length
      const jam = findGateJam(engine.table, state, at)
      if (jam) {
        state.status = 'undetermined'
        state.undetermined = jam
        return { contact: lastContact, undetermined: jam }
      }
      eventIterations += 1
      if (eventIterations > 100000) {
        state.status = 'contact-limit'
        state.limitReason = '门控事件循环超过安全阀（不属于物理模型）'
        return { contact: lastContact, undetermined: null }
      }
      continue
    }

    if (!result.next) {
      // No contact and no gate switch before this quantum boundary: coast.
      // Closed tables always produce a wall hit within the horizon; this
      // branch only guards numerical corner cases.
      state.pos = pointAhead(state.pos, state.vel, remaining)
      state.time = targetTime
      return { contact: lastContact, undetermined: null }
    }

    const candidate = result.next
    const hitTime = candidate.hit.t

    if (hitTime > remaining) {
      // Contact lies beyond this quantum boundary: coast to the boundary.
      state.pos = pointAhead(state.pos, state.vel, remaining)
      state.time = targetTime
      return { contact: lastContact, undetermined: null }
    }

    // Move exactly to the contact instant.
    state.pos = pointAhead(state.pos, state.vel, hitTime)
    state.time += hitTime

    const entity = candidate.entity
    const isExit = entity.kind === 'exit'
    const incoming: Vec2 = { x: state.vel.x, y: state.vel.y }
    let outgoing: Vec2 = incoming
    let success = false

    if (isExit) {
      success = true
    } else if (candidate.hit.tangent) {
      // A grazing disc touch is recorded but does not change velocity.
      outgoing = incoming
    } else {
      outgoing = reflect(incoming, candidate.hit.normal)
    }

    const contact: ContactRecord = {
      index: state.nextContactIndex,
      time: state.time,
      entityId: entity.id,
      entityKind: entity.kind,
      entityName: labelOf(entity),
      point: { x: state.pos.x, y: state.pos.y },
      normal: { x: candidate.hit.normal.x, y: candidate.hit.normal.y },
      incoming,
      outgoing,
      tangent: candidate.hit.tangent,
      success,
      exactTests: result.exactTests,
      broadPhaseCandidates: result.candidates,
      clockTime: state.time + state.clockOffset,
    }
    state.contacts.push(contact)
    state.nextContactIndex += 1
    state.stats.events += 1
    lastContact = contact
    contactsThisTick += 1

    if (success) {
      state.status = 'won'
      return { contact, undetermined: null }
    }

    state.vel = outgoing
    // Exclude exactly this surface for the immediately following query.
    state.skipEntityId = entity.id
    state.skipAtTime = state.time

    if (contactsThisTick > budget) {
      state.status = 'contact-limit'
      state.limitReason = `单次推进超过 ${budget} 次接触（安全阀，不属于物理模型）`
      return { contact, undetermined: null }
    }
  }
}

function pointAhead(origin: Vec2, vel: Vec2, dt: number): Vec2 {
  return { x: origin.x + vel.x * dt, y: origin.y + vel.y * dt }
}

/** Validates the launch point against all solid entities and the exit rule. */
export function validateLaunch(
  table: Table,
  pos: Vec2,
  vel: Vec2,
): { ok: boolean; errors: string[]; startsInExit: boolean } {
  const errors: string[] = []
  const eps = 1e-9
  if (pos.x < -eps || pos.x > table.width + eps || pos.y < -eps || pos.y > table.height + eps) {
    errors.push('发射点超出桌面范围')
  }
  if (vel.x === 0 && vel.y === 0) errors.push('发射速度不能为零')
  if (!(table.exit.radius > 0)) errors.push('出口半径必须为正数')
  const exitDist = Math.hypot(pos.x - table.exit.center.x, pos.y - table.exit.center.y)
  // Touching the exit is success; a launch point on or inside the exit wins
  // immediately (the exit is an absorbing disc, not a solid obstacle).
  const startsInExit = exitDist <= table.exit.radius + GEOMETRY_EPS
  for (const entity of allEntities(table)) {
    if (entity.kind === 'exit') continue
    if (entity.kind === 'disc' || entity.kind === 'segment') {
      const entityProblem = validateEntity(entity)
      if (entityProblem) errors.push(entityProblem)
      if (isSegmentEntity(entity) && entity.gate) {
        const gateProblem = validateGateConfig(entity.gate)
        if (gateProblem) errors.push(`挡门「${labelOf(entity)}」：${gateProblem}`)
      }
    }
    if (insideEntity(pos, entity)) {
      errors.push(`发射点位于实体「${labelOf(entity)}」内部或其边界上`)
      break
    }
  }
  return { ok: errors.length === 0, errors, startsInExit }
}

export function validateEntity(entity: SegmentEntity | DiscEntity): string | null {
  if (!isSegmentEntity(entity)) {
    if (!(entity.radius > 0)) return '圆盘半径必须为正数'
    if (!Number.isFinite(entity.center.x) || !Number.isFinite(entity.center.y)) return '圆盘中心坐标无效'
    return null
  }
  const d = Math.hypot(entity.b.x - entity.a.x, entity.b.y - entity.a.y)
  if (d < 1e-9) return '线段端点必须互不相同'
  if (
    !Number.isFinite(entity.a.x) ||
    !Number.isFinite(entity.a.y) ||
    !Number.isFinite(entity.b.x) ||
    !Number.isFinite(entity.b.y)
  ) {
    return '线段端点坐标无效'
  }
  return null
}

/** Compares the recorded bounce sequence for save/restore determinism. */
export function sameContactSequence(a: SimState, b: SimState): boolean {
  if (a.status !== b.status) return false
  if (a.contacts.length !== b.contacts.length) return false
  if (Math.abs(a.time - b.time) > CONTACT_TIME_TOLERANCE) return false
  return a.contacts.every((c, i) => {
    const d = b.contacts[i]
    return (
      c.index === d.index &&
      c.entityKind === d.entityKind &&
      c.tangent === d.tangent &&
      c.success === d.success &&
      Math.abs(c.time - d.time) <= CONTACT_TIME_TOLERANCE &&
      distanceSq(c.point, d.point) <= 1e-12
    )
  })
}

export function statsOf(state: SimState): SolverStats {
  return { ...state.stats }
}

export function broadPhaseLabel(kind: BroadPhase): string {
  return kind === 'bvh' ? '空间哈希（稀疏精确求交）' : '逐个扫描（全量精确求交）'
}
