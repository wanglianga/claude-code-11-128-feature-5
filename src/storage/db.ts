import { openDB, type IDBPDatabase } from 'idb'
import type { Level, Project, SaveRecord } from '../physics/types'

/**
 * IndexedDB persistence.
 *
 * Three stores:
 *  - project   (kv)    : the live editor document (levels + active level id)
 *  - saves     (kv)    : named shot snapshots (physical time, state, version)
 *  - meta      (kv)    : small settings (selected level, last page, etc.)
 *
 * The DB name is fixed so the same browser profile restores the project
 * exactly after reload. Version bumps inside level objects drive the
 * "shot frozen to its startup table" behavior.
 */
const DB_NAME = 'marble-lab'
const DB_VERSION = 1
const STORE_PROJECT = 'project'
const STORE_SAVES = 'saves'
const STORE_META = 'meta'

export interface MarbleDB extends IDBPDatabase<unknown> {}

let dbPromise: Promise<IDBPDatabase<unknown>> | null = null

export function getDB(): Promise<IDBPDatabase<unknown>> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE_PROJECT)) db.createObjectStore(STORE_PROJECT)
        if (!db.objectStoreNames.contains(STORE_SAVES)) db.createObjectStore(STORE_SAVES)
        if (!db.objectStoreNames.contains(STORE_META)) db.createObjectStore(STORE_META)
      },
    }).catch((err) => {
      dbPromise = null
      throw err
    })
  }
  return dbPromise
}

/** Reset the cached connection (used by tests with fake-indexeddb). */
export function resetDBConnection(): void {
  dbPromise = null
}

export async function loadProject(): Promise<Project | null> {
  const db = await getDB()
  const project = (await db.get(STORE_PROJECT, 'current')) as Project | undefined
  return project ?? null
}

export async function storeProject(project: Project): Promise<void> {
  const db = await getDB()
  await db.put(STORE_PROJECT, project, 'current')
}

export async function loadSaves(): Promise<SaveRecord[]> {
  const db = await getDB()
  const all = (await db.getAll(STORE_SAVES)) as SaveRecord[]
  return all.sort((a, b) => b.createdAt - a.createdAt)
}

export async function getSave(id: string): Promise<SaveRecord | null> {
  const db = await getDB()
  const rec = (await db.get(STORE_SAVES, id)) as SaveRecord | undefined
  return rec ?? null
}

export async function putSave(save: SaveRecord): Promise<void> {
  const db = await getDB()
  await db.put(STORE_SAVES, save, save.id)
}

export async function deleteSave(id: string): Promise<void> {
  const db = await getDB()
  await db.delete(STORE_SAVES, id)
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  const db = await getDB()
  await db.put(STORE_META, value, key)
}

export async function getMeta<T>(key: string): Promise<T | null> {
  const db = await getDB()
  const value = (await db.get(STORE_META, key)) as T | undefined
  return value ?? null
}

export async function exportAll(): Promise<{ project: Project | null; saves: SaveRecord[] }> {
  const [project, saves] = await Promise.all([loadProject(), loadSaves()])
  return { project, saves }
}

export interface ProjectDocument {
  levelId: string
  levels: Level[]
  updatedAt: number
}

export function makeProject(levelId: string, levels: Level[], now: number): Project {
  return { id: 'current', levelId, levels, updatedAt: now }
}

/** Basic structural validation before trusting an imported/stored document. */
export function isProjectDocument(value: unknown): value is Project {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  if (v.id !== 'current') return false
  if (typeof v.levelId !== 'string') return false
  if (!Array.isArray(v.levels) || v.levels.length === 0) return false
  return v.levels.every((l) => {
    if (!l || typeof l !== 'object') return false
    const level = l as Record<string, unknown>
    const table = level.table as Record<string, unknown> | undefined
    if (typeof level.id !== 'string' || typeof level.name !== 'string') return false
    if (typeof level.version !== 'number') return false
    if (!table || typeof table.width !== 'number' || typeof table.height !== 'number') return false
    if (!Array.isArray(table.obstacles)) return false
    return true
  })
}

export function isSaveRecord(value: unknown): value is SaveRecord {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  const state = v.state as Record<string, unknown> | undefined
  if (!state || typeof state.time !== 'number') return false
  if (typeof v.levelId !== 'string' || typeof v.levelVersion !== 'number') return false
  return typeof v.snapshotFrozen === 'boolean'
}
