import { describe, expect, it } from 'vitest'
import type { Obstacle, SimState, Table } from '../src/physics/types'
import {
  advanceBy,
  createEngine,
  createInitialState,
  findNextContact,
  sameContactSequence,
  validateLaunch,
} from '../src/physics/engine'
import { buildIndex } from '../src/physics/space'
import { startShot, restoreSession, stepSession, makeSave } from '../src/physics/shot'
import { createSeedLevels, BANK_LEVEL_ID, DENSE_LEVEL_ID } from '../src/levels/levels'

function table(obstacles: Obstacle[], exit?: { x: number; y: number; r: number }, w = 960, h = 600): Table {
  return {
    width: w,
    height: h,
    obstacles,
    exit: { center: { x: exit?.x ?? 900, y: exit?.y ?? 550 }, radius: exit?.r ?? 24 },
  }
}

function playUntilSettled(engine: ReturnType<typeof createEngine>, limit = 5): SimState {
  let guard = 0
  while (engine.state.status === 'flying' && engine.state.time < limit && guard < 100000) {
    advanceBy(engine, 1 / 240)
    guard += 1
  }
  return engine.state
}

describe('obstacle movement and stale bounds', () => {
  it('moving an obstacle into the old route changes the outcome, and the dense index sees it', () => {
    const obstacles: Obstacle[] = [
      { id: 'm1', kind: 'disc', name: '可移动圆盘', center: { x: 999, y: 999 }, radius: 40 },
      { id: 'm2', kind: 'segment', name: '可移动线段', a: { x: 999, y: 999 }, b: { x: 999 + 200, y: 999 } },
    ]
    const t = table(obstacles, { x: 950, y: 300, r: 30 })
    const pos = { x: 200, y: 300 }
    const vel = { x: 400, y: 0 }

    // Reference: no obstacle in the way, so the exit absorbs it.
    const e0 = createEngine(t, createInitialState(pos, vel), { broadPhase: 'bvh' })
    const s0 = playUntilSettled(e0, 4)
    expect(s0.status).toBe('won')

    // Drag the disc right into the old route. Both indices must reflect the
    // new position; a stale bound would still report the old, empty area.
    const disc = obstacles[0]
    if (disc.kind !== 'disc') throw new Error('expected disc')
    disc.center = { x: 480, y: 300 }
    const e1 = createEngine(t, createInitialState(pos, vel), { broadPhase: 'bvh' })
    const s1 = playUntilSettled(e1, 4)
    expect(s1.contacts[0].entityId).toBe('m1')

    // The spatial grid's candidate list for the original launch must include
    // the moved entity, proving stale bounds were not reused.
    const grid = buildIndex(t, 'bvh')
    const cands = grid.candidates(pos, vel, 2)
    expect(cands.some((c) => c.id === 'm1')).toBe(true)
  })
})

describe('determinism & save/restore', () => {
  function bankLevelTable() {
    return createSeedLevels().find((l) => l.id === BANK_LEVEL_ID)!
  }

  it('save then restore reproduces the exact bounce order and continues identically', () => {
    const level = bankLevelTable()
    const started = startShot({ level })
    const session = started.session!
    // Advance to just before the exit: reach the first bounce, save, continue.
    let guard = 0
    while (session.engine.state.contacts.length < 1 && (session.phase === 'ready' || session.phase === 'playing')) {
      stepSession(session)
      guard += 1
      if (guard > 5000) break
    }
    expect(session.engine.state.contacts.length).toBe(1)
    // A few more steps, then save an exact state.
    for (let i = 0; i < 5; i += 1) stepSession(session)
    const snapshot = makeSave(session, 'bank-mid', 42)
    const savedState = JSON.parse(JSON.stringify(snapshot.state)) as SimState

    const restored = restoreSession(snapshot, 'paused')
    // Continue both from the same physical instant.
    const finishA = (s: typeof session) => {
      let g = 0
      while (s.phase !== 'won' && s.phase !== 'undetermined' && g < 10000) {
        stepSession(s)
        g += 1
      }
    }
    finishA(session)
    finishA(restored)
    expect(session.engine.state.status).toBe('won')
    expect(restored.engine.state.status).toBe('won')
    expect(sameContactSequence(session.engine.state, restored.engine.state)).toBe(true)
    // The saved fields carry physical time, position/velocity, next index, version.
    expect(snapshot.state.time).toBeGreaterThan(0)
    expect(snapshot.levelVersion).toBe(level.version)
    expect(snapshot.state.nextContactIndex).toBe(savedState.nextContactIndex)
    expect(snapshot.state.pos).toEqual(savedState.pos)
    expect(snapshot.state.vel).toEqual(savedState.vel)
  })

  it('restart on the frozen table replays identically even after editing the live level', () => {
    const level = bankLevelTable()
    const first = startShot({ level }).session!
    let g = 0
    while ((first.phase === 'ready' || first.phase === 'playing') && g < 20000) {
      stepSession(first)
      g += 1
    }
    const firstState = first.engine.state
    expect(firstState.status).toBe('won')

    // Edit the live level: add a wall right across the original route.
    // A horizontal disc centered exactly on the launch point is invalid
    // (it would sit under the emitter), so instead place a disc squarely
    // on the first flight leg, off-axis from the emitter.
    level.table.obstacles.push({
      id: 'late-wall',
      kind: 'disc',
      name: '后加的圆盘',
      center: { x: 300, y: 300 },
      radius: 60,
    })
    // An in-flight shot must keep its frozen table.
    const frozenStill = first
    expect(frozenStill.table.obstacles.some((o) => o.id === 'late-wall')).toBe(false)

    // A new shot on the edited level must differ.
    const second = startShot({ level }).session!
    let g2 = 0
    while ((second.phase === 'ready' || second.phase === 'playing') && g2 < 20000) {
      stepSession(second)
      g2 += 1
    }
    expect(second.engine.state.status).toBe('won')
    // The new shot's bounce order must differ from the frozen one.
    expect(sameContactSequence(firstState, second.engine.state)).toBe(false)

    // Restarting with the same frozen state = a fresh shot from the same
    // level snapshot; the frozen table has the original geometry only.
    const replay = startShot({ level: { ...level, table: first.table } }).session!
    let g3 = 0
    while ((replay.phase === 'ready' || replay.phase === 'playing') && g3 < 20000) {
      stepSession(replay)
      g3 += 1
    }
    expect(sameContactSequence(firstState, replay.engine.state)).toBe(true)
  })
})

describe('broad phase counts', () => {
  it('dense table needs fewer exact tests with the grid than with the scan', () => {
    const levels = createSeedLevels()
    const dense = levels.find((l) => l.id === DENSE_LEVEL_ID)!
    const state = createInitialState(
      { x: dense.emitter.x, y: dense.emitter.y },
      { x: 1, y: 1 },
    )
    void state
    // Compare a single query at t=0 with the same launch.
    const start = createInitialState(
      { x: dense.emitter.x, y: dense.emitter.y },
      {
        x: Math.cos((dense.emitter.angleDeg * Math.PI) / 180) * dense.emitter.speed,
        y: Math.sin((dense.emitter.angleDeg * Math.PI) / 180) * dense.emitter.speed,
      },
    )
    const scan = findNextContact(dense.table, start, buildIndex(dense.table, 'scan'))
    const grid = findNextContact(dense.table, start, buildIndex(dense.table, 'bvh'))
    expect(scan.next ? scan.next.entity.id : null).toBe(grid.next ? grid.next.entity.id : null)
    expect(grid.exactTests).toBeLessThan(scan.exactTests)
    expect(dense.table.obstacles.length).toBeGreaterThan(20)
  })

  it('sparse table: both strategies return the same contact', () => {
    const levels = createSeedLevels()
    const bank = levels.find((l) => l.id === BANK_LEVEL_ID)!
    const start = createInitialState(
      { x: bank.emitter.x, y: bank.emitter.y },
      {
        x: Math.cos((bank.emitter.angleDeg * Math.PI) / 180) * bank.emitter.speed,
        y: Math.sin((bank.emitter.angleDeg * Math.PI) / 180) * bank.emitter.speed,
      },
    )
    const scan = findNextContact(bank.table, start, buildIndex(bank.table, 'scan'))
    const grid = findNextContact(bank.table, start, buildIndex(bank.table, 'bvh'))
    const scanId = scan.next?.entity.id ?? scan.undetermined?.candidates[0]?.entityId
    const gridId = grid.next?.entity.id ?? grid.undetermined?.candidates[0]?.entityId
    expect(scanId).toBe(gridId)
  })
})

describe('launch rules', () => {
  const t = table([{ id: 's', kind: 'disc', name: '实心', center: { x: 300, y: 300 }, radius: 50 }], {
    x: 800, y: 300, r: 40,
  })
  it('rejects boundary & interior launch points, accepts starting inside the exit', () => {
    expect(validateLaunch(t, { x: 300, y: 300 }, { x: 1, y: 0 })).toMatchObject({ ok: false })
    expect(validateLaunch(t, { x: 350, y: 300 }, { x: 1, y: 0 }).ok).toBe(false)
    const inside = validateLaunch(t, { x: 790, y: 300 }, { x: 1, y: 0 })
    expect(inside.ok).toBe(true)
    expect(inside.startsInExit).toBe(true)
  })
  it('immediate win when the marble is launched inside the exit', () => {
    const level = {
      id: 'tmp', name: 'tmp', version: 1, tag: 'direct' as const, description: '',
      table: t,
      emitter: { x: 790, y: 300, angleDeg: 0, speed: 500 },
    }
    const res = startShot({ level })
    expect(res.ok).toBe(true)
    expect(res.session!.phase).toBe('won')
    expect(res.session!.engine.state.contacts.length).toBe(1)
    expect(res.session!.engine.state.contacts[0].success).toBe(true)
  })
})
