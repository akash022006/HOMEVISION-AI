import { useState } from 'react'
import { Building2, Camera, Check, Eye, Loader2, ShieldCheck, Sparkles, X } from 'lucide-react'
import { analyzeModelArchitecture, generateAiVisualization } from '../../services/aiApi'

export default function AiInsightsPanel({
  model,
  selectedRoomId,
  onPreviewProposal,
  onApplyProposal,
  onRejectProposal,
  applying,
}) {
  const [focus, setFocus] = useState('')
  const [analyzing, setAnalyzing] = useState(false)
  const [insights, setInsights] = useState(null)
  const [insightsError, setInsightsError] = useState('')

  const [preferredMood, setPreferredMood] = useState('')
  const [visualizing, setVisualizing] = useState(false)
  const [visResult, setVisResult] = useState(null)
  const [visError, setVisError] = useState('')

  async function handleAnalyze() {
    if (!model?.model_id || analyzing) return
    setAnalyzing(true)
    setInsightsError('')
    try {
      const res = await analyzeModelArchitecture(model.model_id, {
        focus: focus.trim() || null,
        selectedRoomId: selectedRoomId || null,
      })
      setInsights(res)
    } catch (err) {
      setInsightsError(err.message || 'Architectural analysis failed.')
    } finally {
      setAnalyzing(false)
    }
  }

  async function handleVisualize() {
    if (!model?.model_id || visualizing) return
    setVisualizing(true)
    setVisError('')
    try {
      const res = await generateAiVisualization(model.model_id, {
        preferredMood: preferredMood.trim() || null,
        generateConceptImage: false,
      })
      setVisResult(res)
      onPreviewProposal?.(res.proposed_customization_patch, 'AI Exterior Visualization Preview')
    } catch (err) {
      setVisError(err.message || 'Visualization assistant failed.')
    } finally {
      setVisualizing(false)
    }
  }

  if (!model) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-500">
        Select or generate a 3D model to inspect Architectural Insights and Visualization Guidance.
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* Architectural Layout Assistant */}
      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
          <Building2 className="h-4 w-4 text-blue-600" />
          <h3 className="text-sm font-semibold text-slate-900">Architectural Insights</h3>
        </div>

        <div>
          <label htmlFor="insights-focus-input" className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Review Focus (Optional)
          </label>
          <input
            id="insights-focus-input"
            type="text"
            value={focus}
            onChange={(e) => setFocus(e.target.value)}
            placeholder="e.g. daylight, bedroom sizes, accessibility"
            className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-blue-500"
          />
        </div>

        <button
          type="button"
          disabled={analyzing}
          onClick={handleAnalyze}
          className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
        >
          {analyzing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
          {analyzing ? 'Analyzing Geometry...' : 'Analyze Floor Plan & 3D Layout'}
        </button>

        {insightsError && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {insightsError}
          </div>
        )}

        {insights && (
          <div className="space-y-3 border-t border-slate-100 pt-3 text-xs">
            {/* Explicitly Verified Section */}
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-2.5">
              <div className="flex items-center gap-1.5 font-semibold text-emerald-900">
                <ShieldCheck className="h-3.5 w-3.5" />
                Verified Model Geometry
              </div>
              <p className="mt-1 text-[11px] text-emerald-800">
                {insights.verified_metrics.total_floor_area_sqm.toFixed(1)} m² total across{' '}
                {insights.verified_metrics.room_count} rooms · {insights.verified_metrics.wall_count}{' '}
                walls · {insights.verified_metrics.door_count} doors ·{' '}
                {insights.verified_metrics.window_count} windows.
              </p>
            </div>

            <p className="leading-relaxed text-slate-700">{insights.summary}</p>

            {/* AI Advisory Findings */}
            {insights.efficiency_findings?.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  AI Advisory Findings
                </p>
                {insights.efficiency_findings.map((f) => (
                  <div key={f.id} className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{f.category}</span>
                      <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700">
                        AI Suggestion
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] font-medium text-emerald-700">
                      Measured: {f.verified_measurement}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-800">{f.suggestion}</p>
                    <p className="mt-0.5 text-[11px] text-slate-500">{f.explanation}</p>
                  </div>
                ))}
              </div>
            )}

            {/* Circulation & Accessibility */}
            {insights.circulation_and_accessibility?.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Circulation &amp; Accessibility
                </p>
                {insights.circulation_and_accessibility.map((c) => (
                  <div key={c.id} className="rounded-lg border border-slate-200 p-2.5">
                    <p className="font-semibold text-slate-800">{c.issue}</p>
                    <p className="mt-0.5 text-[11px] text-slate-600">{c.recommendation}</p>
                    <p className="mt-0.5 text-[10px] text-slate-500">Verified: {c.verified_context}</p>
                  </div>
                ))}
              </div>
            )}

            {/* Before / After Suggestions */}
            {insights.before_after_suggestions?.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Before / After Design Concepts
                </p>
                {insights.before_after_suggestions.map((b) => (
                  <div key={b.id} className="rounded-lg border border-slate-200 bg-slate-50/40 p-2.5">
                    <p className="font-semibold text-slate-900">{b.target}</p>
                    <p className="mt-1 text-[11px] text-slate-600">
                      <span className="font-semibold text-slate-700">Before:</span> {b.before_state}
                    </p>
                    <p className="mt-0.5 text-[11px] text-blue-800">
                      <span className="font-semibold">After (AI):</span> {b.after_suggestion}
                    </p>
                  </div>
                ))}
              </div>
            )}

            <p className="text-[10px] text-slate-500">{insights.provider_info?.disclaimer}</p>
          </div>
        )}
      </section>

      {/* AI Visualization Assistant */}
      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
          <Camera className="h-4 w-4 text-blue-600" />
          <h3 className="text-sm font-semibold text-slate-900">AI Visualization Assistant</h3>
        </div>

        <div>
          <label htmlFor="vis-mood-input" className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Preferred Mood / Time of Day
          </label>
          <input
            id="vis-mood-input"
            type="text"
            value={preferredMood}
            onChange={(e) => setPreferredMood(e.target.value)}
            placeholder="e.g. Evening twilight, warm Nordic"
            className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-blue-500"
          />
        </div>

        <button
          type="button"
          disabled={visualizing}
          onClick={handleVisualize}
          className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
        >
          {visualizing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
          {visualizing ? 'Analyzing Exterior...' : 'Recommend Exterior & Lighting'}
        </button>

        {visError && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {visError}
          </div>
        )}

        {visResult && (
          <div className="space-y-2.5 border-t border-slate-100 pt-3 text-xs">
            <p className="font-semibold text-slate-900">{visResult.exterior_style}</p>
            <p className="text-[11px] text-slate-700">
              <span className="font-semibold">Roof:</span> {visResult.roof_recommendation}
            </p>
            <p className="text-[11px] text-slate-700">
              <span className="font-semibold">Lighting:</span> {visResult.lighting_recommendation}
            </p>
            <p className="text-[11px] text-slate-700">
              <span className="font-semibold">Finishes:</span> {visResult.exterior_finishes}
            </p>

            <div className="rounded-lg bg-slate-900 p-2.5 text-[11px] text-slate-100">
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-blue-300">
                Visualization Prompt
              </p>
              {visResult.visualization_prompt}
            </div>

            {visResult.concept_image_data_url && (
              <div className="overflow-hidden rounded-lg border border-slate-200">
                <img
                  src={visResult.concept_image_data_url}
                  alt="AI Concept Render"
                  className="w-full object-cover"
                />
              </div>
            )}

            <p className="text-[10px] text-slate-500">{visResult.image_generation_note}</p>

            <div className="flex flex-wrap gap-1.5 rounded-lg border border-blue-200 bg-blue-50/80 p-2.5">
              <button
                type="button"
                onClick={() =>
                  onPreviewProposal?.(
                    visResult.proposed_customization_patch,
                    'AI Exterior Visualization Preview',
                  )
                }
                className="inline-flex items-center gap-1 rounded bg-white px-2.5 py-1.5 text-xs font-medium text-blue-700 ring-1 ring-blue-300 hover:bg-blue-100"
              >
                <Eye className="h-3.5 w-3.5" /> Preview Exterior
              </button>
              <button
                type="button"
                disabled={applying}
                onClick={() => onApplyProposal?.(visResult.proposed_customization_patch)}
                className="inline-flex items-center gap-1 rounded bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
              >
                <Check className="h-3.5 w-3.5" /> Approve &amp; Apply
              </button>
              <button
                type="button"
                onClick={() => {
                  onRejectProposal?.()
                  setVisResult(null)
                }}
                className="inline-flex items-center gap-1 rounded bg-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-300"
              >
                <X className="h-3.5 w-3.5" /> Reject
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
