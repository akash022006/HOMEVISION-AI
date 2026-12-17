import {
  AlertTriangle,
  Armchair,
  CheckCircle2,
  Download,
  Home,
  Loader2,
  Paintbrush,
  Plus,
  RotateCcw,
  RotateCw,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { useState } from 'react'
import { FURNITURE_CATALOG, getFurnitureSpec } from '../../services/furnitureCatalog'
import {
  LIGHTING_PRESETS,
  ROOF_MATERIALS,
  ROOF_STYLES,
  SURFACE_MATERIALS,
} from '../../services/proceduralMaterials'

const COLOR_SWATCHES = [
  '#f8fafc',
  '#e2e8f0',
  '#d6cfc7',
  '#c89d7c',
  '#92400e',
  '#64748b',
  '#334155',
  '#0f172a',
  '#991b1b',
  '#1e40af',
]

export default function HouseCustomizationPanel({
  modelMetadata,
  customization,
  selectedRoomId,
  onSelectRoom,
  selectedFurnitureId,
  onSelectFurniture,
  onChangeSurface,
  onChangeRoomOverride,
  onResetRoomOverride,
  onChangeRoof,
  onChangeLighting,
  onAddFurniture,
  onUpdateFurniturePosition,
  onRotateFurniture,
  onChangeFurnitureColor,
  onRemoveFurniture,
  furnitureError,
  onSaveCustomization,
  onExportCustomizedGlb,
  isSaving,
  isExporting,
  saveStatus,
  exportResult,
  isViewingExported,
  onToggleViewExported,
}) {
  const [activeTab, setActiveTab] = useState('materials') // materials | roof | furniture
  const [surfaceTarget, setSurfaceTarget] = useState('walls') // walls | floor | ceiling
  const [newFurnitureType, setNewFurnitureType] = useState(FURNITURE_CATALOG[0].item_type)
  const [targetRoomForFurniture, setTargetRoomForFurniture] = useState('')

  const rooms = modelMetadata?.rooms ?? []
  const effectiveTarget = selectedRoomId ? `room:${selectedRoomId}` : surfaceTarget
  const activeRoom = selectedRoomId ? rooms.find((r) => r.id === selectedRoomId) : null

  const currentMaterialValue = activeRoom
    ? customization.room_overrides?.[activeRoom.id]?.floor_material || customization.floor.material
    : customization[surfaceTarget]?.material || 'paint'

  const currentColorValue = activeRoom
    ? customization.room_overrides?.[activeRoom.id]?.floor_color || customization.floor.color
    : customization[surfaceTarget]?.color || '#f1f5f9'

  const selectedFurniture = (customization.furniture || []).find(
    (item) => item.id === selectedFurnitureId,
  )

  const handleTargetChange = (value) => {
    if (value.startsWith('room:')) {
      onSelectRoom(value.slice(5))
    } else {
      onSelectRoom(null)
      setSurfaceTarget(value)
    }
  }

  const handleMaterialPick = (materialId) => {
    if (activeRoom) {
      onChangeRoomOverride(activeRoom.id, { floor_material: materialId })
    } else {
      onChangeSurface(surfaceTarget, { material: materialId })
    }
  }

  const handleColorPick = (hexColor) => {
    if (activeRoom) {
      onChangeRoomOverride(activeRoom.id, { floor_color: hexColor })
    } else {
      onChangeSurface(surfaceTarget, { color: hexColor })
    }
  }

  const disabled = !modelMetadata

  return (
    <aside
      aria-label="3D customization controls"
      className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5"
    >
      <div className="border-b border-slate-100 pb-3">
        <h3 className="text-sm font-bold tracking-wide text-slate-900 uppercase">
          3D Customization
        </h3>
        <p className="mt-0.5 text-xs text-slate-500">
          Materials, room colors, lighting, roof &amp; furniture.
        </p>
      </div>

      {/* Tabs */}
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'materials'}
          onClick={() => setActiveTab('materials')}
          className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold transition-colors ${
            activeTab === 'materials'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Paintbrush className="h-3.5 w-3.5" />
          <span>Surfaces</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'roof'}
          onClick={() => setActiveTab('roof')}
          className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold transition-colors ${
            activeTab === 'roof'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Home className="h-3.5 w-3.5" />
          <span>Roof/Light</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'furniture'}
          onClick={() => setActiveTab('furniture')}
          className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold transition-colors ${
            activeTab === 'furniture'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Armchair className="h-3.5 w-3.5" />
          <span>Furniture</span>
        </button>
      </div>

      {/* Tab 1: Surfaces & Individual Room Materials/Colors */}
      {activeTab === 'materials' && (
        <div className="space-y-4">
          <div>
            <label htmlFor="surface-target" className="block text-xs font-semibold text-slate-700">
              Target surface or room
            </label>
            <select
              id="surface-target"
              disabled={disabled}
              value={effectiveTarget}
              onChange={(e) => handleTargetChange(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none disabled:opacity-50"
            >
              <option value="walls">All Walls</option>
              <option value="floor">All Floors</option>
              <option value="ceiling">Ceiling</option>
              {rooms.map((room) => (
                <option key={room.id} value={`room:${room.id}`}>
                  Room Floor: {room.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <span className="block text-xs font-semibold text-slate-700">Material texture</span>
            <div className="mt-1.5 grid grid-cols-3 gap-1.5">
              {SURFACE_MATERIALS.map((mat) => (
                <button
                  key={mat.id}
                  type="button"
                  disabled={disabled}
                  aria-pressed={currentMaterialValue === mat.id}
                  onClick={() => handleMaterialPick(mat.id)}
                  className={`rounded-lg border px-2 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                    currentMaterialValue === mat.id
                      ? 'border-blue-600 bg-blue-50 text-blue-700'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {mat.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="surface-color-picker" className="text-xs font-semibold text-slate-700">
                Surface color
              </label>
              <span className="font-mono text-[11px] text-slate-500">{currentColorValue}</span>
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              <input
                id="surface-color-picker"
                type="color"
                disabled={disabled}
                value={currentColorValue}
                onChange={(e) => handleColorPick(e.target.value)}
                aria-label="Surface color picker"
                className="h-9 w-12 cursor-pointer rounded-lg border border-slate-200 bg-white p-0.5 disabled:opacity-50"
              />
              <div className="flex flex-wrap gap-1.5">
                {COLOR_SWATCHES.map((swatch) => (
                  <button
                    key={swatch}
                    type="button"
                    disabled={disabled}
                    aria-label={`Color ${swatch}`}
                    onClick={() => handleColorPick(swatch)}
                    style={{ backgroundColor: swatch }}
                    className={`h-5 w-5 rounded-full border transition-transform hover:scale-110 ${
                      currentColorValue.toLowerCase() === swatch
                        ? 'border-blue-600 ring-2 ring-blue-500/30'
                        : 'border-slate-300'
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>

          {activeRoom && customization.room_overrides?.[activeRoom.id] && (
            <button
              type="button"
              onClick={() => onResetRoomOverride(activeRoom.id)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Reset {activeRoom.name} to Global Floor
            </button>
          )}
        </div>
      )}

      {/* Tab 2: Roof & Lighting */}
      {activeTab === 'roof' && (
        <div className="space-y-4">
          <div>
            <label htmlFor="roof-style-select" className="block text-xs font-semibold text-slate-700">
              Roof style
            </label>
            <select
              id="roof-style-select"
              disabled={disabled}
              value={customization.roof.style}
              onChange={(e) => onChangeRoof({ style: e.target.value })}
              className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none disabled:opacity-50"
            >
              {ROOF_STYLES.map((style) => (
                <option key={style.id} value={style.id}>
                  {style.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="roof-material-select" className="block text-xs font-semibold text-slate-700">
              Roof material
            </label>
            <select
              id="roof-material-select"
              disabled={disabled}
              value={customization.roof.material}
              onChange={(e) => onChangeRoof({ material: e.target.value })}
              className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none disabled:opacity-50"
            >
              {ROOF_MATERIALS.map((mat) => (
                <option key={mat.id} value={mat.id}>
                  {mat.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="roof-color-picker" className="text-xs font-semibold text-slate-700">
                Roof color
              </label>
              <span className="font-mono text-[11px] text-slate-500">{customization.roof.color}</span>
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              <input
                id="roof-color-picker"
                type="color"
                disabled={disabled}
                value={customization.roof.color}
                onChange={(e) => onChangeRoof({ color: e.target.value })}
                aria-label="Roof color picker"
                className="h-9 w-12 cursor-pointer rounded-lg border border-slate-200 bg-white p-0.5 disabled:opacity-50"
              />
              <div className="flex flex-wrap gap-1.5">
                {['#334155', '#1e293b', '#7c2d12', '#9a3412', '#475569', '#0f172a'].map((swatch) => (
                  <button
                    key={swatch}
                    type="button"
                    disabled={disabled}
                    aria-label={`Roof color ${swatch}`}
                    onClick={() => onChangeRoof({ color: swatch })}
                    style={{ backgroundColor: swatch }}
                    className={`h-5 w-5 rounded-full border ${
                      customization.roof.color.toLowerCase() === swatch
                        ? 'border-blue-600 ring-2 ring-blue-500/30'
                        : 'border-slate-300'
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>

          <div>
            <span className="block text-xs font-semibold text-slate-700">Lighting environment</span>
            <div className="mt-1.5 grid grid-cols-3 gap-1.5">
              {Object.values(LIGHTING_PRESETS).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  disabled={disabled}
                  aria-pressed={customization.lighting_preset === preset.id}
                  onClick={() => onChangeLighting(preset.id)}
                  className={`rounded-lg border px-2 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                    customization.lighting_preset === preset.id
                      ? 'border-blue-600 bg-blue-50 text-blue-700'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Tab 3: Furniture Placement & Editing */}
      {activeTab === 'furniture' && (
        <div className="space-y-4">
          <div className="space-y-2.5 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
            <label htmlFor="furniture-type-select" className="block text-xs font-semibold text-slate-700">
              Furniture item
            </label>
            <select
              id="furniture-type-select"
              disabled={disabled}
              value={newFurnitureType}
              onChange={(e) => setNewFurnitureType(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
            >
              {FURNITURE_CATALOG.map((item) => (
                <option key={item.item_type} value={item.item_type}>
                  {item.label} ({item.width_m}m × {item.depth_m}m)
                </option>
              ))}
            </select>

            {rooms.length > 0 && (
              <div>
                <label htmlFor="furniture-room-select" className="block text-xs font-semibold text-slate-700">
                  Target room
                </label>
                <select
                  id="furniture-room-select"
                  disabled={disabled}
                  value={targetRoomForFurniture || rooms[0]?.id || ''}
                  onChange={(e) => setTargetRoomForFurniture(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                >
                  {rooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                onAddFurniture(newFurnitureType, targetRoomForFurniture || rooms[0]?.id || null)
              }
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Furniture
            </button>
          </div>

          {furnitureError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
              <span>{furnitureError}</span>
            </div>
          )}

          {selectedFurniture && (
            <div className="space-y-3 rounded-xl border border-blue-200 bg-blue-50/40 p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-blue-800">
                  {getFurnitureSpec(selectedFurniture.item_type).label}
                </span>
                <button
                  type="button"
                  onClick={() => onRemoveFurniture(selectedFurniture.id)}
                  aria-label="Remove selected furniture"
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Remove
                </button>
              </div>

              <div className="flex items-center justify-between gap-1.5">
                <button
                  type="button"
                  onClick={() => onRotateFurniture(selectedFurniture.id, -15)}
                  className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <RotateCcw className="h-3 w-3" />
                  -15°
                </button>
                <span className="min-w-12 text-center text-xs font-semibold text-slate-800">
                  {Math.round(selectedFurniture.rotation_deg || 0)}°
                </span>
                <button
                  type="button"
                  onClick={() => onRotateFurniture(selectedFurniture.id, 15)}
                  className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  +15°
                  <RotateCw className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => onRotateFurniture(selectedFurniture.id, 90)}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  +90°
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="text-[11px] font-medium text-slate-600">
                  X (m)
                  <input
                    type="number"
                    step="0.1"
                    value={selectedFurniture.x_m}
                    onChange={(e) =>
                      onUpdateFurniturePosition(
                        selectedFurniture.id,
                        Number(e.target.value),
                        selectedFurniture.z_m,
                      )
                    }
                    className="mt-0.5 w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900"
                  />
                </label>
                <label className="text-[11px] font-medium text-slate-600">
                  Z (m)
                  <input
                    type="number"
                    step="0.1"
                    value={selectedFurniture.z_m}
                    onChange={(e) =>
                      onUpdateFurniturePosition(
                        selectedFurniture.id,
                        selectedFurniture.x_m,
                        Number(e.target.value),
                      )
                    }
                    className="mt-0.5 w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900"
                  />
                </label>
              </div>

              <label className="flex items-center justify-between text-xs font-medium text-slate-700">
                <span>Furniture color</span>
                <input
                  type="color"
                  value={
                    selectedFurniture.color ||
                    getFurnitureSpec(selectedFurniture.item_type).default_color
                  }
                  onChange={(e) => onChangeFurnitureColor(selectedFurniture.id, e.target.value)}
                  className="h-7 w-10 cursor-pointer rounded border border-slate-200 bg-white p-0.5"
                />
              </label>
            </div>
          )}

          <div>
            <p className="mb-1.5 text-xs font-semibold text-slate-700">
              Placed Furniture ({(customization.furniture || []).length})
            </p>
            {(customization.furniture || []).length === 0 ? (
              <p className="text-xs text-slate-500">No furniture placed yet.</p>
            ) : (
              <div className="max-h-40 space-y-1.5 overflow-y-auto">
                {customization.furniture.map((item) => {
                  const spec = getFurnitureSpec(item.item_type)
                  const active = item.id === selectedFurnitureId
                  return (
                    <div
                      key={item.id}
                      className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-xs ${
                        active
                          ? 'border-blue-500 bg-blue-50 text-blue-900'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectFurniture(item.id)}
                        className="flex-1 text-left font-medium"
                      >
                        {spec.label} ({item.x_m}m, {item.z_m}m)
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${spec.label}`}
                        onClick={() => onRemoveFurniture(item.id)}
                        className="ml-2 text-rose-500 hover:text-rose-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Save & Export Actions */}
      <div className="space-y-2 border-t border-slate-100 pt-3">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={disabled || isSaving}
            onClick={onSaveCustomization}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50"
          >
            {isSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            <span>Save Look</span>
          </button>

          <button
            type="button"
            disabled={disabled || isExporting}
            onClick={onExportCustomizedGlb}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {isExporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>Export GLB</span>
          </button>
        </div>

        {saveStatus && (
          <p className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-700">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            <span>{saveStatus}</span>
          </p>
        )}

        {exportResult && (
          <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/70 p-2.5 text-xs text-emerald-900">
            <p className="font-semibold">
              Exported customized GLB ({(exportResult.file_size_bytes / 1024).toFixed(1)} KB)
            </p>
            <div className="flex flex-wrap gap-1.5">
              <a
                href={exportResult.fullDownloadUrl}
                download={`${exportResult.model_id}-customized.glb`}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800"
              >
                <Download className="h-3 w-3" />
                Download
              </a>
              <button
                type="button"
                onClick={onToggleViewExported}
                className="rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50"
              >
                {isViewingExported ? 'Back to Live Editor' : 'Reload Exported GLB'}
              </button>
            </div>
          </div>
        )}
      </div>
    </aside>
  )
}
