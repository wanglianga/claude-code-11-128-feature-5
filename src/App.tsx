import { useEffect, useMemo } from 'react'
import { useLab } from './state/useLab'
import { TableCanvas } from './components/TableCanvas'
import { Toolbar } from './components/Toolbar'
import { Sidebar } from './components/Sidebar'

export function App() {
  const lab = useLab()

  // Keyboard shortcuts for the primary playback actions.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return
      if (e.key === ' ') {
        e.preventDefault()
        if (!lab.hasSession) lab.launch()
        else if (lab.running) lab.pause()
        else lab.play()
      } else if (e.key === 'n' || e.key === 'N') {
        lab.stepOnce()
      } else if (e.key === 'r' || e.key === 'R') {
        lab.restart()
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (lab.selection.id) lab.deleteSelected()
      } else if (e.key === 'Escape') {
        lab.setSelection({ type: 'none' })
        lab.setEditMode('select')
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [lab])

  const shot = useMemo(
    () =>
      lab.snapshot
        ? {
            pos: lab.snapshot.pos,
            vel: lab.snapshot.vel,
            status: lab.snapshot.status,
            contacts: lab.snapshot.contacts,
            undetermined: lab.snapshot.undetermined,
            time: lab.snapshot.time,
            clockOffset: lab.snapshot.clockOffset ?? 0,
          }
        : null,
    [lab.snapshot],
  )


  return (
    <div className="app">
      <header className="header">
        <div className="brand">
          <div className="brand-mark" aria-hidden />
          <div>
            <h1>Marble Lab</h1>
            <p>质点弹珠 · 关卡编辑与试玩台</p>
          </div>
        </div>
        <div className="level-tabs">
          {lab.levels.map((level) => (
            <button
              key={level.id}
              className={`level-tab ${level.id === lab.activeId ? 'active' : ''}`}
              onClick={() => lab.selectLevel(level.id)}
              title={level.description}
            >
              <span className="tab-dot" />
              {level.name}
              <span className="tiny">v{level.version}</span>
            </button>
          ))}
        </div>
        <div className="header-actions">
          <button className="btn small" onClick={() => void lab.resetWorkspace()} title="恢复内置示例关卡">
            恢复示例
          </button>
        </div>
      </header>

      {lab.restoredNotice && (
        <div
          className="toast"
          style={{ borderColor: 'rgba(94,234,212,0.5)', color: '#ccfbf1' }}
          onClick={lab.dismissToast}
        >
          {lab.restoredNotice}
        </div>
      )}

      <main className="main">
        <div className="stage-wrap">
          <Toolbar
            level={lab.activeLevel}
            phase={lab.phase}
            hasSession={lab.hasSession}
            running={lab.running}
            speed={lab.speed}
            editMode={lab.editMode}
            selectionId={lab.selection.id}
            frozenVersion={lab.sessionLevelVersion}
            onLaunch={lab.launch}
            onPlay={lab.play}
            onPause={lab.pause}
            onStep={lab.stepOnce}
            onRestart={lab.restart}
            onClear={lab.clearSession}
            onSetSpeed={lab.setSpeed}
            onSetEditMode={lab.setEditMode}
            onDeleteSelected={lab.deleteSelected}
          />
          <TableCanvas
            level={lab.activeLevel}
            shot={shot}
            trace={lab.tracePoints}
            selection={lab.selection}
            editMode={lab.editMode}
            showGrid={lab.showGrid}
            gateClockDraft={lab.launchClock}
            frozenMismatch={lab.frozenMismatch}
            running={lab.running}
            onSelection={lab.setSelection}
            onSetEditMode={lab.setEditMode}
            onSetEmitter={lab.setEmitterDraft}
            onTranslateObstacle={lab.translateObstacle}
            onUpdateObstacle={lab.updateObstacleDraft}
            onMoveExit={lab.moveExit}
            onCreateSegment={lab.createSegment}
            onCreateGate={lab.createGate}
            onCreateDisc={lab.createDisc}
            onAdvanceFrames={lab.advanceFrames}
          />
          {lab.sessionError && lab.sessionError.length > 0 && (
            <div className="reason">
              <b>无法发射：</b>
              {lab.sessionError.map((err) => (
                <div key={err}>· {err}</div>
              ))}
            </div>
          )}
        </div>
        <Sidebar
          level={lab.activeLevel}
          levels={lab.levels}
          selection={lab.selection}
          editMode={lab.editMode}
          showGrid={lab.showGrid}
          tickSeconds={lab.tickSeconds}
          broadPhase={lab.broadPhase}
          speed={lab.speed}
          launchClock={lab.launchClock}
          saves={lab.saves}
          comparison={lab.comparison}
          phase={lab.phase}
          hasSession={lab.hasSession}
          snapshot={lab.snapshot}
          stepCount={lab.stepCount}
          engineStats={lab.engineStats}
          undetermined={lab.undetermined}
          onRename={lab.renameActive}
          onDescription={lab.setDescription}
          onSetEmitter={lab.setEmitterDraft}
          onUpdateObstacle={lab.updateObstacleDraft}
          onSetGateConfig={lab.setGateConfigDraft}
          onMoveExit={lab.moveExit}
          onDeleteSelected={lab.deleteSelected}
          onSetEditMode={lab.setEditMode}
          onToggleGrid={lab.toggleGrid}
          onSetBroadPhase={lab.setBroadPhase}
          onSetSpeed={lab.setSpeed}
          onSetTick={lab.setTickSeconds}
          onSetLaunchClock={lab.setLaunchClock}
          onLaunch={lab.launch}
          onCompare={lab.runComparison}
          onSave={lab.saveShot}
          onRestore={lab.restoreSave}
          onDeleteSave={lab.removeSave}
          onDuplicate={lab.duplicateLevel}
          onDeleteLevel={() => lab.deleteLevel(lab.activeId)}
          onAddLevel={lab.addLevel}
          onToast={lab.showToast}
        />
      </main>

      {lab.toast && (
        <div className={`toast ${lab.toast.kind === 'error' ? 'error' : lab.toast.kind === 'ok' ? 'ok' : ''}`} onClick={lab.dismissToast}>
          {lab.toast.text}
        </div>
      )}
    </div>
  )
}
