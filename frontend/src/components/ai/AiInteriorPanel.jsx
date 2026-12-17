import { useState } from 'react'
import { Check, Eye, Loader2, Palette, Sparkles, X } from 'lucide-react'
import { generateAiInteriorDesign } from '../../services/aiApi'

const INTERIOR_THEMES = [
  'Modern',
  'Minimalist',
  'Contemporary',
  'Industrial',
  'Scandinavian',
  'Traditional',
  'Luxury',
]

export default function AiInteriorPanel({
  model,
  selectedRoomId,
  onSelectRoom,
  onPreviewProposal,
  onApplyProposal,
  onRejectProposal,
  applying,
}) {
  const [theme, setTheme] = useState('Modern')
  const [notes, setNotes] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)

  const rooms = model?.rooms || []

  async function handleGenerate() {
    if (!model?.model_id || loading) return
    setLoading(true)
    setError('')
    try {
      const res = await generateAiInteriorDesign(model.model_id, {
        theme,
        roomId: selectedRoomId || null,
        notes: notes.trim() || null,
      })
      setResult(res)
      onPreviewProposal?.(res.proposed_customization, `${res.theme} Interior Preview`)
    } catch (err) {
      setError(err.message || 'Interior design recommendation failed.')
    } finally {
      setLoading(false)
    }
  }

  if (!model) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-500">
        Select or generate a 3D model to explore AI Interior Design themes.
      </div>
    )
  }

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
        <Palette className="h-4 w-4 text-blue-600" />
        <h3 className="text-sm font-semibold text-slate-900">AI Interior Designer</h3>
      </div>

      {/* 7 Required Interior Themes */}
      <div>
        <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          Interior Theme
        </span>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {INTERIOR_THEMES.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setTheme(item)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                theme === item
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {item}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label htmlFor="interior-room-select" className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          Target Scope
        </label>
        <select
          id="interior-room-select"
          value={selectedRoomId || ''}
          onChange={(e) => onSelectRoom?.(e.target.value || '')}
          className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-blue-500"
        >
          <option value="">All Rooms</option>
          {rooms.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name} ({r.width_m.toFixed(1)}m × {r.length_m.toFixed(1)}m)
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="interior-notes" className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          Preferences (Optional)
        </label>
        <input
          id="interior-notes"
          type="text"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="e.g. light oak floor, cozy seating"
          className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-blue-500"
        />
      </div>

      <button
        type="button"
        disabled={loading}
        onClick={handleGenerate}
        className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
      >
        {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
        {loading ? 'Generating Concept...' : `Generate ${theme} Concept`}
      </button>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {error}
        </div>
      )}

      {result && (
        <div className="space-y-3 border-t border-slate-100 pt-3 text-xs">
          <p className="leading-relaxed text-slate-700">{result.summary}</p>

          {/* Palette Swatches */}
          {result.palette?.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {result.palette.map((sw, idx) => (
                <div
                  key={`${sw.name}-${idx}`}
                  className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2 py-1"
                >
                  <span
                    className="h-3.5 w-3.5 rounded-full border border-slate-300"
                    style={{ backgroundColor: sw.hex }}
                  />
                  <span className="text-[11px] font-medium text-slate-700">{sw.name}</span>
                </div>
              ))}
            </div>
          )}

          {/* Room Recommendations */}
          <div className="max-h-48 space-y-2 overflow-y-auto">
            {result.room_recommendations?.map((rec) => (
              <div key={rec.room_id} className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">{rec.room_name}</span>
                  <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 ring-1 ring-slate-200">
                    {rec.recommended_floor_material}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-600">{rec.layout_notes}</p>
                {rec.suggested_furniture?.length > 0 && (
                  <p className="mt-1 text-[10px] text-slate-500">
                    Furniture: {rec.suggested_furniture.join(', ')}
                  </p>
                )}
              </div>
            ))}
          </div>

          {result.warnings?.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-800">
              {result.warnings.map((w, i) => (
                <p key={i}>• {w}</p>
              ))}
            </div>
          )}

          {/* Non-destructive Approval Controls */}
          <div className="flex flex-wrap gap-1.5 rounded-lg border border-blue-200 bg-blue-50/80 p-2.5">
            <button
              type="button"
              onClick={() =>
                onPreviewProposal?.(result.proposed_customization, `${result.theme} Interior Preview`)
              }
              className="inline-flex items-center gap-1 rounded bg-white px-2.5 py-1.5 text-xs font-medium text-blue-700 ring-1 ring-blue-300 hover:bg-blue-100"
            >
              <Eye className="h-3.5 w-3.5" /> Preview in 3D
            </button>
            <button
              type="button"
              disabled={applying}
              onClick={() => {
                onApplyProposal?.(result.proposed_customization)
              }}
              className="inline-flex items-center gap-1 rounded bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
            >
              <Check className="h-3.5 w-3.5" /> Approve &amp; Apply
            </button>
            <button
              type="button"
              onClick={() => {
                onRejectProposal?.()
                setResult(null)
              }}
              className="inline-flex items-center gap-1 rounded bg-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-300"
            >
              <X className="h-3.5 w-3.5" /> Reject
            </button>
          </div>
          <p className="text-[10px] text-slate-500">{result.provider_info?.disclaimer}</p>
        </div>
      )}
    </div>
  )
}
