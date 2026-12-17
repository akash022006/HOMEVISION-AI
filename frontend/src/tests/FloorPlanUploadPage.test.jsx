import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import FloorPlanEditorPage from '../pages/FloorPlanEditorPage'
import FloorPlanUploadPage from '../pages/FloorPlanUploadPage'
import { MAX_FILE_SIZE_BYTES } from '../services/floorPlanValidation'

function renderUploadRoute(initialPath = '/dashboard/upload-floor-plan') {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route path="/dashboard" element={<div>Dashboard Home</div>} />
        <Route path="/dashboard/new-project" element={<FloorPlanUploadPage />} />
        <Route path="/dashboard/upload-floor-plan" element={<FloorPlanUploadPage />} />
        <Route path="/dashboard/floor-plan-editor" element={<FloorPlanEditorPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

function createFile(name, size, type) {
  const file = new File(['dummy-content'], name, { type })
  Object.defineProperty(file, 'size', { value: size })
  return file
}

describe('FloorPlanUploadPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('handles JPG, PNG, and PDF selection and shows appropriate previews', () => {
    renderUploadRoute()
    const input = screen.getByLabelText(/choose floor plan file/i)

    // 1. JPG selection
    const jpgFile = createFile('ground-floor.jpg', 450_000, 'image/jpeg')
    fireEvent.change(input, { target: { files: [jpgFile] } })
    expect(screen.getByText('ground-floor.jpg')).toBeInTheDocument()
    expect(screen.getByAltText(/floor plan preview: ground-floor\.jpg/i)).toBeInTheDocument()

    // 2. Replace with PNG
    const pngFile = createFile('first-floor.png', 820_000, 'image/png')
    fireEvent.change(input, { target: { files: [pngFile] } })
    expect(screen.getByText('first-floor.png')).toBeInTheDocument()
    expect(screen.getByAltText(/floor plan preview: first-floor\.png/i)).toBeInTheDocument()

    // 3. Replace with PDF
    const pdfFile = createFile('blueprint.pdf', 1_500_000, 'application/pdf')
    fireEvent.change(input, { target: { files: [pdfFile] } })
    expect(screen.getByTitle('blueprint.pdf')).toBeInTheDocument()
    expect(screen.getByLabelText(/pdf preview of blueprint\.pdf/i)).toBeInTheDocument()
  })

  it('supports drag and drop file upload', () => {
    renderUploadRoute('/dashboard/new-project')
    const dropzone = screen.getByRole('region', { name: /floor plan upload dropzone/i })
    const dropped = createFile('villa-plan.png', 650_000, 'image/png')

    fireEvent.dragEnter(dropzone)
    fireEvent.dragOver(dropzone)
    fireEvent.drop(dropzone, { dataTransfer: { files: [dropped] } })

    expect(screen.getByText('villa-plan.png')).toBeInTheDocument()
    expect(screen.getByAltText(/floor plan preview: villa-plan\.png/i)).toBeInTheDocument()
  })

  it('rejects unsupported formats and oversized files with clear validation errors', () => {
    renderUploadRoute()
    const input = screen.getByLabelText(/choose floor plan file/i)

    const unsupported = createFile('sketch.docx', 1024, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    fireEvent.change(input, { target: { files: [unsupported] } })
    expect(screen.getByRole('alert')).toHaveTextContent(/unsupported file format/i)

    const oversized = createFile('massive.pdf', MAX_FILE_SIZE_BYTES + 1, 'application/pdf')
    fireEvent.change(input, { target: { files: [oversized] } })
    expect(screen.getByRole('alert')).toHaveTextContent(/exceeds the 20 MB maximum limit/i)
  })

  it('supports removing and replacing a selected file', () => {
    renderUploadRoute()
    const input = screen.getByLabelText(/choose floor plan file/i)

    const initial = createFile('plan-a.jpg', 300_000, 'image/jpeg')
    fireEvent.change(input, { target: { files: [initial] } })
    expect(screen.getByText('plan-a.jpg')).toBeInTheDocument()

    // Replace triggers file input click
    const clickSpy = vi.spyOn(input, 'click')
    fireEvent.click(screen.getByRole('button', { name: /replace file/i }))
    expect(clickSpy).toHaveBeenCalledTimes(1)

    const replacement = createFile('plan-b.png', 400_000, 'image/png')
    fireEvent.change(input, { target: { files: [replacement] } })
    expect(screen.getByText('plan-b.png')).toBeInTheDocument()

    // Remove clears preview and returns dropzone
    fireEvent.click(screen.getByRole('button', { name: /remove file/i }))
    expect(screen.queryByText('plan-b.png')).not.toBeInTheDocument()
    expect(screen.getByText(/drag and drop your floor plan here/i)).toBeInTheDocument()
  })

  it('enables Continue to Floor Plan Editor only when file and required config are valid', async () => {
    renderUploadRoute()
    const continueBtn = screen.getByRole('button', { name: /continue to floor plan editor/i })
    expect(continueBtn).toBeDisabled()

    const input = screen.getByLabelText(/choose floor plan file/i)
    fireEvent.change(input, {
      target: { files: [createFile('villa.png', 512_000, 'image/png')] },
    })
    expect(continueBtn).toBeDisabled()

    fireEvent.change(screen.getByLabelText(/project name/i), {
      target: { value: 'Horizon Residence' },
    })
    expect(continueBtn).toBeDisabled()

    fireEvent.change(screen.getByLabelText(/approximate plot area/i), {
      target: { value: '2800' },
    })
    expect(continueBtn).toBeEnabled()

    fireEvent.click(continueBtn)
    expect(await screen.findByText('Horizon Residence')).toBeInTheDocument()
    expect(screen.getByTestId('floor-plan-canvas')).toBeInTheDocument()
  })
})
