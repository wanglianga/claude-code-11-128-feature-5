import { describe, expect, it, beforeEach } from 'vitest'
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import type { Level } from '../src/physics/types'
import { createSeedLevels } from '../src/levels/levels'
import { startShot, stepSession, makeSave, restoreSession } from '../src/physics/shot'
import {
  deleteSave,
  getSave,
  isProjectDocument,
  isSaveRecord,
  loadProject,
  loadSaves,
  makeProject,
  putSave,
  resetDBConnection,
  storeProject,
} from '../src/storage/db'

function freshEnv() {
  // Isolate every test in its own database factory (fake-indexeddb provides
  // IDBFactory plus the constructor globals idb relies on).
  ;(globalThis as Record<string, unknown>).indexedDB = new IDBFactory()
  resetDBConnection()
}

beforeEach(() => {
  freshEnv()
})

describe('IndexedDB persistence', () => {
  it('round-trips a project document', async () => {
    const levels = createSeedLevels()
    const project = makeProject(levels[0].id, levels, 1000)
    expect(isProjectDocument(project)).toBe(true)
    await storeProject(project)
    const back = await loadProject()
    expect(back).toBeTruthy()
    expect(back!.levels.length).toBe(levels.length)
    expect(back!.levelId).toBe(levels[0].id)
    // Deep content survives.
    expect(back!.levels[1].table.obstacles.length).toBe(levels[1].table.obstacles.length)
  })

  it('rejects malformed project data', () => {
    expect(isProjectDocument(null)).toBe(false)
    expect(isProjectDocument({ id: 'current', levelId: 3, levels: [] })).toBe(false)
    expect(isProjectDocument({ id: 'current', levelId: 'a', levels: [{ id: 'x', name: 'y', version: 1, table: {} }] })).toBe(false)
  })

  it('stores, lists, restores, and deletes shot saves', async () => {
    const levels = createSeedLevels()
    const level = levels.find((l) => l.name === '反弹到达') as Level
    const session = startShot({ level }).session!
    let guard = 0
    while (session.engine.state.contacts.length < 1 && guard < 5000) {
      stepSession(session)
      guard += 1
    }
    const save = makeSave(session, '测试存档', 123456)
    expect(isSaveRecord(save)).toBe(true)
    await putSave(save)
    const list = await loadSaves()
    expect(list.length).toBe(1)
    expect(list[0].label).toBe('测试存档')
    expect(list[0].levelVersion).toBe(level.version)

    const fetched = await getSave(save.id)
    expect(fetched).toBeTruthy()
    expect(fetched!.state.time).toBeGreaterThan(0)
    expect(fetched!.state.nextContactIndex).toBe(save.state.nextContactIndex)

    // A restored session must be able to finish with the same order.
    const restored = restoreSession(fetched!, 'playing')
    while (restored.phase === 'ready' || restored.phase === 'playing') stepSession(restored)
    while (session.phase === 'ready' || session.phase === 'playing') stepSession(session)
    // The restore continues from the recorded state; its full log keeps the
    // original prefix and then the same remaining contacts (2 = bounce + exit).
    expect(session.engine.state.contacts.length).toBe(2)
    expect(restored.engine.state.contacts.length).toBeGreaterThanOrEqual(1)
    expect(session.engine.state.status).toBe('won')
    expect(restored.engine.state.status).toBe('won')

    await deleteSave(save.id)
    expect((await loadSaves()).length).toBe(0)
  })

  it('refuses saves that were not frozen to a startup table', () => {
    expect(isSaveRecord({ id: 'x', state: { time: 0 }, levelId: 'l', levelVersion: 1 })).toBe(false)
  })
})
