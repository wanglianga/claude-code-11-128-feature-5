import type { ContactRecord, EmitterSettings, SegmentEntity, Table, UndeterminedInfo } from '../physics/types'
import type { Vec2 } from '../physics/geometry'
import { isSegmentEntity } from '../physics/types'
import { isGateOpenAt, nextGateSwitch } from '../physics/gates'

export interface Selection {
  type: 'segment' | 'disc' | 'exit' | 'emitter' | 'none'
  id?: string
}

export interface ViewModel {
  table: Table
  emitter: EmitterSettings
  editMode: boolean
  /**
   * Absolute gate-clock used to render periodic gate state. During a shot this
   * is the live `state.time + clockOffset`; in the editor it is the planned
   * launch moment t* draft.
   */
  gateClock: number
  /** Present once a shot exists. Always rendered from the frozen snapshot. */
  shot: {
    pos: Vec2
    vel: Vec2
    status: string
    contacts: ContactRecord[]
    undetermined: UndeterminedInfo | null
    stalePreview: boolean
  } | null
  trace: Vec2[]
  selection: Selection
  hoverId: string | null
  showGrid: boolean
  /** Editing handles are drawn only in edit mode. */
  showHandles: boolean
}

const COLORS = {
  backdrop: '#0a0f1e',
  table: '#0f1626',
  tableEdge: '#2b3a5c',
  grid: 'rgba(110,150,220,0.085)',
  wall: '#54648a',
  wallGlow: 'rgba(84,100,138,0.35)',
  segment: '#f0b355',
  segmentGlow: 'rgba(240,179,85,0.18)',
  gateOpen: '#34d399',
  gateOpenGlow: 'rgba(52,211,153,0.22)',
  gateClosed: '#fb923c',
  gateClosedGlow: 'rgba(251,146,60,0.22)',
  disc: '#ee7c68',
  discGlow: 'rgba(238,124,104,0.18)',
  exit: '#a78bfa',
  exitGlow: 'rgba(167,139,250,0.20)',
  emitter: '#5eead4',
  trace: '#7dd3fc',
  traceOld: 'rgba(125,211,252,0.35)',
  marble: '#f8fafc',
  marbleGlow: 'rgba(248,250,252,0.35)',
  selection: '#f8fafc',
  hover: 'rgba(248,250,252,0.55)',
  contact: '#e2e8f0',
  tangent: '#facc15',
  undetermined: '#fb7185',
}

export interface CanvasLayout {
  width: number
  height: number
  dpr: number
  scale: number
  offsetX: number
  offsetY: number
}

export function computeLayout(cssWidth: number, cssHeight: number, table: Table, dpr: number): CanvasLayout {
  const scale = Math.min(cssWidth / table.width, cssHeight / table.height)
  return {
    width: cssWidth,
    height: cssHeight,
    dpr,
    scale,
    offsetX: (cssWidth - table.width * scale) / 2,
    offsetY: (cssHeight - table.height * scale) / 2,
  }
}

export function deskToScreen(p: Vec2, layout: CanvasLayout): Vec2 {
  return { x: layout.offsetX + p.x * layout.scale, y: layout.offsetY + p.y * layout.scale }
}

export function screenToDesk(x: number, y: number, layout: CanvasLayout): Vec2 {
  return { x: (x - layout.offsetX) / layout.scale, y: (y - layout.offsetY) / layout.scale }
}

export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: CanvasLayout,
  view: ViewModel,
): void {
  const { width, height, dpr, scale, offsetX, offsetY } = layout
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, width * dpr, height * dpr)
  ctx.fillStyle = COLORS.backdrop
  ctx.fillRect(0, 0, width * dpr, height * dpr)
  ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * offsetX, dpr * offsetY)

  const table = view.table

  // Table surface.
  ctx.fillStyle = COLORS.table
  ctx.fillRect(0, 0, table.width, table.height)
  if (view.showGrid) drawGrid(ctx, table)
  drawTableEdge(ctx, table)

  // Trajectory behind the furniture.
  drawTrace(ctx, view)

  // Boundary walls + obstacles + exit.
  drawWalls(ctx, table)
  for (const [index, obstacle] of table.obstacles.entries()) {
    const selected = view.selection.type === obstacle.kind && view.selection.id === obstacle.id
    const hovered = view.hoverId === obstacle.id
    if (isSegmentEntity(obstacle) && obstacle.gate) {
      drawGate(ctx, obstacle, index + 1, view.gateClock, selected, hovered, view.showHandles)
    } else if (isSegmentEntity(obstacle)) {
      drawSegment(ctx, obstacle, selected, hovered, view.showHandles)
    } else {
      drawDisc(ctx, obstacle, selected, hovered, view.showHandles)
    }
  }
  drawExit(ctx, view, table)

  // Emitter.
  drawEmitter(ctx, view.emitter, view.selection.type === 'emitter', view.showHandles, view.editMode)

  // Marble + contact markers.
  if (view.shot) {
    drawContacts(ctx, view.shot.contacts)
    drawMarble(ctx, view.shot.pos, view.shot.vel, view.shot.status)
    if (view.shot.undetermined) drawUndetermined(ctx, view.shot.undetermined, view.shot.pos)
  }

  // Edit-mode launch preview.
  if (view.editMode && view.showHandles) drawLaunchPreview(ctx, view.emitter)
}

function drawGrid(ctx: CanvasRenderingContext2D, table: Table): void {
  const step = 60
  ctx.save()
  ctx.strokeStyle = COLORS.grid
  ctx.lineWidth = 1
  ctx.beginPath()
  for (let x = step; x < table.width; x += step) {
    ctx.moveTo(x, 0)
    ctx.lineTo(x, table.height)
  }
  for (let y = step; y < table.height; y += step) {
    ctx.moveTo(0, y)
    ctx.lineTo(table.width, y)
  }
  ctx.stroke()
  ctx.restore()
}

function drawTableEdge(ctx: CanvasRenderingContext2D, table: Table): void {
  ctx.save()
  ctx.strokeStyle = COLORS.tableEdge
  ctx.lineWidth = 2
  ctx.strokeRect(1, 1, table.width - 2, table.height - 2)
  ctx.restore()
}

function drawWalls(ctx: CanvasRenderingContext2D, table: Table): void {
  ctx.save()
  ctx.strokeStyle = COLORS.wall
  ctx.lineWidth = 6
  ctx.shadowColor = COLORS.wallGlow
  ctx.shadowBlur = 8
  ctx.beginPath()
  ctx.moveTo(3, 3)
  ctx.lineTo(table.width - 3, 3)
  ctx.lineTo(table.width - 3, table.height - 3)
  ctx.lineTo(3, table.height - 3)
  ctx.closePath()
  ctx.stroke()
  ctx.restore()
}

function drawSegment(
  ctx: CanvasRenderingContext2D,
  seg: { id: string; a: Vec2; b: Vec2; name?: string },
  selected: boolean,
  hovered: boolean,
  handles: boolean,
): void {
  ctx.save()
  ctx.strokeStyle = selected ? COLORS.selection : hovered ? '#ffd88a' : COLORS.segment
  ctx.lineWidth = selected ? 7 : 5
  ctx.shadowColor = COLORS.segmentGlow
  ctx.shadowBlur = selected ? 14 : 6
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(seg.a.x, seg.a.y)
  ctx.lineTo(seg.b.x, seg.b.y)
  ctx.stroke()
  ctx.shadowBlur = 0
  if (handles) {
    drawHandle(ctx, seg.a, selected ? COLORS.selection : '#f5d79a')
    drawHandle(ctx, seg.b, selected ? COLORS.selection : '#f5d79a')
  }
  ctx.restore()
}

/**
 * Periodic gate rendering. The visual state is driven by the SAME absolute
 * clock used by the physics: closed gates are solid orange mirror barriers
 * with hatch marks; open gates are faint emerald dashed outlines (no
 * collision). A pill label shows the phase and the countdown to the next
 * switch, so the changing path is visible rather than a decorative blink.
 */
function drawGate(
  ctx: CanvasRenderingContext2D,
  gate: SegmentEntity,
  seq: number,
  clock: number,
  selected: boolean,
  hovered: boolean,
  handles: boolean,
): void {
  const cfg = gate.gate
  if (!cfg) return
  const open = isGateOpenAt(cfg, clock)
  const next = nextGateSwitch([gate], clock)
  const countdown = next ? Math.max(0, next.time - clock) : null
  const stateColor = open ? COLORS.gateOpen : COLORS.gateClosed
  const glow = open ? COLORS.gateOpenGlow : COLORS.gateClosedGlow
  const lineColor = selected ? COLORS.selection : hovered ? '#ffe2b0' : stateColor
  const segLen = Math.hypot(gate.b.x - gate.a.x, gate.b.y - gate.a.y) || 1
  const abxAll = gate.b.x - gate.a.x
  const abyAll = gate.b.y - gate.a.y

  ctx.save()
  ctx.lineCap = 'round'

  if (open) {
    // Open: passable — dashed ghost line plus endpoint posts only.
    ctx.strokeStyle = selected ? COLORS.selection : stateColor
    ctx.globalAlpha = selected ? 0.95 : 0.55
    ctx.lineWidth = selected ? 5 : 3
    ctx.setLineDash([10, 9])
    ctx.shadowColor = glow
    ctx.shadowBlur = 6
    ctx.beginPath()
    ctx.moveTo(gate.a.x, gate.a.y)
    ctx.lineTo(gate.b.x, gate.b.y)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.globalAlpha = 1
  } else {
    // Closed: solid mirror segment with barrier hatch marks.
    ctx.strokeStyle = lineColor
    ctx.lineWidth = selected ? 8 : 6
    ctx.shadowColor = glow
    ctx.shadowBlur = selected ? 16 : 9
    ctx.beginPath()
    ctx.moveTo(gate.a.x, gate.a.y)
    ctx.lineTo(gate.b.x, gate.b.y)
    ctx.stroke()
    ctx.shadowBlur = 0
    // Hatch ticks perpendicular to the segment.
    const nx = -abyAll / segLen
    const ny = abxAll / segLen
    ctx.strokeStyle = 'rgba(10,15,30,0.55)'
    ctx.lineWidth = 2
    const ticks = Math.max(2, Math.floor(segLen / 20))
    for (let i = 1; i < ticks; i += 1) {
      const u = i / ticks
      const cx = gate.a.x + abxAll * u
      const cy = gate.a.y + abyAll * u
      ctx.beginPath()
      ctx.moveTo(cx - nx * 6, cy - ny * 6)
      ctx.lineTo(cx + nx * 6, cy + ny * 6)
      ctx.stroke()
    }
  }

  // Endpoint posts (also the drag handles when editing).
  drawHandle(ctx, gate.a, selected ? COLORS.selection : stateColor, handles ? 7 : 4.5)
  drawHandle(ctx, gate.b, selected ? COLORS.selection : stateColor, handles ? 7 : 4.5)
  if (handles && selected) {
    drawHandle(ctx, gate.a, COLORS.selection)
    drawHandle(ctx, gate.b, COLORS.selection)
  }

  // Compact state pill just above the segment midpoint. The full schedule
  // (T/φ/interval) lives in the sidebar timing card; the canvas only needs
  // the live state and countdown so neighbouring gates never overlap.
  const mx = (gate.a.x + gate.b.x) / 2
  const my = (gate.a.y + gate.b.y) / 2
  const lx = mx
  const ly = my - 18
  const stateText = open ? '开' : '关'
  const countdownText = countdown === null ? '' : ` ${countdown.toFixed(2)}s`
  const label = `G${seq} ${stateText}${countdownText}`
  ctx.font = '600 11px "Noto Sans SC Variable", "Noto Sans SC", ui-sans-serif, system-ui, sans-serif'
  const textW = ctx.measureText(label).width
  const padX = 7
  const pillH = 18
  ctx.fillStyle = 'rgba(7,11,20,0.85)'
  roundRect(ctx, lx - textW / 2 - padX, ly - pillH / 2, textW + padX * 2, pillH, 6)
  ctx.fill()
  ctx.strokeStyle = stateColor
  ctx.globalAlpha = 0.75
  ctx.lineWidth = 1
  roundRect(ctx, lx - textW / 2 - padX, ly - pillH / 2, textW + padX * 2, pillH, 6)
  ctx.stroke()
  ctx.globalAlpha = 1
  ctx.fillStyle = stateColor
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, lx, ly + 0.5)
  // Full name on a second tiny line under the pill when there is room.
  if (gate.name) {
    ctx.font = '500 9.5px "Noto Sans SC Variable", "Noto Sans SC", ui-sans-serif, sans-serif'
    ctx.fillStyle = 'rgba(219,228,245,0.75)'
    ctx.fillText(gate.name, lx, ly + 15)
  }
  ctx.restore()
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

function drawDisc(
  ctx: CanvasRenderingContext2D,
  disc: { id: string; center: Vec2; radius: number },
  selected: boolean,
  hovered: boolean,
  handles: boolean,
): void {
  ctx.save()
  ctx.fillStyle = selected ? 'rgba(248,250,252,0.18)' : hovered ? 'rgba(255,216,138,0.22)' : COLORS.discGlow
  ctx.beginPath()
  ctx.arc(disc.center.x, disc.center.y, disc.radius, 0, Math.PI * 2)
  ctx.fill()
  ctx.lineWidth = selected ? 6 : 4
  ctx.strokeStyle = selected ? COLORS.selection : hovered ? '#ffd88a' : COLORS.disc
  ctx.shadowColor = COLORS.discGlow
  ctx.shadowBlur = selected ? 14 : 6
  ctx.stroke()
  ctx.shadowBlur = 0
  // center cross
  ctx.strokeStyle = 'rgba(255,255,255,0.35)'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(disc.center.x - 5, disc.center.y)
  ctx.lineTo(disc.center.x + 5, disc.center.y)
  ctx.moveTo(disc.center.x, disc.center.y - 5)
  ctx.lineTo(disc.center.x, disc.center.y + 5)
  ctx.stroke()
  if (handles) {
    drawHandle(ctx, disc.center, selected ? COLORS.selection : '#f7a58f')
    if (selected) {
      // Radius handle (drag outward).
      const hx = disc.center.x + disc.radius
      const hy = disc.center.y
      drawHandle(ctx, { x: hx, y: hy }, '#f7a58f', 5)
      ctx.strokeStyle = 'rgba(247,165,143,0.5)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(disc.center.x, disc.center.y)
      ctx.lineTo(hx, hy)
      ctx.stroke()
    }
  }
  ctx.restore()
}

function drawExit(ctx: CanvasRenderingContext2D, view: ViewModel, table: Table): void {
  const { center, radius } = table.exit
  const selected = view.selection.type === 'exit'
  const won = view.shot?.status === 'won'
  ctx.save()
  const grad = ctx.createRadialGradient(center.x, center.y, radius * 0.1, center.x, center.y, radius)
  grad.addColorStop(0, won ? 'rgba(196,181,253,0.55)' : 'rgba(167,139,250,0.28)')
  grad.addColorStop(1, 'rgba(167,139,250,0.04)')
  ctx.fillStyle = grad
  ctx.beginPath()
  ctx.arc(center.x, center.y, radius, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = selected ? COLORS.selection : COLORS.exit
  ctx.lineWidth = selected ? 5 : 3
  ctx.shadowColor = COLORS.exitGlow
  ctx.shadowBlur = 14
  ctx.beginPath()
  ctx.arc(center.x, center.y, radius, 0, Math.PI * 2)
  ctx.stroke()
  ctx.shadowBlur = 0
  // concentric rings
  ctx.strokeStyle = 'rgba(167,139,250,0.45)'
  ctx.lineWidth = 1
  for (const k of [0.72, 0.45]) {
    ctx.beginPath()
    ctx.arc(center.x, center.y, radius * k, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.fillStyle = 'rgba(226,216,255,0.9)'
  ctx.font = '600 12px "Noto Sans SC", ui-sans-serif, system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('EXIT', center.x, center.y)
  if (view.showHandles && selected) drawHandle(ctx, center, COLORS.selection)
  ctx.restore()
}

function drawEmitter(
  ctx: CanvasRenderingContext2D,
  emitter: EmitterSettings,
  selected: boolean,
  handles: boolean,
  editMode: boolean,
): void {
  const rad = (emitter.angleDeg * Math.PI) / 180
  const p = { x: emitter.x, y: emitter.y }
  const dir = { x: Math.cos(rad), y: Math.sin(rad) }
  const tip = { x: p.x + dir.x * 46, y: p.y + dir.y * 46 }
  ctx.save()
  // speed halo: barrel length encodes speed
  const barrel = Math.min(150, 40 + emitter.speed / 12)
  const end = { x: p.x + dir.x * barrel, y: p.y + dir.y * barrel }
  ctx.strokeStyle = selected ? COLORS.selection : 'rgba(94,234,212,0.55)'
  ctx.lineWidth = selected ? 4 : 3
  ctx.setLineDash([6, 6])
  ctx.beginPath()
  ctx.moveTo(p.x, p.y)
  ctx.lineTo(end.x, end.y)
  ctx.stroke()
  ctx.setLineDash([])

  ctx.fillStyle = COLORS.emitter
  ctx.shadowColor = 'rgba(94,234,212,0.5)'
  ctx.shadowBlur = 12
  ctx.beginPath()
  ctx.arc(p.x, p.y, 9, 0, Math.PI * 2)
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(tip.x + dir.x * 8, tip.y + dir.y * 8)
  ctx.lineTo(p.x + dir.x * 8 + -dir.y * 6, p.y + dir.y * 8 + dir.x * 6)
  ctx.lineTo(p.x + dir.x * 8 + dir.y * 6, p.y + dir.y * 8 - dir.x * 6)
  ctx.closePath()
  ctx.fill()
  ctx.shadowBlur = 0
  if (handles) {
    drawHandle(ctx, p, selected ? COLORS.selection : COLORS.emitter)
    if (editMode) {
      drawHandle(ctx, { x: p.x + dir.x * 90, y: p.y + dir.y * 90 }, '#a7f3d0', 5)
      ctx.fillStyle = 'rgba(94,234,212,0.9)'
      ctx.font = '500 11px ui-monospace, Menlo, monospace'
      ctx.textAlign = 'left'
      ctx.fillText(`${emitter.angleDeg.toFixed(0)}° · v=${emitter.speed}`, p.x + 14, p.y - 14)
    }
  }
  ctx.restore()
}

function drawHandle(
  ctx: CanvasRenderingContext2D,
  p: Vec2,
  color: string,
  radius = 7,
): void {
  ctx.save()
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(p.x, p.y, radius, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = 'rgba(10,15,30,0.8)'
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.arc(p.x, p.y, radius, 0, Math.PI * 2)
  ctx.stroke()
  ctx.restore()
}

function drawTrace(ctx: CanvasRenderingContext2D, view: ViewModel): void {
  if (view.trace.length < 2) return
  ctx.save()
  ctx.lineCap = 'round'
  for (let i = 0; i < view.trace.length - 1; i += 1) {
    const a = view.trace[i]
    const b = view.trace[i + 1]
    const t = (i + 1) / (view.trace.length - 1)
    ctx.strokeStyle = COLORS.traceOld
    ctx.globalAlpha = 0.25 + 0.6 * t
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.stroke()
  }
  ctx.globalAlpha = 1
  ctx.restore()
}

function drawContacts(ctx: CanvasRenderingContext2D, contacts: ContactRecord[]): void {
  ctx.save()
  for (const c of contacts) {
    const isExit = c.success
    const isTangent = c.tangent
    const color = isExit ? COLORS.exit : isTangent ? COLORS.tangent : COLORS.contact
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(c.point.x, c.point.y, isExit ? 6 : 4.5, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = 'rgba(10,15,30,0.85)'
    ctx.lineWidth = 1.2
    ctx.stroke()
    // Contact index
    ctx.fillStyle = 'rgba(226,232,240,0.75)'
    ctx.font = '500 10px ui-monospace, Menlo, monospace'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'bottom'
    ctx.fillText(`#${c.index}`, c.point.x + 7, c.point.y - 5)

    if (!isExit && !isTangent) {
      // Outgoing direction arrow.
      const len = 26
      const dir = normalizeVec(c.outgoing)
      ctx.strokeStyle = color
      ctx.globalAlpha = 0.8
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.moveTo(c.point.x, c.point.y)
      ctx.lineTo(c.point.x + dir.x * len, c.point.y + dir.y * len)
      ctx.stroke()
      ctx.globalAlpha = 1
    }
  }
  ctx.restore()
}

function drawMarble(
  ctx: CanvasRenderingContext2D,
  pos: Vec2,
  vel: Vec2,
  status: string,
): void {
  ctx.save()
  const color = status === 'undetermined' ? COLORS.undetermined : COLORS.marble
  ctx.shadowColor = status === 'won' ? 'rgba(167,139,250,0.8)' : COLORS.marbleGlow
  ctx.shadowBlur = 16
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(pos.x, pos.y, 5.5, 0, Math.PI * 2)
  ctx.fill()
  ctx.shadowBlur = 0
  ctx.strokeStyle = 'rgba(125,211,252,0.6)'
  ctx.lineWidth = 1.5
  ctx.beginPath()
  const dir = normalizeVec(vel)
  ctx.moveTo(pos.x + dir.x * 10, pos.y + dir.y * 10)
  ctx.lineTo(pos.x + dir.x * 30, pos.y + dir.y * 30)
  ctx.stroke()
  ctx.restore()
}

function drawUndetermined(
  ctx: CanvasRenderingContext2D,
  info: UndeterminedInfo,
  marble: Vec2,
): void {
  ctx.save()
  for (const candidate of info.candidates) {
    if (!candidate.point) continue
    ctx.strokeStyle = COLORS.undetermined
    ctx.globalAlpha = 0.7
    ctx.setLineDash([4, 4])
    ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.moveTo(marble.x, marble.y)
    ctx.lineTo(candidate.point.x, candidate.point.y)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.globalAlpha = 1
    ctx.strokeStyle = COLORS.undetermined
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.arc(candidate.point.x, candidate.point.y, 11, 0, Math.PI * 2)
    ctx.stroke()
    ctx.fillStyle = 'rgba(251,113,133,0.9)'
    ctx.font = '500 10px ui-monospace, Menlo, monospace'
    ctx.textAlign = 'left'
    ctx.fillText(candidate.entityName, candidate.point.x + 14, candidate.point.y - 6)
    ctx.fillText(`t+${candidate.time.toExponential(2)}`, candidate.point.x + 14, candidate.point.y + 7)
  }
  ctx.restore()
}

function drawLaunchPreview(ctx: CanvasRenderingContext2D, emitter: EmitterSettings): void {
  const rad = (emitter.angleDeg * Math.PI) / 180
  const dir = { x: Math.cos(rad), y: Math.sin(rad) }
  const p = { x: emitter.x, y: emitter.y }
  ctx.save()
  ctx.strokeStyle = 'rgba(94,234,212,0.25)'
  ctx.setLineDash([5, 7])
  ctx.lineWidth = 1.2
  ctx.beginPath()
  ctx.moveTo(p.x, p.y)
  ctx.lineTo(p.x + dir.x * 1200, p.y + dir.y * 1200)
  ctx.stroke()
  ctx.restore()
}

function normalizeVec(v: Vec2): Vec2 {
  const l = Math.hypot(v.x, v.y)
  if (l === 0) return { x: 1, y: 0 }
  return { x: v.x / l, y: v.y / l }
}
