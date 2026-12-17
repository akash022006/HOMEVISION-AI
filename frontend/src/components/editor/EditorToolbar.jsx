import {
  Columns2,
  Crosshair,
  DoorOpen,
  Eraser,
  Grid3x3,
  Magnet,
  Minus,
  MousePointer2,
  Redo2,
  Ruler,
  Square,
  Undo2,
} from 'lucide-react'

const TOOL_BUTTONS = [
  { id: 'select', label: 'Select', icon: MousePointer2, title: 'Select & edit elements (V)' },
  { id: 'wall', label: 'Draw Wall', icon: Minus, title: 'Click & drag to draw wall segments (W)' },
  { id: 'room', label: 'Draw Room', icon: Square, title: 'Click & drag to draw room boundaries (R)' },
  { id: 'door', label: 'Door', icon: DoorOpen, title: 'Click on or near a wall to place a door' },
  { id: 'window', label: 'Window', icon: Columns2, title: 'Click on or near a wall to place a window' },
  { id: 'eraser', label: 'Eraser', icon: Eraser, title: 'Click any wall, room, or opening to remove it' },
  { id: 'measure', label: 'Measure', icon: Ruler, title: 'Click & drag between two points to measure' },
]

export default function EditorToolbar({
  activeTool,
  onSelectTool,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  showGrid,
  onToggleGrid,
  snapEnabled,
  onToggleSnap,
  onStartCalibrate,
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2.5 shadow-xs">
      <div className="flex flex-wrap items-center gap-1.5" role="toolbar" aria-label="Editor tools">
        {TOOL_BUTTONS.map((tool) => {
          const Icon = tool.icon
          const isActive = activeTool === tool.id
          return (
            <button
              key={tool.id}
              type="button"
              title={tool.title}
              aria-pressed={isActive}
              onClick={() => onSelectTool(tool.id)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-all duration-150 ${
                isActive
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'bg-slate-50 text-slate-700 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{tool.label}</span>
            </button>
          )
        })}

        <div className="mx-1 hidden h-6 w-px bg-slate-200 sm:block" />

        <button
          type="button"
          title="Pick two points on the floor plan to calibrate real-world scale"
          aria-pressed={activeTool === 'calibrate'}
          onClick={onStartCalibrate}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-all duration-150 ${
            activeTool === 'calibrate'
              ? 'bg-amber-500 text-white shadow-xs'
              : 'border border-amber-200 bg-amber-50/70 text-amber-800 hover:bg-amber-100'
          }`}
        >
          <Crosshair className="h-4 w-4" />
          <span>Calibrate Scale</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          aria-label="Undo"
          title="Undo (Ctrl+Z)"
          className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Undo2 className="h-4 w-4" />
          <span className="hidden sm:inline">Undo</span>
        </button>

        <button
          type="button"
          onClick={onRedo}
          disabled={!canRedo}
          aria-label="Redo"
          title="Redo (Ctrl+Y)"
          className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Redo2 className="h-4 w-4" />
          <span className="hidden sm:inline">Redo</span>
        </button>

        <div className="mx-1 hidden h-6 w-px bg-slate-200 sm:block" />

        <button
          type="button"
          aria-pressed={showGrid}
          onClick={onToggleGrid}
          title="Toggle grid visibility"
          className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors ${
            showGrid
              ? 'border-blue-200 bg-blue-50 text-blue-700'
              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
          }`}
        >
          <Grid3x3 className="h-4 w-4" />
          <span className="hidden md:inline">Grid</span>
        </button>

        <button
          type="button"
          aria-pressed={snapEnabled}
          onClick={onToggleSnap}
          title="Toggle grid snapping"
          className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors ${
            snapEnabled
              ? 'border-blue-200 bg-blue-50 text-blue-700'
              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
          }`}
        >
          <Magnet className="h-4 w-4" />
          <span className="hidden md:inline">Snap</span>
        </button>
      </div>
    </div>
  )
}
