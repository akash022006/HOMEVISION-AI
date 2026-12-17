import { Crosshair, Layers, Ruler, Trash2 } from 'lucide-react'
import {
  GRID_SIZE_PX,
  ROOM_TYPES,
  distanceBetween,
  formatRealArea,
  formatRealLength,
  getUnitMeta,
  pixelsToReal,
  realToPixels,
} from '../../services/floorPlanGeometry'

const UNITS = ['Feet', 'Inches', 'Metres']

export default function EditorPropertiesPanel({
  documentState,
  selection,
  onChangeUnit,
  onChangeDefaultWallThickness,
  onUpdateRoom,
  onDeleteRoom,
  onUpdateWall,
  onDeleteWall,
  onUpdateOpening,
  onDeleteOpening,
  onStartCalibrate,
}) {
  const { walls, rooms, openings, calibration, defaultWallThickness } = documentState
  const { pixelsPerUnit, unit, calibrated } = calibration
  const unitMeta = getUnitMeta(unit)

  const selectedRoom =
    selection?.kind === 'room' ? rooms.find((r) => r.id === selection.id) : null
  const selectedWall =
    selection?.kind === 'wall' ? walls.find((w) => w.id === selection.id) : null
  const selectedOpening =
    selection?.kind === 'opening' ? openings.find((op) => op.id === selection.id) : null

  const totalRoomsAreaPx = rooms.reduce((sum, r) => sum + r.width * r.height, 0)
  const totalRoomsAreaReal =
    pixelsPerUnit > 0 ? totalRoomsAreaPx / (pixelsPerUnit * pixelsPerUnit) : 0

  return (
    <aside
      aria-label="Floor plan properties"
      className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
    >
      <div className="border-b border-slate-100 pb-3.5">
        <h3 className="text-sm font-bold tracking-wide text-slate-900 uppercase">
          Properties &amp; Scale
        </h3>
        <p className="mt-0.5 text-xs text-slate-500">
          Inspect and adjust selected rooms, walls, openings, and units.
        </p>
      </div>

      {/* Selected Room Properties */}
      {selectedRoom && (
        <div className="space-y-4 rounded-xl border border-blue-200/80 bg-blue-50/40 p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold tracking-wide text-blue-700 uppercase">
              Selected Room
            </span>
            <button
              type="button"
              onClick={() => onDeleteRoom(selectedRoom.id)}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
          </div>

          <div>
            <label htmlFor="room-name-input" className="block text-xs font-medium text-slate-700">
              Room name
            </label>
            <input
              id="room-name-input"
              type="text"
              value={selectedRoom.name}
              onChange={(e) => onUpdateRoom(selectedRoom.id, { name: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="room-type-select" className="block text-xs font-medium text-slate-700">
              Room type
            </label>
            <select
              id="room-type-select"
              value={selectedRoom.type}
              onChange={(e) => onUpdateRoom(selectedRoom.id, { type: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
            >
              {ROOM_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="room-length-input" className="block text-xs font-medium text-slate-700">
                Length ({unitMeta.short})
              </label>
              <input
                id="room-length-input"
                type="number"
                min="0.1"
                step="0.1"
                value={Number(pixelsToReal(selectedRoom.width, pixelsPerUnit).toFixed(2))}
                onChange={(e) => {
                  const val = Number(e.target.value)
                  if (Number.isFinite(val) && val > 0) {
                    onUpdateRoom(selectedRoom.id, {
                      width: Math.max(GRID_SIZE_PX, realToPixels(val, pixelsPerUnit)),
                    })
                  }
                }}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="room-width-input" className="block text-xs font-medium text-slate-700">
                Width ({unitMeta.short})
              </label>
              <input
                id="room-width-input"
                type="number"
                min="0.1"
                step="0.1"
                value={Number(pixelsToReal(selectedRoom.height, pixelsPerUnit).toFixed(2))}
                onChange={(e) => {
                  const val = Number(e.target.value)
                  if (Number.isFinite(val) && val > 0) {
                    onUpdateRoom(selectedRoom.id, {
                      height: Math.max(GRID_SIZE_PX, realToPixels(val, pixelsPerUnit)),
                    })
                  }
                }}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center justify-between rounded-lg bg-white px-3 py-2 text-xs ring-1 ring-slate-200/80">
            <span className="font-medium text-slate-500">Area</span>
            <span className="font-bold text-slate-900">
              {formatRealArea(selectedRoom.width, selectedRoom.height, pixelsPerUnit, unit)}
            </span>
          </div>
        </div>
      )}

      {/* Selected Wall Properties */}
      {selectedWall && (
        <div className="space-y-3 rounded-xl border border-blue-200/80 bg-blue-50/40 p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold tracking-wide text-blue-700 uppercase">
              Selected Wall
            </span>
            <button
              type="button"
              onClick={() => onDeleteWall(selectedWall.id)}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
          </div>

          <div className="flex items-center justify-between rounded-lg bg-white px-3 py-2 text-xs ring-1 ring-slate-200/80">
            <span className="font-medium text-slate-500">Wall length</span>
            <span className="font-bold text-slate-900">
              {formatRealLength(
                distanceBetween(
                  { x: selectedWall.x1, y: selectedWall.y1 },
                  { x: selectedWall.x2, y: selectedWall.y2 },
                ),
                pixelsPerUnit,
                unit,
              )}
            </span>
          </div>

          <div>
            <label htmlFor="wall-thickness-input" className="block text-xs font-medium text-slate-700">
              Wall thickness ({unitMeta.short})
            </label>
            <input
              id="wall-thickness-input"
              type="number"
              min="0.05"
              step="0.05"
              value={selectedWall.thickness}
              onChange={(e) => {
                const val = Number(e.target.value)
                if (Number.isFinite(val) && val > 0) {
                  onUpdateWall(selectedWall.id, { thickness: val })
                }
              }}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
            />
          </div>
        </div>
      )}

      {/* Selected Opening Properties */}
      {selectedOpening && (
        <div className="space-y-3 rounded-xl border border-blue-200/80 bg-blue-50/40 p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold tracking-wide text-blue-700 uppercase">
              Selected {selectedOpening.type === 'door' ? 'Door' : 'Window'}
            </span>
            <button
              type="button"
              onClick={() => onDeleteOpening(selectedOpening.id)}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
          </div>

          <div>
            <label htmlFor="opening-type-select" className="block text-xs font-medium text-slate-700">
              Opening type
            </label>
            <select
              id="opening-type-select"
              value={selectedOpening.type}
              onChange={(e) => onUpdateOpening(selectedOpening.id, { type: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
            >
              <option value="door">Door</option>
              <option value="window">Window</option>
            </select>
          </div>

          <div>
            <label htmlFor="opening-width-input" className="block text-xs font-medium text-slate-700">
              Opening width ({unitMeta.short})
            </label>
            <input
              id="opening-width-input"
              type="number"
              min="0.2"
              step="0.1"
              value={Number(pixelsToReal(selectedOpening.widthPx, pixelsPerUnit).toFixed(2))}
              onChange={(e) => {
                const val = Number(e.target.value)
                if (Number.isFinite(val) && val > 0) {
                  onUpdateOpening(selectedOpening.id, {
                    widthPx: Math.max(16, realToPixels(val, pixelsPerUnit)),
                  })
                }
              }}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
            />
          </div>
        </div>
      )}

      {/* Workspace Summary & Units */}
      <div className="space-y-3.5 border-t border-slate-100 pt-3">
        <div>
          <label htmlFor="editor-unit-select" className="block text-xs font-medium text-slate-700">
            Measurement units
          </label>
          <select
            id="editor-unit-select"
            value={unit}
            onChange={(e) => onChangeUnit(e.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
          >
            {UNITS.map((item) => (
              <option key={item} value={item}>
                {item} ({getUnitMeta(item).short})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="default-wall-thickness"
            className="block text-xs font-medium text-slate-700"
          >
            Default wall thickness ({unitMeta.short})
          </label>
          <input
            id="default-wall-thickness"
            type="number"
            min="0.05"
            step="0.05"
            value={defaultWallThickness}
            onChange={(e) => {
              const val = Number(e.target.value)
              if (Number.isFinite(val) && val > 0) {
                onChangeDefaultWallThickness(val)
              }
            }}
            className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
          />
        </div>

        <dl className="space-y-2 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 text-xs">
          <div className="flex items-center justify-between">
            <dt className="text-slate-500">Length &amp; Width</dt>
            <dd className="font-semibold text-slate-900">
              {selectedRoom
                ? `${formatRealLength(selectedRoom.width, pixelsPerUnit, unit)} × ${formatRealLength(selectedRoom.height, pixelsPerUnit, unit)}`
                : 'Select a room'}
            </dd>
          </div>
          <div className="flex items-center justify-between">
            <dt className="text-slate-500">Area</dt>
            <dd className="font-semibold text-slate-900">
              {selectedRoom
                ? formatRealArea(selectedRoom.width, selectedRoom.height, pixelsPerUnit, unit)
                : `${totalRoomsAreaReal.toFixed(1)} ${unitMeta.areaShort}`}
            </dd>
          </div>
          <div className="flex items-center justify-between">
            <dt className="text-slate-500">Walls / Rooms / Openings</dt>
            <dd className="font-semibold text-slate-900">
              {walls.length} / {rooms.length} / {openings.length}
            </dd>
          </div>
        </dl>

        <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <Ruler className="h-3.5 w-3.5 text-blue-600" />
              Scale Calibration
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                calibrated ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-200 text-slate-700'
              }`}
            >
              {calibrated ? 'Calibrated' : 'Default'}
            </span>
          </div>
          <p className="mt-1.5 text-xs text-slate-500">
            1 {unitMeta.short} = {pixelsPerUnit.toFixed(2)} px
          </p>
          <button
            type="button"
            onClick={onStartCalibrate}
            className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 transition-colors hover:bg-amber-100"
          >
            <Crosshair className="h-3.5 w-3.5" />
            Calibrate Two Points
          </button>
        </div>

        <div className="flex items-center gap-2 text-[11px] text-slate-400">
          <Layers className="h-3.5 w-3.5 shrink-0" />
          <span>Geometry stored as structured JSON in React state.</span>
        </div>
      </div>
    </aside>
  )
}
