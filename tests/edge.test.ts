import { describe, expect, it } from 'vitest'
import type { Obstacle, Table } from '../src/physics/types'
import type { Vec2 } from '../src/physics/geometry'
import {
  advanceBy,
  createEngine,
  createInitialState,
  findNextContact,
  validateLaunch,
} from '../src/physics/engine'
import { buildIndex } from '../src/physics/space'
import { startShot } from '../src/physics/shot'

function table(obstacles: Obstacle[], exit: { x: number; y: number; r: number }): Table {
  return { width: 960, height: 600, obstacles, exit: { center: { x: exit.x, y: exit.y }, radius: exit.r } }
}

function run(tableDef: Table, pos: Vec2, vel: Vec2, total: number, tick = 1 / 240) {
  const state = createInitialState(pos, vel)
  const engine = createEngine(tableDef, state)
  let guard = 0
  while (state.time < total && state.status === 'flying' && guard < 50000) {
    advanceBy(engine, Math.min(tick, total - state.time))
    guard += 1
  }
  return state
}

describe('edge cases', () => {
  it('a bounce landing exactly on a tick boundary does not re-trigger the same wall', () => {
    // Marble at x=0 moving right at 240 units/s. Wall at x=240 -> hit at
    // exactly t=1.0 s, which is 240 ticks of 1/240. The bounce must be the
    // only contact on the wall; the next tick starts on it.
    const t = table(
      [{ id: 'w', kind: 'segment', name: '垂直墙', a: { x: 240, y: 0 }, b: { x: 240, y: 600 } }],
      { x: 900, y: 50, r: 20 },
    )
    // Start at x=60: distance 180 at 240 u/s = exactly 0.75 s = 180 ticks.
    const state = run(t, { x: 60, y: 300 }, { x: 240, y: 0 }, 2.0)
    const wallHits = state.contacts.filter((c) => c.entityId === 'w')
    expect(wallHits.length).toBe(1)
    expect(wallHits[0].time).toBeCloseTo(0.75, 12)
    expect(wallHits[0].outgoing.x).toBeCloseTo(-240, 6)
    // After bouncing it returns to x=0; it should keep flying left (no stuck state).
    expect(state.time).toBeGreaterThan(1.9)
  })

  it('launch exactly on the exit boundary counts as immediate success', () => {
    const t = table([], { x: 800, y: 300, r: 40 })
    const boundary = validateLaunch(t, { x: 840, y: 300 }, { x: 10, y: 0 })
    expect(boundary.ok).toBe(true)
    expect(boundary.startsInExit).toBe(true)
    const res = startShot({
      level: { id: 'b', name: 'b', version: 1, tag: 'direct', description: '', table: t, emitter: { x: 840, y: 300, angleDeg: 0, speed: 100 } },
    })
    expect(res.session!.phase).toBe('won')
    expect(res.session!.engine.state.contacts[0].success).toBe(true)
  })

  it('endpoint hit on a user segment is undetermined (not silently reflected)', () => {
    const t = table(
      [{ id: 'seg', kind: 'segment', name: '端点命中', a: { x: 400, y: 300 }, b: { x: 400, y: 500 } }],
      { x: 900, y: 40, r: 20 },
    )
    const state = run(t, { x: 100, y: 300 }, { x: 600, y: 0 }, 1.0)
    expect(state.status).toBe('undetermined')
    expect(state.contacts.length).toBe(0)
    const cands = state.undetermined!.candidates
    expect(cands.some((c) => c.entityId === 'seg')).toBe(true)
  })

  it('collinear launch along a segment line pauses instead of choosing a normal', () => {
    const t = table(
      [{ id: 'rail', kind: 'segment', name: '共线线段', a: { x: 300, y: 300 }, b: { x: 600, y: 300 } }],
      { x: 900, y: 50, r: 20 },
    )
    const state = run(t, { x: 100, y: 300 }, { x: 200, y: 0 }, 1.0)
    expect(state.status).toBe('undetermined')
    expect(state.undetermined!.reason).toContain('法线')
  })

  it('nested disc exit: marble entering a solid disc then leaving does not re-record the same chord', () => {
    // A solid disc path and a second bounce elsewhere; verify contacts are
    // distinctly indexed and no contact is recorded twice at the same time.
    const t = table(
      [
        { id: 'd1', kind: 'disc', name: '圆盘A', center: { x: 400, y: 300 }, radius: 60 },
        { id: 'd2', kind: 'disc', name: '圆盘B', center: { x: 700, y: 300 }, radius: 60 },
      ],
      { x: 920, y: 540, r: 18 },
    )
    const state = run(t, { x: 100, y: 300 }, { x: 900, y: 0 }, 3.0)
    const grouped = state.contacts.reduce<Record<number, string[]>>((acc, c) => {
      const key = Math.round(c.time * 1e9)
      acc[key] = acc[key] ?? []
      acc[key].push(c.entityId)
      return acc
    }, {})
    for (const ids of Object.values(grouped)) expect(ids.length).toBe(1)
    // The marble must leave d1 outward after the first contact.
    const first = state.contacts.find((c) => c.entityId === 'd1')!
    expect(first.outgoing.x).toBeLessThan(0)
  })

  it('spatial index bounds update when a segment is moved into the corridor', () => {
    const tableDef = table(
      [{ id: 'm', kind: 'segment', name: '可移动线', a: { x: 999, y: 0 }, b: { x: 999, y: 600 } }],
      { x: 900, y: 80, r: 20 },
    )
    const start = createInitialState({ x: 100, y: 300 }, { x: 500, y: 0 })
    const idxBefore = buildIndex(tableDef, 'bvh')
    const rBefore = findNextContact(tableDef, start, idxBefore)
    expect(rBefore.next?.entity.id).toBe('wall-right')
    // Move the segment right onto the path and rebuild (what any edit does).
    const moved: Table = {
      ...tableDef,
      obstacles: [{ id: 'm', kind: 'segment', name: '可移动线', a: { x: 400, y: 0 }, b: { x: 400, y: 600 } }],
    }
    const idxAfter = buildIndex(moved, 'bvh')
    const rAfter = findNextContact(moved, start, idxAfter)
    expect(rAfter.next?.entity.id).toBe('m')
  })

  it('a segment exactly adjacent to a wall cannot be skipped by a big position step', () => {
    // 0.5 units in front of the top wall; the marble travels 500 units per
    // second, more than one quantum step. Exact solve must catch the near wall.
    const t = table(
      [{ id: 'near', kind: 'segment', name: '贴墙线段', a: { x: 300, y: 0.5 }, b: { x: 700, y: 0.5 } }],
      { x: 900, y: 500, r: 20 },
    )
    const state = run(t, { x: 500, y: 300 }, { x: 0, y: -5000 }, 0.2)
    const first = state.contacts[0]
    expect(first.entityId).toBe('near')
    expect(first.point.y).toBeCloseTo(0.5, 9)
  })
})
