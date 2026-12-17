import { FileImage, FileText, RefreshCw, Trash2 } from 'lucide-react'

export default function FloorPlanPreview({
  file,
  fileMeta,
  previewUrl,
  onReplace,
  onRemove,
}) {
  const isPdf = fileMeta.kind === 'pdf'

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
      <div className="flex flex-col justify-between gap-4 border-b border-slate-100 bg-slate-50/70 px-5 py-4 sm:flex-row sm:items-center">
        <div className="flex min-w-0 items-center gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
            {isPdf ? <FileText className="h-5 w-5" /> : <FileImage className="h-5 w-5" />}
          </div>

          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-slate-900" title={file.name}>
              {file.name}
            </p>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="rounded-md bg-blue-50 px-2 py-0.5 font-semibold text-blue-700">
                {fileMeta.extension}
              </span>
              <span>{fileMeta.mimeType}</span>
              <span>·</span>
              <span className="font-medium text-slate-700">{fileMeta.formattedSize}</span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onReplace}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Replace File
          </button>

          <button
            type="button"
            onClick={onRemove}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3.5 py-2 text-xs font-semibold text-rose-600 transition-colors hover:bg-rose-50"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Remove File
          </button>
        </div>
      </div>

      <div className="bg-slate-100/70 p-4 sm:p-6">
        {isPdf ? (
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <object
              data={previewUrl}
              type="application/pdf"
              aria-label={`PDF preview of ${file.name}`}
              className="h-80 w-full sm:h-96"
            >
              <div className="flex h-64 flex-col items-center justify-center p-6 text-center">
                <FileText className="h-10 w-10 text-blue-600" />
                <p className="mt-3 text-sm font-semibold text-slate-900">{file.name}</p>
                <p className="mt-1 text-xs text-slate-500">
                  PDF document ready ({fileMeta.formattedSize}). Inline PDF rendering is unavailable
                  in this browser view.
                </p>
              </div>
            </object>
          </div>
        ) : (
          <div className="flex max-h-96 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-white p-3">
            <img
              src={previewUrl}
              alt={`Floor plan preview: ${file.name}`}
              className="max-h-88 w-auto rounded-lg object-contain"
            />
          </div>
        )}
      </div>
    </div>
  )
}
