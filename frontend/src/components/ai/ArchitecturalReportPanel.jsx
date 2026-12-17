import { useState } from 'react'
import { Download, FileJson, FileSpreadsheet, Loader2, Printer } from 'lucide-react'
import {
  downloadArchitecturalReportPdf,
  fetchArchitecturalReport,
} from '../../services/aiApi'

export default function ArchitecturalReportPanel({ model }) {
  const [loading, setLoading] = useState(false)
  const [downloadingPdf, setDownloadingPdf] = useState(false)
  const [report, setReport] = useState(null)
  const [error, setError] = useState('')

  async function handleGenerateReport() {
    if (!model?.model_id || loading) return
    setLoading(true)
    setError('')
    try {
      const data = await fetchArchitecturalReport(model.model_id)
      setReport(data)
    } catch (err) {
      setError(err.message || 'Failed to generate architectural report.')
    } finally {
      setLoading(false)
    }
  }

  async function handleDownloadPdf() {
    if (!model?.model_id || downloadingPdf) return
    setDownloadingPdf(true)
    setError('')
    try {
      await downloadArchitecturalReportPdf(model.model_id)
    } catch (err) {
      setError(err.message || 'Failed to download PDF report.')
    } finally {
      setDownloadingPdf(false)
    }
  }

  function handleDownloadJson() {
    if (!report) return
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${report.model_id}-report.json`
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }

  if (!model) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-500">
        Select or generate a 3D model to produce its Architectural Summary Report and Cost Estimate.
      </div>
    )
  }

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
        <FileSpreadsheet className="h-4 w-4 text-blue-600" />
        <h3 className="text-sm font-semibold text-slate-900">Architectural Report</h3>
      </div>

      <button
        type="button"
        disabled={loading}
        onClick={handleGenerateReport}
        className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
      >
        {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSpreadsheet className="h-3.5 w-3.5" />}
        {loading ? 'Generating Report...' : report ? 'Refresh Report' : 'Generate Architectural Report'}
      </button>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {error}
        </div>
      )}

      {report && (
        <div className="space-y-3 border-t border-slate-100 pt-3 text-xs">
          {/* Spatial Summary */}
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg bg-slate-50 p-2.5">
              <p className="text-[10px] uppercase text-slate-500">Total Floor Area</p>
              <p className="mt-0.5 text-sm font-bold text-slate-900">
                {report.total_floor_area_sqm.toFixed(1)} m²
              </p>
              <p className="text-[10px] text-slate-500">
                {report.total_floor_area_sqft.toFixed(0)} sq ft
              </p>
            </div>
            <div className="rounded-lg bg-blue-50 p-2.5">
              <p className="text-[10px] uppercase text-blue-700">Est. Finish Budget</p>
              <p className="mt-0.5 text-sm font-bold text-blue-900">
                ${report.estimated_total_cost_usd.toLocaleString()}
              </p>
              <p className="text-[10px] text-blue-700">Preliminary USD</p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 text-[11px] text-slate-600">
            <span>Rooms: <strong>{report.room_count}</strong></span>
            <span>Walls: <strong>{report.wall_count}</strong></span>
            <span>Doors: <strong>{report.door_count}</strong></span>
            <span>Windows: <strong>{report.window_count}</strong></span>
            <span>Furniture: <strong>{report.furniture_inventory.length}</strong></span>
          </div>

          {/* Room Schedule */}
          <div className="max-h-40 overflow-y-auto rounded-lg border border-slate-200">
            <table className="w-full text-left text-[11px]">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-2 py-1.5 font-medium">Room</th>
                  <th className="px-2 py-1.5 font-medium">Size</th>
                  <th className="px-2 py-1.5 text-right font-medium">Area</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.rooms.map((r) => (
                  <tr key={r.id}>
                    <td className="px-2 py-1 font-medium text-slate-800">{r.name}</td>
                    <td className="px-2 py-1 text-slate-600">
                      {r.width_m.toFixed(1)}×{r.length_m.toFixed(1)}m
                    </td>
                    <td className="px-2 py-1 text-right text-slate-700">{r.area_sqm.toFixed(1)} m²</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Material Quantities & Cost Estimates */}
          <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 p-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Cost &amp; Material Breakdown
            </p>
            {report.approximate_cost_estimates.map((line, i) => (
              <div key={i} className="flex items-center justify-between gap-2 text-[11px]">
                <span className="truncate text-slate-700">
                  {line.item} <span className="text-slate-400">({line.quantity_summary})</span>
                </span>
                <span className="shrink-0 font-semibold text-slate-900">
                  ${line.estimated_cost_usd.toLocaleString()}
                </span>
              </div>
            ))}
          </div>

          {/* Transparent Assumptions & Disclaimer */}
          <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-2.5 text-[10px] text-amber-900">
            <p className="font-semibold">Assumptions &amp; Disclaimer</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {report.assumptions.slice(0, 3).map((a, idx) => (
                <li key={idx}>{a}</li>
              ))}
            </ul>
            <p className="mt-1.5 font-medium">{report.disclaimer}</p>
          </div>

          {/* Export Actions */}
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              disabled={downloadingPdf}
              onClick={handleDownloadPdf}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
            >
              <Download className="h-3.5 w-3.5" />
              {downloadingPdf ? 'PDF...' : 'Download PDF'}
            </button>
            <button
              type="button"
              onClick={handleDownloadJson}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <FileJson className="h-3.5 w-3.5" /> JSON
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Printer className="h-3.5 w-3.5" /> Print
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
