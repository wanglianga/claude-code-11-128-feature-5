import { describe, expect, it } from 'vitest'
import { compareBroadPhases } from '../src/physics/diagnostics'
import { createSeedLevels, DENSE_LEVEL_ID, BANK_LEVEL_ID } from '../src/levels/levels'

describe('broad-phase diagnostics', () => {
  it('dense table shows fewer exact tests under the grouped index while keeping the same result', () => {
    const level = createSeedLevels().find((l) => l.id === DENSE_LEVEL_ID)!
    const report = compareBroadPhases(level)
    expect(report.scan.status).toBe('won')
    expect(report.bvh.status).toBe('won')
    expect(report.identical).toBe(true)
    expect(report.bvh.exactTests).toBeLessThan(report.scan.exactTests)
    expect(report.obstacleCount).toBeGreaterThan(20)
  })
  it('sparse table keeps correctness (counts may be equal)', () => {
    const level = createSeedLevels().find((l) => l.id === BANK_LEVEL_ID)!
    const report = compareBroadPhases(level)
    expect(report.scan.status).toBe('won')
    expect(report.bvh.status).toBe('won')
    expect(report.identical).toBe(true)
  })
})
