import { useMemo } from 'react'
import type { Level, SegmentEntity } from '../physics/types'
import { isSegmentEntity } from '../physics/types'
import {
  buildMergedCalendar,
  gateBandSegments,
  gatePhaseAt,
  gateScheduleText,
  type GateQueryVerdict,
} from '../physics/gates'
import { compareLaunchTimes, previewLaunch } from '../physics/gatePreview'
import { GATE_DEMO_LAUNCH_TIMES } from '../levels/levels'
import { NumberField } from './fields'

interface GateCardProps {
  level: Level
  launchClock: number
  onSetLaunchClock: (t: number) => void
  onLaunch: () => void
}

const WINDOW_SECONDS = 8

const DECISION_LABEL: Record<GateQueryVerdict['decision'], { text: string; cls: string }> = {
  pass: { text: '开启直通', cls: 'pass' },
  bounce: { text: '关闭反射', cls: 'bounce' },
  jam: { text: '关门夹球', cls: 'jam' },
  endpoint: { text: '端点未定', cls: 'endpoint' },
  'no-crossing': { text: '不相交', cls: 'none' },
}

function statusBadge(status: string): { text: string; cls: string } {
  switch (status) {
    case 'won':
      return { text: '成功进洞', cls: 'pass' }
    case 'undetermined':
      return { text: '夹球/未定暂停', cls: 'jam' }
    case 'contact-limit':
      return { text: '接触过多', cls: 'jam' }
    case 'error':
      return { text: '无法发射', cls: 'jam' }
    default:
      return { text: '飞行/受阻', cls: 'bounce' }
  }
}

/**
 * Gate timing workbench:
 *  - choose the absolute launch moment t* (switch state is independent of the
 *    fire button press);
 *  - scan the SAME launch angle across t* values and show the resulting path;
 *  - render the merged/per-gate segmented calendar and the per-gate
 *    spatial-contact-vs-switch query comparison used by the engine.
 */
export function GateCard({ level, launchClock, onSetLaunchClock, onLaunch }: GateCardProps) {
  const gates = useMemo<SegmentEntity[]>(
    () =>
      level.table.obstacles.filter(
        (o): o is SegmentEntity => isSegmentEntity(o) && Boolean(o.gate),
      ),
    [level.table.obstacles],
  )

  const current = useMemo(() => previewLaunch(level, launchClock), [level, launchClock])
  const scan = useMemo(() => compareLaunchTimes(level, GATE_DEMO_LAUNCH_TIMES), [level])
  const calendar = useMemo(
    () => buildMergedCalendar(level.table, launchClock, launchClock + WINDOW_SECONDS),
    [level.table, launchClock],
  )

  if (gates.length === 0) return null

  const t0 = launchClock
  const t1 = launchClock + WINDOW_SECONDS
  const currentQueries = current.queries

  return (
    <section className="card gate-card">
      <div className="card-head">
        <h2>门控时序 · 发射时刻</h2>
        <span className="pill gate-pill">
          {gates.length} 扇周期门
        </span>
      </div>
      <div className="card-body">
        <div className="gate-formula">
          门钟判定：<code>phase = mod(t − φ, T)</code>，开启区间{' '}
          <code>[openStart, openEnd)</code>（左闭右开）；
          <code> t = 发射时刻 t* + 球路飞行时间 τ</code>。开门时门不参与碰撞，关门时是镜面线段。
        </div>

        <div className="field-grid">
          <NumberField
            label="未来发射时刻 t*"
            value={launchClock}
            step={0.1}
            min={0}
            max={60}
            unit="s"
            hint="绝对门钟"
            onChange={onSetLaunchClock}
          />
        </div>
        <input
          className="gate-range"
          type="range"
          min={0}
          max={8}
          step={0.05}
          value={Math.min(8, launchClock)}
          onChange={(e) => onSetLaunchClock(Number(e.target.value))}
          aria-label="拖动选择发射时刻"
        />
        <div className="hrow gate-launch-row">
          <button className="btn primary small" onClick={onLaunch}>
            ▶ 以 t*={launchClock.toFixed(2)}s 发射
          </button>
          <span className={`pill gate-result ${statusBadge(current.status).cls}`}>{current.headline}</span>
        </div>
        {!current.ok && <div className="reason">{current.errors.join('；')}</div>}

        <div className="section-title">同一发射角 · 发射时刻扫描（点击行设定 t*）</div>
        <div className="gate-scan">
          <div className="gate-scan-head">
            <span>t* (s)</span>
            <span>实跑结果</span>
          </div>
          {scan.map((row) => {
            const badge = statusBadge(row.status)
            const active = Math.abs(row.launchClock - launchClock) < 1e-9
            return (
              <button
                key={row.launchClock}
                className={`gate-scan-row ${active ? 'active' : ''}`}
                onClick={() => onSetLaunchClock(row.launchClock)}
                title={row.headline}
              >
                <span className="gate-scan-t">{row.launchClock.toFixed(2)}</span>
                <span className={`pill gate-result ${badge.cls}`}>{badge.text}</span>
                <span className="gate-scan-headline">{row.headline}</span>
              </button>
            )
          })}
        </div>

        <div className="section-title">分段日历（{WINDOW_SECONDS}s 窗口，自 t* 起）</div>
        <div className="gate-calendar">
          {gates.map((gate) => {
            const cfg = gate.gate!
            const bands = gateBandSegments(gate, t0, t1)
            const markers = currentQueries.filter((q) => q.gateId === gate.id && q.hitClock !== null)
            return (
              <div className="gate-band-row" key={gate.id}>
                <div className="gate-band-name" title={gateScheduleText(cfg)}>
                  {gate.name ?? '挡门'}
                  <span className="tiny">{gateScheduleText(cfg)}</span>
                </div>
                <div className="gate-track">
                  {bands.map((b, i) => (
                    <div
                      key={i}
                      className={`gate-band ${b.open ? 'open' : 'closed'}`}
                      style={{
                        left: `${((b.start - t0) / WINDOW_SECONDS) * 100}%`,
                        width: `${((b.end - b.start) / WINDOW_SECONDS) * 100}%`,
                      }}
                      title={`${b.open ? '开启（无碰撞）' : '关闭（镜面）'} 门钟 ${b.start.toFixed(2)}–${b.end.toFixed(2)}`}
                    />
                  ))}
                  {markers.map((m, i) => (
                    <div
                      key={`m-${i}`}
                      className={`gate-hit-marker ${DECISION_LABEL[m.decision].cls}`}
                      style={{ left: `${(((m.hitClock ?? t0) - t0) / WINDOW_SECONDS) * 100}%` }}
                      title={`几何相交 @门钟 ${(m.hitClock ?? 0).toFixed(3)}s → ${DECISION_LABEL[m.decision].text}`}
                    />
                  ))}
                  <div className="gate-t0-marker" style={{ left: '0%' }} title="发射时刻 t*" />
                </div>
              </div>
            )
          })}
        </div>
        <div className="gate-legend">
          <span><i className="gate-swatch open" />开启 · 不参与碰撞</span>
          <span><i className="gate-swatch closed" />关闭 · 镜面线段</span>
          <span><i className="gate-swatch marker" />本次球路相交时刻</span>
        </div>
        <div className="tiny gate-cal-note">
          引擎按全部门控切换的<strong>合并分段日历</strong>推进：每个分段内门态恒定，查询同时比较“下次空间接触”与“下次开关”；同刻先应用全部门态变化再裁决接触。本窗口共 {calendar.length} 个合并分段。
        </div>

        <div className="section-title">逐门查询核对（空间相交 vs 最近开关）</div>
        <div className="gate-query-list">
          {currentQueries.map((q) => {
            const d = DECISION_LABEL[q.decision]
            const gateCfg = gates.find((g) => g.id === q.gateId)?.gate
            const phaseText =
              q.hitClock !== null && gateCfg ? gatePhaseAt(gateCfg, q.hitClock).toFixed(3) : '—'
            return (
              <div className="gate-query" key={q.gateId} title={q.note}>
                <div className="gate-query-top">
                  <b>{q.gateName}</b>
                  <span className={`pill gate-result ${d.cls}`}>{d.text}</span>
                </div>
                <div className="tiny">
                  相交 τ={q.hitT === null ? '—' : `${q.hitT.toFixed(3)}s`} · 门钟 t=
                  {q.hitClock === null ? '—' : q.hitClock.toFixed(3)} · 命中相位 {phaseText}
                </div>
                <div className="tiny">
                  最近开关：
                  {q.nextSwitchClock === null
                    ? '无'
                    : `${q.nextSwitchKind === 'open' ? '开' : '关'} @门钟 ${q.nextSwitchClock.toFixed(3)}（τ+${(q.nextSwitchRel ?? 0).toFixed(3)}s）`}
                  {q.switchBeforeHit ? ' · 相交前先经过开关' : ''}
                </div>
              </div>
            )
          })}
        </div>
        <div className="help">
          修改门的 T/φ/开启区间属于编辑关卡：点「发射」才用新周期开新局；「重开本局」按冻结门表与同一发射门钟重放，
          <strong>不会重置全桌门钟</strong>；存档保存绝对物理时间与相位，刷新恢复后周期不按页面时间重启。
        </div>
      </div>
    </section>
  )
}
