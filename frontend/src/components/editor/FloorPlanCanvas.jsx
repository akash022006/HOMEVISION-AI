import { Eye, Hand, Maximize2, ZoomIn, ZoomOut } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  GRID_SIZE_PX,
  ROOM_COLORS,
  createId,
  distanceBetween,
  findNearestWall,
  formatRealArea,
  formatRealLength,
  getOpeningGeometry,
  realToPixels,
  snapPoint,
} from '../../services/floorPlanGeometry'

const MIN_ZOOM = 0.35
const MAX_ZOOM = 3.5

export default function FloorPlanCanvas({
  documentState,
  activeTool,
  showGrid,
  snapEnabled,
  imageUrl,
  selection,
  onSelect,
  onCommitDocument,
  onCalibrationPairPicked,
  calibrationDraft,
}) {
  const containerRef = useRef(null)
  const svgRef = useRef(null)

  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [panMode, setPanMode] = useState(false)
  const [spacePressed, setSpacePressed] = useState(false)
  const [imageOpacity, setImageOpacity] = useState(0.65)

  // Transient interaction states
  const [drawDraft, setDrawDraft] = useState(null)
  const [measureLine, setMeasureLine] = useState(null)
  const [hoverSnapWallId, setHoverSnapWallId] = useState(null)
  const [dragAction, setDragAction] = useState(null)
  const [draftDoc, setDraftDoc] = useState(null)

  const activeDoc = draftDoc ?? documentState
  const { walls, rooms, openings, calibration, defaultWallThickness } = activeDoc
  const { pixelsPerUnit, unit } = calibration

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.code === 'Space' && !['INPUT', 'SELECT', 'TEXTAREA'].includes(event.target?.tagName)) {
        event.preventDefault()
        setSpacePressed(true)
      }
    }
    const handleKeyUp = (event) => {
      if (event.code === 'Space') {
        setSpacePressed(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('keyup', handleKeyUp)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('keyup', handleKeyUp)
    }
  }, [])

  const fitToScreen = useCallback(() => {
    const container = containerRef.current
    if (!container) {
      setZoom(1)
      setPan({ x: 0, y: 0 })
      return
    }
    const rect = container.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) {
      setZoom(1)
      setPan({ x: 0, y: 0 })
      return
    }
    const scaleX = (rect.width - 32) / CANVAS_WIDTH
    const scaleY = (rect.height - 32) / CANVAS_HEIGHT
    const nextZoom = Math.max(MIN_ZOOM, Math.min(1.5, Math.min(scaleX, scaleY)))
    const nextPanX = (rect.width - CANVAS_WIDTH * nextZoom) / 2
    const nextPanY = (rect.height - CANVAS_HEIGHT * nextZoom) / 2
    setZoom(nextZoom)
    setPan({ x: nextPanX, y: nextPanY })
  }, [])

  useEffect(() => {
    fitToScreen()
  }, [fitToScreen])

  const getCanvasPoint = useCallback(
    (clientX, clientY, applySnap = snapEnabled) => {
      const container = containerRef.current
      const rect = container
        ? container.getBoundingClientRect()
        : { left: 0, top: 0, width: CANVAS_WIDTH, height: CANVAS_HEIGHT }
      const rawX = (clientX - rect.left - pan.x) / zoom
      const rawY = (clientY - rect.top - pan.y) / zoom
      const clamped = {
        x: Math.max(0, Math.min(CANVAS_WIDTH, rawX)),
        y: Math.max(0, Math.min(CANVAS_HEIGHT, rawY)),
      }
      return snapPoint(clamped, GRID_SIZE_PX, applySnap)
    },
    [pan.x, pan.y, snapEnabled, zoom],
  )

  const handleZoomStep = (delta) => {
    setZoom((prev) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number((prev + delta).toFixed(2)))))
  }

  const handleWheel = (event) => {
    event.preventDefault()
    const delta = event.deltaY < 0 ? 0.1 : -0.1
    handleZoomStep(delta)
  }

  const startPanning = (event) => {
    setDragAction({
      kind: 'pan',
      startClientX: event.clientX,
      startClientY: event.clientY,
      startPanX: pan.x,
      startPanY: pan.y,
    })
  }

  const handleCanvasPointerDown = (event) => {
    if (event.button === 1 || panMode || spacePressed) {
      event.preventDefault()
      startPanning(event)
      return
    }

    if (event.button !== 0) {
      return
    }

    const pt = getCanvasPoint(event.clientX, event.clientY)

    if (activeTool === 'calibrate') {
      const rawPt = getCanvasPoint(event.clientX, event.clientY, false)
      onCalibrationPairPicked(rawPt)
      return
    }

    if (activeTool === 'wall') {
      setDrawDraft({ kind: 'wall', x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y })
      return
    }

    if (activeTool === 'room') {
      setDrawDraft({ kind: 'room', startX: pt.x, startY: pt.y, endX: pt.x, endY: pt.y })
      return
    }

    if (activeTool === 'measure') {
      const rawPt = getCanvasPoint(event.clientX, event.clientY, false)
      setMeasureLine({ x1: rawPt.x, y1: rawPt.y, x2: rawPt.x, y2: rawPt.y, active: true })
      return
    }

    if (activeTool === 'door' || activeTool === 'window') {
      const rawPt = getCanvasPoint(event.clientX, event.clientY, false)
      const nearest = findNearestWall(walls, rawPt, 32)
      const defaultWidthPx = Math.max(
        24,
        realToPixels(unit === 'Metres' ? 0.9 : unit === 'Inches' ? 36 : 3, pixelsPerUnit),
      )
      const newOpening = nearest
        ? {
            id: createId(activeTool),
            type: activeTool,
            wallId: nearest.wall.id,
            t: Math.max(0.08, Math.min(0.92, nearest.t)),
            widthPx: defaultWidthPx,
            x: nearest.proj.x,
            y: nearest.proj.y,
            angle:
              (Math.atan2(nearest.wall.y2 - nearest.wall.y1, nearest.wall.x2 - nearest.wall.x1) *
                180) /
              Math.PI,
          }
        : {
            id: createId(activeTool),
            type: activeTool,
            wallId: null,
            t: 0.5,
            widthPx: defaultWidthPx,
            x: pt.x,
            y: pt.y,
            angle: 0,
          }

      const nextDoc = {
        ...documentState,
        openings: [...openings, newOpening],
      }
      onCommitDocument(nextDoc)
      onSelect({ kind: 'opening', id: newOpening.id })
      return
    }

    if (activeTool === 'select') {
      onSelect(null)
    }
  }

  const handleCanvasPointerMove = (event) => {
    if (dragAction?.kind === 'pan') {
      const dx = event.clientX - dragAction.startClientX
      const dy = event.clientY - dragAction.startClientY
      setPan({ x: dragAction.startPanX + dx, y: dragAction.startPanY + dy })
      return
    }

    const pt = getCanvasPoint(event.clientX, event.clientY)

    if ((activeTool === 'door' || activeTool === 'window') && !dragAction) {
      const rawPt = getCanvasPoint(event.clientX, event.clientY, false)
      const nearest = findNearestWall(walls, rawPt, 32)
      setHoverSnapWallId(nearest ? nearest.wall.id : null)
    } else if (hoverSnapWallId) {
      setHoverSnapWallId(null)
    }

    if (drawDraft?.kind === 'wall') {
      let x2 = pt.x
      let y2 = pt.y
      if (event.shiftKey) {
        if (Math.abs(x2 - drawDraft.x1) >= Math.abs(y2 - drawDraft.y1)) {
          y2 = drawDraft.y1
        } else {
          x2 = drawDraft.x1
        }
      }
      setDrawDraft({ ...drawDraft, x2, y2 })
      return
    }

    if (drawDraft?.kind === 'room') {
      setDrawDraft({ ...drawDraft, endX: pt.x, endY: pt.y })
      return
    }

    if (measureLine?.active) {
      const rawPt = getCanvasPoint(event.clientX, event.clientY, false)
      setMeasureLine({ ...measureLine, x2: rawPt.x, y2: rawPt.y })
      return
    }

    if (dragAction?.kind === 'wall-endpoint') {
      const base = draftDoc ?? documentState
      const updatedWalls = base.walls.map((w) => {
        if (w.id !== dragAction.wallId) return w
        return dragAction.endpoint === 'start'
          ? { ...w, x1: pt.x, y1: pt.y }
          : { ...w, x2: pt.x, y2: pt.y }
      })
      setDraftDoc({ ...base, walls: updatedWalls })
      return
    }

    if (dragAction?.kind === 'room-move') {
      const base = draftDoc ?? documentState
      const dx = pt.x - dragAction.originX
      const dy = pt.y - dragAction.originY
      const updatedRooms = base.rooms.map((r) =>
        r.id === dragAction.roomId
          ? {
              ...r,
              x: Math.max(0, Math.min(CANVAS_WIDTH - r.width, dragAction.initialX + dx)),
              y: Math.max(0, Math.min(CANVAS_HEIGHT - r.height, dragAction.initialY + dy)),
            }
          : r,
      )
      setDraftDoc({ ...base, rooms: updatedRooms })
      return
    }

    if (dragAction?.kind === 'room-resize') {
      const base = draftDoc ?? documentState
      const updatedRooms = base.rooms.map((r) => {
        if (r.id !== dragAction.roomId) return r
        return {
          ...r,
          width: Math.max(GRID_SIZE_PX, pt.x - r.x),
          height: Math.max(GRID_SIZE_PX, pt.y - r.y),
        }
      })
      setDraftDoc({ ...base, rooms: updatedRooms })
      return
    }

    if (dragAction?.kind === 'opening-move') {
      const base = draftDoc ?? documentState
      const rawPt = getCanvasPoint(event.clientX, event.clientY, false)
      const nearest = findNearestWall(base.walls, rawPt, 36)
      const updatedOpenings = base.openings.map((op) => {
        if (op.id !== dragAction.openingId) return op
        if (nearest) {
          return {
            ...op,
            wallId: nearest.wall.id,
            t: Math.max(0.06, Math.min(0.94, nearest.t)),
            x: nearest.proj.x,
            y: nearest.proj.y,
            angle:
              (Math.atan2(nearest.wall.y2 - nearest.wall.y1, nearest.wall.x2 - nearest.wall.x1) *
                180) /
              Math.PI,
          }
        }
        return { ...op, wallId: null, x: pt.x, y: pt.y }
      })
      setDraftDoc({ ...base, openings: updatedOpenings })
    }
  }

  const handleCanvasPointerUp = () => {
    if (dragAction) {
      if (draftDoc) {
        onCommitDocument(draftDoc)
        setDraftDoc(null)
      }
      setDragAction(null)
      return
    }

    if (drawDraft?.kind === 'wall') {
      const len = distanceBetween(
        { x: drawDraft.x1, y: drawDraft.y1 },
        { x: drawDraft.x2, y: drawDraft.y2 },
      )
      if (len >= 8) {
        const newWall = {
          id: createId('wall'),
          x1: drawDraft.x1,
          y1: drawDraft.y1,
          x2: drawDraft.x2,
          y2: drawDraft.y2,
          thickness: defaultWallThickness,
        }
        onCommitDocument({
          ...documentState,
          walls: [...walls, newWall],
        })
        onSelect({ kind: 'wall', id: newWall.id })
      }
      setDrawDraft(null)
      return
    }

    if (drawDraft?.kind === 'room') {
      const x = Math.min(drawDraft.startX, drawDraft.endX)
      const y = Math.min(drawDraft.startY, drawDraft.endY)
      const width = Math.abs(drawDraft.endX - drawDraft.startX)
      const height = Math.abs(drawDraft.endY - drawDraft.startY)
      if (width >= 20 && height >= 20) {
        const newRoom = {
          id: createId('room'),
          name: `Room ${rooms.length + 1}`,
          type: 'Living Room',
          x,
          y,
          width,
          height,
        }
        onCommitDocument({
          ...documentState,
          rooms: [...rooms, newRoom],
        })
        onSelect({ kind: 'room', id: newRoom.id })
      }
      setDrawDraft(null)
      return
    }

    if (measureLine?.active) {
      setMeasureLine((prev) => (prev ? { ...prev, active: false } : null))
    }
  }

  const handleDeleteElement = (kind, id) => {
    if (kind === 'wall') {
      const nextWalls = walls.filter((w) => w.id !== id)
      const nextOpenings = openings.filter((op) => op.wallId !== id)
      onCommitDocument({ ...documentState, walls: nextWalls, openings: nextOpenings })
    } else if (kind === 'room') {
      onCommitDocument({ ...documentState, rooms: rooms.filter((r) => r.id !== id) })
    } else if (kind === 'opening') {
      onCommitDocument({ ...documentState, openings: openings.filter((op) => op.id !== id) })
    }
    if (selection?.id === id) {
      onSelect(null)
    }
  }

  const getCursorClass = () => {
    if (panMode || spacePressed || dragAction?.kind === 'pan') return 'cursor-grab active:cursor-grabbing'
    if (activeTool === 'select') return 'cursor-default'
    if (activeTool === 'eraser') return 'cursor-not-allowed'
    return 'cursor-crosshair'
  }

  return (
    <div className="relative flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/80 px-4 py-2">
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <span>
            {activeTool === 'calibrate'
              ? calibrationDraft?.p1
                ? 'Calibration: Click the second reference point'
                : 'Calibration: Click the first reference point'
              : activeTool === 'wall'
                ? 'Click and drag to draw a wall (hold Shift for straight horizontal/vertical)'
                : activeTool === 'room'
                  ? 'Click and drag to define a room boundary'
                  : activeTool === 'door' || activeTool === 'window'
                    ? `Click on or near a wall to place a ${activeTool}`
                    : activeTool === 'eraser'
                      ? 'Click any wall, room, or opening to delete it'
                      : activeTool === 'measure'
                        ? 'Click and drag between two points to measure distance'
                        : 'Click an element to select or drag endpoints/handles to edit'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {imageUrl && (
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <Eye className="h-3.5 w-3.5 text-slate-400" />
              <span className="hidden sm:inline">Plan Opacity</span>
              <input
                type="range"
                min="0.15"
                max="1"
                step="0.05"
                value={imageOpacity}
                onChange={(e) => setImageOpacity(Number(e.target.value))}
                className="w-16 accent-blue-600"
              />
            </label>
          )}

          <button
            type="button"
            aria-pressed={panMode}
            onClick={() => setPanMode((prev) => !prev)}
            title="Toggle Pan mode (or hold Space + drag)"
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
              panMode
                ? 'border-blue-300 bg-blue-50 text-blue-700'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Hand className="h-3.5 w-3.5" />
            <span>Pan</span>
          </button>

          <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white">
            <button
              type="button"
              onClick={() => handleZoomStep(-0.15)}
              aria-label="Zoom out"
              className="p-1.5 text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-12 text-center text-xs font-semibold text-slate-700">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => handleZoomStep(0.15)}
              aria-label="Zoom in"
              className="p-1.5 text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={fitToScreen}
            aria-label="Fit to screen"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            <span>Fit</span>
          </button>
        </div>
      </div>

      <div
        ref={containerRef}
        onWheel={handleWheel}
        className={`relative h-[540px] w-full overflow-hidden bg-slate-100 select-none sm:h-[620px] ${getCursorClass()}`}
      >
        <svg
          ref={svgRef}
          data-testid="floor-plan-canvas"
          aria-label="Interactive 2D floor plan canvas"
          onMouseDown={handleCanvasPointerDown}
          onMouseMove={handleCanvasPointerMove}
          onMouseUp={handleCanvasPointerUp}
          onMouseLeave={handleCanvasPointerUp}
          className="h-full w-full"
        >
          <defs>
            <pattern
              id="minor-grid"
              width={GRID_SIZE_PX}
              height={GRID_SIZE_PX}
              patternUnits="userSpaceOnUse"
            >
              <path
                d={`M ${GRID_SIZE_PX} 0 L 0 0 0 ${GRID_SIZE_PX}`}
                fill="none"
                stroke="#e2e8f0"
                strokeWidth="0.8"
              />
            </pattern>
            <pattern
              id="major-grid"
              width={GRID_SIZE_PX * 5}
              height={GRID_SIZE_PX * 5}
              patternUnits="userSpaceOnUse"
            >
              <rect width={GRID_SIZE_PX * 5} height={GRID_SIZE_PX * 5} fill="url(#minor-grid)" />
              <path
                d={`M ${GRID_SIZE_PX * 5} 0 L 0 0 0 ${GRID_SIZE_PX * 5}`}
                fill="none"
                stroke="#cbd5e1"
                strokeWidth="1.1"
              />
            </pattern>
          </defs>

          <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
            {/* Artboard sheet */}
            <rect
              x={0}
              y={0}
              width={CANVAS_WIDTH}
              height={CANVAS_HEIGHT}
              fill="#ffffff"
              stroke="#cbd5e1"
              strokeWidth="1.5"
            />

            {/* Uploaded floor plan image */}
            {imageUrl && (
              <image
                href={imageUrl}
                x={0}
                y={0}
                width={CANVAS_WIDTH}
                height={CANVAS_HEIGHT}
                opacity={imageOpacity}
                preserveAspectRatio="xMidYMid meet"
              />
            )}

            {/* Grid overlay */}
            {showGrid && (
              <rect
                x={0}
                y={0}
                width={CANVAS_WIDTH}
                height={CANVAS_HEIGHT}
                fill="url(#major-grid)"
                pointerEvents="none"
              />
            )}

            {/* Rooms */}
            {rooms.map((room) => {
              const colors = ROOM_COLORS[room.type] ?? ROOM_COLORS.Other
              const isSelected = selection?.kind === 'room' && selection.id === room.id
              const dimText = `${formatRealLength(room.width, pixelsPerUnit, unit)} × ${formatRealLength(room.height, pixelsPerUnit, unit)}`
              const areaText = formatRealArea(room.width, room.height, pixelsPerUnit, unit)
              return (
                <g
                  key={room.id}
                  data-testid={`room-${room.id}`}
                  onMouseDown={(event) => {
                    if (activeTool === 'eraser') {
                      event.stopPropagation()
                      handleDeleteElement('room', room.id)
                      return
                    }
                    if (activeTool === 'select') {
                      event.stopPropagation()
                      onSelect({ kind: 'room', id: room.id })
                      const pt = getCanvasPoint(event.clientX, event.clientY)
                      setDragAction({
                        kind: 'room-move',
                        roomId: room.id,
                        originX: pt.x,
                        originY: pt.y,
                        initialX: room.x,
                        initialY: room.y,
                      })
                    }
                  }}
                >
                  <rect
                    x={room.x}
                    y={room.y}
                    width={room.width}
                    height={room.height}
                    fill={colors.fill}
                    stroke={isSelected ? '#1d4ed8' : colors.stroke}
                    strokeWidth={isSelected ? 2.5 : 1.5}
                    strokeDasharray={isSelected ? 'none' : '6 3'}
                  />
                  <text
                    x={room.x + room.width / 2}
                    y={room.y + room.height / 2 - 8}
                    textAnchor="middle"
                    className="fill-slate-900 text-xs font-bold"
                    style={{ pointerEvents: 'none' }}
                  >
                    {room.name}
                  </text>
                  <text
                    x={room.x + room.width / 2}
                    y={room.y + room.height / 2 + 8}
                    textAnchor="middle"
                    className="fill-slate-600 text-[11px] font-medium"
                    style={{ pointerEvents: 'none' }}
                  >
                    {dimText} ({areaText})
                  </text>

                  {isSelected && (
                    <rect
                      data-testid="room-resize-handle"
                      x={room.x + room.width - 6}
                      y={room.y + room.height - 6}
                      width={12}
                      height={12}
                      rx={2}
                      fill="#2563eb"
                      stroke="#ffffff"
                      strokeWidth={2}
                      className="cursor-nwse-resize"
                      onMouseDown={(event) => {
                        event.stopPropagation()
                        setDragAction({ kind: 'room-resize', roomId: room.id })
                      }}
                    />
                  )}
                </g>
              )
            })}

            {/* Walls */}
            {walls.map((wall) => {
              const isSelected = selection?.kind === 'wall' && selection.id === wall.id
              const isHoverSnap = hoverSnapWallId === wall.id
              const strokePx = Math.max(
                4,
                Math.min(32, realToPixels(wall.thickness, pixelsPerUnit) || 8),
              )
              const midX = (wall.x1 + wall.x2) / 2
              const midY = (wall.y1 + wall.y2) / 2
              const wallLengthPx = distanceBetween(
                { x: wall.x1, y: wall.y1 },
                { x: wall.x2, y: wall.y2 },
              )
              const lengthLabel = formatRealLength(wallLengthPx, pixelsPerUnit, unit)

              return (
                <g
                  key={wall.id}
                  data-testid={`wall-${wall.id}`}
                  onMouseDown={(event) => {
                    if (activeTool === 'eraser') {
                      event.stopPropagation()
                      handleDeleteElement('wall', wall.id)
                      return
                    }
                    if (activeTool === 'select') {
                      event.stopPropagation()
                      onSelect({ kind: 'wall', id: wall.id })
                    }
                  }}
                >
                  <line
                    x1={wall.x1}
                    y1={wall.y1}
                    x2={wall.x2}
                    y2={wall.y2}
                    stroke={isSelected ? '#2563eb' : isHoverSnap ? '#0ea5e9' : '#0f172a'}
                    strokeWidth={strokePx}
                    strokeLinecap="round"
                  />

                  <g transform={`translate(${midX}, ${midY - 12})`} pointerEvents="none">
                    <rect
                      x={-28}
                      y={-10}
                      width={56}
                      height={18}
                      rx={4}
                      fill="#0f172a"
                      fillOpacity={0.82}
                    />
                    <text
                      x={0}
                      y={2}
                      textAnchor="middle"
                      className="fill-white text-[10px] font-semibold"
                    >
                      {lengthLabel}
                    </text>
                  </g>

                  {isSelected && (
                    <>
                      <circle
                        data-testid="wall-endpoint-start"
                        cx={wall.x1}
                        cy={wall.y1}
                        r={7}
                        fill="#ffffff"
                        stroke="#2563eb"
                        strokeWidth={2.5}
                        className="cursor-move"
                        onMouseDown={(event) => {
                          event.stopPropagation()
                          setDragAction({
                            kind: 'wall-endpoint',
                            wallId: wall.id,
                            endpoint: 'start',
                          })
                        }}
                      />
                      <circle
                        data-testid="wall-endpoint-end"
                        cx={wall.x2}
                        cy={wall.y2}
                        r={7}
                        fill="#ffffff"
                        stroke="#2563eb"
                        strokeWidth={2.5}
                        className="cursor-move"
                        onMouseDown={(event) => {
                          event.stopPropagation()
                          setDragAction({
                            kind: 'wall-endpoint',
                            wallId: wall.id,
                            endpoint: 'end',
                          })
                        }}
                      />
                    </>
                  )}
                </g>
              )
            })}

            {/* Openings (Doors & Windows) */}
            {openings.map((opening) => {
              const geom = getOpeningGeometry(opening, walls)
              const isSelected = selection?.kind === 'opening' && selection.id === opening.id
              const halfW = Math.max(12, (opening.widthPx || 36) / 2)

              return (
                <g
                  key={opening.id}
                  data-testid={`opening-${opening.id}`}
                  transform={`translate(${geom.x}, ${geom.y}) rotate(${geom.angle})`}
                  onMouseDown={(event) => {
                    if (activeTool === 'eraser') {
                      event.stopPropagation()
                      handleDeleteElement('opening', opening.id)
                      return
                    }
                    if (activeTool === 'select') {
                      event.stopPropagation()
                      onSelect({ kind: 'opening', id: opening.id })
                      setDragAction({ kind: 'opening-move', openingId: opening.id })
                    }
                  }}
                >
                  {opening.type === 'door' ? (
                    <>
                      <rect
                        x={-halfW}
                        y={-5}
                        width={halfW * 2}
                        height={10}
                        fill="#ffffff"
                        stroke={isSelected ? '#2563eb' : '#d97706'}
                        strokeWidth={isSelected ? 2 : 1.5}
                      />
                      <line
                        x1={-halfW}
                        y1={0}
                        x2={-halfW}
                        y2={-halfW * 2}
                        stroke={isSelected ? '#2563eb' : '#d97706'}
                        strokeWidth={2}
                      />
                      <path
                        d={`M ${-halfW} ${-halfW * 2} A ${halfW * 2} ${halfW * 2} 0 0 1 ${halfW} 0`}
                        fill="none"
                        stroke={isSelected ? '#2563eb' : '#d97706'}
                        strokeWidth={1.2}
                        strokeDasharray="3 3"
                      />
                    </>
                  ) : (
                    <>
                      <rect
                        x={-halfW}
                        y={-5}
                        width={halfW * 2}
                        height={10}
                        fill="#e0f2fe"
                        stroke={isSelected ? '#2563eb' : '#0284c7'}
                        strokeWidth={isSelected ? 2.2 : 1.5}
                      />
                      <line
                        x1={-halfW}
                        y1={0}
                        x2={halfW}
                        y2={0}
                        stroke="#0284c7"
                        strokeWidth={1.5}
                      />
                    </>
                  )}
                </g>
              )
            })}

            {/* Live drawing previews */}
            {drawDraft?.kind === 'wall' && (
              <g pointerEvents="none">
                <line
                  x1={drawDraft.x1}
                  y1={drawDraft.y1}
                  x2={drawDraft.x2}
                  y2={drawDraft.y2}
                  stroke="#2563eb"
                  strokeWidth={6}
                  strokeDasharray="6 4"
                  strokeLinecap="round"
                />
                <text
                  x={(drawDraft.x1 + drawDraft.x2) / 2}
                  y={(drawDraft.y1 + drawDraft.y2) / 2 - 12}
                  textAnchor="middle"
                  className="fill-blue-700 text-xs font-bold"
                >
                  {formatRealLength(
                    distanceBetween(
                      { x: drawDraft.x1, y: drawDraft.y1 },
                      { x: drawDraft.x2, y: drawDraft.y2 },
                    ),
                    pixelsPerUnit,
                    unit,
                  )}
                </text>
              </g>
            )}

            {drawDraft?.kind === 'room' && (
              <g pointerEvents="none">
                {(() => {
                  const x = Math.min(drawDraft.startX, drawDraft.endX)
                  const y = Math.min(drawDraft.startY, drawDraft.endY)
                  const w = Math.abs(drawDraft.endX - drawDraft.startX)
                  const h = Math.abs(drawDraft.endY - drawDraft.startY)
                  return (
                    <>
                      <rect
                        x={x}
                        y={y}
                        width={w}
                        height={h}
                        fill="rgba(37, 99, 235, 0.14)"
                        stroke="#2563eb"
                        strokeWidth={2}
                        strokeDasharray="5 3"
                      />
                      <text
                        x={x + w / 2}
                        y={y + h / 2}
                        textAnchor="middle"
                        className="fill-blue-800 text-xs font-bold"
                      >
                        {`${formatRealLength(w, pixelsPerUnit, unit)} × ${formatRealLength(h, pixelsPerUnit, unit)}`}
                      </text>
                    </>
                  )
                })()}
              </g>
            )}

            {/* Measure line */}
            {measureLine && (
              <g pointerEvents="none">
                <line
                  x1={measureLine.x1}
                  y1={measureLine.y1}
                  x2={measureLine.x2}
                  y2={measureLine.y2}
                  stroke="#0284c7"
                  strokeWidth={2}
                  strokeDasharray="4 4"
                />
                <circle cx={measureLine.x1} cy={measureLine.y1} r={4} fill="#0284c7" />
                <circle cx={measureLine.x2} cy={measureLine.y2} r={4} fill="#0284c7" />
                <text
                  x={(measureLine.x1 + measureLine.x2) / 2}
                  y={(measureLine.y1 + measureLine.y2) / 2 - 10}
                  textAnchor="middle"
                  className="fill-sky-800 text-xs font-bold"
                >
                  {formatRealLength(
                    distanceBetween(
                      { x: measureLine.x1, y: measureLine.y1 },
                      { x: measureLine.x2, y: measureLine.y2 },
                    ),
                    pixelsPerUnit,
                    unit,
                  )}
                </text>
              </g>
            )}

            {/* Calibration markers */}
            {calibrationDraft?.p1 && (
              <g pointerEvents="none">
                <circle cx={calibrationDraft.p1.x} cy={calibrationDraft.p1.y} r={6} fill="#f59e0b" />
                {calibrationDraft.p2 && (
                  <>
                    <line
                      x1={calibrationDraft.p1.x}
                      y1={calibrationDraft.p1.y}
                      x2={calibrationDraft.p2.x}
                      y2={calibrationDraft.p2.y}
                      stroke="#f59e0b"
                      strokeWidth={2.5}
                    />
                    <circle
                      cx={calibrationDraft.p2.x}
                      cy={calibrationDraft.p2.y}
                      r={6}
                      fill="#f59e0b"
                    />
                  </>
                )}
              </g>
            )}
          </g>
        </svg>
      </div>
    </div>
  )
}
