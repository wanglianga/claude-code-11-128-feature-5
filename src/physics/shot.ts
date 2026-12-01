import type {
  ContactRecord,
  EngineOptions,
  EmitterSettings,
  Level,
  SaveRecord,
  ShotSummary,
  SimState,
  Table,
} from './types'
import { DEFAULT_ENGINE_OPTIONS, cloneSimState, cloneTable } from './types'
import type { Vec2 } from './geometry'
import { fromAngle, uid } from './geometry'
import type { AdvanceResult, Engine } from './engine'
import { advanceBy, createEngine, createInitialState, validateLaunch } from './engine'

export type PlayPhase = 'ready' | 'playing' | 'paused' | 'won' | 'undetermined' | 'contact-limit'

export interface ShotSession {
  levelId: string
  levelName: string
  levelVersion: number
  /** Frozen copy of the geometry at shot start. Edits require a new shot. */
  table: Table
  emitter: EmitterSettings
  engine: Engine
  phase: PlayPhase
  stepCount: number
  lastResult: AdvanceResult | null
}

export interface StartShotOptions {
  level: Level
  emitter?: EmitterSettings
  options?: Partial<EngineOptions>
  /**
   * Absolute gate-clock moment t* at which the launch happens. The gate
   * schedule is evaluated at `clockOffset + flightTime`; default 0 keeps the
   * historical behaviour (schedule axis starts at the shot). Alias `launchTime`
   * is accepted for clarity.
   */
  launchClock?: number
  launchTime?: number
}

export interface StartShotResult {
  ok: boolean
  errors: string[]
  session?: ShotSession
  startedInExit?: boolean
}

/**
 * Starts a shot. The table is deep-copied here and never rebound to the live
 * editor state, so moving an obstacle afterwards cannot change this run. A
 * launch point inside a solid or on a boundary is rejected; a launch point
 * inside the exit wins immediately.
 */
export function startShot({
  level,
  emitter,
  options,
  launchClock,
  launchTime,
}: StartShotOptions): StartShotResult {
  return startShotFromTable(level.table, emitter ?? level.emitter, {
    levelId: level.id,
    levelName: level.name,
    levelVersion: level.version,
    options,
    launchClock: launchClock ?? launchTime ?? 0,
  })
}

/** Starts a shot from a specific table snapshot (used by restart, which must not see live edits). */
export function startShotFromTable(
  sourceTable: Table,
  emitter: EmitterSettings,
  meta: {
    levelId: string
    levelName: string
    levelVersion: number
    options?: Partial<EngineOptions>
    /** Absolute gate-clock time at flight t=0 (the chosen launch moment t*). */
    launchClock?: number
  },
): StartShotResult {
  const settings = emitter
  const table = cloneTable(sourceTable)
  const velocity = fromAngle(settings.angleDeg, settings.speed)
  const position: Vec2 = { x: settings.x, y: settings.y }
  const validation = validateLaunch(table, position, velocity)
  if (!validation.ok) {
    return { ok: false, errors: validation.errors }
  }

  const engineOptions: Partial<EngineOptions> = { ...DEFAULT_ENGINE_OPTIONS, ...meta.options }
  const state = createInitialState(position, velocity, meta.launchClock ?? 0)

  if (validation.startsInExit) {
    // Already inside the exit: immediate success, no crossing needed.
    state.startedInExit = true
    state.status = 'won'
    state.contacts.push({
      index: 0,
      time: 0,
      entityId: 'exit',
      entityKind: 'exit',
      entityName: '出口',
      point: { x: position.x, y: position.y },
      normal: { x: 0, y: 0 },
      incoming: { x: velocity.x, y: velocity.y },
      outgoing: { x: velocity.x, y: velocity.y },
      tangent: false,
      success: true,
      exactTests: 0,
      broadPhaseCandidates: 0,
      clockTime: state.clockOffset,
    })
    state.nextContactIndex = 1
  }

  const engine = createEngine(table, state, engineOptions)
  return {
    ok: true,
    errors: [],
    startedInExit: validation.startsInExit,
    session: {
      levelId: meta.levelId,
      levelName: meta.levelName,
      levelVersion: meta.levelVersion,
      table,
      emitter: { ...settings },
      engine,
      phase: validation.startsInExit ? 'won' : 'ready',
      stepCount: 0,
      lastResult: null,
    },
  }
}

/**
 * Restarts from the shot's frozen table and emitter, never from the live edit
 * document. Together with fixed quanta this guarantees the same bounce order.
 *
 * The table-wide gate clock is NOT reset: the restarted shot keeps the same
 * absolute launch-clock offset as the original session, so every gate has the
 * same phase at the same flight instant (the retry button must not restart
 * the whole table's gate periods).
 */
export function restartShot(session: ShotSession, options?: Partial<EngineOptions>): StartShotResult {
  return startShotFromTable(session.table, session.emitter, {
    levelId: session.levelId,
    levelName: session.levelName,
    levelVersion: session.levelVersion,
    options: options ?? session.engine.options,
    launchClock: session.engine.state.clockOffset ?? 0,
  })
}

/** Restores a session from a save; the recorded contact sequence is retained. */
export function restoreSession(save: SaveRecord, phase: PlayPhase): ShotSession {
  const options: EngineOptions = { ...DEFAULT_ENGINE_OPTIONS, ...save.options }
  const state = cloneSimState(save.state)
  // Older saves predate the gate clock; fall back to the saved top-level offset.
  if (typeof state.clockOffset !== 'number' || !Number.isFinite(state.clockOffset)) {
    state.clockOffset = save.clockOffset ?? 0
  }
  const engine = createEngine(cloneTable(save.table), state, options)
  return {
    levelId: save.levelId,
    levelName: save.levelName,
    levelVersion: save.levelVersion,
    table: cloneTable(save.table),
    emitter: { ...save.emitter },
    engine,
    phase,
    stepCount: 0,
    lastResult: { contact: null, undetermined: state.undetermined },
  }
}

/**
 * One physics step. It advances exactly the configured physical quantum
 * regardless of how many frames the renderer drew. Stepping while paused
 * therefore means one quantum per press — never more, never less.
 */
export function stepSession(session: ShotSession): AdvanceResult {
  if (session.phase === 'won' || session.phase === 'undetermined' || session.phase === 'contact-limit') {
    return session.lastResult ?? { contact: null, undetermined: null }
  }
  const result = advanceBy(session.engine, session.engine.options.tickSeconds)
  session.stepCount += 1
  session.lastResult = result
  session.phase = phaseFromState(session.engine.state, session.phase)
  return result
}

export function phaseFromState(state: SimState, current: PlayPhase): PlayPhase {
  switch (state.status) {
    case 'won':
      return 'won'
    case 'undetermined':
      return 'undetermined'
    case 'contact-limit':
      return 'contact-limit'
    default:
      return 'playing'
  }
  return current
}

export function summaryOf(session: ShotSession): ShotSummary {
  const state = session.engine.state
  return {
    levelId: session.levelId,
    levelName: session.levelName,
    levelVersion: session.levelVersion,
    time: state.time,
    status: state.status,
    contactCount: state.contacts.length,
    stats: { ...state.stats },
  }
}

/**
 * Builds a save record. It captures physical time, position, velocity, the
 * next contact index, the full bounce log, and the level version.
 */
export function makeSave(session: ShotSession, label: string, createdAt: number): SaveRecord {
  const state = session.engine.state
  const options = session.engine.options
  return {
    id: uid(),
    createdAt,
    label,
    levelId: session.levelId,
    levelName: session.levelName,
    levelVersion: session.levelVersion,
    table: cloneTable(session.table),
    emitter: { ...session.emitter },
    state: cloneSimState(state),
    options: { ...options },
    clockOffset: state.clockOffset,
    absoluteTime: state.time + state.clockOffset,
    snapshotFrozen: true,
  }
}

export function contactLog(contacts: ContactRecord[], limit = 30): ContactRecord[] {
  return contacts.slice(-limit)
}
