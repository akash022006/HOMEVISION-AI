import { authFetch } from './authApi'
import { API_BASE_URL } from './floorPlanAnalysisApi'

function extractErrorMessage(payload, fallback) {
  if (!payload) return fallback
  if (typeof payload.detail === 'string') return payload.detail
  if (payload.detail?.errors && Array.isArray(payload.detail.errors)) {
    return payload.detail.errors.join(' ')
  }
  if (payload.detail?.message) return payload.detail.message
  return fallback
}

export async function listGeneratedModels() {
  const response = await authFetch(`${API_BASE_URL}/api/models`)
  if (!response.ok) {
    throw new Error(`Failed to fetch generated models (HTTP ${response.status}).`)
  }
  return response.json()
}

export async function getModelMetadata(modelId) {
  const response = await authFetch(`${API_BASE_URL}/api/models/${encodeURIComponent(modelId)}`)
  if (!response.ok) {
    let payload = null
    try {
      payload = await response.json()
    } catch {
      // ignore non-json error bodies
    }
    throw new Error(
      extractErrorMessage(payload, `Could not load model '${modelId}' (HTTP ${response.status}).`),
    )
  }
  return response.json()
}

export async function generateHouse3DModel({ projectName, floorPlanJson, options = {} }) {
  const payload = {
    project_name: projectName || 'HOMEVISION Project',
    calibration: {
      unit: floorPlanJson.calibration?.unit || 'Feet',
      pixels_per_unit:
        floorPlanJson.calibration?.pixelsPerUnit ?? floorPlanJson.calibration?.pixels_per_unit,
    },
    walls: floorPlanJson.walls || [],
    rooms: floorPlanJson.rooms || [],
    openings: floorPlanJson.openings || [],
    options,
  }

  const response = await authFetch(`${API_BASE_URL}/api/models/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })

  if (!response.ok) {
    let errBody = null
    try {
      errBody = await response.json()
    } catch {
      // ignore non-json error bodies
    }
    throw new Error(
      extractErrorMessage(errBody, `3D model generation failed (HTTP ${response.status}).`),
    )
  }

  return response.json()
}

export async function getModelCustomization(modelId) {
  const response = await authFetch(
    `${API_BASE_URL}/api/models/${encodeURIComponent(modelId)}/customization`,
  )
  if (!response.ok) {
    throw new Error(`Could not load customization (HTTP ${response.status}).`)
  }
  return response.json()
}

export async function saveModelCustomization(modelId, customization) {
  const response = await authFetch(
    `${API_BASE_URL}/api/models/${encodeURIComponent(modelId)}/customization`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(customization),
    },
  )
  if (!response.ok) {
    let errBody = null
    try {
      errBody = await response.json()
    } catch {
      // ignore
    }
    throw new Error(
      extractErrorMessage(errBody, `Could not save customization (HTTP ${response.status}).`),
    )
  }
  return response.json()
}

export async function exportCustomizedModel(modelId, customization = null) {
  const response = await authFetch(
    `${API_BASE_URL}/api/models/${encodeURIComponent(modelId)}/export`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: customization ? JSON.stringify(customization) : null,
    },
  )
  if (!response.ok) {
    let errBody = null
    try {
      errBody = await response.json()
    } catch {
      // ignore
    }
    throw new Error(
      extractErrorMessage(errBody, `Customized GLB export failed (HTTP ${response.status}).`),
    )
  }
  return response.json()
}

export function getModelDownloadUrl(model, variant = 'default') {
  if (!model?.download_url) return ''
  const base = model.download_url.startsWith('http')
    ? model.download_url
    : `${API_BASE_URL}${model.download_url}`
  if (variant === 'customized') {
    return base.includes('?') ? `${base}&variant=customized` : `${base}?variant=customized`
  }
  return base
}
