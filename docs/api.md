# 内部 API 说明

本项目仅为浏览器前端，不暴露 HTTP API，因此**不提供 OpenAPI/Swagger 文档**（约束要求：仅当项目类型为“后端”时提供）。作为参考，下列是前端内部的关键接口（TypeScript）：

## 物理引擎（src/physics）

```ts
// 创建一局（冻结桌面副本）
function startShot(opts: { level: Level; emitter?: EmitterSettings; options?: Partial<EngineOptions> }): StartShotResult

// 从冻结桌面重开
function restartShot(session: ShotSession, options?: Partial<EngineOptions>): StartShotResult

// 固定物理步长推进一次
function stepSession(session: ShotSession): { contact: ContactRecord | null; undetermined: UndeterminedInfo | null }

// 引擎层：任意 dt（秒）推进；接触在精确时刻解析
function advanceBy(engine: Engine, dt: number): AdvanceResult

// 精确求交查询（宽相 -> 精确求交），返回最近接触或未定信息
function findNextContact(table: Table, state: SimState, index: BroadPhaseIndex): NextContactResult

// 发射校验（实体内/边界拒绝；出口内/边界直接成功）
function validateLaunch(table: Table, pos: Vec2, vel: Vec2): { ok: boolean; errors: string[]; startsInExit: boolean }

// 存档 / 恢复
function makeSave(session: ShotSession, label: string, createdAt: number): SaveRecord
function restoreSession(save: SaveRecord, phase: PlayPhase): ShotSession

// 宽相对比
function compareBroadPhases(level: Level, options?: Partial<EngineOptions>): ComparisonReport
```

## 周期挡门（src/physics/gates.ts、src/physics/gatePreview.ts）

挡门是带 `gate: GateConfig` 的父任务线段（`kind: 'segment'`）。门钟为绝对物理时间 `t`，
判定 `phase = mod(t - φ, T)`，开启当且仅当 `phase ∈ [openStart, openEnd)`（左闭右开）。
一局球的飞行时间为 `state.time`（自发射起），门钟绝对时刻为 `state.clockOffset + state.time`，
其中 `clockOffset` 就是玩家指定的未来发射时刻 `t*`（`StartShotOptions.launchClock`，别名 `launchTime`）。

```ts
interface GateConfig { period: number; phase: number; openStart: number; openEnd: number }

// 调度纯函数（不读墙钟，确定性）
function gatePhaseAt(gate: GateConfig, tAbs: number): number
function isGateOpenAt(gate: GateConfig, tAbs: number): boolean        // 严格半开边界语义
function isGateOpenAtSegment(gate: GateConfig, tAbs: number, snap?: number): boolean // 引擎分段查询用（吸收浮点漂移）
function validateGateConfig(gate?: GateConfig): string | null
function sanitizeGateConfig(patch: Partial<GateConfig>, prev?: GateConfig): GateConfig

interface GateSwitch { gateId: string; gateName: string; time: number; kind: 'open' | 'close'; phase: number }
function nextGateSwitch(gates: Array<Pick<SegmentEntity,'id'|'name'|'gate'>>, tAfter: number): GateSwitch | null
function switchesAt(table: Table, t: number, tol?: number): GateSwitch[]
function gateSwitchesInRange(table: Table, tLo: number, tHi: number): GateSwitch[]

// 组织一：合并分段日历（引擎事件循环使用）
interface CalendarSegment { start: number; end: number; openIds: string[]; closedIds: string[]; atStart: GateSwitch[] }
function buildMergedCalendar(table: Table, tStart: number, tEnd: number): CalendarSegment[]
function gateBandSegments(gate: SegmentEntity, tStart: number, tEnd: number): GateBand[]

// 组织二：逐门“空间相交 vs 最近开关”比较（侧栏查询表与交叉核对）
interface GateQueryVerdict { gateId: string; decision: 'pass'|'bounce'|'jam'|'endpoint'|'no-crossing';
  hitT: number | null; hitClock: number | null; u: number | null; endpoint: boolean;
  openAtHit: boolean; nextSwitchRel: number | null; nextSwitchKind: 'open'|'close'|null;
  nextSwitchClock: number | null; switchBeforeHit: boolean; note: string }
function planGateQueries(table: Table, state: SimState): GateQueryVerdict[]

// 关门同刻球恰在线段内部 → 夹球未定（不弹向任一侧；端点仍走父任务端点未定）
function findGateJam(table: Table, state: SimState, atSwitches: GateSwitch[]): UndeterminedInfo | null

// 无头试算某一发射时刻的完整球路（侧栏扫描表）
function previewLaunch(level: Level, launchClock: number): LaunchPreview
function compareLaunchTimes(level: Level, times: number[]): LaunchPreview[]
```

引擎 `advanceBy` 内部为事件循环：每个迭代比较“下次空间接触”（`findNextContact` 支持
`{ horizon, solidGateIds }`，只查询当前日历分段内、且该分段内关闭的门）与“下次门控开关”；
开关更早或与接触同刻时，先把时钟精确推进到开关时刻、同刻应用全部门态变化并检测夹球，再重新裁决接触。

## IndexedDB（src/storage）

```ts
loadProject(): Promise<Project | null>
storeProject(project: Project): Promise<void>
loadSaves(): Promise<SaveRecord[]>
putSave(save: SaveRecord): Promise<void>
getSave(id: string): Promise<SaveRecord | null>
deleteSave(id: string): Promise<void>
exportAll(): Promise<{ project: Project | null; saves: SaveRecord[] }>
```

## 数据格式摘要

- `Level`: `{ id, name, version, tag: 'direct'|'bank'|'dense'|'gates', description, table, emitter }`
- `Table`: `{ width, height, exit: { center, radius }, obstacles: (Segment|Disc)[] }`
  - `Segment`: `{ id, kind: 'segment', a: {x,y}, b: {x,y}, name?, gate?: GateConfig }`；带 `gate` 即为周期挡门
  - `GateConfig`: `{ period: T>0, phase: φ, openStart: a, openEnd: b }`，满足 `0 ≤ a < b ≤ T`，开启区间 `[a,b)`
  - `Disc`: `{ id, kind: 'disc', center: {x,y}, radius }`
- `EmitterSettings`: `{ x, y, angleDeg, speed }`
- `SimState`: `{ time, clockOffset, pos, vel, status, contacts[], nextContactIndex, undetermined, stats, skipEntityId, skipAtTime, skipWindow, startedInExit, limitReason }`
  - `time` 为自发射起的飞行时间；`clockOffset` 为发射时刻 t*（绝对门钟）；门钟时刻 = `time + clockOffset`
  - `stats`: `{ exactTests, broadPhaseCandidates, events, gateSwitches }`
- `ContactRecord`: `{ index, time, entityId, entityKind, entityName, point, normal, incoming, outgoing, tangent, success, exactTests, broadPhaseCandidates, clockTime? }`；`clockTime` 为该接触的绝对门钟时刻
- `SaveRecord`: `{ id, createdAt, label, levelId, levelName, levelVersion, table, emitter, state, options, clockOffset?, absoluteTime?, snapshotFrozen }`
  - 存档同时携带 `state.clockOffset`、顶层 `clockOffset` 与 `absoluteTime = state.time + clockOffset`，配合冻结桌面内各门的 `phase` 恢复绝对相位；恢复后周期不按页面时间重启
