import { authFetch } from './authApi'

export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL?.replace(/\/+$/, '') ||
  (import.meta.env.MODE === 'test' ? 'http://127.0.0.1:8000' : '')

export async function analyzeFloorPlanImage({ imageUrl, fileName = 'floor-plan.png', file = null }) {
  let uploadBlob = file
  if (!uploadBlob) {
    if (!imageUrl) {
      throw new Error('Upload a JPG, JPEG, or PNG floor plan image before running AI analysis.')
    }
    const imgResponse = await fetch(imageUrl)
    if (!imgResponse.ok) {
      throw new Error('Could not read the uploaded floor plan image for analysis.')
    }
    uploadBlob = await imgResponse.blob()
  }

  const formData = new FormData()
  formData.append('file', uploadBlob, fileName)

  const response = await authFetch(`${API_BASE_URL}/api/analyze-floor-plan`, {
    method: 'POST',
    body: formData,
  })

  if (!response.ok) {
    let detail = `Analysis failed with status ${response.status}.`
    try {
      const payload = await response.json()
      if (payload?.detail) {
        detail = payload.detail
      }
    } catch {
      // Keep status message if response body is not JSON.
    }
    throw new Error(detail)
  }

  return response.json()
}

export async function recognizeFloorPlanOcr({
  imageUrl,
  fileName = 'floor-plan.png',
  file = null,
  ocrEngine = 'auto',
  projectId = null,
}) {
  let uploadBlob = file
  if (!uploadBlob) {
    if (!imageUrl) {
      throw new Error('Upload a JPG, JPEG, or PNG floor plan image before running OCR recognition.')
    }
    const imgResponse = await fetch(imageUrl)
    if (!imgResponse.ok) {
      throw new Error('Could not read the uploaded floor plan image for OCR.')
    }
    uploadBlob = await imgResponse.blob()
  }

  const formData = new FormData()
  formData.append('file', uploadBlob, fileName)
  formData.append('ocr_engine', ocrEngine || 'auto')
  if (projectId) {
    formData.append('project_id', projectId)
  }

  const response = await authFetch(`${API_BASE_URL}/api/ocr/recognize`, {
    method: 'POST',
    body: formData,
  })

  if (!response.ok) {
    let detail = `OCR recognition failed with status ${response.status}.`
    try {
      const payload = await response.json()
      if (payload?.detail) {
        detail = typeof payload.detail === 'string' ? payload.detail : JSON.stringify(payload.detail)
      }
    } catch {
      // Keep fallback message
    }
    throw new Error(detail)
  }

  return response.json()
}
