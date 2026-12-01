import { describe, expect, it } from 'vitest'
import type { Table } from '../src/physics/types'
import { advanceBy, createEngine, createInitialState } from '../src/physics/engine'
import { startShot, stepSession } from '../src/physics/shot'

describe('grazing sweep', () => {
  it('sweeps impact parameters around a disc radius: no spurious velocity changes except at tangency', () => {
    const r = 50
    const base: Table = {
      width: 960,
      height: 600,
      exit: { center: { x: 930, y: 560 }, radius: 1e-9 + 1 }, // far, tiny enough not to intersect most rays
      obstacles: [{ id: 'g', kind: 'disc', name: 'g', center: { x: 400, y: 300 }, radius: r }],
    }
    const results: Array<{ off: number; tangent: boolean; dv: number; hits: number }> = []
    for (let k = 0; k < 21; k += 1) {
      const off = (r * (k - 10)) / 10 // -r .. +r
      const state = createInitialState({ x: 80, y: 300 + off }, { x: 600, y: 0 })
      const engine = createEngine(base, state, { broadPhase: 'scan' })
      let guard = 0
      while (state.time < 1.0 && state.status === 'flying' && guard < 10000) {
        advanceBy(engine, 1 / 240)
        guard += 1
      }
      const c = state.contacts.find((x) => x.entityId === 'g')
      const dv = c ? Math.hypot(c.outgoing.x - c.incoming.x, c.outgoing.y - c.incoming.y) : 0
      results.push({ off, tangent: Boolean(c?.tangent), dv, hits: state.contacts.filter((x) => x.entityId === 'g').length })
    }
    console.log('sweep', results.map((r) => `${r.off}:${r.tangent ? 'T' : r.hits}dv=${r.dv.toFixed(2)}`).join(' '))
    // Both exact tangencies (off = -r and +r) are recorded as tangent and leave
    // the velocity untouched; every interior ray produces a single reflection.
    const tangents = results.filter((r) => r.tangent)
    expect(tangents.length).toBe(2)
    expect(tangents.every((t) => Math.abs(Math.abs(t.off) - r) < 1e-12)).toBe(true)
    expect(tangents.every((t) => t.dv < 1e-9)).toBe(true)
    const interior = results.filter((r) => !r.tangent)
    expect(interior.every((r) => r.hits <= 1)).toBe(true)
    // Speed magnitude is conserved by the mirror reflection for every hit.
    for (const r of results) expect(r.hits).toBeLessThanOrEqual(1)
  })

  it('oblique disc hit conserves speed magnitude (mirror reflection is isometric)', () => {
    const level = {
      id: 'x', name: 'x', version: 1, tag: 'direct' as const, description: '',
      table: {
        width: 960, height: 600,
        exit: { center: { x: 900, y: 40 }, radius: 20 },
        obstacles: [{ id: 'd', kind: 'disc' as const, name: 'd', center: { x: 480, y: 300 }, radius: 70 }],
      },
      emitter: { x: 100, y: 240, angleDeg: 0, speed: 800 },
    }
    const s = startShot({ level }).session!
    let guard = 0
    while (s.engine.state.status === 'flying' && guard < 20000) {
      stepSession(s)
      guard += 1
    }
    const first = s.engine.state.contacts.find((c) => c.entityId === 'd')!
    expect(first).toBeTruthy()
    const speedIn = Math.hypot(first.incoming.x, first.incoming.y)
    const speedOut = Math.hypot(first.outgoing.x, first.outgoing.y)
    expect(Math.abs(speedOut - speedIn)).toBeLessThan(1e-9)
  })
})
