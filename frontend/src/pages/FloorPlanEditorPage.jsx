import { ArrowLeft, Box, CheckCircle2, RotateCcw, Save, UploadCloud } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import AnalysisResultsPanel from '../components/editor/AnalysisResultsPanel'
import CalibrationModal from '../components/editor/CalibrationModal'
import EditorPropertiesPanel from '../components/editor/EditorPropertiesPanel'
import EditorToolbar from '../components/editor/EditorToolbar'
import FloorPlanCanvas from '../components/editor/FloorPlanCanvas'
import OcrReviewPanel from '../components/editor/OcrReviewPanel'
import { analyzeFloorPlanImage, recognizeFloorPlanOcr } from '../services/floorPlanAnalysisApi'
import {
  calculateCalibration,
  clearSavedEditorProject,
  commitHistory,
  createHistoryState,
  createInitialDocument,
  getUnitMeta,
  loadSavedEditorProject,
  mapOcrRecognitionToDocument,
  redoHistory,
  saveEditorProject,
  undoHistory,
} from '../services/floorPlanGeometry'

function resolveInitialProject(locationState) {
  const saved = loadSavedEditorProject()

  if (locationState?.config) {
    const unit = locationState.config.measurementUnit || 'Feet'
    const matchesSavedSession =
      saved &&
      locationState.uploadSessionId &&
      saved.projectMeta?.uploadSessionId === locationState.uploadSessionId

    if (matchesSavedSession) {
      return {
        projectMeta: {
          ...saved.projectMeta,
          imageUrl: saved.projectMeta?.imageUrl || locationState.imageUrl || '',
        },
        document: saved.document,
        restoredFromSave: true,
      }
    }

    return {
      projectMeta: {
        uploadSessionId: locationState.uploadSessionId || '',
        fileName: locationState.fileName || 'Uploaded Floor Plan',
        fileType: locationState.fileType || '',
        fileSize: locationState.fileSize || '',
        fileKind: locationState.fileKind || 'image',
        imageUrl: locationState.imageUrl || '',
        config: locationState.config,
      },
      document: createInitialDocument(unit),
      restoredFromSave: false,
    }
  }

  if (saved) {
    return {
      projectMeta: saved.projectMeta || {
        uploadSessionId: '',
        fileName: 'Saved Floor Plan',
        fileType: '',
        fileSize: '',
        fileKind: 'image',
        imageUrl: '',
        config: { projectName: 'Untitled Project', measurementUnit: 'Feet' },
      },
      document: saved.document,
      restoredFromSave: true,
    }
  }

  return {
    projectMeta: {
      uploadSessionId: '',
      fileName: 'Blank Canvas',
      fileType: '',
      fileSize: '',
      fileKind: 'image',
      imageUrl: '',
      config: { projectName: 'Untitled Floor Plan', measurementUnit: 'Feet' },
    },
    document: createInitialDocument('Feet'),
    restoredFromSave: false,
  }
}

export default function FloorPlanEditorPage() {
  const { state } = useLocation()
  const navigate = useNavigate()

  const [initialData] = useState(() => resolveInitialProject(state))
  const [projectMeta, setProjectMeta] = useState(initialData.projectMeta)
  const [history, setHistory] = useState(() => createHistoryState(initialData.document))
  const [activeTool, setActiveTool] = useState('wall')
  const [showGrid, setShowGrid] = useState(true)
  const [snapEnabled, setSnapEnabled] = useState(true)
  const [selection, setSelection] = useState(null)
  const [calibrationDraft, setCalibrationDraft] = useState(null)
  const [analysisState, setAnalysisState] = useState({
    loading: false,
    error: '',
    result: null,
  })
  const [ocrEngine, setOcrEngine] = useState('auto')
  const [ocrState, setOcrState] = useState({
    loading: false,
    error: '',
    result: null,
  })
  const [saveFeedback, setSaveFeedback] = useState(() =>
    initialData.restoredFromSave ? 'Loaded saved floor plan from local browser storage.' : '',
  )

  const documentState = history.present

  const commitDocument = (nextDoc) => {
    setHistory((prev) => commitHistory(prev, nextDoc))
    setSaveFeedback('')
  }

  const handleUndo = () => {
    setHistory((prev) => undoHistory(prev))
    setSelection(null)
  }

  const handleRedo = () => {
    setHistory((prev) => redoHistory(prev))
    setSelection(null)
  }

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(event.target?.tagName)) {
        return
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (event.shiftKey) {
          setHistory((prev) => redoHistory(prev))
        } else {
          setHistory((prev) => undoHistory(prev))
        }
        return
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
        event.preventDefault()
        setHistory((prev) => redoHistory(prev))
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  const handleStartCalibrate = () => {
    setCalibrationDraft({ p1: null, p2: null })
    setActiveTool('calibrate')
  }

  const handleCalibrationPairPicked = (pt) => {
    setCalibrationDraft((prev) => {
      if (!prev || !prev.p1) {
        return { p1: pt, p2: null }
      }
      return { p1: prev.p1, p2: pt }
    })
  }

  const handleApplyCalibration = (realDistance, unit) => {
    if (!calibrationDraft?.p1 || !calibrationDraft?.p2) return
    const nextCalibration = calculateCalibration(
      calibrationDraft.p1,
      calibrationDraft.p2,
      realDistance,
      unit,
    )
    commitDocument({
      ...documentState,
      calibration: nextCalibration,
    })
    setCalibrationDraft(null)
    setActiveTool('select')
  }

  const handleChangeUnit = (newUnit) => {
    const prevUnit = documentState.calibration.unit
    if (prevUnit === newUnit) return
    const unitMeta = getUnitMeta(newUnit)
    const nextPixelsPerUnit = documentState.calibration.calibrated
      ? documentState.calibration.pixelsPerUnit
      : unitMeta.defaultPixelsPerUnit

    commitDocument({
      ...documentState,
      calibration: {
        ...documentState.calibration,
        unit: newUnit,
        pixelsPerUnit: nextPixelsPerUnit,
      },
      defaultWallThickness: unitMeta.defaultWallThickness,
    })
  }

  const handleChangeDefaultWallThickness = (thickness) => {
    commitDocument({
      ...documentState,
      defaultWallThickness: thickness,
    })
  }

  const handleUpdateRoom = (roomId, patch) => {
    commitDocument({
      ...documentState,
      rooms: documentState.rooms.map((r) => (r.id === roomId ? { ...r, ...patch } : r)),
    })
  }

  const handleDeleteRoom = (roomId) => {
    commitDocument({
      ...documentState,
      rooms: documentState.rooms.filter((r) => r.id !== roomId),
    })
    setSelection(null)
  }

  const handleUpdateWall = (wallId, patch) => {
    commitDocument({
      ...documentState,
      walls: documentState.walls.map((w) => (w.id === wallId ? { ...w, ...patch } : w)),
    })
  }

  const handleDeleteWall = (wallId) => {
    commitDocument({
      ...documentState,
      walls: documentState.walls.filter((w) => w.id !== wallId),
      openings: documentState.openings.filter((op) => op.wallId !== wallId),
    })
    setSelection(null)
  }

  const handleUpdateOpening = (openingId, patch) => {
    commitDocument({
      ...documentState,
      openings: documentState.openings.map((op) =>
        op.id === openingId ? { ...op, ...patch } : op,
      ),
    })
  }

  const handleDeleteOpening = (openingId) => {
    commitDocument({
      ...documentState,
      openings: documentState.openings.filter((op) => op.id !== openingId),
    })
    setSelection(null)
  }

  const handleSaveFloorPlan = () => {
    const result = saveEditorProject({
      projectMeta,
      document: documentState,
      savedAt: new Date().toISOString(),
    })
    if (result.saved) {
      setSaveFeedback(
        result.imageOmitted
          ? 'Floor plan geometry saved (uploaded image was too large for browser storage).'
          : 'Floor plan geometry and project state saved locally.',
      )
    } else {
      setSaveFeedback(`Could not save locally: ${result.error}`)
    }
  }

  const handleResetEdits = () => {
    const unit = projectMeta.config?.measurementUnit || documentState.calibration.unit || 'Feet'
    commitDocument(createInitialDocument(unit))
    setSelection(null)
    setCalibrationDraft(null)
    clearSavedEditorProject()
    setSaveFeedback('All drawing edits have been reset.')
  }

  const handleContinueTo3D = () => {
    navigate('/dashboard/workspace-3d', {
      state: {
        projectMeta,
        floorPlanJson: documentState,
      },
    })
  }

  const isRasterImage =
    projectMeta.fileKind === 'image' &&
    Boolean(projectMeta.imageUrl) &&
    ['JPG', 'JPEG', 'PNG', ''].includes((projectMeta.fileType || '').toUpperCase())

  const handleAnalyzeFloorPlan = async () => {
    setAnalysisState((prev) => ({ ...prev, loading: true, error: '' }))
    try {
      const result = await analyzeFloorPlanImage({
        imageUrl: projectMeta.imageUrl,
        fileName: projectMeta.fileName || 'floor-plan.png',
      })
      setAnalysisState({ loading: false, error: '', result })
    } catch (err) {
      setAnalysisState((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : 'Floor plan analysis failed.',
      }))
    }
  }

  const handleRunOcrRecognition = async () => {
    setOcrState((prev) => ({ ...prev, loading: true, error: '' }))
    try {
      const result = await recognizeFloorPlanOcr({
        imageUrl: projectMeta.imageUrl,
        fileName: projectMeta.fileName || 'floor-plan.png',
        ocrEngine,
        projectId: projectMeta.projectId || null,
      })
      setOcrState({ loading: false, error: '', result })
    } catch (err) {
      setOcrState((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : 'OCR recognition failed.',
      }))
    }
  }

  const handleApplyApprovedOcr = ({
    recognition,
    approvedRooms,
    approvedWalls,
    approvedOpenings,
    applySuggestedCalibration,
    mergeWithExisting,
  }) => {
    const nextDoc = mapOcrRecognitionToDocument({
      recognition,
      approvedRooms,
      approvedWalls,
      approvedOpenings,
      applySuggestedCalibration,
      currentDocument: documentState,
      mergeWithExisting,
    })
    commitDocument(nextDoc)
    setSaveFeedback(
      `Imported ${approvedRooms.length} approved room(s), ${approvedWalls.length} wall(s), and ${approvedOpenings.length} opening(s). You can still edit or Undo.`,
    )
  }

  const projectTitle = projectMeta.config?.projectName || 'Untitled Floor Plan'

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="flex flex-wrap items-center gap-3">
          <Link
            to="/dashboard/upload-floor-plan"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 transition-colors hover:text-slate-900"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Upload
          </Link>
          <span className="hidden text-slate-300 sm:inline">|</span>
          <div>
            <h2 className="text-lg font-bold text-slate-900">{projectTitle}</h2>
            <p className="text-xs text-slate-500">
              Source: {projectMeta.fileName}
              {projectMeta.fileSize ? ` (${projectMeta.fileType} · ${projectMeta.fileSize})` : ''}
              {projectMeta.fileKind === 'pdf' && !projectMeta.imageUrl
                ? ' · PDF background preview not rasterized; draw directly on the calibrated grid'
                : ''}
            </p>
          </div>
        </div>

        {!projectMeta.imageUrl && (
          <Link
            to="/dashboard/upload-floor-plan"
            onClick={() => setProjectMeta(projectMeta)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <UploadCloud className="h-3.5 w-3.5 text-blue-600" />
            Upload Floor Plan Image
          </Link>
        )}
      </div>

      <EditorToolbar
        activeTool={activeTool}
        onSelectTool={(tool) => {
          setActiveTool(tool)
          if (tool !== 'calibrate') {
            setCalibrationDraft(null)
          }
        }}
        canUndo={history.past.length > 0}
        canRedo={history.future.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        showGrid={showGrid}
        onToggleGrid={() => setShowGrid((prev) => !prev)}
        snapEnabled={snapEnabled}
        onToggleSnap={() => setSnapEnabled((prev) => !prev)}
        onStartCalibrate={handleStartCalibrate}
      />

      <div className="grid gap-5 xl:grid-cols-4">
        <div className="xl:col-span-3">
          <FloorPlanCanvas
            documentState={documentState}
            activeTool={activeTool}
            showGrid={showGrid}
            snapEnabled={snapEnabled}
            imageUrl={projectMeta.imageUrl}
            selection={selection}
            onSelect={setSelection}
            onCommitDocument={commitDocument}
            onCalibrationPairPicked={handleCalibrationPairPicked}
            calibrationDraft={calibrationDraft}
          />
        </div>

        <div className="xl:col-span-1">
          <EditorPropertiesPanel
            documentState={documentState}
            selection={selection}
            onChangeUnit={handleChangeUnit}
            onChangeDefaultWallThickness={handleChangeDefaultWallThickness}
            onUpdateRoom={handleUpdateRoom}
            onDeleteRoom={handleDeleteRoom}
            onUpdateWall={handleUpdateWall}
            onDeleteWall={handleDeleteWall}
            onUpdateOpening={handleUpdateOpening}
            onDeleteOpening={handleDeleteOpening}
            onStartCalibrate={handleStartCalibrate}
          />
        </div>
      </div>

      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:flex-row sm:items-center sm:px-6">
        <div className="min-h-5 text-xs text-slate-600">
          {saveFeedback ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              {saveFeedback}
            </span>
          ) : (
            <span>
              Draw walls and rooms manually on the canvas, calibrate scale, and save your layout.
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={handleResetEdits}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50"
          >
            <RotateCcw className="h-4 w-4" />
            Reset Edits
          </button>

          <button
            type="button"
            onClick={handleSaveFloorPlan}
            className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-sm font-semibold text-blue-700 transition-colors hover:bg-blue-100"
          >
            <Save className="h-4 w-4" />
            Save Floor Plan
          </button>

          <button
            type="button"
            onClick={handleContinueTo3D}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-blue-700"
          >
            <Box className="h-4 w-4" />
            Continue to 3D Generation
          </button>
        </div>
      </div>

      <OcrReviewPanel
        hasImage={Boolean(projectMeta.imageUrl)}
        isImageSupported={isRasterImage}
        imageUrl={projectMeta.imageUrl}
        isRunning={ocrState.loading}
        error={ocrState.error}
        recognition={ocrState.result}
        ocrEngine={ocrEngine}
        onChangeEngine={setOcrEngine}
        onRunOcr={handleRunOcrRecognition}
        onApplyApproved={handleApplyApprovedOcr}
      />

      <AnalysisResultsPanel
        hasImage={Boolean(projectMeta.imageUrl)}
        isImageSupported={isRasterImage}
        isAnalyzing={analysisState.loading}
        error={analysisState.error}
        result={analysisState.result}
        onAnalyze={handleAnalyzeFloorPlan}
      />

      {calibrationDraft?.p1 && calibrationDraft?.p2 && (
        <CalibrationModal
          points={calibrationDraft}
          defaultUnit={documentState.calibration.unit}
          onApply={handleApplyCalibration}
          onCancel={() => {
            setCalibrationDraft(null)
            setActiveTool('select')
          }}
        />
      )}
    </div>
  )
}
