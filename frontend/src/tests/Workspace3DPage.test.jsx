import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import House3DViewer from '../components/viewer/House3DViewer'
import ViewerControlsBar from '../components/viewer/ViewerControlsBar'
import Workspace3DPage from '../pages/Workspace3DPage'

const MOCK_MODEL_1 = {
  model_id: 'model-abc123',
  project_name: 'Two-Bedroom Villa',
  status: 'completed',
  created_at: '2026-12-16T01:00:00Z',
  glb_path: 'E:/HOUSEAI/backend/generated_models/model-abc123/house.glb',
  download_url: '/api/models/model-abc123/download',
  file_size_bytes: 18432,
  unit_system: 'Metres',
  dimensions_m: { width_m: 10.7, height_m: 4.55, depth_m: 8.7 },
  counts: {
    floors: 2,
    walls: 6,
    exterior_walls: 4,
    interior_walls: 2,
    doors: 2,
    windows: 2,
    has_ceiling: true,
    has_roof: true,
  },
  rooms: [
    {
      id: 'r-1',
      name: 'Living Room',
      type: 'Living Room',
      width_m: 5.0,
      length_m: 5.0,
      area_sqm: 25.0,
      width_unit: 5.0,
      length_unit: 5.0,
      area_unit: 25.0,
      unit: 'Metres',
      center_x_m: 2.5,
      center_z_m: 2.5,
    },
  ],
  validation: {
    valid: true,
    disconnected_components: 1,
    deduplicated_walls: 0,
    warnings: [],
  },
}

describe('ViewerControlsBar', () => {
  it('triggers camera view, grid, room label, roof, and fullscreen callbacks', () => {
    const onSelectView = vi.fn()
    const onToggleGrid = vi.fn()
    const onToggleRoomLabels = vi.fn()
    const onToggleRoof = vi.fn()
    const onToggleFullscreen = vi.fn()

    render(
      <ViewerControlsBar
        activeView="perspective"
        onSelectView={onSelectView}
        showGrid
        onToggleGrid={onToggleGrid}
        showRoomLabels
        onToggleRoomLabels={onToggleRoomLabels}
        hasRooms
        showRoof
        onToggleRoof={onToggleRoof}
        hasRoof
        isFullscreen={false}
        onToggleFullscreen={onToggleFullscreen}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /reset camera/i }))
    expect(onSelectView).toHaveBeenCalledWith('perspective')

    fireEvent.click(screen.getByRole('button', { name: /top view/i }))
    expect(onSelectView).toHaveBeenCalledWith('top')

    fireEvent.click(screen.getByRole('button', { name: /front view/i }))
    expect(onSelectView).toHaveBeenCalledWith('front')

    fireEvent.click(screen.getByRole('button', { name: /side view/i }))
    expect(onSelectView).toHaveBeenCalledWith('side')

    fireEvent.click(screen.getByRole('button', { name: /^grid$/i }))
    expect(onToggleGrid).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: /room labels/i }))
    expect(onToggleRoomLabels).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: /^roof$/i }))
    expect(onToggleRoof).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: /fullscreen/i }))
    expect(onToggleFullscreen).toHaveBeenCalledTimes(1)
  })
})

describe('House3DViewer', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows empty state when no GLB URL is supplied', () => {
    render(
      <House3DViewer
        glbUrl=""
        modelMetadata={null}
        viewCommand={{ preset: 'perspective', seq: 0 }}
        showGrid
        showRoof
        showRoomLabels
      />,
    )
    expect(screen.getByText('No 3D Model Loaded')).toBeInTheDocument()
  })

  it('shows loading progress and surfaces HTTP 404 error cleanly', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: false,
      status: 404,
      headers: new Headers(),
    })

    render(
      <House3DViewer
        glbUrl="http://127.0.0.1:8000/api/models/missing/download"
        modelMetadata={null}
        viewCommand={{ preset: 'perspective', seq: 0 }}
        showGrid
        showRoof
        showRoomLabels
      />,
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(/HTTP 404/i)
  })
})

describe('Workspace3DPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('loads generated models list, displays single-story summary, and handles missing modelId', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.endsWith('/api/models')) {
        return {
          ok: true,
          status: 200,
          json: async () => [MOCK_MODEL_1],
        }
      }
      if (url.includes('/api/models/missing-id')) {
        return {
          ok: false,
          status: 404,
          json: async () => ({ detail: "Model 'missing-id' not found." }),
        }
      }
      return {
        ok: false,
        status: 404,
        headers: new Headers(),
      }
    })

    const { unmount } = render(
      <MemoryRouter initialEntries={['/dashboard/workspace-3d']}>
        <Routes>
          <Route path="/dashboard/workspace-3d" element={<Workspace3DPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Two-Bedroom Villa')).toBeInTheDocument()
    expect(screen.getByText('Single-Story Parametric 3D')).toBeInTheDocument()
    expect(screen.getByText('Living Room')).toBeInTheDocument()
    expect(screen.getByText('25.0 m²')).toBeInTheDocument()

    unmount()

    render(
      <MemoryRouter initialEntries={['/dashboard/workspace-3d?modelId=missing-id']}>
        <Routes>
          <Route path="/dashboard/workspace-3d" element={<Workspace3DPage />} />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/not found/i)
    })
  })
})


describe('Step 8 Customization & Export', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('customizes materials, lighting, roof, furniture, saves and exports customized GLB', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/api/models')) {
        return { ok: true, status: 200, json: async () => [MOCK_MODEL_1] }
      }
      if (url.endsWith('/customization') && (!init || init.method === 'GET')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            walls: { material: 'paint', color: '#f1f5f9' },
            floor: { material: 'wood', color: '#d6cfc7' },
            ceiling: { material: 'paint', color: '#f8fafc' },
            roof: { style: 'gable', material: 'slate', color: '#334155' },
            room_overrides: {},
            lighting_preset: 'daylight',
            furniture: [],
          }),
        }
      }
      if (url.endsWith('/customization') && init?.method === 'PUT') {
        const body = JSON.parse(init.body)
        return {
          ok: true,
          status: 200,
          json: async () => ({ ...MOCK_MODEL_1, customization: body }),
        }
      }
      if (url.endsWith('/export') && init?.method === 'POST') {
        const body = JSON.parse(init.body)
        return {
          ok: true,
          status: 200,
          json: async () => ({
            model_id: MOCK_MODEL_1.model_id,
            download_url: `/api/models/${MOCK_MODEL_1.model_id}/download?variant=customized`,
            glb_path: 'customized.glb',
            file_size_bytes: 20480,
            material_names: ['wall_ext_marble_cbd5e1', 'roof_terracotta_9a3412'],
            furniture_count: body.furniture.length,
            customization: body,
          }),
        }
      }
      return { ok: false, status: 404, headers: new Headers() }
    })

    render(
      <MemoryRouter initialEntries={['/dashboard/workspace-3d']}>
        <Routes>
          <Route path="/dashboard/workspace-3d" element={<Workspace3DPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Two-Bedroom Villa')).toBeInTheDocument()

    // 1. Material & color customization
    fireEvent.click(screen.getByRole('button', { name: 'Marble' }))
    fireEvent.change(screen.getByLabelText('Surface color picker'), {
      target: { value: '#cbd5e1' },
    })

    // 2. Roof & Lighting tab
    fireEvent.click(screen.getByRole('tab', { name: /roof\/light/i }))
    fireEvent.change(screen.getByLabelText(/roof style/i), { target: { value: 'hip' } })
    fireEvent.change(screen.getByLabelText(/roof material/i), { target: { value: 'terracotta' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Night' })[1])

    // 3. Furniture tab: add, rotate, remove
    fireEvent.click(screen.getByRole('tab', { name: /furniture/i }))
    fireEvent.click(screen.getByRole('button', { name: /add furniture/i }))
    expect(screen.getByText(/placed furniture \(1\)/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /\+90°/i }))
    expect(screen.getByText('90°')).toBeInTheDocument()

    // 4. Save customization & Export customized GLB
    fireEvent.click(screen.getByRole('button', { name: /save look/i }))
    expect(await screen.findByText(/customization saved to backend/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /export glb/i }))
    expect(await screen.findByText(/exported customized glb/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /reload exported glb/i })).toBeInTheDocument()

    const putCalls = fetchSpy.mock.calls.filter(([, opts]) => opts?.method === 'PUT')
    expect(putCalls).toHaveLength(1)
    const savedBody = JSON.parse(putCalls[0][1].body)
    expect(savedBody.walls.material).toBe('marble')
    expect(savedBody.roof.style).toBe('hip')
    expect(savedBody.lighting_preset).toBe('night')
    expect(savedBody.furniture).toHaveLength(1)
  })
})
