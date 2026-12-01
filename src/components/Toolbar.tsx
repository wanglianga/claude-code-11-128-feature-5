import type { Level } from '../physics/types'
import type { EditMode, SpeedPreset } from '../state/useLab'

interface ToolbarProps {
  level: Level
  phase: string
  hasSession: boolean
  running: boolean
  speed: SpeedPreset
  editMode: EditMode
  onLaunch: () => void
  onPlay: () => void
  onPause: () => void
  onStep: () => void
  onRestart: () => void
  onClear: () => void
  onSetSpeed: (speed: SpeedPreset) => void
  onSetEditMode: (mode: EditMode) => void
  onDeleteSelected: () => void
  selectionId?: string
  frozenVersion?: number | null
}

export function Toolbar(props: ToolbarProps) {
  const { phase, hasSession, running, frozenVersion } = props
  const ended = phase === 'won' || phase === 'undetermined' || phase === 'contact-limit'
  return (
    <div className="toolbar">
      <button className="btn primary" onClick={props.onLaunch} title="使用当前发射设置开始一局">
        <span className="btn-icon">▶</span> 发射
      </button>
      <div className="toolbar-group">
        <button className="btn" disabled={!hasSession || running || ended} onClick={props.onPlay}>
          继续
        </button>
        <button className="btn" disabled={!hasSession || !running} onClick={props.onPause}>
          暂停
        </button>
        <button className="btn" disabled={!hasSession || ended} onClick={props.onStep} title="推进一个固定物理步长">
          单步
        </button>
      </div>
      <div className="toolbar-sep" />
      <div className="toolbar-group">
        <button className="btn" disabled={!hasSession} onClick={props.onRestart} title="按本局开始时冻结的桌面从 t=0 重放，反弹顺序不变">
          重开本局
        </button>
        <button className="btn ghost" disabled={!hasSession} onClick={props.onClear}>
          清除试玩
        </button>
      </div>
      <div className="toolbar-sep" />
      <div className="toolbar-group">
        <span className="tiny">速度</span>
        <div className="speed-group">
          {([0.5, 1, 2, 4] as SpeedPreset[]).map((s) => (
            <button key={s} className={props.speed === s ? 'active' : ''} onClick={() => props.onSetSpeed(s)}>
              {s}×
            </button>
          ))}
        </div>
      </div>
      {hasSession && (
        <span className="pill cool frozen-pill" title="试玩使用开始本局时冻结的桌面">
          冻结桌面 v{frozenVersion ?? '?'}
        </span>
      )}
      <div style={{ flex: 1 }} />
      <div className="toolbar-group">
        <button
          className="btn small"
          disabled={!props.selectionId}
          onClick={props.onDeleteSelected}
          title="删除选中的机关"
        >
          删除选中
        </button>
        <span className={`pill phase-pill ${phasePillClass(phase, hasSession)}`}>{phaseText(phase, hasSession)}</span>
      </div>
    </div>
  )
}

function phasePillClass(phase: string, hasSession: boolean): string {
  if (!hasSession) return 'cool'
  if (phase === 'won') return 'ok'
  if (phase === 'undetermined' || phase === 'contact-limit') return 'warn'
  if (phase === 'paused') return 'warm'
  return 'cool'
}

function phaseText(phase: string, hasSession: boolean): string {
  if (!hasSession) return '待发射'
  switch (phase) {
    case 'ready':
      return '已就绪'
    case 'playing':
      return '飞行中'
    case 'paused':
      return '已暂停'
    case 'won':
      return '成功'
    case 'undetermined':
      return '接触未定'
    case 'contact-limit':
      return '接触过多'
    default:
      return '待发射'
  }
}
