import type { Level, Table, EmitterSettings, Obstacle } from '../physics/types'
import { cloneTable, cloneEmitter } from '../physics/types'

/**
 * Seed levels.
 *
 * Coordinates: x right, y down (canvas convention); physics time in seconds;
 * speed in desk-units per second; the marble is a radius-less point; the exit
 * is the absorbing disc. Both required levels use integer geometry and
 * non-degenerate launch angles, so restart/restore reproduces the exact same
 * bounce order.
 */

/** 1) Direct shot: a clear corridor from the left edge to the exit. */
const directTable: Table = {
  width: 960,
  height: 600,
  exit: { center: { x: 820, y: 300 }, radius: 34 },
  obstacles: [
    { id: 'd-shield-top', kind: 'segment', name: '上方挡板', a: { x: 300, y: 140 }, b: { x: 620, y: 140 } },
    { id: 'd-shield-bottom', kind: 'segment', name: '下方挡板', a: { x: 300, y: 460 }, b: { x: 620, y: 460 } },
    { id: 'd-marker', kind: 'disc', name: '装饰圆盘', center: { x: 660, y: 210 }, radius: 26 },
  ],
}

const directEmitter: EmitterSettings = {
  x: 90,
  y: 300,
  angleDeg: 0,
  speed: 600,
}

/**
 * 2) Bank shot. The launch from the left goes down-right at 45°, hits the
 * floor at (570,600), reflects to up-right at 45°, and reaches the exit at
 * (780,390). A vertical shield at x=500 blocks any straight line to the
 * exit, so the player genuinely must bounce.
 */
const bankTable: Table = {
  width: 960,
  height: 600,
  exit: { center: { x: 780, y: 390 }, radius: 30 },
  obstacles: [
    { id: 'b-shield', kind: 'segment', name: '出口护盾', a: { x: 500, y: 0 }, b: { x: 500, y: 300 } },
    { id: 'b-guide', kind: 'disc', name: '装饰圆盘', center: { x: 300, y: 430 }, radius: 22 },
  ],
}

const bankEmitter: EmitterSettings = {
  x: 90,
  y: 120,
  angleDeg: 45,
  speed: 700,
}

/** Distance from point to a path segment, used to keep dense decorations off the route. */
function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const abx = bx - ax
  const aby = by - ay
  const len2 = abx * abx + aby * aby
  let t = len2 === 0 ? 0 : ((px - ax) * abx + (py - ay) * aby) / len2
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (ax + abx * t), py - (ay + aby * t))
}

/** 3) Dense table: the bank route plus many discs that are off the route. */
function denseTable(): Table {
  const base = cloneTable(bankTable)
  const paths: Array<[number, number, number, number]> = [
    [90, 120, 570, 600],
    [570, 600, 780, 390],
    [500, 0, 500, 300],
  ]
  const extra: Obstacle[] = []
  for (let i = 0; i < 7; i += 1) {
    for (let j = 0; j < 5; j += 1) {
      const x = 140 + i * 110
      const y = 80 + j * 100
      const r = 14
      if (Math.hypot(x - 780, y - 390) < r + 40) continue
      if (Math.hypot(x - 90, y - 120) < r + 30) continue
      if (paths.some(([ax, ay, bx, by]) => segDist(x, y, ax, ay, bx, by) < r + 36)) continue
      extra.push({ id: `den-${i}-${j}`, kind: 'disc', name: '密集圆盘', center: { x, y }, radius: r })
    }
  }
  base.obstacles.push(...extra)
  return base
}

export const DIRECT_LEVEL_ID = 'level-direct'
export const BANK_LEVEL_ID = 'level-bank'
export const DENSE_LEVEL_ID = 'level-dense'
export const GATE_LEVEL_ID = 'level-gates'
export const EMPTY_LEVEL_ID = 'level-empty'

/**
 * 4) Periodic gates demo. All four gates are vertical segment barriers on the
 * same horizontal corridor (emitter (80,300), angle 0, speed 200), so the
 * launch angle is fixed and only the absolute launch moment t* changes the
 * verdict at each gate's hit phase.
 *
 *   G1  x=280  travel 1.00s   T=4   φ=0   open [1,3)   (题面样例同构：t*=0→命中门钟1 开；
 *                                                        t*=2→门钟3 关门同刻夹球；t*=2.5→门钟3.5 关)
 *   G2  x=440  travel 1.80s   T=3   φ=1   open [0.5,2.5)（异周期；t*=1.7 时门钟3.5 恰关门夹球）
 *   G3  x=600  travel 2.60s   T=5   φ=0   open [0,3)   （第三种周期；t*=0.4 时门钟3 恰关门夹球）
 *   G4  x=800  travel 3.60s   T=0.5 φ=0   open [0,0.2)  （远处快速闪门，每个周期切换两次）
 *
 * At t*=0 every gate is open at the arrival instant and the marble reaches the
 * exit at (880,300); the same angle at other t* yields pass / mirror bounce /
 * jammed-undetermined outcomes (see the timing card scan table).
 */
const gateTable: Table = {
  width: 960,
  height: 600,
  exit: { center: { x: 880, y: 300 }, radius: 32 },
  obstacles: [
    {
      id: 'gate-canon',
      kind: 'segment',
      name: '①基准门 T4',
      a: { x: 280, y: 205 },
      b: { x: 280, y: 395 },
      gate: { period: 4, phase: 0, openStart: 1, openEnd: 3 },
    },
    {
      id: 'gate-period3',
      kind: 'segment',
      name: '②异周期门 T3',
      a: { x: 440, y: 205 },
      b: { x: 440, y: 395 },
      gate: { period: 3, phase: 1, openStart: 0.5, openEnd: 2.5 },
    },
    {
      id: 'gate-period5',
      kind: 'segment',
      name: '③长周期门 T5',
      a: { x: 600, y: 205 },
      b: { x: 600, y: 395 },
      gate: { period: 5, phase: 0, openStart: 0, openEnd: 3 },
    },
    {
      id: 'gate-fast',
      kind: 'segment',
      name: '④远处快闪门 T0.5',
      a: { x: 800, y: 205 },
      b: { x: 800, y: 395 },
      gate: { period: 0.5, phase: 0, openStart: 0, openEnd: 0.2 },
    },
  ],
}

const gateEmitter: EmitterSettings = {
  x: 80,
  y: 300,
  angleDeg: 0,
  speed: 200,
}

/** Launch moments used by the timing card scan and by tests (same angle). */
export const GATE_DEMO_LAUNCH_TIMES: number[] = [0, 0.4, 1, 1.7, 2, 2.5, 3, 4, 5]

export function createGateLevel(): Level {
  return {
    id: GATE_LEVEL_ID,
    name: '时序挡门',
    version: 1,
    tag: 'gates',
    description:
      '四扇周期挡门共享一条水平走廊、同一发射角：① T=4 φ=0 开启[1,3)（与题面 x=5 样例同构）；② T=3 φ=1 开启[0.5,2.5)；③ T=5 开启[0,3)；④ 远处 T=0.5 快速闪门。在右侧「门控时序」卡片指定发射门钟 t* 并查看时刻扫描：t*=0 全部门开、直达出口；t*=2 / 1.7 / 0.4 分别在三扇门的关门同刻夹球未定；t*=2.5 被①号关闭镜面反射。门开时真的不参与碰撞，不是静态墙闪灯。',
    table: cloneTable(gateTable),
    emitter: cloneEmitter(gateEmitter),
  }
}

export function createSeedLevels(): Level[] {
  return [
    {
      id: DIRECT_LEVEL_ID,
      name: '直接到达',
      version: 1,
      tag: 'direct',
      description:
        '一条从左侧发射点直达出口的走廊。直接试射、观察接触日志即可完成；用于验证匀速直线运动与出口吸收。',
      table: cloneTable(directTable),
      emitter: cloneEmitter(directEmitter),
    },
    {
      id: BANK_LEVEL_ID,
      name: '反弹到达',
      version: 1,
      tag: 'bank',
      description:
        '出口被竖直护盾遮住，直线无法到达。默认以 45° 向右下发射，弹珠先撞上桌面底部 (570,600)，镜面反射后沿右上 45° 方向进入出口。',
      table: cloneTable(bankTable),
      emitter: cloneEmitter(bankEmitter),
    },
    {
      id: DENSE_LEVEL_ID,
      name: '密集圆盘',
      version: 1,
      tag: 'dense',
      description:
        '在反弹关卡上叠加大批不挡路的圆盘。同一发球分别用“逐个扫描”和“空间哈希”运行，对比精确求交次数。',
      table: denseTable(),
      emitter: cloneEmitter(bankEmitter),
    },
    createGateLevel(),
  ]
}

/** Starter template for "add level": a small bank-style layout without the seed's name. */
export function uniqueLevelTemplate(_levels: Level[]): Level {
  const base = cloneTable(bankTable)
  return {
    id: 'level-template',
    name: '新关卡',
    version: 1,
    tag: 'bank',
    description: '从反弹模板开始：编辑机关后重新试射。',
    table: base,
    emitter: cloneEmitter(bankEmitter),
  }
}

/** A blank level for free editing. */
export function createEmptyLevel(): Level {
  return {
    id: EMPTY_LEVEL_ID,
    name: '空白关卡',
    version: 1,
    tag: 'direct',
    description: '空白桌面：拖动弧线或圆盘布置机关，再设置发射点试射。',
    table: {
      width: 960,
      height: 600,
      exit: { center: { x: 780, y: 300 }, radius: 34 },
      obstacles: [],
    },
    emitter: { x: 100, y: 300, angleDeg: 0, speed: 600 },
  }
}

export interface LevelSolution {
  levelId: string
  position: { x: number; y: number }
  angleDeg: number
  speed: number
  expectedBounces: number
  expectedExit: boolean
  /** Absolute gate-clock launch moment t* (only meaningful for gate levels). */
  launchClock?: number
}

/** Reference launches verified in unit tests. */
export const REFERENCE_SOLUTIONS: LevelSolution[] = [
  {
    levelId: DIRECT_LEVEL_ID,
    position: { x: 90, y: 300 },
    angleDeg: 0,
    speed: 600,
    expectedBounces: 0,
    expectedExit: true,
  },
  {
    levelId: BANK_LEVEL_ID,
    position: { x: 90, y: 120 },
    angleDeg: 45,
    speed: 700,
    expectedBounces: 1,
    expectedExit: true,
  },
  {
    // t*=0: every periodic gate is open at its arrival phase.
    levelId: GATE_LEVEL_ID,
    position: { x: 80, y: 300 },
    angleDeg: 0,
    speed: 200,
    expectedBounces: 0,
    expectedExit: true,
    launchClock: 0,
  },
]
