import { Ruler, X } from 'lucide-react'
import { useState } from 'react'
import { distanceBetween } from '../../services/floorPlanGeometry'

const UNITS = ['Feet', 'Inches', 'Metres']

export default function CalibrationModal({ points, defaultUnit, onApply, onCancel }) {
  const [distance, setDistance] = useState('')
  const [unit, setUnit] = useState(defaultUnit || 'Feet')
  const [error, setError] = useState('')

  if (!points || !points.p1 || !points.p2) {
    return null
  }

  const pixelDistance = distanceBetween(points.p1, points.p2)

  const handleSubmit = (event) => {
    event.preventDefault()
    const parsed = Number(distance)
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setError('Enter a valid positive distance between the two points.')
      return
    }
    onApply(parsed, unit)
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="calibration-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
              <Ruler className="h-5 w-5" />
            </div>
            <div>
              <h3 id="calibration-modal-title" className="text-base font-bold text-slate-900">
                Calibrate Floor Plan Scale
              </h3>
              <p className="text-xs text-slate-500">
                Measured span: {pixelDistance.toFixed(1)} px
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onCancel}
            aria-label="Close calibration dialog"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="calibration-distance" className="block text-sm font-medium text-slate-700">
              Actual real-world distance between these two points
            </label>
            <input
              id="calibration-distance"
              type="number"
              min="0.01"
              step="any"
              autoFocus
              value={distance}
              onChange={(e) => {
                setDistance(e.target.value)
                setError('')
              }}
              placeholder="e.g., 12"
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-500/15 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="calibration-unit" className="block text-sm font-medium text-slate-700">
              Measurement unit
            </label>
            <select
              id="calibration-unit"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
            >
              {UNITS.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </div>

          {error && <p className="text-xs font-medium text-rose-600">{error}</p>}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
            >
              Apply Scale
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
