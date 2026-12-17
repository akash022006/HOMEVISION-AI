import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AiChatPanel from '../components/ai/AiChatPanel'
import AiInsightsPanel from '../components/ai/AiInsightsPanel'
import AiInteriorPanel from '../components/ai/AiInteriorPanel'
import ArchitecturalReportPanel from '../components/ai/ArchitecturalReportPanel'
import * as aiApi from '../services/aiApi'

vi.mock('../services/aiApi', async () => {
  const actual = await vi.importActual('../services/aiApi')
  return {
    ...actual,
    getAiChatHistory: vi.fn(),
    sendAiChatMessage: vi.fn(),
    clearAiChatHistory: vi.fn(),
    generateAiInteriorDesign: vi.fn(),
    analyzeModelArchitecture: vi.fn(),
    generateAiVisualization: vi.fn(),
    fetchArchitecturalReport: vi.fn(),
    downloadArchitecturalReportPdf: vi.fn(),
  }
})

const SAMPLE_MODEL = {
  model_id: 'model-test-123',
  project_name: 'Sample Nordic Residence',
  rooms: [
    { id: 'r-living', name: 'Living Room', type: 'Living Room', width_m: 5, length_m: 5, area_sqm: 25 },
    { id: 'r-bed1', name: 'Bedroom 1', type: 'Bedroom', width_m: 4, length_m: 4, area_sqm: 16 },
  ],
  counts: { floors: 2, walls: 5, exterior_walls: 4, interior_walls: 1, doors: 2, windows: 2, has_ceiling: true, has_roof: true },
  dimensions_m: { width_m: 9, height_m: 4.2, depth_m: 5 },
}

const PROPOSED_CUSTOMIZATION = {
  walls: { material: 'paint', color: '#f8fafc' },
  floor: { material: 'wood', color: '#d6b892' },
  ceiling: { material: 'paint', color: '#ffffff' },
  roof: { style: 'hip', material: 'slate', color: '#1e293b' },
  room_overrides: {},
  lighting_preset: 'evening',
  furniture: [],
}

describe('Step 9 AI Workspace Panels', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders AiChatPanel, sends messages, and wires Preview / Approve / Reject callbacks without auto-applying', async () => {
    aiApi.getAiChatHistory.mockResolvedValue([])
    aiApi.sendAiChatMessage.mockResolvedValue({
      model_id: SAMPLE_MODEL.model_id,
      assistant_message: {
        id: 'a-1',
        role: 'assistant',
        content: 'Living Room is 25.0 m². Here is a birch wood preview.',
        selected_room_id: 'r-living',
        referenced_rooms: ['r-living'],
        proposed_changes: PROPOSED_CUSTOMIZATION,
        created_at: '2026-12-16T00:00:00Z',
      },
      history: [
        {
          id: 'u-1',
          role: 'user',
          content: 'Suggest flooring for Living Room',
          selected_room_id: 'r-living',
          proposed_changes: null,
          referenced_rooms: [],
          created_at: '2026-12-16T00:00:00Z',
        },
        {
          id: 'a-1',
          role: 'assistant',
          content: 'Living Room is 25.0 m². Here is a birch wood preview.',
          selected_room_id: 'r-living',
          referenced_rooms: ['r-living'],
          proposed_changes: PROPOSED_CUSTOMIZATION,
          created_at: '2026-12-16T00:00:00Z',
        },
      ],
    })

    const onPreview = vi.fn()
    const onApply = vi.fn()
    const onReject = vi.fn()

    render(
      <AiChatPanel
        model={SAMPLE_MODEL}
        selectedRoomId="r-living"
        onSelectRoom={() => {}}
        onPreviewProposal={onPreview}
        onApplyProposal={onApply}
        onRejectProposal={onReject}
      />,
    )

    await waitFor(() => expect(aiApi.getAiChatHistory).toHaveBeenCalledWith(SAMPLE_MODEL.model_id))

    const input = screen.getByLabelText(/ask ai architectural assistant/i)
    fireEvent.change(input, { target: { value: 'Suggest flooring for Living Room' } })
    fireEvent.click(screen.getByRole('button', { name: /send/i }))

    await screen.findByText(/Living Room is 25\.0 m²/i)
    expect(onApply).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: /^preview$/i }))
    expect(onPreview).toHaveBeenCalledWith(PROPOSED_CUSTOMIZATION, 'AI Chat Proposal')

    fireEvent.click(screen.getByRole('button', { name: /approve & apply/i }))
    expect(onApply).toHaveBeenCalledWith(PROPOSED_CUSTOMIZATION)

    fireEvent.click(screen.getByRole('button', { name: /reject/i }))
    expect(onReject).toHaveBeenCalledTimes(1)
  })

  it('renders all 7 interior themes and supports Preview / Approve / Reject flow', async () => {
    aiApi.generateAiInteriorDesign.mockResolvedValue({
      model_id: SAMPLE_MODEL.model_id,
      theme: 'Scandinavian',
      summary: 'Warm oak floors with minimal matte white walls.',
      palette: [{ name: 'Birch Wood', hex: '#d6b892', surface: 'floor' }],
      room_recommendations: [
        {
          room_id: 'r-living',
          room_name: 'Living Room',
          recommended_floor_material: 'wood',
          recommended_floor_color: '#d6b892',
          suggested_furniture: ['3-seat sofa'],
          layout_notes: 'Keep 1.1m aisle clearance.',
        },
      ],
      proposed_customization: PROPOSED_CUSTOMIZATION,
      warnings: [],
      provider_info: { provider: 'gemini', model: 'gemini-3.5-flash-lite', disclaimer: 'Preview only.' },
    })

    const onPreview = vi.fn()
    const onApply = vi.fn()
    const onReject = vi.fn()

    render(
      <AiInteriorPanel
        model={SAMPLE_MODEL}
        selectedRoomId=""
        onSelectRoom={() => {}}
        onPreviewProposal={onPreview}
        onApplyProposal={onApply}
        onRejectProposal={onReject}
      />,
    )

    for (const themeName of ['Modern', 'Minimalist', 'Contemporary', 'Industrial', 'Scandinavian', 'Traditional', 'Luxury']) {
      expect(screen.getByRole('button', { name: themeName })).toBeInTheDocument()
    }

    fireEvent.click(screen.getByRole('button', { name: 'Scandinavian' }))
    fireEvent.click(screen.getByRole('button', { name: /generate scandinavian concept/i }))

    await screen.findByText(/Warm oak floors with minimal matte white walls/i)
    expect(onPreview).toHaveBeenCalledWith(PROPOSED_CUSTOMIZATION, 'Scandinavian Interior Preview')
    expect(onApply).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: /approve & apply/i }))
    expect(onApply).toHaveBeenCalledWith(PROPOSED_CUSTOMIZATION)

    fireEvent.click(screen.getByRole('button', { name: /reject/i }))
    expect(onReject).toHaveBeenCalledTimes(1)
  })

  it('distinguishes verified geometry from AI suggestions in AiInsightsPanel and previews exterior finishes', async () => {
    aiApi.analyzeModelArchitecture.mockResolvedValue({
      model_id: SAMPLE_MODEL.model_id,
      project_name: SAMPLE_MODEL.project_name,
      verified_metrics: {
        total_floor_area_sqm: 41.0,
        room_count: 2,
        wall_count: 5,
        exterior_wall_count: 4,
        interior_wall_count: 1,
        door_count: 2,
        window_count: 2,
        rooms: [],
      },
      efficiency_findings: [
        {
          id: 'f-1',
          category: 'Daylight',
          severity: 'advisory',
          room_id: 'r-bed1',
          verified_measurement: '4.00m x 4.00m (16.00 sqm)',
          suggestion: 'Add corner window for balanced daylight.',
          explanation: 'Reduces artificial daytime lighting load.',
        },
      ],
      circulation_and_accessibility: [],
      before_after_suggestions: [
        {
          id: 'ba-1',
          target: 'Bedroom 1',
          before_state: 'Single side opening',
          after_suggestion: 'Dual-aspect window layout',
          rationale: 'Improves cross ventilation.',
        },
      ],
      summary: 'Compact 41 sqm residence with strong square proportions.',
      provider_info: { provider: 'gemini', model: 'gemini-3.5-flash-lite', disclaimer: 'Advisory only.' },
    })

    aiApi.generateAiVisualization.mockResolvedValue({
      model_id: SAMPLE_MODEL.model_id,
      exterior_style: 'Nordic Slate Pavilion',
      roof_recommendation: 'Hip slate roof.',
      lighting_recommendation: 'Warm evening dusk.',
      exterior_finishes: 'Light stucco.',
      visualization_prompt: 'Architectural twilight pavilion.',
      proposed_customization_patch: PROPOSED_CUSTOMIZATION,
      concept_image_data_url: null,
      image_generation_note: 'Text visualization guidance only.',
      provider_info: { provider: 'gemini', model: 'gemini-3.5-flash-lite', disclaimer: 'Preview only.' },
    })

    const onPreview = vi.fn()
    render(
      <AiInsightsPanel
        model={SAMPLE_MODEL}
        selectedRoomId=""
        onPreviewProposal={onPreview}
        onApplyProposal={() => {}}
        onRejectProposal={() => {}}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /analyze floor plan & 3d layout/i }))
    await screen.findByText(/Verified Model Geometry/i)
    expect(screen.getByText(/41\.0 m² total across 2 rooms/i)).toBeInTheDocument()
    expect(screen.getByText(/AI Suggestion/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /recommend exterior & lighting/i }))
    await screen.findByText(/Nordic Slate Pavilion/i)
    expect(onPreview).toHaveBeenCalledWith(PROPOSED_CUSTOMIZATION, 'AI Exterior Visualization Preview')
  })

  it('generates Architectural Report with transparent assumptions, disclaimer, JSON and PDF export actions', async () => {
    aiApi.fetchArchitecturalReport.mockResolvedValue({
      model_id: SAMPLE_MODEL.model_id,
      project_name: SAMPLE_MODEL.project_name,
      generated_at: '2026-12-16T00:00:00Z',
      total_floor_area_sqm: 41.0,
      total_floor_area_sqft: 441.32,
      room_count: 2,
      door_count: 2,
      window_count: 2,
      wall_count: 5,
      exterior_wall_count: 4,
      interior_wall_count: 1,
      rooms: SAMPLE_MODEL.rooms,
      furniture_inventory: [],
      material_selections: { walls: 'paint (#f1f5f9)' },
      estimated_material_quantities: [],
      approximate_cost_estimates: [
        { item: 'Flooring Finish (wood)', quantity_summary: '45.10 sqm', unit_rate_usd: 78, estimated_cost_usd: 3517.8 },
      ],
      estimated_total_cost_usd: 6420.5,
      assumptions: ['Includes 10% cutting wastage factor.'],
      disclaimer: 'NON-CERTIFIED CONCEPTUAL ESTIMATE: early planning only.',
    })
    aiApi.downloadArchitecturalReportPdf.mockResolvedValue(new Blob(['%PDF-1.4'], { type: 'application/pdf' }))

    render(<ArchitecturalReportPanel model={SAMPLE_MODEL} />)
    fireEvent.click(screen.getByRole('button', { name: /generate architectural report/i }))

    await screen.findByText(/41\.0 m²/i)
    expect(screen.getByText(/\$6,420\.5/i)).toBeInTheDocument()
    expect(screen.getByText(/NON-CERTIFIED CONCEPTUAL ESTIMATE/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /download pdf/i }))
    await waitFor(() => expect(aiApi.downloadArchitecturalReportPdf).toHaveBeenCalledWith(SAMPLE_MODEL.model_id))
  })
})
