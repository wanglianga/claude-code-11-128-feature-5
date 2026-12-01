import { useCallback, useEffect, useRef, useState } from 'react'
import type { EmitterSettings, Level, SaveRecord, ShotSummary, SimState } from '../physics/types'
import type { Vec2 } from '../physics/geometry'
import { cloneSimState } from '../physics/types'
import type { ShotSession, StartShotResult } from '../physics/shot'
import { makeSave, restoreSession, restartShot, startShot, stepSession, summaryOf } from '../physics/shot'
import { compareBroadPhases, type ComparisonReport } from '../physics/diagnostics'
import { buildTrace } from '../physics/trace'
import { advanceBy } from '../physics/engine'
import { createEmptyLevel, createSeedLevels, uniqueLevelTemplate } from '../levels/levels'
import type { Selection } from '../render/draw'
import {
  addDisc,
  addGate,
  addSegment,
  bumpVersion,
  clampEmitter,
  cloneLevel,
  moveObstacleBy,
  removeObstacle,
  renameLevel,
  setEmitter,
  setExit,
  setGateConfig,
  uniqueLevelName,
  updateObstacle,
} from './edits'
import {
  deleteSave,
  getSave,
  isProjectDocument,
  loadProject,
  loadSaves,
  makeProject,
  putSave,
  storeProject,
} from '../storage/db'

export type EditMode = 'select' | 'move' | 'add-segment' | 'add-gate' | 'add-disc' | 'place-emitter' | 'place-exit'
export type SpeedPreset = 0.5 | 1 | 2 | 4
export type Phase = 'ready' | 'playing' | 'paused' | 'won' | 'undetermined' | 'contact-limit'

interface Toast {
  id: number
  text: string
  kind: 'ok' | 'error' | 'info'
}

interface LabState {
  levels: Level[]
  activeId: string
  selection: Selection
  editMode: EditMode
  showGrid: boolean
  tickSeconds: number
  broadPhase: 'scan' | 'bvh'
  speed: SpeedPreset
  /** Planned absolute gate-clock launch moment t* for the next 发射. */
  launchClock: number
  saves: SaveRecord[]
  comparison: ComparisonReport | null
  toast: Toast | null
  restoredNotice: string | null
  shotSummary: ShotSummary | null
  phase: Phase
}

const STORAGE_DEBOUNCE = 350

/**
 * Central editor/player state.
 *
 * The live engine session is deliberately kept outside React state: the
 * simulation is mutable and advances many times per second, while React only
 * receives cloned snapshots at well-defined points (after a step or a batch
 * of fixed quanta). Rendering can therefore never influence physics.
 */
export function useLab() {
  const [state, setState] = useState<LabState>(() => ({
    levels: createSeedLevels(),
    activeId: '',
    selection: { type: 'none' },
    editMode: 'select',
    showGrid: true,
    tickSeconds: 1 / 240,
    broadPhase: 'bvh',
    speed: 1,
    launchClock: 0,
    saves: [],
    comparison: null,
    toast: null,
    restoredNotice: null,
    shotSummary: null,
    phase: 'ready',
  }))

  const sessionRef = useRef<ShotSession | null>(null)
  const [snapshot, setSnapshot] = useState<SimState | null>(null)
  const [running, setRunning] = useState(false)
  const [sessionError, setSessionError] = useState<string[] | null>(null)
  const [revision, setRevision] = useState(0)
  const [booted, setBooted] = useState(false)
  const speedRef = useRef<SpeedPreset>(1)
  speedRef.current = state.speed

  // Boot from IndexedDB; fall back to seeds (or a warning toast) if unavailable.
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const [project, saves] = await Promise.all([loadProject(), loadSaves()])
        if (cancelled) return
        if (project && isProjectDocument(project)) {
          const activeId = project.levels.some((l) => l.id === project.levelId)
            ? project.levelId
            : project.levels[0].id
          setState((prev) => ({
            ...prev,
            levels: project.levels,
            activeId,
            saves,
            restoredNotice: `已从 IndexedDB 恢复工程：${project.levels.length} 个关卡 · ${new Date(project.updatedAt).toLocaleString()}`,
          }))
        } else {
          const seeds = createSeedLevels()
          setState((prev) => ({ ...prev, levels: seeds, activeId: seeds[0].id, saves }))
        }
      } catch (err) {
        const seeds = createSeedLevels()
        setState((prev) => ({
          ...prev,
          levels: seeds,
          activeId: seeds[0].id,
          toast: { id: Date.now(), text: `IndexedDB 不可用，使用临时关卡：${String(err)}`, kind: 'error' },
        }))
      } finally {
        if (!cancelled) setBooted(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const persistTimer = useRef<number | null>(null)
  const persist = useCallback((levels: Level[], activeId: string) => {
    if (persistTimer.current !== null) window.clearTimeout(persistTimer.current)
    persistTimer.current = window.setTimeout(() => {
      void storeProject(makeProject(activeId, levels, Date.now())).catch((err) => {
        setState((prev) => ({
          ...prev,
          toast: { id: Date.now(), text: `保存工程失败：${String(err)}`, kind: 'error' },
        }))
      })
    }, STORAGE_DEBOUNCE)
  }, [])

  const showToast = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    setState((prev) => ({ ...prev, toast: { id: Date.now(), text, kind } }))
  }, [])

  const dismissToast = useCallback(() => setState((prev) => ({ ...prev, toast: null })), [])

  const syncSnapshot = useCallback(() => {
    const session = sessionRef.current
    if (!session) {
      setSnapshot(null)
      return
    }
    setSnapshot(cloneSimState(session.engine.state))
    setState((prev) => ({ ...prev, phase: session.phase }))
    setRevision((r) => r + 1)
  }, [])

  // ----- level edits -------------------------------------------------------

  // Edit helpers update through a single functional updater so rapid pointer
  // drags never observe stale React state. The level's version is bumped on
  // every commit; the caller supplies the helper (which may bump itself), and
  // we keep whichever version is larger to stay monotonic.
  const mutateActive = useCallback((mutate: (level: Level) => Level, opts: { bump: boolean; selection?: Selection }) => {
    setState((prev) => {
      let changed = false
      const levels = prev.levels.map((level) => {
        if (level.id !== prev.activeId) return level
        const next = mutate(level)
        changed = true
        if (opts.bump && next.version === level.version) return bumpVersion(next)
        return next
      })
      if (!changed) return prev
      persist(levels, prev.activeId)
      return { ...prev, levels, selection: opts.selection ?? prev.selection }
    })
  }, [persist])

  const selectLevel = useCallback((id: string) => {
    remainderRef.current = 0
    sessionRef.current = null
    setSnapshot(null)
    setRunning(false)
    setSessionError(null)
    setState((prev) => {
      persist(prev.levels, id)
      return { ...prev, activeId: id, selection: { type: 'none' }, editMode: 'select', phase: 'ready', shotSummary: null, launchClock: 0 }
    })
  }, [persist])

  const addLevel = useCallback((kind: 'empty' | 'template') => {
    setState((prev) => {
      const template = kind === 'template' ? uniqueLevelTemplate(prev.levels) : createEmptyLevel()
      const id = `level-${Math.random().toString(36).slice(2, 9)}`
      const level: Level = { ...template, id, name: uniqueLevelName(prev.levels, template.name), version: 1 }
      const levels = [...prev.levels, level]
      persist(levels, id)
      sessionRef.current = null
      setSnapshot(null)
      setRunning(false)
      return { ...prev, levels, activeId: id, selection: { type: 'none' }, editMode: 'select', phase: 'ready', shotSummary: null }
    })
  }, [persist])

  const duplicateLevel = useCallback(() => {
    setState((prev) => {
      const source = prev.levels.find((l) => l.id === prev.activeId)
      if (!source) return prev
      const id = `level-${Math.random().toString(36).slice(2, 9)}`
      const level: Level = { ...cloneLevel(source), id, name: uniqueLevelName(prev.levels, `${source.name} 副本`), version: 1 }
      const levels = [...prev.levels, level]
      persist(levels, id)
      sessionRef.current = null
      setSnapshot(null)
      setRunning(false)
      return { ...prev, levels, activeId: id, selection: { type: 'none' }, phase: 'ready', shotSummary: null }
    })
  }, [persist])

  const deleteLevel = useCallback((id: string) => {
    setState((prev) => {
      if (prev.levels.length <= 1) {
        return { ...prev, toast: { id: Date.now(), text: '至少保留一个关卡', kind: 'error' } }
      }
      const levels = prev.levels.filter((l) => l.id !== id)
      const activeId = prev.activeId === id ? levels[0].id : prev.activeId
      persist(levels, activeId)
      if (prev.activeId === id) {
        sessionRef.current = null
        setSnapshot(null)
        setRunning(false)
      }
      return { ...prev, levels, activeId, selection: { type: 'none' }, phase: 'ready', shotSummary: null }
    })
  }, [persist])

  const setSelection = useCallback((selection: Selection) => setState((prev) => ({ ...prev, selection })), [])
  const setDescription = useCallback((description: string) => {
    mutateActive((level) => ({ ...level, description }), { bump: false })
  }, [mutateActive])
  const setEditMode = useCallback((editMode: EditMode) => setState((prev) => ({ ...prev, editMode })), [])
  // Geometry/emitter edits bump the level version; the version is a revision
  // counter that lets a frozen shot detect drift and lets saves record exactly
  // which layout they belong to. Name/description edits do not bump.
  const setEmitterDraft = useCallback((patch: Partial<EmitterSettings>) => {
    mutateActive((level) => setEmitter(level, clampEmitter({ ...level.emitter, ...patch }, level.table)), { bump: true, selection: { type: 'emitter' } })
  }, [mutateActive])
  const updateObstacleDraft = useCallback((id: string, patch: Record<string, unknown>) => {
    mutateActive((level) => updateObstacle(level, id, patch), { bump: true })
  }, [mutateActive])
  const translateObstacle = useCallback((id: string, dx: number, dy: number) => {
    mutateActive((level) => moveObstacleBy(level, id, dx, dy), { bump: true })
  }, [mutateActive])
  const moveExit = useCallback((center: Vec2, radius?: number) => {
    mutateActive((level) => setExit(level, center, radius ?? level.table.exit.radius), { bump: true, selection: { type: 'exit' } })
  }, [mutateActive])
  const renameActive = useCallback((name: string) => mutateActive((level) => renameLevel(level, name), { bump: false }), [mutateActive])

  const setLaunchClock = useCallback((launchClock: number) => {
    if (!Number.isFinite(launchClock)) return
    setState((prev) => ({ ...prev, launchClock: Math.max(0, launchClock) }))
  }, [])

  const setGateConfigDraft = useCallback((id: string, cfg: Parameters<typeof setGateConfig>[2]) => {
    mutateActive((level) => setGateConfig(level, id, cfg), { bump: true })
  }, [mutateActive])

  const createSegment = useCallback((a: Vec2, b: Vec2) => {
    setState((prev) => {
      const levels = prev.levels.map((level) => {
        if (level.id !== prev.activeId) return level
        const res = addSegment(level, a, b)
        const withId = { ...bumpVersion(res.level), _lastAdded: res.id } as Level
        return withId
      })
      const active = levels.find((l) => l.id === prev.activeId)!
      const added = (active as unknown as { _lastAdded?: string })._lastAdded
      delete (active as unknown as { _lastAdded?: string })._lastAdded
      persist(levels, prev.activeId)
      return { ...prev, levels, selection: added ? { type: 'segment', id: added } : prev.selection }
    })
  }, [persist])

  const createGate = useCallback((a: Vec2, b: Vec2) => {
    setState((prev) => {
      const levels = prev.levels.map((level) => {
        if (level.id !== prev.activeId) return level
        const res = addGate(level, a, b)
        return { ...bumpVersion(res.level), _lastAdded: res.id } as Level
      })
      const active = levels.find((l) => l.id === prev.activeId)!
      const added = (active as unknown as { _lastAdded?: string })._lastAdded
      delete (active as unknown as { _lastAdded?: string })._lastAdded
      persist(levels, prev.activeId)
      return { ...prev, levels, selection: added ? { type: 'segment', id: added } : prev.selection }
    })
  }, [persist])

  const createDisc = useCallback((center: Vec2, radius: number) => {
    setState((prev) => {
      const levels = prev.levels.map((level) => {
        if (level.id !== prev.activeId) return level
        const res = addDisc(level, center, radius)
        return { ...bumpVersion(res.level), _lastAdded: res.id } as Level
      })
      const active = levels.find((l) => l.id === prev.activeId)!
      const added = (active as unknown as { _lastAdded?: string })._lastAdded
      delete (active as unknown as { _lastAdded?: string })._lastAdded
      persist(levels, prev.activeId)
      return { ...prev, levels, selection: added ? { type: 'disc', id: added } : prev.selection }
    })
  }, [persist])

  const deleteSelected = useCallback(() => {
    setState((prev) => {
      if (!prev.selection.id) return prev
      const id = prev.selection.id
      const levels = prev.levels.map((level) =>
        level.id === prev.activeId ? bumpVersion(removeObstacle(level, id)) : level,
      )
      persist(levels, prev.activeId)
      return { ...prev, levels, selection: { type: 'none' } }
    })
  }, [persist])

  // ----- shot lifecycle ----------------------------------------------------

  const applyStart = useCallback((res: StartShotResult) => {
    if (!res.ok || !res.session) {
      setSessionError(res.errors)
      setRunning(false)
      return
    }
    sessionRef.current = res.session
    remainderRef.current = 0
    setSessionError(null)
    setSnapshot(cloneSimState(res.session.engine.state))
    setState((prev) => ({
      ...prev,
      phase: res.startedInExit ? 'won' : 'playing',
      shotSummary: res.startedInExit ? summaryOf(res.session!) : null,
      toast: res.startedInExit
        ? { id: Date.now(), text: '发射点已在出口内部：立即判定成功', kind: 'ok' }
        : prev.toast,
    }))
    setRunning(!res.startedInExit)
    setRevision((r) => r + 1)
  }, [])

  const launch = useCallback(() => {
    const level = state.levels.find((l) => l.id === state.activeId)
    if (!level) return
    applyStart(
      startShot({
        level,
        options: { broadPhase: state.broadPhase, tickSeconds: state.tickSeconds },
        launchClock: state.launchClock,
      }),
    )
  }, [applyStart, state.activeId, state.broadPhase, state.levels, state.tickSeconds, state.launchClock])

  const pause = useCallback(() => {
    remainderRef.current = 0
    setRunning(false)
    const session = sessionRef.current
    if (session && session.phase === 'playing') {
      session.phase = 'paused'
      setState((prev) => ({ ...prev, phase: 'paused' }))
    }
    syncSnapshot()
  }, [syncSnapshot])

  const play = useCallback(() => {
    const session = sessionRef.current
    if (!session) return
    if (session.phase === 'won' || session.phase === 'undetermined' || session.phase === 'contact-limit') return
    session.phase = 'playing'
    setState((prev) => ({ ...prev, phase: 'playing' }))
    setRunning(true)
  }, [])

  const stepOnce = useCallback(() => {
    const session = sessionRef.current
    if (!session) return
    if (session.phase === 'won' || session.phase === 'undetermined' || session.phase === 'contact-limit') {
      showToast('该局已结束，请重新开始或恢复存档', 'error')
      return
    }
    setRunning(false)
    if (session.phase === 'ready' || session.phase === 'paused') session.phase = 'playing'
    const result = stepSession(session)
    if (result.undetermined) {
      showToast(`接触未定，已暂停：${result.undetermined.reason}`, 'error')
    }
    syncSnapshot()
    const status = session.engine.state.status
    if (status === 'won' || status === 'undetermined' || status === 'contact-limit') {
      setState((prev) => ({ ...prev, shotSummary: summaryOf(session), phase: session.phase }))
    }
  }, [showToast, syncSnapshot])

  const restart = useCallback(() => {
    const session = sessionRef.current
    if (!session) return
    applyStart(restartShot(session, { broadPhase: state.broadPhase, tickSeconds: state.tickSeconds }))
  }, [applyStart, state.broadPhase, state.tickSeconds])

  const clearSession = useCallback(() => {
    remainderRef.current = 0
    sessionRef.current = null
    setSnapshot(null)
    setRunning(false)
    setSessionError(null)
    setState((prev) => ({ ...prev, phase: 'ready', shotSummary: null }))
    setRevision((r) => r + 1)
  }, [])

  // Advance only whole fixed quanta; wall clock merely selects how many.
  // A persistent remainder carries sub-quantum time across frames so continuous
  // playback tracks wall time accurately without ever advancing a partial step.
  const remainderRef = useRef(0)
  const advanceFrames = useCallback((deltaMs: number) => {
    const session = sessionRef.current
    if (!session || !running) return
    if (session.phase !== 'playing' && session.phase !== 'ready') {
      setRunning(false)
      return
    }
    session.phase = 'playing'
    setState((prev) => (prev.phase === 'playing' ? prev : { ...prev, phase: 'playing' }))
    const quantum = session.engine.options.tickSeconds
    // Wall time scaled by the speed preset, clamped so a background tab does
    // not fast-forward the shot.
    remainderRef.current += Math.min((deltaMs / 1000) * speedRef.current, 0.5)
    let guard = 0
    while (remainderRef.current + 1e-12 >= quantum && guard < 600) {
      advanceBy(session.engine, quantum)
      remainderRef.current -= quantum
      guard += 1
      if (session.engine.state.status !== 'flying') break
    }
    const engineState = session.engine.state
    if (engineState.status !== 'flying') {
      session.phase =
        engineState.status === 'won'
          ? 'won'
          : engineState.status === 'undetermined'
            ? 'undetermined'
            : 'contact-limit'
      setRunning(false)
      setState((prev) => ({
        ...prev,
        phase: session.phase,
        shotSummary: summaryOf(session),
        toast:
          engineState.status === 'undetermined'
            ? { id: Date.now(), text: `接触未定，已暂停：${engineState.undetermined?.reason ?? ''}`, kind: 'error' }
            : prev.toast,
      }))
    }
    setSnapshot(cloneSimState(engineState))
    setRevision((r) => r + 1)
  }, [running])

  // ----- saves -------------------------------------------------------------

  const refreshSaves = useCallback(async () => {
    const saves = await loadSaves()
    setState((prev) => ({ ...prev, saves }))
  }, [])

  const saveShot = useCallback(async (label: string) => {
    const session = sessionRef.current
    if (!session) {
      showToast('没有正在进行的试玩，无法存档', 'error')
      return
    }
    const save = makeSave(session, label || `存档 ${new Date().toLocaleTimeString()}`, Date.now())
    try {
      await putSave(save)
      await refreshSaves()
      showToast('已存档：物理时间 / 位置速度 / 接触序号 / 关卡版本', 'ok')
    } catch (err) {
      showToast(`存档失败：${String(err)}`, 'error')
    }
  }, [refreshSaves, showToast])

  const restoreSave = useCallback(async (id: string) => {
    try {
      const save = await getSave(id)
      if (!save) {
        showToast('存档不存在', 'error')
        return
      }
      const level = state.levels.find((l) => l.id === save.levelId)
      const restored = restoreSession(save, 'paused')
      remainderRef.current = 0
      sessionRef.current = restored
      setSnapshot(cloneSimState(restored.engine.state))
      setRunning(false)
      setSessionError(null)
      setRevision((r) => r + 1)
      setState((prev) => ({
        ...prev,
        phase: 'paused',
        shotSummary: null,
        toast: {
          id: Date.now(),
          text:
            level && level.version === save.levelVersion
              ? `已恢复存档（关卡版本 ${save.levelVersion}）`
              : level
                ? `已恢复存档（存档版本 ${save.levelVersion}，当前关卡已编辑为版本 ${level.version}，使用冻结桌面）`
                : '已恢复存档的冻结桌面（原关卡已删除）',
          kind: 'ok',
        },
      }))
    } catch (err) {
      showToast(`恢复失败：${String(err)}`, 'error')
    }
  }, [showToast, state.levels])

  const removeSave = useCallback(async (id: string) => {
    try {
      await deleteSave(id)
      await refreshSaves()
      showToast('存档已删除', 'ok')
    } catch (err) {
      showToast(`删除失败：${String(err)}`, 'error')
    }
  }, [refreshSaves, showToast])

  const runComparison = useCallback((level: Level) => {
    setState((prev) => ({ ...prev, comparison: compareBroadPhases(level, { broadPhase: 'bvh' }) }))
  }, [])

  const setBroadPhase = useCallback((broadPhase: 'scan' | 'bvh') => {
    setState((prev) => ({ ...prev, broadPhase }))
  }, [])
  const setSpeed = useCallback((speed: SpeedPreset) => setState((prev) => ({ ...prev, speed })), [])
  const setTickSeconds = useCallback((tickSeconds: number) => {
    setState((prev) => ({ ...prev, tickSeconds }))
  }, [])
  const toggleGrid = useCallback(() => setState((prev) => ({ ...prev, showGrid: !prev.showGrid })), [])

  const resetWorkspace = useCallback(async () => {
    const seeds = createSeedLevels()
    sessionRef.current = null
    setSnapshot(null)
    setRunning(false)
    setState((prev) => ({
      ...prev,
      levels: seeds,
      activeId: seeds[0].id,
      selection: { type: 'none' },
      phase: 'ready',
      shotSummary: null,
      restoredNotice: null,
    }))
    await storeProject(makeProject(seeds[0].id, seeds, Date.now()))
    showToast('已恢复出厂关卡', 'ok')
  }, [showToast])

  const activeLevel = state.levels.find((l) => l.id === state.activeId) ?? state.levels[0]
  const session = sessionRef.current

  const frozenMismatch = (() => {
    if (!session) return null
    const live = state.levels.find((l) => l.id === session.levelId)
    if (!live) return '当前关卡已被删除，试玩仍使用开始时冻结的桌面。'
    if (live.version !== session.levelVersion) {
      return '关卡已编辑：当前试玩仍使用开始时冻结的桌面。点“发射”用新桌面开始新一局，“重开”按冻结桌面重放。'
    }
    return null
  })()

  const startPoint: Vec2 | null = session ? { x: session.emitter.x, y: session.emitter.y } : null

  return {
    levels: state.levels,
    activeLevel,
    activeId: state.activeId,
    selection: state.selection,
    editMode: state.editMode,
    showGrid: state.showGrid,
    tickSeconds: state.tickSeconds,
    broadPhase: state.broadPhase,
    speed: state.speed,
    launchClock: state.launchClock,
    saves: state.saves,
    comparison: state.comparison,
    toast: state.toast,
    restoredNotice: state.restoredNotice,
    shotSummary: state.shotSummary,
    sessionError,
    running,
    booted,
    revision,
    snapshot,
    phase: state.phase,
    hasSession: session !== null,
    stepCount: session?.stepCount ?? 0,
    engineStats: snapshot ? { ...snapshot.stats } : null,
    startPoint,
    undetermined: snapshot?.undetermined ?? null,
    frozenMismatch,
    sessionLevelId: session?.levelId ?? null,
    sessionLevelVersion: session?.levelVersion ?? null,
    tracePoints: snapshot && session ? buildTrace(snapshot, { x: session.emitter.x, y: session.emitter.y }) : [],
    selectLevel,
    addLevel,
    duplicateLevel,
    deleteLevel,
    renameActive,
    setDescription,
    setSelection,
    setEditMode,
    setEmitterDraft,
    updateObstacleDraft,
    translateObstacle,
    moveExit,
    createSegment,
    createGate,
    createDisc,
    deleteSelected,
    launch,
    play,
    pause,
    stepOnce,
    restart,
    clearSession,
    advanceFrames,
    saveShot,
    restoreSave,
    removeSave,
    refreshSaves,
    runComparison,
    setBroadPhase,
    setSpeed,
    setTickSeconds,
    toggleGrid,
    resetWorkspace,
    setLaunchClock,
    setGateConfigDraft,
    showToast,
    dismissToast,
  }
}
