import { useState } from 'react'
import type { GateConfig, Level, SaveRecord, SimState, UndeterminedInfo } from '../physics/types'
import { isSegmentEntity, isDiscEntity } from '../physics/types'
import type { Selection } from '../render/draw'
import type { ComparisonReport } from '../physics/diagnostics'
import type { EditMode, SpeedPreset } from '../state/useLab'
import { NumberField, TextField } from './fields'
import { GateCard } from './GateCard'
import { validateEntity } from '../physics/engine'
import { defaultGateConfig, validateGateConfig } from '../physics/gates'

interface SidebarProps {
  level: Level
  levels: Level[]
  selection: Selection
  editMode: EditMode
  showGrid: boolean
  tickSeconds: number
  broadPhase: 'scan' | 'bvh'
  speed: SpeedPreset
  launchClock: number
  saves: SaveRecord[]
  comparison: ComparisonReport | null
  phase: string
  hasSession: boolean
  snapshot: SimState | null
  stepCount: number
  engineStats: { exactTests: number; broadPhaseCandidates: number; events: number } | null
  undetermined: UndeterminedInfo | null
  onRename: (name: string) => void
  onDescription: (description: string) => void
  onSetEmitter: (patch: Record<string, unknown>) => void
  onUpdateObstacle: (id: string, patch: Record<string, unknown>) => void
  onSetGateConfig: (id: string, cfg: GateConfig | null | Partial<GateConfig>) => void
  onMoveExit: (center: { x: number; y: number }, radius?: number) => void
  onDeleteSelected: () => void
  onSetEditMode: (mode: EditMode) => void
  onToggleGrid: () => void
  onSetBroadPhase: (mode: 'scan' | 'bvh') => void
  onSetSpeed: (speed: SpeedPreset) => void
  onSetTick: (tick: number) => void
  onSetLaunchClock: (t: number) => void
  onLaunch: () => void
  onCompare: (level: Level) => void
  onSave: (label: string) => void
  onRestore: (id: string) => void
  onDeleteSave: (id: string) => void
  onDuplicate: () => void
  onDeleteLevel: () => void
  onAddLevel: (kind: 'empty' | 'template') => void
  onToast: (text: string, kind?: 'ok' | 'error' | 'info') => void
}

export function Sidebar(props: SidebarProps) {
  const { level, selection } = props
  const selectedObstacle =
    selection.id ? level.table.obstacles.find((o) => o.id === selection.id) ?? null : null
  const hasGates = level.table.obstacles.some((o) => isSegmentEntity(o) && Boolean(o.gate))
  const [saveLabel, setSaveLabel] = useState('')
  const [editingName, setEditingName] = useState(false)
  const issues: string[] = []
  if (selectedObstacle) {
    const problem = validateEntity(selectedObstacle)
    if (problem) issues.push(problem)
    if (isSegmentEntity(selectedObstacle) && selectedObstacle.gate) {
      const gateProblem = validateGateConfig(selectedObstacle.gate)
      if (gateProblem) issues.push(gateProblem)
    }
  }

  return (
    <aside className="sidebar">
      <LevelCard {...props} editingName={editingName} setEditingName={setEditingName} />
      <EmitterCard {...props} />
      {hasGates && (
        <GateCard
          level={level}
          launchClock={props.launchClock}
          onSetLaunchClock={props.onSetLaunchClock}
          onLaunch={props.onLaunch}
        />
      )}
      <SelectedCard
        {...props}
        selectedObstacle={selectedObstacle}
        issues={issues}
      />
      <PlaybackCard {...props} />
      <ContactCard {...props} />
      <DiagnosticsCard {...props} />
      <SaveCard {...props} saveLabel={saveLabel} setSaveLabel={setSaveLabel} />
    </aside>
  )
}

function Card({ title, extra, children }: { title: string; extra?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="card">
      <div className="card-head">
        <h2>{title}</h2>
        {extra}
      </div>
      <div className="card-body">{children}</div>
    </section>
  )
}

function LevelCard({
  level,
  levels,
  onRename,
  onDescription,
  onDuplicate,
  onDeleteLevel,
  onAddLevel,
  editingName,
  setEditingName,
  onSetEditMode,
  editMode,
  showGrid,
  onToggleGrid,
}: SidebarProps & { editingName: boolean; setEditingName: (v: boolean) => void }) {
  return (
    <Card
      title="关卡"
      extra={<span className="pill cool">v{level.version}</span>}
    >
      {editingName ? (
        <TextField label="关卡名称" value={level.name} onChange={onRename} wide />
      ) : (
        <div className="hrow" style={{ justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontWeight: 600 }}>{level.name}</div>
            <div className="tiny">{tagLabel(level.tag)} · {level.table.obstacles.length} 个机关</div>
          </div>
          <button className="btn small ghost" onClick={() => setEditingName(true)}>
            改名
          </button>
        </div>
      )}
      <TextField label="关卡说明" value={level.description} onChange={onDescription} wide />
      <div className="hrow">
        <button className="btn small" onClick={() => onAddLevel('empty')}>＋ 空白关卡</button>
        <button className="btn small" onClick={() => onAddLevel('template')}>＋ 反弹模板</button>
        <button className="btn small" onClick={onDuplicate}>复制当前</button>
        <button
          className="btn small danger"
          disabled={levels.length <= 1}
          onClick={onDeleteLevel}
        >
          删除
        </button>
      </div>
      <div className="section-title">编辑工具</div>
      <div className="chips">
        <button className={`tool ${editMode === 'select' ? 'active' : ''}`} onClick={() => onSetEditMode('select')}>
          选择 / 拖动
        </button>
        <button className={`tool ${editMode === 'add-segment' ? 'active' : ''}`} onClick={() => onSetEditMode('add-segment')}>
          新线段
        </button>
        <button className={`tool gate-tool ${editMode === 'add-gate' ? 'active' : ''}`} onClick={() => onSetEditMode('add-gate')}>
          周期挡门
        </button>
        <button className={`tool ${editMode === 'add-disc' ? 'active' : ''}`} onClick={() => onSetEditMode('add-disc')}>
          新圆盘
        </button>
        <button className={`tool ${editMode === 'place-emitter' ? 'active' : ''}`} onClick={() => onSetEditMode('place-emitter')}>
          发射点
        </button>
        <button className={`tool ${editMode === 'place-exit' ? 'active' : ''}`} onClick={() => onSetEditMode('place-exit')}>
          出口
        </button>
      </div>
      <label className="inline-check">
        <input type="checkbox" checked={showGrid} onChange={onToggleGrid} />
        显示网格
      </label>
      <div className="help">
        拖动机关改变位置；选中线段后拖端点改变长度与方向，滚轮绕一端旋转。拖动圆盘边缘缩放半径。
        编辑后点“发射”即用新桌面开始新一局；“重开本局”按冻结桌面重放。
      </div>
    </Card>
  )
}

function EmitterCard({ level, onSetEmitter, onSetEditMode, editMode }: SidebarProps) {
  const e = level.emitter
  return (
    <Card title="发射设置" extra={<span className="pill warm">v = {e.speed}</span>}>
      <div className="field-grid">
        <NumberField label="发射点 x" value={e.x} step={10} min={0} max={level.table.width} onChange={(v) => onSetEmitter({ x: v })} />
        <NumberField label="发射点 y" value={e.y} step={10} min={0} max={level.table.height} onChange={(v) => onSetEmitter({ y: v })} />
        <NumberField label="角度" value={e.angleDeg} step={5} min={0} max={360} unit="deg" onChange={(v) => onSetEmitter({ angleDeg: v })} />
        <NumberField label="速度" value={e.speed} step={10} min={1} max={4000} unit="unit/s" onChange={(v) => onSetEmitter({ speed: v })} />
      </div>
      <div className="hrow">
        <button
          className={`tool ${editMode === 'place-emitter' ? 'active' : ''}`}
          onClick={() => onSetEditMode('place-emitter')}
        >
          在画布上点选发射点
        </button>
        <button
          className="chip"
          onClick={() => onSetEmitter({ angleDeg: Math.round((e.angleDeg + 45) % 360) })}
        >
          角度 +45°
        </button>
      </div>
      <div className="tiny">
        无重力、无摩擦，速度恒定。角度 0° 向右，90° 向下（canvas 坐标）。
      </div>
    </Card>
  )
}

function SelectedCard({
  level,
  selection,
  selectedObstacle,
  issues,
  onUpdateObstacle,
  onSetGateConfig,
  onMoveExit,
  onDeleteSelected,
  onSetEditMode,
}: SidebarProps & { selectedObstacle: Level['table']['obstacles'][number] | null; issues: string[] }) {
  if (selection.type === 'emitter') {
    return (
      <Card title="选中：发射点">
        <div className="kv">
          <span className="k">位置</span>
          <span className="v">{level.emitter.x}, {level.emitter.y}</span>
          <span className="k">角度</span>
          <span className="v">{level.emitter.angleDeg}°</span>
          <span className="k">速度</span>
          <span className="v">{level.emitter.speed} unit/s</span>
        </div>
        <div className="help">在“发射设置”卡片中修改数值，或直接在画布上拖动发射点与角度手柄。</div>
      </Card>
    )
  }
  if (selection.type === 'exit') {
    const ex = level.table.exit
    return (
      <Card title="选中：出口" extra={<span className="pill ok">吸收圆盘</span>}>
        <div className="field-grid">
          <NumberField label="中心 x" value={ex.center.x} step={10} min={0} max={level.table.width} onChange={(v) => onMoveExit({ x: v, y: ex.center.y })} />
          <NumberField label="中心 y" value={ex.center.y} step={10} min={0} max={level.table.height} onChange={(v) => onMoveExit({ x: ex.center.x, y: v })} />
          <NumberField label="半径" value={ex.radius} step={1} min={2} max={300} onChange={(v) => onMoveExit(ex.center, v)} />
        </div>
        <button className="btn small" onClick={() => onSetEditMode('place-exit')}>在画布上重新放置</button>
        <div className="help">碰到出口即成功；若发射点已在出口内部，开局直接判定成功。</div>
      </Card>
    )
  }
  if (!selectedObstacle) {
    return (
      <Card title="选中机关">
        <div className="empty">点击画布中的线段或圆盘以编辑其坐标、端点或半径。</div>
      </Card>
    )
  }
  if (isSegmentEntity(selectedObstacle)) {
    const gate = selectedObstacle.gate
    return (
      <Card
        title={gate ? '选中：周期挡门' : '选中：线段'}
        extra={
          gate ? <span className="pill gate-pill">周期门控</span> : <span className="pill warn">实心线段</span>
        }
      >
        <div className="field-grid">
          <NumberField label="端点 A · x" value={selectedObstacle.a.x} step={10} min={0} max={level.table.width} onChange={(v) => onUpdateObstacle(selectedObstacle.id, { a: { ...selectedObstacle.a, x: v } })} />
          <NumberField label="端点 A · y" value={selectedObstacle.a.y} step={10} min={0} max={level.table.height} onChange={(v) => onUpdateObstacle(selectedObstacle.id, { a: { ...selectedObstacle.a, y: v } })} />
          <NumberField label="端点 B · x" value={selectedObstacle.b.x} step={10} min={0} max={level.table.width} onChange={(v) => onUpdateObstacle(selectedObstacle.id, { b: { ...selectedObstacle.b, x: v } })} />
          <NumberField label="端点 B · y" value={selectedObstacle.b.y} step={10} min={0} max={level.table.height} onChange={(v) => onUpdateObstacle(selectedObstacle.id, { b: { ...selectedObstacle.b, y: v } })} />
        </div>

        {gate ? (
          <GateEditor gate={gate} onChange={(patch) => onSetGateConfig(selectedObstacle.id, patch)} onDisable={() => onSetGateConfig(selectedObstacle.id, null)} />
        ) : (
          <div className="hrow">
            <button className="btn small" onClick={() => onSetGateConfig(selectedObstacle.id, defaultGateConfig())}>
              设为周期挡门
            </button>
            <span className="tiny">附加 T / φ / 开启区间后，门会按绝对门钟真实开/关。</span>
          </div>
        )}

        {issues.map((issue) => (
          <div key={issue} className="reason">{issue}</div>
        ))}
        <div className="hrow">
          <button className="btn small danger" onClick={onDeleteSelected}>删除线段</button>
          <span className="tiny">拖 A/B 手柄可改变端点；滚轮绕 B 旋转。</span>
        </div>
      </Card>
    )
  }
  if (isDiscEntity(selectedObstacle)) {
    return (
      <Card title="选中：圆盘" extra={<span className="pill warn">实心圆盘</span>}>
        <div className="field-grid">
          <NumberField label="中心 x" value={selectedObstacle.center.x} step={10} min={0} max={level.table.width} onChange={(v) => onUpdateObstacle(selectedObstacle.id, { center: { ...selectedObstacle.center, x: v } })} />
          <NumberField label="中心 y" value={selectedObstacle.center.y} step={10} min={0} max={level.table.height} onChange={(v) => onUpdateObstacle(selectedObstacle.id, { center: { ...selectedObstacle.center, y: v } })} />
          <NumberField label="半径" value={selectedObstacle.radius} step={1} min={1} max={400} onChange={(v) => onUpdateObstacle(selectedObstacle.id, { radius: v })} />
        </div>
        {issues.map((issue) => (
          <div key={issue} className="reason">{issue}</div>
        ))}
        <button className="btn small danger" onClick={onDeleteSelected}>删除圆盘</button>
      </Card>
    )
  }
  return null
}

function PlaybackCard({
  phase,
  hasSession,
  tickSeconds,
  broadPhase,
  speed,
  onSetBroadPhase,
  onSetSpeed,
  onSetTick,
  level,
  onToast,
}: SidebarProps) {
  const [tickDraft, setTickDraft] = useState(String(tickSeconds))
  return (
    <Card title="物理与播放" extra={<PhasePill phase={phase} hasSession={hasSession} />}>
      <div className="field">
        <label>
          <span>固定物理步长</span>
          <span className="tiny">秒 / 次单步</span>
        </label>
        <div className="segmented">
          {[1 / 60, 1 / 120, 1 / 240, 1 / 480].map((t) => (
            <button
              key={t}
              className={Math.abs(tickSeconds - t) < 1e-12 ? 'active' : ''}
              onClick={() => {
                onSetTick(t)
                setTickDraft(String(t))
              }}
            >
              {formatFraction(t)}
            </button>
          ))}
        </div>
        <input
          type="number"
          step={0.0001}
          min={0.000001}
          max={0.05}
          value={tickDraft}
          onChange={(e) => setTickDraft(e.target.value)}
          onBlur={() => {
            const parsed = Number(tickDraft)
            if (Number.isFinite(parsed) && parsed > 0) onSetTick(parsed)
            else setTickDraft(String(tickSeconds))
          }}
        />
      </div>
      <div className="field">
        <label>
          <span>宽相策略</span>
          <span className="tiny">精确求交前先排除</span>
        </label>
        <div className="segmented">
          <button className={broadPhase === 'scan' ? 'active' : ''} onClick={() => onSetBroadPhase('scan')}>
            逐个扫描
          </button>
          <button className={broadPhase === 'bvh' ? 'active' : ''} onClick={() => onSetBroadPhase('bvh')}>
            空间哈希
          </button>
        </div>
      </div>
      <div className="field">
        <label>
          <span>播放速度</span>
          <span className="tiny">只影响显示频率</span>
        </label>
        <div className="speed-group">
          {([0.5, 1, 2, 4] as SpeedPreset[]).map((s) => (
            <button key={s} className={speed === s ? 'active' : ''} onClick={() => onSetSpeed(s)}>
              {s}×
            </button>
          ))}
        </div>
      </div>
      <div className="help">
        物理时间只按固定步长推进，渲染帧不会改变球路。暂停后连续单步 = 每次恰好推进一个步长。
      </div>
      <button
        className="btn small"
        onClick={() => onToast(`当前宽相：${broadPhase === 'bvh' ? '空间哈希' : '逐个扫描'}；关卡 ${level.name}`, 'info')}
      >
        当前配置摘要
      </button>
    </Card>
  )
}

function ContactCard({ snapshot, undetermined, phase, stepCount, engineStats }: SidebarProps) {
  const contacts = snapshot?.contacts ?? []
  const elapsed = snapshot?.time ?? 0
  const status = snapshot?.status ?? 'ready'
  return (
    <Card
      title="接触日志"
      extra={
        <span className={`pill ${status === 'won' ? 'ok' : status === 'undetermined' ? 'warn' : 'cool'}`}>
          {statusLabel(status)}
        </span>
      }
    >
      <div className="metrics">
        <Metric label="物理时间 t" value={`${elapsed.toFixed(6)} s`} accent />
        <Metric label="单步次数" value={String(stepCount)} />
        <Metric label="接触数" value={String(contacts.length)} violet />
        <Metric label="精确求交" value={String(engineStats?.exactTests ?? 0)} warm />
      </div>
      {phase === 'undetermined' && undetermined && <UndeterminedBlock undetermined={undetermined} />}
      {contacts.length === 0 ? (
        <div className="empty">尚无接触。点击“发射”开始试玩。</div>
      ) : (
        <div className="contact-list">
          {contacts.map((c) => (
            <div
              key={c.index}
              className={`contact ${c.success ? 'success' : ''} ${c.tangent ? 'tangent' : ''}`}
            >
              <span className="idx">#{c.index}</span>
              <div className="who">
                <b>
                  {c.entityName}
                  {c.tangent ? ' · 擦过' : c.success ? ' · 命中出口' : ' · 反射'}
                </b>
                <span>
                  入射 ({c.incoming.x.toFixed(0)}, {c.incoming.y.toFixed(0)}) → 出射 ({c.outgoing.x.toFixed(0)}, {c.outgoing.y.toFixed(0)})
                </span>
                <span>
                  法线 ({c.normal.x.toFixed(2)}, {c.normal.y.toFixed(2)}) · 求交 {c.exactTests} 次
                </span>
              </div>
              <span className="t">{c.time.toFixed(4)}s</span>
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

function UndeterminedBlock({ undetermined }: { undetermined: UndeterminedInfo }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="reason">
        <b>接触未定，已暂停。</b>
        <div style={{ marginTop: 4 }}>{undetermined.reason}</div>
        <div style={{ marginTop: 4, fontFamily: 'var(--mono)', fontSize: 11 }}>
          t = {undetermined.time.toFixed(9)} s · 窗口 {undetermined.windowSeconds.toExponential(2)} s
        </div>
      </div>
      <div className="cand-list">
        {undetermined.candidates.map((cand, i) => (
          <div key={`${cand.entityId}-${i}`} className="cand">
            <b>{cand.entityName}</b>
            <span>{cand.tangent ? '擦过' : '接触'}</span>
            <span>{cand.point ? `点 (${cand.point.x.toFixed(2)}, ${cand.point.y.toFixed(2)})` : '点未定'}</span>
            <span>t+{cand.time.toExponential(3)}</span>
          </div>
        ))}
      </div>
      <div className="help">
        按题面规则：时间差 ≤ 1e-9、端点命中或法线不能确定时不做先后选择。请调整发射角或编辑机关后重新点“发射”。
      </div>
    </div>
  )
}

function GateEditor({
  gate,
  onChange,
  onDisable,
}: {
  gate: GateConfig
  onChange: (patch: Partial<GateConfig>) => void
  onDisable: () => void
}) {
  const problem = validateGateConfig(gate)
  return (
    <div className="gate-editor">
      <div className="section-title">周期门控参数（绝对物理时间）</div>
      <div className="field-grid">
        <NumberField label="周期 T" value={gate.period} step={0.5} min={0.1} max={120} unit="s" onChange={(v) => onChange({ period: v })} />
        <NumberField label="相位 φ" value={gate.phase} step={0.25} min={-120} max={120} unit="s" onChange={(v) => onChange({ phase: v })} />
        <NumberField label="开启起点 a" value={gate.openStart} step={0.25} min={0} max={gate.period} unit="s" onChange={(v) => onChange({ openStart: v })} />
        <NumberField label="开启终点 b" value={gate.openEnd} step={0.25} min={0} max={gate.period} unit="s" onChange={(v) => onChange({ openEnd: v })} />
      </div>
      <div className="tiny gate-interval-hint">
        判定 <code>mod(t − φ, T)</code> ∈ [<b>{gate.openStart}</b>, <b>{gate.openEnd}</b>) 时开启（左闭右开）；
        t 为门钟绝对时间。例：T=4、φ=0、[1,3) 时，门钟 t=5（相位 1）开、t=7.5（相位 3.5）关、t=7（相位 3）恰在关闭同刻。
      </div>
      {problem && <div className="reason">{problem}</div>}
      <div className="hrow">
        <button className="btn small ghost danger-text" onClick={onDisable}>取消门控（变回普通线段）</button>
      </div>
      <div className="help">
        调整门控参数会升级关卡版本：进行中的试玩仍用冻结门表；点「发射」才以新周期开新局。「重开本局」保留同一门钟锚点，不重置全桌门钟。
      </div>
    </div>
  )
}

function DiagnosticsCard({
  level,
  comparison,
  onCompare,
  snapshot,
  broadPhase,
}: SidebarProps) {
  const report = comparison
  return (
    <Card
      title="精确求交对比"
      extra={
        <button className="btn small" onClick={() => onCompare(level)}>
          运行对比
        </button>
      }
    >
      {!report ? (
        <div className="help">
          点击“运行对比”：同一发球分别在“逐个扫描”和“空间哈希”下跑完，比较精确求交次数。当前宽相：{broadPhase === 'bvh' ? '空间哈希' : '逐个扫描'}。
        </div>
      ) : (
        <>
          <div className="hrow" style={{ justifyContent: 'space-between' }}>
            <span className="tiny">{report.levelName} · {report.obstacleCount} 个机关</span>
            <span className={`pill ${report.identical ? 'ok' : 'warn'}`}>
              {report.identical ? '结果一致' : '结果不同'}
            </span>
          </div>
          <table className="diag-table">
            <thead>
              <tr>
                <th>宽相</th>
                <th>精确求交</th>
                <th>候选</th>
                <th>接触</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="name">逐个扫描</td>
                <td>{report.scan.exactTests}</td>
                <td>{report.scan.broadPhaseCandidates}</td>
                <td>{report.scan.contacts}</td>
              </tr>
              <tr>
                <td className="name">空间哈希</td>
                <td>{report.bvh.exactTests}</td>
                <td>{report.bvh.broadPhaseCandidates}</td>
                <td>{report.bvh.contacts}</td>
              </tr>
            </tbody>
          </table>
          <div className="bar">
            <i className="scan" style={{ width: `${barShare(report.scan.exactTests, report)}%` }} />
          </div>
          <div className="bar">
            <i className="bvh" style={{ width: `${barShare(report.bvh.exactTests, report)}%` }} />
          </div>
          <div className="help">{report.note}</div>
        </>
      )}
      <div className="tiny">
        本次单发实测：精确求交 {snapshot?.stats.exactTests ?? 0} 次，接触 {snapshot?.contacts.length ?? 0} 次。
      </div>
    </Card>
  )
}

function barShare(value: number, report: ComparisonReport): number {
  const max = Math.max(report.scan.exactTests, report.bvh.exactTests, 1)
  return Math.min(100, Math.max(2, (value / max) * 100))
}

function SaveCard({
  saves,
  onSave,
  onRestore,
  onDeleteSave,
  hasSession,
  saveLabel,
  setSaveLabel,
}: SidebarProps & { saveLabel: string; setSaveLabel: (v: string) => void }) {
  return (
    <Card title="存档与恢复" extra={<span className="pill cool">{saves.length} 条</span>}>
      <div className="hrow">
        <input
          type="text"
          placeholder="存档名称（可选）"
          value={saveLabel}
          onChange={(e) => setSaveLabel(e.target.value)}
          style={{
            flex: 1,
            background: 'rgba(7,11,20,0.7)',
            border: '1px solid var(--line-strong)',
            borderRadius: 7,
            padding: '6px 8px',
            minWidth: 120,
          }}
        />
        <button className="btn small primary" disabled={!hasSession} onClick={() => { onSave(saveLabel); setSaveLabel('') }}>
          存档
        </button>
      </div>
      <div className="tiny">
        存档写入 IndexedDB：物理时间、位置速度、下一接触序号、完整接触日志、冻结桌面与关卡版本。
      </div>
      {saves.length === 0 ? (
        <div className="empty">暂无存档。</div>
      ) : (
        <div className="contact-list" style={{ maxHeight: 220 }}>
          {saves.map((save) => (
            <div key={save.id} className="save-row">
              <div className="meta">
                <b>{save.label}</b>
                <span>
                  {save.levelName} · v{save.levelVersion} · t={save.state.time.toFixed(3)}s · #{save.state.nextContactIndex}
                </span>
                <span>{new Date(save.createdAt).toLocaleString()}</span>
              </div>
              <button className="btn small" onClick={() => onRestore(save.id)}>恢复</button>
              <button className="btn small danger" onClick={() => onDeleteSave(save.id)}>删</button>
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

function Metric({ label, value, accent, warm, rose, violet, ok, wide }: {
  label: string
  value: string
  accent?: boolean
  warm?: boolean
  rose?: boolean
  violet?: boolean
  ok?: boolean
  wide?: boolean
}) {
  const cls = accent ? 'accent' : warm ? 'warm' : rose ? 'rose' : violet ? 'violet' : ok ? 'ok' : ''
  return (
    <div className={`metric${wide ? ' wide' : ''}`}>
      <div className="label">{label}</div>
      <div className={`value ${cls}`}>{value}</div>
    </div>
  )
}

function PhasePill({ phase, hasSession }: { phase: string; hasSession: boolean }) {
  if (!hasSession) return <span className="pill">待发射</span>
  const map: Record<string, [string, string]> = {
    ready: ['待发射', 'cool'],
    playing: ['飞行中', 'cool'],
    paused: ['已暂停', 'warm'],
    won: ['已成功', 'ok'],
    undetermined: ['接触未定', 'warn'],
    'contact-limit': ['接触过多', 'warn'],
  }
  const [text, cls] = map[phase] ?? ['未知', 'cool']
  return <span className={`pill ${cls}`}>{text}</span>
}

function statusLabel(status: string): string {
  switch (status) {
    case 'won':
      return '成功'
    case 'undetermined':
      return '未定'
    case 'contact-limit':
      return '过多接触'
    case 'flying':
      return '飞行中'
    default:
      return '待发射'
  }
}

function tagLabel(tag: Level['tag']): string {
  switch (tag) {
    case 'direct':
      return '直接到达'
    case 'bank':
      return '反弹到达'
    case 'dense':
      return '密集测试'
    case 'gates':
      return '周期挡门'
  }
}

function formatFraction(t: number): string {
  if (Math.abs(t - 1 / 60) < 1e-12) return '1/60'
  if (Math.abs(t - 1 / 120) < 1e-12) return '1/120'
  if (Math.abs(t - 1 / 240) < 1e-12) return '1/240'
  if (Math.abs(t - 1 / 480) < 1e-12) return '1/480'
  return String(t)
}
