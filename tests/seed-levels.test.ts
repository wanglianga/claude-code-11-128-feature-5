import { describe, expect, it } from 'vitest'
import { createSeedLevels, REFERENCE_SOLUTIONS } from '../src/levels/levels'
import { startShot, stepSession } from '../src/physics/shot'

describe('seed levels', () => {
  const levels = createSeedLevels()
  for (const solution of REFERENCE_SOLUTIONS) {
    it(`${solution.levelId} reaches the exit with the documented solution`, () => {
      const level = levels.find((l) => l.id === solution.levelId)!
      const started = startShot({ level, launchClock: solution.launchClock ?? 0 })
      expect(started.ok).toBe(true)
      const session = started.session!
      let guard = 0
      while (session.phase !== 'won' && session.phase !== 'undetermined' && guard < 20000) {
        stepSession(session)
        guard += 1
      }
      const contacts = session.engine.state.contacts.filter((c) => !c.success)
      expect(session.phase).toBe('won')
      expect(contacts.length).toBe(solution.expectedBounces)
      console.log(solution.levelId, 't=', session.engine.state.time.toFixed(6), 'contacts:', session.engine.state.contacts.map(c=>`${c.entityName}@${c.time.toFixed(4)}`))
    })
  }
})
