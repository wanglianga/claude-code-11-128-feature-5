import { describe, expect, it } from 'vitest'
import type { GateConfig, Level, SegmentEntity, Table } from '../src/physics/types'
import { advanceBy, createEngine, createInitialState } from '../src/physics/engine'
import {
  buildMergedCalendar,
  gateBandSegments,
  gatePhaseAt,
  isGateOpenAt,
  isGateOpenAtSegment,
  nextGateSwitch,
  planGateQueries,
  sanitizeGateConfig,
  validateGateConfig,
} from '../src/physics/gates'
import { createGateLevel, createSeedLevels, GATE_DEMO_LAUNCH_TIMES } from '../src/levels/levels'
import { previewLaunch } from '../src/physics/gatePreview'
import { makeSave, restartShot, restoreSession, startShot, stepSession } from '../src/physics/shot'
import { setGateConfig } from '../src/state/edits'

/** The exact schedule from the task statement: x=5 door, T=4, φ=0, open [1,3). */
const CANON: GateConfig = { period: 4, phase: 0, openStart: 1, openEnd: 3 }

/** Literal task fixture (door at x=5, ball at x=0, speed 1) for the query planner. */
function specTable(): Table {
  return {
    width: 20,
    height: 20,
    exit: { center: { x: 19, y: 19 }, radius: 1 },
    obstacles: [
      { id: 'g', kind: 'segment', name: '门x=5', a: { x: 5, y: 0 }, b: { x: 5, y: 20 }, gate: CANON },
    ],
  }
}

/**
 * Interior equivalent that preserves the task's timing exactly: the ball starts
 * 5 desk-units left of the door and moves at 1 unit/s, so the geometric
 * crossing is always flight time τ=5 and the absolute hit clock is t* + 5
 * (5 / 7.5 / 7 for launch moments 0 / 2.5 / 2).
 */
function corridorTable(): Table {
  return {
    width: 960,
    height: 600,
    exit: { center: { x: 900, y: 560 }, radius: 20 },
    obstacles: [
      { id: 'g', kind: 'segment', name: '题面样例门', a: { x: 105, y: 200 }, b: { x: 105, y: 400 }, gate: CANON },
    ],
  }
}

function canonLevel(): Level {
  return {
    id: 'canon',
    name: '题面样例',
    version: 1,
    tag: 'gates',
    description: '',
    table: corridorTable(),
    emitter: { x: 100, y: 300, angleDeg: 0, speed: 1 },
  }
}

function runTicked(launchClock: number, cap = 12) {
  const state = createInitialState({ x: 100, y: 300 }, { x: 1, y: 0 }, launchClock)
  const engine = createEngine(corridorTable(), state, { broadPhase: 'scan' })
  let guard = 0
  while (state.status === 'flying' && state.time < cap && guard < 20000) {
    advanceBy(engine, 1 / 240)
    guard += 1
  }
  return state
}

function runCoarse(launchClock: number, dt = 10) {
  const state = createInitialState({ x: 100, y: 300 }, { x: 1, y: 0 }, launchClock)
  const engine = createEngine(corridorTable(), state, { broadPhase: 'scan' })
  advanceBy(engine, dt)
  return state
}

describe('gate schedule math (t - φ mod T, half-open interval)', () => {
  it('judges the canonical door at every task-cited instant', () => {
    // t=0: phase 0 -> closed
    expect(gatePhaseAt(CANON, 0)).toBeCloseTo(0, 12)
    expect(isGateOpenAt(CANON, 0)).toBe(false)
    // t=1: open-start edge, left-closed -> open
    expect(isGateOpenAt(CANON, 1)).toBe(true)
    // t=2 and t=2.5: inside [1,3) -> open
    expect(isGateOpenAt(CANON, 2)).toBe(true)
    expect(isGateOpenAt(CANON, 2.5)).toBe(true)
    // t=3: open-end edge, right-open -> closed
    expect(isGateOpenAt(CANON, 3)).toBe(false)
    // t=5: phase 1 of the next period -> open (the t*=0 shot arrives here)
    expect(gatePhaseAt(CANON, 5)).toBeCloseTo(1, 12)
    expect(isGateOpenAt(CANON, 5)).toBe(true)
    // t=7: phase 3 = closing instant -> closed
    expect(gatePhaseAt(CANON, 7)).toBeCloseTo(3, 12)
    expect(isGateOpenAt(CANON, 7)).toBe(false)
    // t=7.5: phase 3.5 -> closed (the t*=2.5 shot is blocked here)
    expect(gatePhaseAt(CANON, 7.5)).toBeCloseTo(3.5, 12)
    expect(isGateOpenAt(CANON, 7.5)).toBe(false)
  })

  it('handles negative phase offsets with Euclidean modulo', () => {
    const g: GateConfig = { period: 4, phase: -1, openStart: 1, openEnd: 3 }
    // mod(0 - (-1), 4) = 1 -> open
    expect(gatePhaseAt(g, 0)).toBeCloseTo(1, 12)
    expect(isGateOpenAt(g, 0)).toBe(true)
  })

  it('validates and sanitizes authoring configs', () => {
    expect(validateGateConfig({ period: 0, phase: 0, openStart: 1, openEnd: 3 })).toBeTruthy()
    expect(validateGateConfig({ period: 4, phase: 0, openStart: 2, openEnd: 1 })).toBeTruthy()
    expect(validateGateConfig({ period: 4, phase: 0, openStart: -1, openEnd: 3 })).toBeTruthy()
    expect(validateGateConfig(CANON)).toBeNull()
    const fixed = sanitizeGateConfig({ period: -3, openStart: 9, openEnd: 1 })
    expect(fixed.period).toBeGreaterThan(0)
    expect(fixed.openStart).toBeLessThan(fixed.openEnd)
    expect(fixed.openEnd).toBeLessThanOrEqual(fixed.period)
    // Segment-state classification tolerates quantum drift at boundaries.
    expect(isGateOpenAtSegment(CANON, 1 - 2e-15)).toBe(true)
    expect(isGateOpenAtSegment(CANON, 3 + 2e-15)).toBe(false)
  })
})

describe('canonical three launch moments through the engine', () => {
  it('t*=0: arrival at clock t=5 (phase 1) passes the open door', () => {
    for (const run of [runTicked(0), runCoarse(0)]) {
      const gateContacts = run.contacts.filter((c) => c.entityId === 'g')
      expect(gateContacts).toHaveLength(0)
      // Ball crossed x=105 and keeps flying right.
      expect(run.pos.x).toBeGreaterThan(106)
      expect(run.status).toBe('flying')
    }
  })

  it('t*=2.5: arrival at clock t=7.5 (phase 3.5) hits the closed mirror', () => {
    for (const run of [runTicked(2.5), runCoarse(2.5)]) {
      const gateContacts = run.contacts.filter((c) => c.entityId === 'g')
      expect(gateContacts).toHaveLength(1)
      const hit = gateContacts[0]
      expect(hit.time).toBeCloseTo(5, 6) // flight τ = distance/speed = 5
      expect(hit.clockTime ?? hit.time + 2.5).toBeCloseTo(7.5, 6)
      expect(hit.outgoing.x).toBeCloseTo(-1, 6) // mirrored straight back
      expect(hit.outgoing.y).toBeCloseTo(0, 9)
      expect(run.status).toBe('flying')
    }
  })

  it('t*=2: arrival exactly at clock t=7 (the closing instant) pauses as jammed', () => {
    for (const run of [runTicked(2), runCoarse(2)]) {
      expect(run.status).toBe('undetermined')
      expect(run.undetermined).toBeTruthy()
      expect(run.undetermined!.reason).toContain('夹球')
      expect(run.undetermined!.candidates.some((c) => c.entityId === 'g')).toBe(true)
      // Stopped exactly at the door: flight τ≈5, absolute clock≈7.
      expect(run.time).toBeCloseTo(5, 6)
      expect(run.time + run.clockOffset).toBeCloseTo(7, 6)
      // No invented reflection contact.
      expect(run.contacts.filter((c) => c.entityId === 'g')).toHaveLength(0)
    }
  })
})

describe('per-gate query organization compares intersection vs switch', () => {
  it('reproduces the literal x=5 task fixture verdicts', () => {
    const cases: Array<[number, 'pass' | 'bounce' | 'jam', number]> = [
      [0, 'pass', 5],
      [2.5, 'bounce', 7.5],
      [2, 'jam', 7],
    ]
    for (const [launchClock, decision, hitClock] of cases) {
      const state = createInitialState({ x: 0, y: 10 }, { x: 1, y: 0 }, launchClock)
      const verdict = planGateQueries(specTable(), state).find((q) => q.gateId === 'g')!
      expect(verdict).toBeTruthy()
      expect(verdict.decision).toBe(decision)
      expect(verdict.hitClock).toBeCloseTo(hitClock, 9)
      expect(verdict.hitT).toBeCloseTo(5, 9)
    }
  })

  it('calendar segmentation and per-gate bands expose the schedule structure', () => {
    const level = createGateLevel()
    const table = level.table
    const gates = table.obstacles.filter((o): o is SegmentEntity => o.kind === 'segment' && Boolean(o.gate))
    expect(gates).toHaveLength(4)
    const fast = gates.find((g) => g.id === 'gate-fast')!
    expect(fast.gate!.period).toBeLessThanOrEqual(0.6) // distant fast blinker

    // Earliest switch after t=0 is the fast gate closing at 0.2s.
    const first = nextGateSwitch(gates, 0)
    expect(first?.gateId).toBe('gate-fast')
    expect(first?.kind).toBe('close')
    expect(first?.time).toBeCloseTo(0.2, 9)

    const cal = buildMergedCalendar(table, 0, 8)
    expect(cal.length).toBeGreaterThan(20) // fast gate alone creates many segments
    for (const seg of cal) {
      expect(seg.openIds.length + seg.closedIds.length).toBe(4)
    }

    // Canonical gate bands over [0,8]: open total is [1,3) + [5,7) = 4s.
    const canon = gates.find((g) => g.id === 'gate-canon')!
    const bands = gateBandSegments(canon, 0, 8)
    const openDuration = bands.filter((b) => b.open).reduce((acc, b) => acc + (b.end - b.start), 0)
    expect(openDuration).toBeCloseTo(4, 9)
    expect(bands.some((b) => b.open && Math.abs(b.start - 1) < 1e-9)).toBe(true)
  })
})

describe('multi-gate demo level: same angle, different launch times', () => {
  const level = createGateLevel()

  it('is shipped as a seed level with four differently-timed gates', () => {
    const seeds = createSeedLevels()
    expect(seeds.some((l) => l.id === 'level-gates')).toBe(true)
    const demo = seeds.find((l) => l.id === 'level-gates')!
    const periods = demo.table.obstacles
      .filter((o): o is SegmentEntity => o.kind === 'segment' && Boolean(o.gate))
      .map((o) => o.gate!.period)
    expect(periods).toContain(4)
    expect(periods).toContain(3)
    expect(periods).toContain(5)
    expect(periods.some((t) => t <= 0.6)).toBe(true)
  })

  it('t*=0 opens every gate at arrival and wins with the fixed 0° shot', () => {
    const p = previewLaunch(level, 0)
    expect(p.ok).toBe(true)
    expect(p.status).toBe('won')
    expect(p.gateContacts).toHaveLength(0)
  })

  it('the three exact close-boundary launch moments jam at the intended gate', () => {
    const jamCases: Array<[number, string]> = [
      [0.4, 'gate-period5'], // G3 arrival clock 3.0 = its close
      [1.7, 'gate-period3'], // G2 arrival clock 3.5 = its close
      [2, 'gate-canon'], // G1 arrival clock 3.0 = its close
    ]
    for (const [t, gateId] of jamCases) {
      const p = previewLaunch(level, t)
      expect(p.status, `t*=${t} got ${p.status}: ${p.headline}`).toBe('undetermined')
      expect(p.jam?.candidates.some((c) => c.entityId === gateId)).toBe(true)
    }
  })

  it('t*=2.5 is first blocked by the canonical closed mirror at clock 7.5-equivalent (3.5 in demo scale)', () => {
    const p = previewLaunch(level, 2.5)
    expect(p.gateContacts[0]?.entityId).toBe('gate-canon')
    expect(p.gateContacts[0]?.clockTime).toBeCloseTo(3.5, 6)
    expect(p.gateContacts[0]?.outcome).toBe('reflect')
  })

  it('t*=4 realigns all gates open and wins again (periodicity)', () => {
    expect(previewLaunch(level, 4).status).toBe('won')
  })

  it('the scan table covers the showcase times and yields varied outcomes', () => {
    const rows = GATE_DEMO_LAUNCH_TIMES.map((t) => previewLaunch(level, t))
    const statuses = new Set(rows.map((r) => r.status))
    expect(statuses.size).toBeGreaterThanOrEqual(3)
    expect(rows[0].status).toBe('won') // t*=0
    expect(rows[GATE_DEMO_LAUNCH_TIMES.indexOf(2)].status).toBe('undetermined')
  })
})

describe('absolute clock persistence and retry semantics', () => {
  it('save records absolute time + phase anchor and restore keeps the gate clock', () => {
    const level = canonLevel()
    const started = startShot({ level, launchClock: 2 })
    const session = started.session!
    let guard = 0
    while (session.phase !== 'undetermined' && guard < 20000) {
      stepSession(session)
      guard += 1
    }
    expect(session.phase).toBe('undetermined')
    const save = makeSave(session, 'canon-jam', 1000)
    expect(save.state.clockOffset).toBe(2)
    expect(save.clockOffset).toBe(2)
    expect(save.absoluteTime).toBeCloseTo(7, 6) // flight 5 + offset 2

    // Structured/JSON round trip (IndexedDB stores plain structured clones).
    const round = JSON.parse(JSON.stringify(save)) as typeof save
    const restored = restoreSession(round, 'paused')
    expect(restored.engine.state.clockOffset).toBe(2)
    expect(restored.engine.state.status).toBe('undetermined')
    expect(restored.engine.state.undetermined?.candidates.some((c) => c.entityId === 'g')).toBe(true)
  })

  it('retry (重开本局) keeps the table gate clock instead of restarting periods', () => {
    const level = canonLevel()
    const first = startShot({ level, launchClock: 2.5 }).session!
    let guard = 0
    while (!first.engine.state.contacts.some((c) => c.entityId === 'g') && guard < 5000) {
      stepSession(first)
      guard += 1
    }
    expect(first.engine.state.contacts.some((c) => c.entityId === 'g')).toBe(true)

    const replayResult = restartShot(first)
    expect(replayResult.ok).toBe(true)
    const replay = replayResult.session!
    // The retry re-anchors to the SAME absolute launch moment.
    expect(replay.engine.state.clockOffset).toBe(2.5)
    let g2 = 0
    while (!replay.engine.state.contacts.some((c) => c.entityId === 'g') && g2 < 5000) {
      stepSession(replay)
      g2 += 1
    }
    const hit = replay.engine.state.contacts.find((c) => c.entityId === 'g')!
    expect(hit.clockTime).toBeCloseTo(7.5, 6) // 2.5 + 5 travel, closed phase 3.5
    expect(hit.outgoing.x).toBeCloseTo(-1, 6)
  })

  it('changing a gate period edits the live level but only a new shot uses it; frozen retry keeps T', () => {
    const level = createGateLevel()
    const session = startShot({ level, launchClock: 0 }).session!
    const edited = setGateConfig(level, 'gate-canon', { period: 2, phase: 0, openStart: 0.5, openEnd: 1.5 })
    const liveGate = edited.table.obstacles.find((o) => o.id === 'gate-canon') as SegmentEntity
    expect(liveGate.gate?.period).toBe(2)

    const frozenGate = session.table.obstacles.find((o) => o.id === 'gate-canon') as SegmentEntity
    expect(frozenGate.gate?.period).toBe(4) // in-flight/retry table untouched

    const newShot = startShot({ level: edited, launchClock: 0 })
    expect(newShot.ok).toBe(true)
    const newGate = newShot.session!.table.obstacles.find((o) => o.id === 'gate-canon') as SegmentEntity
    expect(newGate.gate?.period).toBe(2) // 调整周期只进入新局
  })
})
