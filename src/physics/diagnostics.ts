import type { EngineOptions, Level, SimState } from './types'
import { fromAngle } from './geometry'
import { advanceBy, createEngine, createInitialState, validateLaunch } from './engine'
import type { BroadPhase } from './types'

export interface BroadPhaseRun {
  broadPhase: BroadPhase
  exactTests: number
  broadPhaseCandidates: number
  contacts: number
  status: SimState['status']
  time: number
  undetermined?: string
}

export interface ComparisonReport {
  levelId: string
  levelName: string
  obstacleCount: number
  scan: BroadPhaseRun
  bvh: BroadPhaseRun
  /** Percentage of exact tests avoided by the grouped index. */
  savedPercent: number
  identical: boolean
  note: string
}

const MAX_STEPS = 6000

/** Runs one shot under both broad phases using identical fixed quanta and state inputs. */
export function compareBroadPhases(
  level: Level,
  options: Partial<EngineOptions> = {},
): ComparisonReport {
  const scan = runOnce(level, 'scan', options)
  const bvh = runOnce(level, 'bvh', options)
  const identical = scan.status === bvh.status && scan.contacts === bvh.contacts
  const savedPercent =
    scan.exactTests === 0 ? 0 : Math.max(0, ((scan.exactTests - bvh.exactTests) / scan.exactTests) * 100)
  return {
    levelId: level.id,
    levelName: level.name,
    obstacleCount: level.table.obstacles.length,
    scan,
    bvh,
    savedPercent,
    identical,
    note:
      scan.exactTests === bvh.exactTests
        ? '两个宽相的精确求交次数相同（机关很少时网格退化为全表扫描）。'
        : `密集桌面下空间哈希避免了 ${savedPercent.toFixed(1)}% 的精确求交。`,
  }
}

function runOnce(level: Level, broadPhase: BroadPhase, options: Partial<EngineOptions>): BroadPhaseRun {
  const velocity = fromAngle(level.emitter.angleDeg, level.emitter.speed)
  const position = { x: level.emitter.x, y: level.emitter.y }
  const validation = validateLaunch(level.table, position, velocity)
  if (!validation.ok) {
    return {
      broadPhase,
      exactTests: 0,
      broadPhaseCandidates: 0,
      contacts: 0,
      status: 'contact-limit',
      time: 0,
      undetermined: validation.errors.join('；'),
    }
  }
  const state = createInitialState(position, velocity)
  const engine = createEngine(level.table, state, { ...options, broadPhase })
  const tick = engine.options.tickSeconds
  let steps = 0
  // Keep running until the shot resolves or a wall-clock-ish cap is reached.
  while (state.status === 'flying' && steps < MAX_STEPS) {
    advanceBy(engine, tick)
    steps += 1
  }
  return {
    broadPhase,
    exactTests: state.stats.exactTests,
    broadPhaseCandidates: state.stats.broadPhaseCandidates,
    contacts: state.contacts.length,
    status: state.status,
    time: state.time,
    undetermined: state.undetermined?.reason,
  }
}

/** Compares all supplied seed levels; used by the diagnostics panel. */
export function compareSeedLevels(levels: Level[], options: Partial<EngineOptions> = {}): ComparisonReport[] {
  return levels.map((level) => compareBroadPhases(level, options))
}
