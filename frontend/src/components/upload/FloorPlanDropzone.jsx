import { FileCheck2, FolderOpen, UploadCloud } from 'lucide-react'
import { useState } from 'react'

export default function FloorPlanDropzone({ onBrowse, onFileSelect, hasError }) {
  const [isDragging, setIsDragging] = useState(false)

  const handleDragEnter = (event) => {
    event.preventDefault()
    event.stopPropagation()
    setIsDragging(true)
  }

  const handleDragOver = (event) => {
    event.preventDefault()
    event.stopPropagation()
    if (!isDragging) {
      setIsDragging(true)
    }
  }

  const handleDragLeave = (event) => {
    event.preventDefault()
    event.stopPropagation()
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setIsDragging(false)
    }
  }

  const handleDrop = (event) => {
    event.preventDefault()
    event.stopPropagation()
    setIsDragging(false)

    const droppedFile = event.dataTransfer?.files?.[0]
    if (droppedFile) {
      onFileSelect(droppedFile)
    }
  }

  return (
    <div
      role="region"
      aria-label="Floor plan upload dropzone"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`group relative flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-12 text-center transition-all duration-200 sm:px-10 sm:py-16 ${
        isDragging
          ? 'border-blue-600 bg-blue-50/80 ring-4 ring-blue-500/15'
          : hasError
            ? 'border-rose-300 bg-rose-50/40 hover:border-rose-400'
            : 'border-slate-300 bg-slate-50/70 hover:border-blue-400 hover:bg-blue-50/40'
      }`}
    >
      <div
        className={`flex h-16 w-16 items-center justify-center rounded-2xl transition-transform duration-200 group-hover:scale-105 ${
          isDragging
            ? 'bg-blue-600 text-white shadow-md'
            : 'bg-white text-blue-600 shadow-xs ring-1 ring-slate-200/80'
        }`}
      >
        <UploadCloud className="h-8 w-8" />
      </div>

      <p className="mt-5 text-base font-semibold text-slate-900 sm:text-lg">
        Drag and drop your floor plan here
      </p>
      <p className="mt-1 text-sm text-slate-500">
        or select a 2D architectural drawing from your computer
      </p>

      <button
        type="button"
        onClick={onBrowse}
        className="mt-6 inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition-all duration-150 hover:bg-blue-700 active:scale-[0.99]"
      >
        <FolderOpen className="h-4 w-4" />
        Browse Files
      </button>

      <div className="mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-slate-500">
        <span className="inline-flex items-center gap-1.5">
          <FileCheck2 className="h-3.5 w-3.5 text-blue-600" />
          Supported formats: JPG, JPEG, PNG and PDF
        </span>
        <span>Maximum file size: 20 MB</span>
      </div>
    </div>
  )
}
