import { describe, expect, it } from 'vitest'
import type { Table, SimState, Obstacle } from '../src/physics/types'
import type { Vec2 } from '../src/physics/geometry'
import { reflect } from '../src/physics/intersect'
import {
  advanceBy,
  createEngine,
  createInitialState,
  sameContactSequence,
  validateLaunch,
} from '../src/physics/engine'

function table(obstacles: Obstacle[], exit?: { x: number; y: number; r?: number }, w = 960, h = 600): Table {
  return {
    width: w,
    height: h,
    obstacles,
    exit: { center: { x: exit?.x ?? 900, y: exit?.y ?? 550 }, radius: exit?.r ?? 24 },
  }
}

function run(
  t: Table,
  pos: Vec2,
  vel: Vec2,
  dtTotal = 5,
  tick = 1 / 240,
): { state: SimState; engine: ReturnType<typeof createEngine> } {
  const state = createInitialState(pos, vel)
  const engine = createEngine(t, state)
  let guard = 0
  while (state.time < dtTotal && state.status === 'flying' && guard < 100000) {
    advanceBy(engine, Math.min(tick, dtTotal - state.time))
    guard += 1
  }
  return { state, engine }
}

describe('exact intersection & reflection', () => {
  it('a very fast marble still hits a thin vertical line (no tunneling)', () => {
    const t = table([
      { id: 'thin', kind: 'segment', name: '薄线', a: { x: 400, y: 100 }, b: { x: 400, y: 500 } },
    ], { x: 930, y: 300 })
    // speed 5000: crosses 960 units in 0.19 s, so at a coarse 60fps sample
    // the segment would fall between frames. The solver must still see it.
    const { state } = run(t, { x: 50, y: 300 }, { x: 5000, y: 0 }, 0.5)
    expect(state.contacts.length).toBeGreaterThanOrEqual(1)
    const first = state.contacts[0]
    expect(first.entityId).toBe('thin')
    expect(first.time).toBeCloseTo(350 / 5000, 12)
    expect(first.point.x).toBeCloseTo(400, 9)
    // Mirrored horizontally.
    expect(first.outgoing.x).toBeCloseTo(-5000, 6)
    expect(first.outgoing.y).toBeCloseTo(0, 9)
  })

  it('oblique hit on a disc follows v - 2(v·n)n', () => {
    const disc: Obstacle = { id: 'disc1', kind: 'disc', name: '斜撞圆盘', center: { x: 400, y: 300 }, radius: 80 }
    const t = table([disc], { x: 900, y: 40 })
    const vel = { x: 800, y: 0 }
    const { state } = run(t, { x: 100, y: 260 }, vel, 0.8)
    const hit = state.contacts[0]
    expect(hit.entityId).toBe('disc1')
    // Analytic hit time: x = 100 + 800t crosses x=320 (left tangent point at y=260).
    // Outward normal points from the disc center to the hit point.
    const dx = hit.point.x - 400
    const dy = hit.point.y - 300
    const n = { x: dx / 80, y: dy / 80 }
    const expected = reflect(vel, n)
    expect(hit.normal.x).toBeCloseTo(n.x, 9)
    expect(hit.normal.y).toBeCloseTo(n.y, 9)
    expect(hit.outgoing.x).toBeCloseTo(expected.x, 6)
    expect(hit.outgoing.y).toBeCloseTo(expected.y, 6)
    // The reflected velocity moves away from the disc center.
    const dotOut = hit.outgoing.x * n.x + hit.outgoing.y * n.y
    expect(dotOut).toBeGreaterThan(0)
  })

  it('grazing a disc records a tangent contact without changing velocity', () => {
    const r = 60
    const disc: Obstacle = { id: 'graze', kind: 'disc', name: '擦边圆盘', center: { x: 500, y: 300 }, radius: r }
    const t = table([disc], { x: 900, y: 560 })
    const vel = { x: 900, y: 0 }
    // Exactly tangent: y = center.y - r.
    const { state } = run(t, { x: 100, y: 300 - r }, vel, 0.6)
    const contact = state.contacts.find((c) => c.entityId === 'graze')
    expect(contact).toBeTruthy()
    expect(contact!.tangent).toBe(true)
    expect(contact!.outgoing.x).toBeCloseTo(vel.x, 6)
    expect(contact!.outgoing.y).toBeCloseTo(vel.y, 6)
    expect(contact!.time).toBeCloseTo((500 - 100) / 900, 9)
    // Only one graze record, and no double trigger from the same touch.
    const grazeContacts = state.contacts.filter((c) => c.entityId === 'graze')
    expect(grazeContacts.length).toBe(1)
  })

  it('treats segment endpoint hits as undetermined and pauses', () => {
    const t = table([
      { id: 'edge', kind: 'segment', name: '端点线段', a: { x: 400, y: 300 }, b: { x: 400, y: 600 } },
    ], { x: 900, y: 30 })
    // Aim exactly at endpoint A (400,300).
    const state = createInitialState({ x: 100, y: 300 }, { x: 600, y: 0 })
    const engine = createEngine(t, state)
    advanceBy(engine, 1)
    expect(state.status).toBe('undetermined')
    expect(state.undetermined).toBeTruthy()
    expect(state.contacts.length).toBe(0)
  })

  it('pauses on two contacts within 1e-9 s instead of inventing an order', () => {
    // Two parallel walls 0.0005 apart, marble heading straight up to the
    // top boundary and a wall just below it: simultaneous within 1e-9.
    const t = table(
      [
        { id: 'floor2', kind: 'segment', name: '同刻挡板', a: { x: 300, y: 300 }, b: { x: 800, y: 300 } },
        { id: 'floor3', kind: 'segment', name: '同刻挡板2', a: { x: 300, y: 300 + 1e-10 }, b: { x: 800, y: 300 + 1e-10 } },
      ],
      { x: 900, y: 560 },
    )
    const state = createInitialState({ x: 500, y: 400 }, { x: 0, y: -1000 })
    const engine = createEngine(t, state, { broadPhase: 'scan' })
    advanceBy(engine, 1)
    expect(state.status).toBe('undetermined')
    const u = state.undetermined!
    expect(u.candidates.length).toBeGreaterThanOrEqual(2)
    expect(u.windowSeconds).toBeLessThanOrEqual(1e-9)
  })

  it('rejects launch inside or on a solid, and wins when starting inside the exit', () => {
    const t = table([
      { id: 'solid', kind: 'disc', name: '实心圆盘', center: { x: 300, y: 300 }, radius: 50 },
    ], { x: 800, y: 300, r: 40 })
    expect(validateLaunch(t, { x: 300, y: 300 }, { x: 1, y: 0 }).ok).toBe(false)
    expect(validateLaunch(t, { x: 350, y: 300 }, { x: 1, y: 0 }).ok).toBe(false) // on boundary
    expect(validateLaunch(t, { x: 800, y: 300 }, { x: 1, y: 0 }).startsInExit).toBe(true)
    expect(validateLaunch(t, { x: 100, y: 300 }, { x: 1, y: 0 }).ok).toBe(true)
  })

  it('a coarse fixed tick and repeated single steps agree', () => {
    const t = table([{ id: 'w', kind: 'segment', name: '墙', a: { x: 600, y: 0 }, b: { x: 600, y: 600 } }], { x: 900, y: 100 })
    const pos = { x: 100, y: 300 }
    const vel = { x: 500, y: 0 }
    const a = createInitialState(pos, vel)
    const ea = createEngine(t, a)
    advanceBy(ea, 1.2)
    const b = createInitialState(pos, vel)
    const eb = createEngine(t, b)
    for (let i = 0; i < 288; i += 1) advanceBy(eb, 1 / 240)
    expect(a.time).toBeCloseTo(1.2, 12)
    expect(b.time).toBeCloseTo(1.2, 12)
    // Different tick granularities must agree to physical tolerance (1e-9 s).
    expect(Math.abs(a.pos.x - b.pos.x)).toBeLessThan(1e-9)
    expect(Math.abs(a.pos.y - b.pos.y)).toBeLessThan(1e-9)
    expect(a.contacts.length).toBe(b.contacts.length)
    // The bounce happened, so the marble is now moving left.
    expect(a.vel.x).toBeCloseTo(-500, 9)
    expect(b.vel.x).toBeCloseTo(-500, 9)
    expect(sameContactSequence(a, b)).toBe(true)
  })
})
