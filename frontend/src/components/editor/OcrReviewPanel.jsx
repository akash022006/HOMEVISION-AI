import {
  AlertTriangle,
  Check,
  CheckCircle2,
  FileText,
  Loader2,
  ScanText,
  Sparkles,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { ROOM_TYPES } from '../../services/floorPlanGeometry'

function confidenceBadge(score) {
  const pct = Math.round((score || 0) * 100)
  if (pct >= 80) {
    return {
      pct,
      cls: 'border-emerald-200 bg-emerald-50 text-emerald-700',
      label: 'High',
    }
  }
  if (pct >= 55) {
    return {
      pct,
      cls: 'border-amber-200 bg-amber-50 text-amber-800',
      label: 'Medium',
    }
  }
  return {
    pct,
    cls: 'border-rose-200 bg-rose-50 text-rose-700',
    label: 'Low',
  }
}

export default function OcrReviewPanel({
  hasImage,
  isImageSupported,
  imageUrl,
  isRunning,
  error,
  recognition,
  ocrEngine,
  onChangeEngine,
  onRunOcr,
  onApplyApproved,
}) {
  const [annotationsState, setAnnotationsState] = useState([])
  const [roomsState, setRoomsState] = useState([])
  const [includeWalls, setIncludeWalls] = useState(true)
  const [includeOpenings, setIncludeOpenings] = useState(true)
  const [applyCalibration, setApplyCalibration] = useState(false)
  const [mergeWithExisting, setMergeWithExisting] = useState(true)
  const [highlightedId, setHighlightedId] = useState(null)
  const [appliedMessage, setAppliedMessage] = useState('')

  useEffect(() => {
    if (!recognition) {
      setAnnotationsState([])
      setRoomsState([])
      setApplyCalibration(false)
      setAppliedMessage('')
      return
    }
    setAnnotationsState(
      (recognition.annotations || []).map((a) => ({
        ...a,
        editedText: a.text || '',
        status: a.readable && a.confidence >= 0.75 ? 'approved' : 'pending',
      })),
    )
    setRoomsState(
      (recognition.rooms || []).map((r) => ({
        ...r,
        editedName: r.suggested_name || 'Room',
        editedType: ROOM_TYPES.includes(r.suggested_type) ? r.suggested_type : 'Other',
        status: r.needs_review ? 'pending' : 'approved',
      })),
    )
    setIncludeWalls((recognition.walls || []).length > 0)
    setIncludeOpenings((recognition.doors || []).length + (recognition.windows || []).length > 0)
    // Never silently approve conflicting or unverified OCR calibration!
    setApplyCalibration(false)
    setAppliedMessage('')
  }, [recognition])

  const updateAnnotation = (id, patch) => {
    setAnnotationsState((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)))
  }

  const updateRoom = (id, patch) => {
    setRoomsState((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  }

  const approvedRooms = roomsState.filter((r) => r.status === 'approved' || r.status === 'corrected')
  const approvedAnnotationCount = annotationsState.filter(
    (a) => a.status === 'approved' || a.status === 'corrected',
  ).length

  const handleApplyToEditor = () => {
    if (!recognition) return
    onApplyApproved?.({
      recognition,
      approvedRooms,
      approvedWalls: includeWalls ? recognition.walls || [] : [],
      approvedOpenings: includeOpenings
        ? [...(recognition.doors || []), ...(recognition.windows || [])]
        : [],
      applySuggestedCalibration: applyCalibration,
      mergeWithExisting,
    })
    setAppliedMessage(
      `Applied ${approvedRooms.length} room(s), ${includeWalls ? recognition.walls.length : 0} wall(s), and ${
        includeOpenings ? recognition.doors.length + recognition.windows.length : 0
      } opening(s) into the 2D Editor.`,
    )
  }

  return (
    <section
      aria-label="OCR & Floor Plan Recognition"
      className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6"
    >
      <div className="flex flex-col justify-between gap-4 border-b border-slate-100 pb-4 sm:flex-row sm:items-center">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
            <ScanText className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900">
              OCR &amp; Architectural Recognition (Step 11)
            </h3>
            <p className="text-xs text-slate-500">
              Preprocess blueprint, extract room labels, dimensions &amp; scales, review low-confidence tags, and import verified geometry.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="ocr-engine-select" className="sr-only">
            OCR Provider
          </label>
          <select
            id="ocr-engine-select"
            value={ocrEngine}
            onChange={(e) => onChangeEngine?.(e.target.value)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700"
          >
            <option value="auto">Auto (Best Available)</option>
            <option value="gemini_vision">Gemini Vision OCR</option>
            <option value="tesseract">Tesseract OCR</option>
            <option value="none">Region Boxes Only</option>
          </select>

          <button
            type="button"
            disabled={!hasImage || !isImageSupported || isRunning}
            onClick={onRunOcr}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-500"
          >
            {isRunning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {isRunning ? 'Extracting OCR...' : recognition ? 'Re-run OCR Review' : 'Run OCR Recognition'}
          </button>
        </div>
      </div>

      {!hasImage && (
        <p className="mt-4 text-xs text-slate-500">
          Upload a JPG, JPEG, or PNG floor plan image to run OCR preprocessing and recognition.
        </p>
      )}

      {isRunning && (
        <div
          role="status"
          className="mt-4 flex items-center gap-3 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-3 text-sm text-indigo-800"
        >
          <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
          <span>Running deskew, denoising, contrast enhancement, OCR extraction, and scale checks...</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {recognition && (
        <div className="mt-5 space-y-5">
          {/* Preprocessing & Recognition Telemetry */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 px-4 py-2.5 text-xs text-slate-700">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-slate-900">Engine:</span>
              <span className="rounded bg-white px-2 py-0.5 font-mono text-[11px] ring-1 ring-slate-200">
                {recognition.ocr_engine_used}
              </span>
              <span className="font-semibold text-slate-900">Skew:</span>
              <span>{recognition.preprocessing?.skew_angle_deg?.toFixed(2)}°</span>
              <span className="font-semibold text-slate-900">Steps:</span>
              <span>{(recognition.preprocessing?.steps_applied || []).join(' → ')}</span>
            </div>
            <span className="font-semibold text-slate-800">
              {approvedRooms.length}/{roomsState.length} rooms approved · {approvedAnnotationCount}/{annotationsState.length} OCR tags accepted
            </span>
          </div>

          {/* Conflict Warnings */}
          {(recognition.dimension_conflicts || []).length > 0 && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-900"
            >
              <p className="flex items-center gap-1.5 font-bold uppercase">
                <AlertTriangle className="h-4 w-4 text-rose-600" />
                Dimension Conflict Detected — Manual Verification Required
              </p>
              <ul className="mt-1.5 list-disc space-y-1 pl-4">
                {recognition.dimension_conflicts.map((c) => (
                  <li key={c.id}>{c.message}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Split Review Canvas + Editable OCR Lists */}
          <div className="grid gap-5 lg:grid-cols-2">
            {/* Interactive Original Image + Detected OCR Bounding Boxes */}
            <div className="space-y-2">
              <p className="text-xs font-bold tracking-wide text-slate-700 uppercase">
                Original Floor Plan &amp; OCR Overlays
              </p>
              <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
                <svg
                  viewBox={`0 0 ${recognition.image_dimensions.width} ${recognition.image_dimensions.height}`}
                  className="max-h-96 w-full bg-white"
                  role="img"
                  aria-label="OCR bounding boxes overlay"
                >
                  {imageUrl && (
                    <image
                      href={imageUrl}
                      x={0}
                      y={0}
                      width={recognition.image_dimensions.width}
                      height={recognition.image_dimensions.height}
                    />
                  )}
                  {roomsState.map((room) => {
                    const rejected = room.status === 'rejected'
                    return (
                      <g
                        key={room.id}
                        onClick={() => setHighlightedId(room.id)}
                        className="cursor-pointer"
                      >
                        <rect
                          x={room.bbox.x}
                          y={room.bbox.y}
                          width={room.bbox.width}
                          height={room.bbox.height}
                          fill={rejected ? 'rgba(225,29,72,0.08)' : 'rgba(16,185,129,0.14)'}
                          stroke={rejected ? '#e11d48' : highlightedId === room.id ? '#2563eb' : '#059669'}
                          strokeWidth={highlightedId === room.id ? 4 : 2}
                        />
                      </g>
                    )
                  })}
                  {annotationsState.map((ann) => {
                    const b = ann.bbox
                    const isRejected = ann.status === 'rejected'
                    return (
                      <g
                        key={ann.id}
                        onClick={() => setHighlightedId(ann.id)}
                        className="cursor-pointer"
                      >
                        <rect
                          x={b.x}
                          y={b.y}
                          width={b.width}
                          height={b.height}
                          fill={isRejected ? 'rgba(148,163,184,0.18)' : 'rgba(99,102,241,0.16)'}
                          stroke={isRejected ? '#94a3b8' : highlightedId === ann.id ? '#2563eb' : '#4f46e5'}
                          strokeDasharray={ann.status === 'pending' ? '4 2' : undefined}
                          strokeWidth={2}
                        />
                      </g>
                    )
                  })}
                </svg>
              </div>

              {/* Scale & Calibration Approval Card */}
              {recognition.suggested_calibration && (
                <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3.5 text-xs">
                  <label className="flex cursor-pointer items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={applyCalibration}
                      onChange={(e) => setApplyCalibration(e.target.checked)}
                      className="mt-0.5 accent-blue-600"
                    />
                    <div>
                      <p className="font-semibold text-blue-950">
                        Approve estimated scale calibration:{' '}
                        {recognition.suggested_calibration.pixels_per_meter?.toFixed(1)} px/m (
                        {recognition.suggested_calibration.pixels_per_unit?.toFixed(1)} px/{recognition.suggested_calibration.unit})
                      </p>
                      <p className="text-[11px] text-blue-800">
                        {recognition.suggested_calibration.source_description}
                      </p>
                    </div>
                  </label>
                </div>
              )}
            </div>

            {/* Editable Rooms & OCR Extracted Annotations */}
            <div className="space-y-4">
              {/* Recognized Rooms Table */}
              <div>
                <h4 className="mb-2 text-xs font-bold tracking-wide text-slate-700 uppercase">
                  Recognized Rooms ({roomsState.length})
                </h4>
                <div className="max-h-52 space-y-2 overflow-y-auto pr-1">
                  {roomsState.map((room) => {
                    const badge = confidenceBadge(room.confidence)
                    return (
                      <div
                        key={room.id}
                        className={`rounded-xl border p-2.5 text-xs ${
                          room.status === 'rejected'
                            ? 'border-slate-200 bg-slate-50 opacity-60'
                            : 'border-slate-200 bg-white'
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            aria-label={`Room label ${room.id}`}
                            value={room.editedName}
                            onChange={(e) =>
                              updateRoom(room.id, { editedName: e.target.value, status: 'corrected' })
                            }
                            className="min-w-28 flex-1 rounded-lg border border-slate-200 px-2 py-1 text-xs font-semibold text-slate-900"
                          />
                          <select
                            aria-label={`Room type ${room.id}`}
                            value={room.editedType}
                            onChange={(e) =>
                              updateRoom(room.id, { editedType: e.target.value, status: 'corrected' })
                            }
                            className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-800"
                          >
                            {ROOM_TYPES.map((t) => (
                              <option key={t} value={t}>
                                {t}
                              </option>
                            ))}
                          </select>
                          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${badge.cls}`}>
                            {badge.pct}% ({badge.label})
                          </span>
                          <button
                            type="button"
                            aria-label={`Approve room ${room.id}`}
                            onClick={() => updateRoom(room.id, { status: 'approved' })}
                            className={`rounded p-1 ${
                              room.status === 'approved' || room.status === 'corrected'
                                ? 'bg-emerald-600 text-white'
                                : 'bg-slate-100 text-slate-600 hover:bg-emerald-100'
                            }`}
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Reject room ${room.id}`}
                            onClick={() => updateRoom(room.id, { status: 'rejected' })}
                            className={`rounded p-1 ${
                              room.status === 'rejected'
                                ? 'bg-rose-600 text-white'
                                : 'bg-slate-100 text-slate-600 hover:bg-rose-100'
                            }`}
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        {room.detected_dimensions_text && (
                          <p className="mt-1 text-[11px] text-slate-500">
                            Associated dimension: <strong>{room.detected_dimensions_text}</strong>
                          </p>
                        )}
                      </div>
                    )
                  })}
                  {roomsState.length === 0 && (
                    <p className="text-xs text-slate-500">No enclosed room regions detected.</p>
                  )}
                </div>
              </div>

              {/* Extracted Text / Measurements Review */}
              <div>
                <h4 className="mb-2 text-xs font-bold tracking-wide text-slate-700 uppercase">
                  Extracted Text, Measurements &amp; Labels ({annotationsState.length})
                </h4>
                <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                  {annotationsState.map((ann) => {
                    const badge = confidenceBadge(ann.confidence)
                    return (
                      <div
                        key={ann.id}
                        className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                      >
                        <FileText className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
                        <input
                          type="text"
                          aria-label={`Edit OCR text ${ann.id}`}
                          value={ann.editedText}
                          placeholder={ann.readable ? '' : 'Unreadable (enter manually)'}
                          onChange={(e) =>
                            updateAnnotation(ann.id, {
                              editedText: e.target.value,
                              status: 'corrected',
                            })
                          }
                          className="min-w-28 flex-1 rounded border border-slate-200 px-2 py-0.5 text-xs text-slate-900"
                        />
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                          {ann.category}
                        </span>
                        <span className={`rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${badge.cls}`}>
                          {badge.pct}%
                        </span>
                        <button
                          type="button"
                          aria-label={`Approve OCR ${ann.id}`}
                          onClick={() => updateAnnotation(ann.id, { status: 'approved' })}
                          className={`rounded p-1 ${
                            ann.status === 'approved' || ann.status === 'corrected'
                              ? 'bg-emerald-600 text-white'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          <Check className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Reject OCR ${ann.id}`}
                          onClick={() => updateAnnotation(ann.id, { status: 'rejected' })}
                          className={`rounded p-1 ${
                            ann.status === 'rejected'
                              ? 'bg-rose-600 text-white'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    )
                  })}
                  {annotationsState.length === 0 && (
                    <p className="text-xs text-slate-500">No text annotations extracted.</p>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Integration & Apply Bar */}
          <div className="flex flex-col justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/50 p-4 sm:flex-row sm:items-center">
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
              <label className="inline-flex items-center gap-1.5 font-medium">
                <input
                  type="checkbox"
                  checked={includeWalls}
                  onChange={(e) => setIncludeWalls(e.target.checked)}
                  className="accent-indigo-600"
                />
                Include Walls ({recognition.walls?.length || 0})
              </label>
              <label className="inline-flex items-center gap-1.5 font-medium">
                <input
                  type="checkbox"
                  checked={includeOpenings}
                  onChange={(e) => setIncludeOpenings(e.target.checked)}
                  className="accent-indigo-600"
                />
                Include Openings ({(recognition.doors?.length || 0) + (recognition.windows?.length || 0)})
              </label>
              <label className="inline-flex items-center gap-1.5 font-medium">
                <input
                  type="checkbox"
                  checked={mergeWithExisting}
                  onChange={(e) => setMergeWithExisting(e.target.checked)}
                  className="accent-indigo-600"
                />
                Preserve existing manual walls/openings
              </label>
            </div>

            <button
              type="button"
              onClick={handleApplyToEditor}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700"
            >
              <CheckCircle2 className="h-4 w-4" />
              Apply Approved to 2D Editor
            </button>
          </div>

          {appliedMessage && (
            <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              {appliedMessage}
            </p>
          )}
        </div>
      )}
    </section>
  )
}
