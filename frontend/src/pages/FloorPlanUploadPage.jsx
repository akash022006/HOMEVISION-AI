import { AlertCircle, ArrowLeft, ArrowRight } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import FloorPlanDropzone from '../components/upload/FloorPlanDropzone'
import FloorPlanPreview from '../components/upload/FloorPlanPreview'
import HouseConfigForm, {
  ARCHITECTURAL_STYLES,
  FLOOR_OPTIONS,
  MEASUREMENT_UNITS,
  PROPERTY_TYPES,
} from '../components/upload/HouseConfigForm'
import { ACCEPT_ATTRIBUTE, validateFloorPlanFile } from '../services/floorPlanValidation'

const INITIAL_CONFIG = {
  projectName: '',
  propertyType: PROPERTY_TYPES[0],
  floors: FLOOR_OPTIONS[0],
  measurementUnit: MEASUREMENT_UNITS[0],
  plotArea: '',
  architecturalStyle: ARCHITECTURAL_STYLES[0],
}

function readFileAsDataUrl(file) {
  return new Promise((resolve) => {
    if (typeof FileReader === 'undefined') {
      resolve('')
      return
    }
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => resolve('')
    reader.readAsDataURL(file)
  })
}

export default function FloorPlanUploadPage() {
  const navigate = useNavigate()
  const fileInputRef = useRef(null)

  const [selectedFile, setSelectedFile] = useState(null)
  const [fileMeta, setFileMeta] = useState(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [imageDataUrl, setImageDataUrl] = useState('')
  const [fileError, setFileError] = useState('')
  const [config, setConfig] = useState(INITIAL_CONFIG)

  useEffect(() => {
    return () => {
      if (previewUrl && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(previewUrl)
      }
    }
  }, [previewUrl])

  const handleFileSelect = (file) => {
    const result = validateFloorPlanFile(file)
    if (!result.valid) {
      setFileError(result.error)
      return
    }

    if (previewUrl && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(previewUrl)
    }

    const nextUrl = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : ''
    setSelectedFile(file)
    setFileMeta(result)
    setPreviewUrl(nextUrl)
    setImageDataUrl('')
    setFileError('')

    if (result.kind === 'image' && typeof FileReader !== 'undefined') {
      const reader = new FileReader()
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          setImageDataUrl(reader.result)
        }
      }
      reader.readAsDataURL(file)
    }
  }

  const handleInputChange = (event) => {
    const pickedFile = event.target.files?.[0]
    if (pickedFile) {
      handleFileSelect(pickedFile)
    }
    event.target.value = ''
  }

  const handleRemoveFile = () => {
    if (previewUrl && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(previewUrl)
    }
    setSelectedFile(null)
    setFileMeta(null)
    setPreviewUrl('')
    setImageDataUrl('')
    setFileError('')
  }

  const handleBrowse = () => {
    fileInputRef.current?.click()
  }

  const handleConfigChange = (field, value) => {
    setConfig((prev) => ({ ...prev, [field]: value }))
  }

  const parsedPlotArea = Number(config.plotArea)
  const isConfigValid =
    config.projectName.trim().length > 0 &&
    Number.isFinite(parsedPlotArea) &&
    parsedPlotArea > 0

  const canContinue = Boolean(selectedFile && fileMeta && isConfigValid)

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (!canContinue) {
      if (!selectedFile) {
        setFileError('Please upload a valid JPG, JPEG, PNG, or PDF floor plan to continue.')
      }
      return
    }

    let resolvedImageUrl = imageDataUrl
    if (!resolvedImageUrl && fileMeta.kind === 'image') {
      resolvedImageUrl = await readFileAsDataUrl(selectedFile)
    }

    navigate('/dashboard/floor-plan-editor', {
      state: {
        uploadSessionId: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        fileName: selectedFile.name,
        fileType: fileMeta.extension,
        fileSize: fileMeta.formattedSize,
        fileKind: fileMeta.kind,
        imageUrl: resolvedImageUrl || (fileMeta.kind === 'image' ? previewUrl : ''),
        config: {
          ...config,
          projectName: config.projectName.trim(),
          plotArea: parsedPlotArea,
        },
      },
    })
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <Link
        to="/dashboard"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 transition-colors hover:text-slate-900"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to Dashboard
      </Link>

      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
        <h2 className="text-2xl font-bold tracking-tight text-slate-900">
          Upload Your Floor Plan
        </h2>
        <p className="mt-1.5 text-sm text-slate-500 sm:text-base">
          Upload your 2D architectural drawing to begin creating your interactive 3D home.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6" noValidate>
        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPT_ATTRIBUTE}
          onChange={handleInputChange}
          aria-label="Choose floor plan file"
          className="sr-only"
        />

        {selectedFile && fileMeta ? (
          <div className="space-y-3">
            <FloorPlanPreview
              file={selectedFile}
              fileMeta={fileMeta}
              previewUrl={previewUrl}
              onReplace={handleBrowse}
              onRemove={handleRemoveFile}
            />
            {fileError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
              >
                <AlertCircle className="mt-0.5 h-4.5 w-4.5 shrink-0 text-rose-600" />
                <span>{fileError}</span>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <FloorPlanDropzone
              onBrowse={handleBrowse}
              onFileSelect={handleFileSelect}
              hasError={Boolean(fileError)}
            />
            {fileError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
              >
                <AlertCircle className="mt-0.5 h-4.5 w-4.5 shrink-0 text-rose-600" />
                <span>{fileError}</span>
              </div>
            )}
          </div>
        )}

        <HouseConfigForm values={config} onChange={handleConfigChange} />

        <div className="flex flex-col-reverse items-stretch justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:flex-row sm:items-center">
          <p className="text-xs text-slate-500">
            {canContinue
              ? 'Ready to proceed to the floor plan editor.'
              : 'Select a valid floor plan and enter project name and plot area to continue.'}
          </p>

          <div className="flex flex-wrap items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => navigate('/dashboard')}
              className="rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canContinue}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition-all duration-150 hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-500"
            >
              Continue to Floor Plan Editor
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}
