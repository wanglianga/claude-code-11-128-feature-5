import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ContactRecord, EmitterSettings, Level, UndeterminedInfo } from '../physics/types'
import { isSegmentEntity } from '../physics/types'
import type { Vec2 } from '../physics/geometry'
import type { Selection, ViewModel } from '../render/draw'
import { computeLayout, drawScene, screenToDesk } from '../render/draw'
import type { EditMode } from '../state/useLab'
import { hitTest, segmentDistance } from '../state/edits'
import { useAnimationTick } from '../runtime/useAnimationTick'

export interface ShotView {
  pos: Vec2
  vel: Vec2
  status: string
  contacts: ContactRecord[]
  undetermined: UndeterminedInfo | null
  /** Flight-elapsed physics time. */
  time: number
  /** Absolute gate-clock offset (launch moment t*). */
  clockOffset: number
}

interface TableCanvasProps {
  level: Level
  shot: ShotView | null
  trace: Vec2[]
  selection: Selection
  editMode: EditMode
  showGrid: boolean
  /** Gate clock used for editor-time gate rendering (the planned launch t*). */
  gateClockDraft: number
  frozenMismatch: string | null
  onSelection: (selection: Selection) => void
  onSetEditMode: (mode: EditMode) => void
  onSetEmitter: (patch: Partial<EmitterSettings>) => void
  onTranslateObstacle: (id: string, dx: number, dy: number) => void
  onUpdateObstacle: (id: string, patch: Record<string, unknown>) => void
  onMoveExit: (center: Vec2, radius?: number) => void
  onCreateSegment: (a: Vec2, b: Vec2) => void
  onCreateGate: (a: Vec2, b: Vec2) => void
  onCreateDisc: (center: Vec2, radius: number) => void
  onAdvanceFrames: (deltaMs: number) => void
  running: boolean
}

type DragState =
  | { kind: 'obstacle-move'; id: string; lastDesk: Vec2 }
  | { kind: 'endpoint'; id: string; which: 'a' | 'b' }
  | { kind: 'disc-radius'; id: string }
  | { kind: 'emitter-move' }
  | { kind: 'emitter-angle' }
  | { kind: 'exit-move' }
  | { kind: 'exit-radius' }
  | { kind: 'new-segment'; start: Vec2; current: Vec2 }
  | { kind: 'new-disc'; start: Vec2; current: Vec2 }
  | null

export function TableCanvas(props: TableCanvasProps) {
  const {
    level,
    shot,
    trace,
    selection,
    editMode,
    showGrid,
    gateClockDraft,
    frozenMismatch,
    onSelection,
    onSetEditMode,
    onSetEmitter,
    onTranslateObstacle,
    onUpdateObstacle,
    onMoveExit,
    onCreateSegment,
    onCreateGate,
    onCreateDisc,
    onAdvanceFrames,
    running,
  } = props
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const [size, setSize] = useState({ width: 800, height: 500 })
  const [drag, setDrag] = useState<DragState>(null)
  const dragRef = useRef<DragState>(null)
  dragRef.current = drag
  const [cursor, setCursor] = useState<Vec2 | null>(null)
  const [hoverId, setHoverId] = useState<string | null>(null)

  useAnimationTick(onAdvanceFrames, running)

  useLayoutEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const rect = entry.contentRect
        setSize({
          width: Math.max(320, rect.width),
          height: Math.max(260, rect.height),
        })
      }
    })
    observer.observe(wrap)
    const rect = wrap.getBoundingClientRect()
    setSize({ width: Math.max(320, rect.width), height: Math.max(260, rect.height) })
    return () => observer.disconnect()
  }, [])

  const layout = computeLayout(size.width, size.height, level.table, Math.min(window.devicePixelRatio || 1, 2))

  const hasGates = level.table.obstacles.some((o) => isSegmentEntity(o) && Boolean(o.gate))
  const gateClockNow = shot ? shot.time + shot.clockOffset : gateClockDraft

  // Rendering is display-only: no physics happens here.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = layout.dpr
    if (canvas.width !== Math.round(size.width * dpr)) canvas.width = Math.round(size.width * dpr)
    if (canvas.height !== Math.round(size.height * dpr)) canvas.height = Math.round(size.height * dpr)
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const view: ViewModel = {
      table: level.table,
      emitter: level.emitter,
      editMode: editMode !== 'select' && editMode !== 'move',
      gateClock: shot ? shot.time + shot.clockOffset : gateClockDraft,
      shot: shot
        ? {
            pos: shot.pos,
            vel: shot.vel,
            status: shot.status,
            contacts: shot.contacts,
            undetermined: shot.undetermined,
            stalePreview: Boolean(frozenMismatch),
          }
        : null,
      trace,
      selection,
      hoverId,
      showGrid,
      showHandles: editMode !== 'select' || selection.type !== 'none',
    }
    drawScene(ctx, layout, view)
    if (drag && (drag.kind === 'new-segment' || drag.kind === 'new-disc')) {
      drawDraft(ctx, layout, drag)
    }
  }, [level, shot, trace, selection, showGrid, hoverId, drag, editMode, layout, size.width, size.height, frozenMismatch, cursor, gateClockDraft])

  const pointerDesk = (e: React.PointerEvent<HTMLCanvasElement>): Vec2 => {
    const rect = e.currentTarget.getBoundingClientRect()
    return screenToDesk(e.clientX - rect.left, e.clientY - rect.top, layout)
  }

  const handleR = 11 / layout.scale

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    const desk = pointerDesk(e)

    if (editMode === 'add-segment' || editMode === 'add-gate') {
      setDrag({ kind: 'new-segment', start: desk, current: desk })
      return
    }
    if (editMode === 'add-disc') {
      setDrag({ kind: 'new-disc', start: desk, current: desk })
      return
    }
    if (editMode === 'place-emitter') {
      onSetEmitter({ x: clampDesk(desk.x, level.table.width), y: clampDesk(desk.y, level.table.height) })
      onSetEditMode('select')
      return
    }
    if (editMode === 'place-exit') {
      onMoveExit({ x: clampDesk(desk.x, level.table.width), y: clampDesk(desk.y, level.table.height) })
      onSetEditMode('select')
      return
    }

    const hit = hitTest(level, desk, handleR, selection)
    switch (hit.type) {
      case 'endpoint-a':
        onSelection({ type: 'segment', id: hit.id })
        setDrag({ kind: 'endpoint', id: hit.id!, which: 'a' })
        return
      case 'endpoint-b':
        onSelection({ type: 'segment', id: hit.id })
        setDrag({ kind: 'endpoint', id: hit.id!, which: 'b' })
        return
      case 'disc-radius':
        onSelection({ type: 'disc', id: hit.id })
        setDrag({ kind: 'disc-radius', id: hit.id! })
        return
      case 'segment-body': {
        const obstacle = level.table.obstacles.find((o) => o.id === hit.id)
        if (obstacle && isSegmentEntity(obstacle)) {
          onSelection({ type: 'segment', id: obstacle.id })
        }
        setDrag({ kind: 'obstacle-move', id: hit.id!, lastDesk: desk })
        return
      }
      case 'disc-center': {
        onSelection({ type: 'disc', id: hit.id })
        setDrag({ kind: 'obstacle-move', id: hit.id!, lastDesk: desk })
        return
      }
      case 'emitter':
        onSelection({ type: 'emitter' })
        setDrag({ kind: 'emitter-move' })
        return
      case 'emitter-angle':
        onSelection({ type: 'emitter' })
        setDrag({ kind: 'emitter-angle' })
        return
      case 'exit':
        onSelection({ type: 'exit' })
        if (e.altKey) {
          setDrag({ kind: 'exit-radius' })
        } else {
          setDrag({ kind: 'exit-move' })
        }
        return
      default:
        onSelection({ type: 'none' })
        setDrag(null)
    }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const desk = pointerDesk(e)
    setCursor(desk)
    const current = dragRef.current
    if (!current) {
      // Hover feedback for obstacles.
      const hit = hitTest(level, desk, handleR, selection)
      const id = hit.type === 'segment-body' || hit.type === 'disc-center' || hit.type === 'endpoint-a' || hit.type === 'endpoint-b' || hit.type === 'disc-radius' ? hit.id ?? null : null
      setHoverId(id)
      return
    }
    switch (current.kind) {
      case 'obstacle-move': {
        const dx = desk.x - current.lastDesk.x
        const dy = desk.y - current.lastDesk.y
        if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) {
          onTranslateObstacle(current.id, dx, dy)
          setDrag({ ...current, lastDesk: desk })
        }
        return
      }
      case 'endpoint': {
        const p = {
          x: clampDesk(desk.x, level.table.width),
          y: clampDesk(desk.y, level.table.height),
        }
        onUpdateObstacle(current.id, current.which === 'a' ? { a: p } : { b: p })
        return
      }
      case 'disc-radius': {
        const obstacle = level.table.obstacles.find((o) => o.id === current.id)
        if (obstacle && !isSegmentEntity(obstacle)) {
          const r = Math.hypot(desk.x - obstacle.center.x, desk.y - obstacle.center.y)
          onUpdateObstacle(current.id, { radius: Math.max(2, round1(r)) })
        }
        return
      }
      case 'emitter-move': {
        onSetEmitter({
          x: clampDesk(desk.x, level.table.width),
          y: clampDesk(desk.y, level.table.height),
        })
        return
      }
      case 'emitter-angle': {
        const dx = desk.x - level.emitter.x
        const dy = desk.y - level.emitter.y
        const angle = (Math.atan2(dy, dx) * 180) / Math.PI
        onSetEmitter({ angleDeg: round1(angle < 0 ? angle + 360 : angle) })
        return
      }
      case 'exit-move': {
        onMoveExit({ x: clampDesk(desk.x, level.table.width), y: clampDesk(desk.y, level.table.height) })
        return
      }
      case 'exit-radius': {
        const d = Math.hypot(desk.x - level.table.exit.center.x, desk.y - level.table.exit.center.y)
        onMoveExit(level.table.exit.center, Math.max(2, round1(d)))
        return
      }
      case 'new-segment':
      case 'new-disc':
        setDrag({ ...current, current: desk })
        return
    }
  }

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const current = dragRef.current
    if (current) {
      if (current.kind === 'new-segment') {
        if (Math.hypot(current.current.x - current.start.x, current.current.y - current.start.y) > 6) {
          if (editMode === 'add-gate') {
            onCreateGate(
              { x: current.start.x, y: current.start.y },
              { x: current.current.x, y: current.current.y },
            )
          } else {
            onCreateSegment(
              { x: current.start.x, y: current.start.y },
              { x: current.current.x, y: current.current.y },
            )
          }
        }
      } else if (current.kind === 'new-disc') {
        const r = Math.hypot(current.current.x - current.start.x, current.current.y - current.start.y)
        onCreateDisc({ x: current.start.x, y: current.start.y }, Math.max(3, r))
      } else if (current.kind === 'obstacle-move') {
        // Distinguish a click from a drag: keep selection stable either way.
        void e
      }
    }
    setDrag(null)
  }

  const onPointerLeave = () => {
    setHoverId(null)
    setCursor(null)
  }

  const onDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (editMode !== 'select') return
    const rect = e.currentTarget.getBoundingClientRect()
    const desk = screenToDesk(e.clientX - rect.left, e.clientY - rect.top, layout)
    const hit = hitTest(level, desk, handleR, selection)
    if (hit.type === 'segment-body' && hit.id) {
      onSelection({ type: 'segment', id: hit.id })
    }
  }

  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (selection.type === 'segment' && selection.id) {
      const obstacle = level.table.obstacles.find((o) => o.id === selection.id)
      if (obstacle && isSegmentEntity(obstacle)) {
        const anchor = obstacle.b
        const delta = e.deltaY < 0 ? 1.06 : 1 / 1.06
        const newA = {
          x: anchor.x + (obstacle.a.x - anchor.x) * delta,
          y: anchor.y + (obstacle.a.y - anchor.y) * delta,
        }
        onUpdateObstacle(selection.id, { a: newA })
      }
    } else if (selection.type === 'disc' && selection.id) {
      const obstacle = level.table.obstacles.find((o) => o.id === selection.id)
      if (obstacle && !isSegmentEntity(obstacle)) {
        const delta = e.deltaY < 0 ? 1.06 : 1 / 1.06
        onUpdateObstacle(selection.id, { radius: Math.max(2, round1(obstacle.radius * delta)) })
      }
    } else if (selection.type === 'exit') {
      const delta = e.deltaY < 0 ? 1.06 : 1 / 1.06
      onMoveExit(level.table.exit.center, Math.max(4, round1(level.table.exit.radius * delta)))
    } else if (selection.type === 'emitter') {
      const delta = e.deltaY < 0 ? 1.06 : 1 / 1.06
      onSetEmitter({ speed: Math.round(level.emitter.speed * delta) })
    }
  }

  const cursorStyle =
    editMode === 'add-segment' || editMode === 'add-gate' || editMode === 'add-disc' || editMode === 'place-emitter' || editMode === 'place-exit'
      ? 'crosshair'
      : drag
        ? 'grabbing'
        : hoverId
          ? 'grab'
          : 'default'

  return (
    <div className="stage-card" ref={wrapRef}>
      <canvas
        ref={canvasRef}
        style={{ width: size.width, height: size.height, cursor: cursorStyle }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={onPointerLeave}
        onDoubleClick={onDoubleClick}
        onWheel={onWheel}
      />
      <div className="stage-badge">
        <span>{level.table.width}×{level.table.height}</span>
        <span>·</span>
        <span>1 unit = 1 px</span>
        {hasGates && (
          <>
            <span>·</span>
            <span className="gate-clock-badge" title="门控绝对物理钟：发射时刻 t* + 球路飞行时间">
              门钟 t={gateClockNow.toFixed(2)}s{shot ? '' : `（规划 t*=${gateClockDraft.toFixed(2)}）`}
            </span>
          </>
        )}
        <span>·</span>
        <b>{editModeLabel(editMode)}</b>
        {cursor && (
          <>
            <span>·</span>
            <span>x {cursor.x.toFixed(0)} / y {cursor.y.toFixed(0)}</span>
          </>
        )}
      </div>
      {frozenMismatch && (
        <div className="stage-overlay">
          <div className="banner warn">
            <span className="dot" />
            <span>{frozenMismatch}</span>
          </div>
        </div>
      )}
    </div>
  )
}

function drawDraft(
  ctx: CanvasRenderingContext2D,
  layout: ReturnType<typeof computeLayout>,
  drag: { kind: 'new-segment' | 'new-disc'; start: Vec2; current: Vec2 },
): void {
  const { scale, offsetX, offsetY, dpr } = layout
  ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * offsetX, dpr * offsetY)
  ctx.save()
  ctx.strokeStyle = 'rgba(94,234,212,0.85)'
  ctx.fillStyle = 'rgba(94,234,212,0.12)'
  ctx.lineWidth = 2
  if (drag.kind === 'new-segment') {
    ctx.beginPath()
    ctx.moveTo(drag.start.x, drag.start.y)
    ctx.lineTo(drag.current.x, drag.current.y)
    ctx.stroke()
  } else {
    const r = Math.hypot(drag.current.x - drag.start.x, drag.current.y - drag.start.y)
    ctx.beginPath()
    ctx.arc(drag.start.x, drag.start.y, Math.max(3, r), 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  }
  ctx.restore()
  void segmentDistance
}

function clampDesk(v: number, max: number): number {
  return Math.max(0, Math.min(max, v))
}

function round1(n: number): number {
  return Math.round(n * 10) / 10
}

function editModeLabel(mode: EditMode): string {
  switch (mode) {
    case 'select':
      return '选择 / 拖动'
    case 'move':
      return '拖动'
    case 'add-segment':
      return '拖出新线段'
    case 'add-gate':
      return '拖出周期挡门'
    case 'add-disc':
      return '拖出新圆盘'
    case 'place-emitter':
      return '放置发射点'
    case 'place-exit':
      return '放置出口'
  }
}

export { hitTest as debugHitTest }
