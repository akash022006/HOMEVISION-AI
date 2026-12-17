import { authFetch } from './authApi'
import { API_BASE_URL } from './floorPlanAnalysisApi'

function extractProjectError(payload, fallback) {
  if (!payload) return fallback
  if (typeof payload.detail === 'string') return payload.detail
  if (payload.detail?.message) return payload.detail.message
  return fallback
}

async function parseOrThrow(response, fallback) {
  if (!response.ok) {
    let payload = null
    try {
      payload = await response.json()
    } catch {
      // ignore non-json
    }
    throw new Error(extractProjectError(payload, `${fallback} (HTTP ${response.status}).`))
  }
  return response.json()
}

export async function listProjects({ includeArchived = false, status = '', q = '' } = {}) {
  const params = new URLSearchParams()
  if (includeArchived) params.set('include_archived', 'true')
  if (status) params.set('status', status)
  if (q) params.set('q', q)
  const qs = params.toString() ? `?${params.toString()}` : ''
  const res = await authFetch(`${API_BASE_URL}/api/projects${qs}`)
  return parseOrThrow(res, 'Failed to load projects')
}

export async function createProject({ name, houseType = 'Independent House', floors = 1, summary = '' }) {
  const res = await authFetch(`${API_BASE_URL}/api/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      house_type: houseType,
      floors: Number(floors) || 1,
      summary,
    }),
  })
  return parseOrThrow(res, 'Failed to create project')
}

export async function getProject(projectId) {
  const res = await authFetch(`${API_BASE_URL}/api/projects/${encodeURIComponent(projectId)}`)
  return parseOrThrow(res, 'Failed to load project')
}

export async function updateProject(projectId, updates) {
  const res = await authFetch(`${API_BASE_URL}/api/projects/${encodeURIComponent(projectId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates),
  })
  return parseOrThrow(res, 'Failed to update project')
}

export async function duplicateProject(projectId) {
  const res = await authFetch(
    `${API_BASE_URL}/api/projects/${encodeURIComponent(projectId)}/duplicate`,
    { method: 'POST' },
  )
  return parseOrThrow(res, 'Failed to duplicate project')
}

export async function archiveProject(projectId) {
  const res = await authFetch(
    `${API_BASE_URL}/api/projects/${encodeURIComponent(projectId)}/archive`,
    { method: 'POST' },
  )
  return parseOrThrow(res, 'Failed to archive project')
}

export async function restoreProject(projectId) {
  const res = await authFetch(
    `${API_BASE_URL}/api/projects/${encodeURIComponent(projectId)}/restore`,
    { method: 'POST' },
  )
  return parseOrThrow(res, 'Failed to restore project')
}

export async function deleteProject(projectId) {
  const res = await authFetch(
    `${API_BASE_URL}/api/projects/${encodeURIComponent(projectId)}`,
    { method: 'DELETE' },
  )
  return parseOrThrow(res, 'Failed to delete project')
}

export async function listProjectStorageObjects(projectId) {
  const res = await authFetch(
    `${API_BASE_URL}/api/storage/projects/${encodeURIComponent(projectId)}/objects`,
  )
  return parseOrThrow(res, 'Failed to list project files')
}

export async function uploadProjectAttachment(projectId, file, category = 'attachment') {
  const form = new FormData()
  form.append('file', file)
  form.append('category', category)
  const res = await authFetch(
    `${API_BASE_URL}/api/storage/projects/${encodeURIComponent(projectId)}/attachments`,
    { method: 'POST', body: form },
  )
  return parseOrThrow(res, 'Failed to upload project attachment')
}
