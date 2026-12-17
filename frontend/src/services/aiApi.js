import { authFetch } from './authApi'
import { API_BASE_URL } from './floorPlanAnalysisApi'

function extractError(payload, fallback) {
  if (!payload) return fallback
  if (typeof payload.detail === 'string') return payload.detail
  if (payload.detail?.errors && Array.isArray(payload.detail.errors)) {
    return payload.detail.errors.join(' ')
  }
  if (payload.detail?.message) return payload.detail.message
  return fallback
}

async function postJson(url, body, fallbackMessage) {
  const response = await authFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  })
  if (!response.ok) {
    let payload = null
    try {
      payload = await response.json()
    } catch {
      // ignore non-json error body
    }
    throw new Error(extractError(payload, `${fallbackMessage} (HTTP ${response.status}).`))
  }
  return response.json()
}

export async function analyzeModelArchitecture(modelId, { focus = null, selectedRoomId = null } = {}) {
  return postJson(
    `${API_BASE_URL}/api/models/${encodeURIComponent(modelId)}/ai/analyze`,
    {
      focus: focus || null,
      selected_room_id: selectedRoomId || null,
    },
    'Failed to run AI architectural analysis',
  )
}

export async function generateAiInteriorDesign(
  modelId,
  { theme = 'Modern', roomId = null, notes = null } = {},
) {
  return postJson(
    `${API_BASE_URL}/api/models/${encodeURIComponent(modelId)}/ai/interior`,
    {
      theme,
      room_id: roomId || null,
      notes: notes || null,
    },
    'Failed to generate interior design recommendations',
  )
}

export async function generateAiVisualization(
  modelId,
  { preferredMood = null, generateConceptImage = false } = {},
) {
  return postJson(
    `${API_BASE_URL}/api/models/${encodeURIComponent(modelId)}/ai/visualize`,
    {
      preferred_mood: preferredMood || null,
      generate_concept_image: Boolean(generateConceptImage),
    },
    'Failed to generate exterior visualization advice',
  )
}

export async function getAiChatHistory(modelId) {
  const response = await authFetch(
    `${API_BASE_URL}/api/models/${encodeURIComponent(modelId)}/ai/chat`,
  )
  if (!response.ok) {
    throw new Error(`Could not load chat history (HTTP ${response.status}).`)
  }
  return response.json()
}

export async function sendAiChatMessage(modelId, { message, selectedRoomId = null }) {
  return postJson(
    `${API_BASE_URL}/api/models/${encodeURIComponent(modelId)}/ai/chat`,
    {
      message,
      selected_room_id: selectedRoomId || null,
    },
    'Failed to send AI chat message',
  )
}

export async function clearAiChatHistory(modelId) {
  const response = await authFetch(
    `${API_BASE_URL}/api/models/${encodeURIComponent(modelId)}/ai/chat`,
    { method: 'DELETE' },
  )
  if (!response.ok) {
    throw new Error(`Could not clear chat history (HTTP ${response.status}).`)
  }
  return response.json()
}

export async function fetchArchitecturalReport(modelId) {
  const response = await authFetch(`${API_BASE_URL}/api/models/${encodeURIComponent(modelId)}/report`)
  if (!response.ok) {
    let payload = null
    try {
      payload = await response.json()
    } catch {
      // ignore non-json
    }
    throw new Error(extractError(payload, `Could not generate report (HTTP ${response.status}).`))
  }
  return response.json()
}

export function getArchitecturalReportPdfUrl(modelId) {
  return `${API_BASE_URL}/api/models/${encodeURIComponent(modelId)}/report/pdf`
}

export async function downloadArchitecturalReportPdf(modelId) {
  const response = await authFetch(getArchitecturalReportPdfUrl(modelId))
  if (!response.ok) {
    throw new Error(`Failed to download PDF report (HTTP ${response.status}).`)
  }
  const blob = await response.blob()
  const objectUrl = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = objectUrl
  link.download = `${modelId}-report.pdf`
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(objectUrl)
  return blob
}
