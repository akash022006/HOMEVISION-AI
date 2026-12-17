import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import FloorPlanEditorPage from '../pages/FloorPlanEditorPage'
import { STORAGE_KEY } from '../services/floorPlanGeometry'

const MOCK_UPLOAD_STATE = {
  fileName: 'villa-ground.png',
  fileType: 'PNG',
  fileSize: '420.0 KB',
  fileKind: 'image',
  imageUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVQI12NgAAIAAAUAAeImBZsAAAAASUVORK5CYII=',
  config: {
    projectName: 'Lakeview Villa',
    propertyType: 'Villa',
    floors: '2',
    measurementUnit: 'Feet',
    plotArea: 3200,
    architecturalStyle: 'Modern',
  },
}

function renderEditor(initialEntry = { pathname: '/dashboard/floor-plan-editor', state: MOCK_UPLOAD_STATE }) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/dashboard/floor-plan-editor" element={<FloorPlanEditorPage />} />
        <Route path="/dashboard/workspace-3d" element={<div>3D Generation Target</div>} />
        <Route path="/dashboard/upload-floor-plan" element={<div>Upload Page</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('FloorPlanEditorPage', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('preserves uploaded floor-plan metadata and background image', () => {
    renderEditor()
    expect(screen.getByText('Lakeview Villa')).toBeInTheDocument()
    expect(screen.getByText(/villa-ground\.png/i)).toBeInTheDocument()

    const canvas = screen.getByTestId('floor-plan-canvas')
    const bgImage = canvas.querySelector('image')
    expect(bgImage).not.toBeNull()
    expect(bgImage.getAttribute('href')).toBe(MOCK_UPLOAD_STATE.imageUrl)
  })

  it('draws a wall, creates and edits a room, adds door & window, calibrates, and supports undo/redo', () => {
    renderEditor()
    const canvas = screen.getByTestId('floor-plan-canvas')

    // 1. Draw a wall (default tool is 'wall') from (100, 100) to (300, 100) -> 200px = 10.00 ft
    fireEvent.mouseDown(canvas, { button: 0, clientX: 100, clientY: 100 })
    fireEvent.mouseMove(canvas, { clientX: 300, clientY: 100 })
    fireEvent.mouseUp(canvas)

    expect(screen.getAllByText('10.00 ft')).toHaveLength(2)

    // 1b. Switch to Select and drag wall endpoint to extend wall from 300 to 340 -> 12.00 ft
    fireEvent.click(screen.getByRole('button', { name: /^select$/i }))
    const endHandle = screen.getByTestId('wall-endpoint-end')
    fireEvent.mouseDown(endHandle, { button: 0, clientX: 300, clientY: 100 })
    fireEvent.mouseMove(canvas, { clientX: 340, clientY: 100 })
    fireEvent.mouseUp(canvas)
    expect(screen.getAllByText('12.00 ft')).toHaveLength(2)

    // 2. Edit wall thickness in right sidebar
    const thicknessInput = screen.getByLabelText(/^wall thickness/i)
    fireEvent.change(thicknessInput, { target: { value: '0.75' } })
    expect(thicknessInput).toHaveValue(0.75)

    // 3. Switch to Draw Room and draw a 200x160 room (10.00 ft x 8.00 ft = 80.0 sq ft)
    fireEvent.click(screen.getByRole('button', { name: /draw room/i }))
    fireEvent.mouseDown(canvas, { button: 0, clientX: 100, clientY: 160 })
    fireEvent.mouseMove(canvas, { clientX: 300, clientY: 320 })
    fireEvent.mouseUp(canvas)

    const roomNameInput = screen.getByLabelText(/room name/i)
    fireEvent.change(roomNameInput, { target: { value: 'Master Bedroom' } })
    fireEvent.change(screen.getByLabelText(/room type/i), { target: { value: 'Bedroom' } })
    expect(screen.getByText(/Master Bedroom/)).toBeInTheDocument()
    expect(screen.getAllByText(/10\.00 ft × 8\.00 ft/)).toHaveLength(2)

    // 4. Edit room length & width in sidebar
    fireEvent.change(screen.getByLabelText(/length \(ft\)/i), { target: { value: '12' } })
    expect(screen.getAllByText(/12\.00 ft × 8\.00 ft/)).toHaveLength(2)

    // 5. Add Door and Window near the drawn wall
    fireEvent.click(screen.getByRole('button', { name: /^door$/i }))
    fireEvent.mouseDown(canvas, { button: 0, clientX: 160, clientY: 102 })
    fireEvent.mouseUp(canvas)
    expect(screen.getByText(/selected door/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^window$/i }))
    fireEvent.mouseDown(canvas, { button: 0, clientX: 240, clientY: 102 })
    fireEvent.mouseUp(canvas)
    expect(screen.getByText(/selected window/i)).toBeInTheDocument()

    // 6. Test Undo & Redo
    const undoBtn = screen.getByRole('button', { name: /undo/i })
    const redoBtn = screen.getByRole('button', { name: /redo/i })
    fireEvent.click(undoBtn)
    expect(screen.getByText('1 / 1 / 1')).toBeInTheDocument()
    fireEvent.click(redoBtn)
    expect(screen.getByText('1 / 1 / 2')).toBeInTheDocument()

    // 7. Calibrate Scale (two points 200px apart -> actual 5 Metres => 40 px/m)
    fireEvent.click(screen.getByRole('button', { name: /calibrate scale/i }))
    fireEvent.mouseDown(canvas, { button: 0, clientX: 100, clientY: 100 })
    fireEvent.mouseUp(canvas)
    fireEvent.mouseDown(canvas, { button: 0, clientX: 300, clientY: 100 })
    fireEvent.mouseUp(canvas)

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/actual real-world distance/i), {
      target: { value: '5' },
    })
    fireEvent.change(screen.getByLabelText(/measurement unit/i, { selector: '#calibration-unit' }), {
      target: { value: 'Metres' },
    })
    fireEvent.click(screen.getByRole('button', { name: /apply scale/i }))

    // 240 px wall at 40 px/m => 6.00 m
    expect(screen.getByText('6.00 m')).toBeInTheDocument()
  })

  it('saves structured JSON and reloads editor state after remount', () => {
    const firstMount = renderEditor()
    const canvas = screen.getByTestId('floor-plan-canvas')

    fireEvent.mouseDown(canvas, { button: 0, clientX: 80, clientY: 80 })
    fireEvent.mouseMove(canvas, { clientX: 240, clientY: 80 })
    fireEvent.mouseUp(canvas)

    fireEvent.click(screen.getByRole('button', { name: /save floor plan/i }))
    expect(screen.getByText(/saved locally/i)).toBeInTheDocument()

    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY))
    expect(stored.document.walls).toHaveLength(1)
    expect(stored.projectMeta.imageUrl).toBe(MOCK_UPLOAD_STATE.imageUrl)

    firstMount.unmount()

    // Simulate reload without router state
    renderEditor('/dashboard/floor-plan-editor')
    expect(screen.getByText('Lakeview Villa')).toBeInTheDocument()
    expect(screen.getByText('1 / 0 / 0')).toBeInTheDocument()
    expect(screen.getByTestId('floor-plan-canvas').querySelector('image')).not.toBeNull()
  })
})
