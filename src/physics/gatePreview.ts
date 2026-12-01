import type { Level, SimStatus, UndeterminedInfo } from './types'
import { startShot } from './shot'
import { advanceBy } from './engine'
import { planGateQueries, type GateQueryVerdict } from './gates'
import { createInitialState } from './engine'
import { fromAngle } from './geometry'

/**
 * Headless evaluation of one planned launch at an absolute gate-clock moment
 * t*. The full ball path is advanced with the same event-aware engine as the
 * interactive run; no wall clock or rendering is involved.
 */
export interface LaunchPreview {
  launchClock: number
  ok: boolean
  errors: string[]
  status: SimStatus | 'error'
  /** Flight-elapsed time at termination/cap (seconds). */
  flightTime: number
  /** Absolute gate-clock time at termination/cap. */
  absoluteTime: number
  /** Gate contacts actually recorded (with absolute clock times). */
  gateContacts: Array<{
    entityId: string
    entityName: string
    flightTime: number
    clockTime: number
    outcome: 'reflect' | 'tangent'
  }>
  won: boolean
  jam: UndeterminedInfo | null
  gateSwitches: number
  /** Per-gate comparison for the initial straight ray (same angle, t*). */
  queries: GateQueryVerdict[]
  /** Short human-readable outcome headline for the comparison table. */
  headline: string
}

const PREVIEW_CHUNK = 0.25
const PREVIEW_MAX_FLIGHT = 12

export function previewLaunch(level: Level, launchClock: number): LaunchPreview {
  const started = startShot({ level, launchClock, options: { broadPhase: 'bvh' } })
  if (!started.ok || !started.session) {
    return {
      launchClock,
      ok: false,
      errors: started.errors,
      status: 'error',
      flightTime: 0,
      absoluteTime: launchClock,
      gateContacts: [],
      won: false,
      jam: null,
      gateSwitches: 0,
      queries: [],
      headline: `无法发射：${started.errors.join('；')}`,
    }
  }
  const session = started.session
  const engine = session.engine

  // The initial-ray per-gate query uses the launch state at t*.
  const launchState = createInitialState(
    { x: level.emitter.x, y: level.emitter.y },
    fromAngle(level.emitter.angleDeg, level.emitter.speed),
    launchClock,
  )
  const queries = planGateQueries(level.table, launchState)

  let guard = 0
  while (engine.state.status === 'flying' && engine.state.time < PREVIEW_MAX_FLIGHT && guard < 4000) {
    advanceBy(engine, PREVIEW_CHUNK)
    guard += 1
  }

  const state = engine.state
  const gateContacts = state.contacts
    .filter((c) => {
      const obstacle = level.table.obstacles.find((o) => o.id === c.entityId)
      return Boolean(obstacle && obstacle.kind === 'segment' && 'gate' in obstacle && obstacle.gate)
    })
    .map((c) => ({
      entityId: c.entityId,
      entityName: c.entityName,
      flightTime: c.time,
      clockTime: c.clockTime ?? c.time + launchClock,
      outcome: c.tangent ? ('tangent' as const) : ('reflect' as const),
    }))

  const won = state.status === 'won'
  const jam = state.status === 'undetermined' ? state.undetermined : null
  let headline: string
  if (won) {
    headline = `进洞成功（飞行 ${state.time.toFixed(2)}s）`
  } else if (jam) {
    const jamGate = jam.candidates[0]?.entityName ?? '挡门'
    headline = `夹球未定：${jamGate} @门钟 ${(state.time + state.clockOffset).toFixed(2)}s`
  } else if (state.status === 'contact-limit') {
    headline = '接触安全阀触发'
  } else if (gateContacts.length > 0) {
    const first = gateContacts[0]
    headline = `被「${first.entityName}」关闭镜面反射 @门钟 ${first.clockTime.toFixed(2)}s`
  } else {
    headline = `飞行 ${state.time.toFixed(1)}s 未决（预览上限）`
  }

  return {
    launchClock,
    ok: true,
    errors: [],
    status: state.status,
    flightTime: state.time,
    absoluteTime: state.time + state.clockOffset,
    gateContacts,
    won,
    jam,
    gateSwitches: state.stats.gateSwitches,
    queries,
    headline,
  }
}

/** Runs the same launch angle at a list of absolute launch moments. */
export function compareLaunchTimes(level: Level, times: number[]): LaunchPreview[] {
  return times.map((t) => previewLaunch(level, t))
}

/** Convenience preset scan used by the timing card. */
export const DEFAULT_LAUNCH_SCAN: number[] = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5]
