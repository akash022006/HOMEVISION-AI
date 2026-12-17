import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  Loader2,
  RefreshCw,
  ScanSearch,
  Sparkles,
  X,
} from 'lucide-react'
import { useState } from 'react'

export default function AnalysisResultsPanel({
  hasImage,
  isImageSupported,
  isAnalyzing,
  error,
  result,
  onAnalyze,
}) {
  const [showFullImage, setShowFullImage] = useState(false)

  return (
    <section
      aria-label="AI Floor Plan Analysis"
      className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6"
    >
      <div className="flex flex-col justify-between gap-4 border-b border-slate-100 pb-4 sm:flex-row sm:items-center">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
            <ScanSearch className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900">
              AI Floor Plan Analysis (OpenCV)
            </h3>
            <p className="text-xs text-slate-500">
              Detects candidate wall lines, enclosed regions, heuristic openings, and unreadable
              dimension boxes.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onAnalyze}
          disabled={!hasImage || !isImageSupported || isAnalyzing}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-500"
        >
          {isAnalyzing ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Analyzing...
            </>
          ) : result ? (
            <>
              <RefreshCw className="h-4 w-4" />
              Re-analyze
            </>
          ) : (
            <>
              <Sparkles className="h-4 w-4" />
              Analyze Floor Plan
            </>
          )}
        </button>
      </div>

      {!hasImage && (
        <p className="mt-4 text-xs text-slate-500">
          Upload a JPG, JPEG, or PNG floor plan image to enable OpenCV analysis.
        </p>
      )}

      {hasImage && !isImageSupported && (
        <p className="mt-4 text-xs text-amber-700">
          AI analysis currently accepts JPG, JPEG, and PNG images. Upload a raster image to analyze.
        </p>
      )}

      {isAnalyzing && (
        <div
          role="status"
          className="mt-4 flex items-center gap-3 rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-3 text-sm text-blue-800"
        >
          <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
          <span>Running grayscale preprocessing, Hough wall detection, and contour analysis...</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <AlertTriangle className="mt-0.5 h-4.5 w-4.5 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {result && (
        <div className="mt-5 grid gap-6 lg:grid-cols-2">
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              Analysis complete ({result.image_dimensions.width} × {result.image_dimensions.height}{' '}
              px · Overall confidence {Math.round(result.confidence.overall * 100)}%)
            </div>

            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                <dt className="text-[11px] font-medium text-slate-500">Wall Segments</dt>
                <dd className="mt-1 text-lg font-bold text-slate-900">{result.walls.length}</dd>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                <dt className="text-[11px] font-medium text-slate-500">Possible Rooms</dt>
                <dd className="mt-1 text-lg font-bold text-slate-900">{result.rooms.length}</dd>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                <dt className="text-[11px] font-medium text-slate-500">Doors (Uncertain)</dt>
                <dd className="mt-1 text-lg font-bold text-slate-900">{result.doors.length}</dd>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                <dt className="text-[11px] font-medium text-slate-500">Windows (Uncertain)</dt>
                <dd className="mt-1 text-lg font-bold text-slate-900">{result.windows.length}</dd>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                <dt className="text-[11px] font-medium text-slate-500">Text/Dim Boxes</dt>
                <dd className="mt-1 text-lg font-bold text-slate-900">
                  {result.extracted_labels.length}
                </dd>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                <dt className="text-[11px] font-medium text-slate-500">Wall Confidence</dt>
                <dd className="mt-1 text-lg font-bold text-slate-900">
                  {Math.round(result.confidence.walls * 100)}%
                </dd>
              </div>
            </dl>

            {result.warnings.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
                <h4 className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-amber-900 uppercase">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                  Detection Warnings
                </h4>
                <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-amber-800">
                  {result.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold tracking-wide text-slate-700 uppercase">
                Annotated Debug Output
              </h4>
              <button
                type="button"
                onClick={() => setShowFullImage(true)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700"
              >
                <Eye className="h-3.5 w-3.5" />
                Enlarge
              </button>
            </div>
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
              <img
                src={result.annotated_image_data_url}
                alt="Annotated floor plan analysis output"
                className="max-h-72 w-full object-contain"
              />
            </div>
          </div>
        </div>
      )}

      {showFullImage && result && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Annotated floor plan full view"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
        >
          <div className="relative max-h-[90vh] w-full max-w-5xl overflow-auto rounded-2xl bg-white p-4 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900">Annotated Floor Plan Output</h4>
              <button
                type="button"
                onClick={() => setShowFullImage(false)}
                aria-label="Close annotated image preview"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img
              src={result.annotated_image_data_url}
              alt="Annotated floor plan full preview"
              className="mx-auto max-h-[78vh] w-auto rounded-lg object-contain"
            />
          </div>
        </div>
      )}
    </section>
  )
}
