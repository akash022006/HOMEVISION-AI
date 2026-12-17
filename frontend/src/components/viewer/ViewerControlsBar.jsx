import {
  ArrowDownToLine,
  Eye,
  Grid3x3,
  Home,
  Maximize2,
  Minimize2,
  Moon,
  PanelRight,
  RotateCcw,
  Sun,
  Sunset,
  Tag,
} from 'lucide-react'

const LIGHT_BUTTONS = [
  { id: 'daylight', label: 'Daylight', icon: Sun },
  { id: 'evening', label: 'Evening', icon: Sunset },
  { id: 'night', label: 'Night', icon: Moon },
]

export default function ViewerControlsBar({
  activeView,
  onSelectView,
  showGrid,
  onToggleGrid,
  showRoomLabels,
  onToggleRoomLabels,
  hasRooms,
  showRoof,
  onToggleRoof,
  hasRoof,
  lightingPreset = 'daylight',
  onSelectLighting,
  isFullscreen,
  onToggleFullscreen,
  disabled = false,
}) {
  const viewButtons = [
    { id: 'perspective', label: 'Reset Camera', icon: RotateCcw },
    { id: 'top', label: 'Top View', icon: ArrowDownToLine },
    { id: 'front', label: 'Front View', icon: Eye },
    { id: 'side', label: 'Side View', icon: PanelRight },
  ]

  return (
    <div
      role="toolbar"
      aria-label="3D viewer controls"
      className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2.5 shadow-xs"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {viewButtons.map((btn) => {
          const Icon = btn.icon
          const isActive = activeView === btn.id && btn.id !== 'perspective'
          return (
            <button
              key={btn.id}
              type="button"
              disabled={disabled}
              aria-pressed={btn.id === 'perspective' ? undefined : isActive}
              onClick={() => onSelectView(btn.id)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                isActive
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'bg-slate-50 text-slate-700 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{btn.label}</span>
            </button>
          )
        })}

        {onSelectLighting && (
          <div className="ml-1 flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1">
            {LIGHT_BUTTONS.map((btn) => {
              const Icon = btn.icon
              const isActive = lightingPreset === btn.id
              return (
                <button
                  key={btn.id}
                  type="button"
                  disabled={disabled}
                  aria-pressed={isActive}
                  onClick={() => onSelectLighting(btn.id)}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                    isActive
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:bg-white hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{btn.label}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={disabled}
          aria-pressed={showGrid}
          onClick={onToggleGrid}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
            showGrid
              ? 'border-blue-200 bg-blue-50 text-blue-700'
              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
          }`}
        >
          <Grid3x3 className="h-3.5 w-3.5" />
          <span>Grid</span>
        </button>

        <button
          type="button"
          disabled={disabled || !hasRooms}
          aria-pressed={showRoomLabels}
          onClick={onToggleRoomLabels}
          title={hasRooms ? 'Toggle 3D room labels' : 'No room metadata available'}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
            showRoomLabels && hasRooms
              ? 'border-blue-200 bg-blue-50 text-blue-700'
              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
          }`}
        >
          <Tag className="h-3.5 w-3.5" />
          <span>Room Labels</span>
        </button>

        {hasRoof && (
          <button
            type="button"
            disabled={disabled}
            aria-pressed={showRoof}
            onClick={onToggleRoof}
            title="Show or hide roof and ceiling to inspect interior rooms"
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
              showRoof
                ? 'border-blue-200 bg-blue-50 text-blue-700'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Home className="h-3.5 w-3.5" />
            <span>Roof</span>
          </button>
        )}

        <button
          type="button"
          aria-pressed={isFullscreen}
          onClick={onToggleFullscreen}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
        >
          {isFullscreen ? (
            <>
              <Minimize2 className="h-3.5 w-3.5" />
              <span>Exit Fullscreen</span>
            </>
          ) : (
            <>
              <Maximize2 className="h-3.5 w-3.5" />
              <span>Fullscreen</span>
            </>
          )}
        </button>
      </div>
    </div>
  )
}
