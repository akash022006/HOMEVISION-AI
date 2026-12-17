import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import OcrReviewPanel from '../components/editor/OcrReviewPanel'
import { createInitialDocument, mapOcrRecognitionToDocument } from '../services/floorPlanGeometry'

const MOCK_RECOGNITION = {
  filename: 'floorplan.png',
  ocr_engine_used: 'gemini_vision:gemini-3.5-flash-lite',
  image_dimensions: { width: 800, height: 600, channels: 3 },
  preprocessing: {
    skew_angle_deg: 1.5,
    steps_applied: ['grayscale', 'noise_reduction', 'deskew(+1.50deg)', 'contrast_enhancement', 'adaptive_thresholding'],
  },
  annotations: [
    {
      id: 'ocr-1',
      text: 'BEDROOM 1',
      category: 'room_label',
      bbox: { x: 100, y: 100, width: 120, height: 24 },
      readable: true,
      confidence: 0.91,
      needs_review: false,
    },
    {
      id: 'ocr-2',
      text: 'DINING?',
      category: 'room_label',
      bbox: { x: 400, y: 100, width: 90, height: 22 },
      readable: true,
      confidence: 0.62,
      needs_review: true,
    },
    {
      id: 'ocr-3',
      text: null,
      category: 'unknown',
      bbox: { x: 520, y: 300, width: 60, height: 20 },
      readable: false,
      confidence: 0.25,
      needs_review: true,
    },
  ],
  walls: [
    { id: 'w1', x1: 80, y1: 80, x2: 720, y2: 80, length_px: 640, angle_deg: 0, orientation: 'horizontal', confidence: 0.9, estimated_thickness_px: 8 },
  ],
  rooms: [
    {
      id: 'r1',
      bbox: { x: 80, y: 80, width: 320, height: 400 },
      polygon: [],
      area_px: 128000,
      confidence: 0.91,
      suggested_name: 'Bedroom 1',
      suggested_type: 'Bedroom',
      associated_label_ids: ['ocr-1'],
      detected_dimensions_text: '4.0m x 5.0m',
      needs_review: false,
      note: 'Verified candidate',
    },
    {
      id: 'r2',
      bbox: { x: 400, y: 80, width: 320, height: 400 },
      polygon: [],
      area_px: 128000,
      confidence: 0.62,
      suggested_name: 'Dining?',
      suggested_type: 'Dining Room',
      associated_label_ids: ['ocr-2'],
      detected_dimensions_text: null,
      needs_review: true,
      note: 'Low confidence region',
    },
  ],
  doors: [
    {
      id: 'd1',
      kind: 'door',
      bbox: { x: 380, y: 150, width: 36, height: 36 },
      center: { x: 398, y: 168 },
      confidence: 0.52,
      uncertain: true,
      note: 'Door candidate',
      wall_id: 'w1',
      t: 0.5,
      width_px: 36,
    },
  ],
  windows: [],
  dimension_lines: [],
  scale_candidates: [],
  suggested_calibration: {
    unit: 'Metres',
    pixels_per_meter: 80,
    pixels_per_unit: 80,
    confidence: 0.45,
    source_description: 'Estimated from 1 dimension match; requires human approval.',
    requires_confirmation: true,
  },
  dimension_conflicts: [
    {
      id: 'c1',
      severity: 'conflict',
      message: 'Parsed room dimension disagrees with detected pixel aspect ratio.',
      conflicting_annotation_ids: ['ocr-2'],
    },
  ],
  confidence: { overall: 0.78, walls: 0.9, rooms: 0.77, openings: 0.52, dimensions: 0.59 },
  warnings: ['Low confidence annotations require verification.'],
  annotated_image_data_url: 'data:image/png;base64,iVBORw0KGgo=',
}

describe('Step 11 OCR Review & 2D Editor Integration', () => {
  it('renders OCR confidence badges, conflicts, manual editing, approve/reject, and explicit calibration opt-in', () => {
    const onApplyApproved = vi.fn()

    render(
      <OcrReviewPanel
        hasImage
        isImageSupported
        imageUrl="data:image/png;base64,iVBORw0KGgo="
        isRunning={false}
        error=""
        recognition={MOCK_RECOGNITION}
        ocrEngine="auto"
        onChangeEngine={() => {}}
        onRunOcr={() => {}}
        onApplyApproved={onApplyApproved}
      />,
    )

    // Preprocessing & conflict banner displayed
    expect(screen.getByText(/1\.50°/)).toBeInTheDocument()
    expect(screen.getByText(/Dimension Conflict Detected/i)).toBeInTheDocument()
    expect(screen.getByText('91% (High)')).toBeInTheDocument()
    expect(screen.getByText('62% (Medium)')).toBeInTheDocument()
    expect(screen.getByText('25%')).toBeInTheDocument()

    // Calibration checkbox must NOT be pre-checked silently
    const calCheckbox = screen.getByRole('checkbox', { name: /approve estimated scale calibration/i })
    expect(calCheckbox).not.toBeChecked()

    // Correct low-confidence room label and approve it
    fireEvent.change(screen.getByLabelText('Room label r2'), { target: { value: 'Formal Dining' } })
    fireEvent.change(screen.getByLabelText('Room type r2'), { target: { value: 'Dining Room' } })
    fireEvent.click(calCheckbox)

    // Reject unreadable annotation ocr-3 and apply
    fireEvent.click(screen.getByLabelText('Reject OCR ocr-3'))
    fireEvent.click(screen.getByRole('button', { name: /apply approved to 2d editor/i }))

    expect(onApplyApproved).toHaveBeenCalledTimes(1)
    const callArg = onApplyApproved.mock.calls[0][0]
    expect(callArg.applySuggestedCalibration).toBe(true)
    expect(callArg.approvedRooms).toHaveLength(2)
    expect(callArg.approvedRooms[1].editedName).toBe('Formal Dining')
    expect(callArg.approvedRooms[1].editedType).toBe('Dining Room')
    expect(callArg.approvedWalls).toHaveLength(1)
    expect(callArg.approvedOpenings).toHaveLength(1)
  })

  it('maps approved OCR geometry into 2D editor coordinates while preserving existing manual walls/openings', () => {
    const baseDoc = createInitialDocument('Metres')
    baseDoc.walls.push({ id: 'manual-w1', x1: 20, y1: 20, x2: 200, y2: 20, thickness: 0.2 })

    const nextDoc = mapOcrRecognitionToDocument({
      recognition: MOCK_RECOGNITION,
      approvedRooms: [{ ...MOCK_RECOGNITION.rooms[0], editedName: 'Primary Bedroom', editedType: 'Bedroom' }],
      approvedWalls: MOCK_RECOGNITION.walls,
      approvedOpenings: MOCK_RECOGNITION.doors,
      applySuggestedCalibration: true,
      currentDocument: baseDoc,
      mergeWithExisting: true,
    })

    // Existing manual wall preserved alongside newly imported OCR wall
    expect(nextDoc.walls).toHaveLength(2)
    expect(nextDoc.walls[0].id).toBe('manual-w1')
    expect(nextDoc.rooms).toHaveLength(1)
    expect(nextDoc.rooms[0].name).toBe('Primary Bedroom')
    expect(nextDoc.openings).toHaveLength(1)
    expect(nextDoc.openings[0].wallId).toBe(nextDoc.walls[1].id)
    expect(nextDoc.calibration.calibrated).toBe(true)
  })
})
