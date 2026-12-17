import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Box,
  Calendar,
  Copy,
  Download,
  FileText,
  Layers3,
  Loader2,
  Maximize2,
  Trash2,
  Upload,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import villaHorizonImg from '../assets/projects/villa-horizon.jpg'
import { authFetch } from '../services/authApi'
import { API_BASE_URL } from '../services/floorPlanAnalysisApi'
import {
  archiveProject,
  deleteProject,
  duplicateProject,
  getProject,
  listProjectStorageObjects,
  restoreProject,
  uploadProjectAttachment,
} from '../services/projectsApi'

export default function ProjectDetailPage() {
  const { projectId } = useParams()
  const navigate = useNavigate()
  const [project, setProject] = useState(null)
  const [objects, setObjects] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [uploading, setUploading] = useState(false)

  const loadDetail = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const proj = await getProject(projectId)
      setProject(proj)
      try {
        const storageList = await listProjectStorageObjects(projectId)
        setObjects(storageList.objects || [])
      } catch {
        setObjects([])
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load project.')
      setProject(null)
    } finally {
      setLoading(false)
    }
  }, [projectId])

  useEffect(() => {
    loadDetail()
  }, [loadDetail])

  async function handleFileUpload(event) {
    const file = event.target.files?.[0]
    if (!file || uploading) return
    setUploading(true)
    setError('')
    try {
      await uploadProjectAttachment(projectId, file, 'attachment')
      await loadDetail()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Attachment upload failed.')
    } finally {
      setUploading(false)
      event.target.value = ''
    }
  }

  async function handleDownloadObject(obj) {
    const res = await authFetch(`${API_BASE_URL}${obj.download_url}`)
    if (!res.ok) {
      setError(`Download failed (HTTP ${res.status}).`)
      return
    }
    const blob = await res.blob()
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = obj.original_filename
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }

  async function handleDuplicate() {
    const copy = await duplicateProject(project.id)
    navigate(`/dashboard/projects/${copy.id}`)
  }

  async function handleArchiveToggle() {
    const updated = project.is_archived
      ? await restoreProject(project.id)
      : await archiveProject(project.id)
    setProject(updated)
  }

  async function handleDelete() {
    await deleteProject(project.id)
    navigate('/dashboard/projects', { replace: true })
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-10 text-sm text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
        Loading project workspace...
      </div>
    )
  }

  if (!project) {
    return (
      <div className="space-y-4">
        <Link
          to="/dashboard/projects"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to My Projects
        </Link>
        <div
          role="alert"
          className="flex items-center gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800"
        >
          <AlertCircle className="h-5 w-5 text-rose-600" />
          <span>{error || 'Project not found or you do not have access.'}</span>
        </div>
      </div>
    )
  }

  const workspaceUrl = project.model_id
    ? `/dashboard/workspace-3d?modelId=${encodeURIComponent(project.model_id)}`
    : '/dashboard/upload-floor-plan'

  return (
    <div className="space-y-6">
      <Link
        to="/dashboard/projects"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 transition-colors hover:text-slate-900"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to My Projects
      </Link>

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
        >
          <AlertCircle className="h-4 w-4 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="grid lg:grid-cols-5">
          <div className="aspect-[16/10] bg-slate-100 lg:col-span-3 lg:aspect-auto lg:min-h-[340px]">
            <img
              src={villaHorizonImg}
              alt={project.name}
              className="h-full w-full object-cover"
            />
          </div>

          <div className="flex flex-col justify-between p-6 sm:p-8 lg:col-span-2">
            <div>
              <span className="inline-flex rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700 capitalize">
                {project.status}
              </span>
              <h2 className="mt-4 text-2xl font-bold text-slate-900">{project.name}</h2>
              <p className="mt-1 text-sm font-medium text-slate-500">{project.house_type}</p>
              <p className="mt-4 text-sm leading-relaxed text-slate-600">
                {project.summary || 'Private architectural studio project.'}
              </p>

              <dl className="mt-6 space-y-3 border-t border-slate-100 pt-5 text-sm">
                <div className="flex items-center justify-between">
                  <dt className="inline-flex items-center gap-2 text-slate-500">
                    <Layers3 className="h-4 w-4 text-blue-600" />
                    Floors
                  </dt>
                  <dd className="font-semibold text-slate-900">
                    {project.floors} {project.floors === 1 ? 'Floor' : 'Floors'}
                  </dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="inline-flex items-center gap-2 text-slate-500">
                    <Maximize2 className="h-4 w-4 text-blue-600" />
                    Floor Area
                  </dt>
                  <dd className="font-semibold text-slate-900">
                    {project.total_area_sqm ? `${project.total_area_sqm.toFixed(1)} m²` : 'No model yet'}
                  </dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="inline-flex items-center gap-2 text-slate-500">
                    <Calendar className="h-4 w-4 text-blue-600" />
                    Last Modified
                  </dt>
                  <dd className="font-semibold text-slate-900">
                    {new Date(project.updated_at).toLocaleDateString()}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="mt-8 space-y-2.5">
              <Link
                to={workspaceUrl}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-700"
              >
                <Box className="h-4 w-4" />
                {project.model_id ? 'Open in 3D Workspace' : 'Upload Floor Plan'}
              </Link>

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={handleDuplicate}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Copy className="h-3.5 w-3.5" /> Duplicate
                </button>
                <button
                  type="button"
                  onClick={handleArchiveToggle}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {project.is_archived ? (
                    <>
                      <ArchiveRestore className="h-3.5 w-3.5" /> Restore
                    </>
                  ) : (
                    <>
                      <Archive className="h-3.5 w-3.5" /> Archive
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleDelete}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-rose-200 px-2.5 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Delete
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Stored Project Artifacts & Attachments */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Stored Project Files</h3>
            <p className="text-xs text-slate-500">
              Private GLB models, PDF reports, and attachments isolated to your account.
            </p>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100">
            <Upload className="h-3.5 w-3.5 text-blue-600" />
            {uploading ? 'Uploading...' : 'Attach File (JPG/PNG/PDF)'}
            <input
              type="file"
              accept=".jpg,.jpeg,.png,.pdf"
              onChange={handleFileUpload}
              className="hidden"
            />
          </label>
        </div>

        {objects.length > 0 ? (
          <div className="mt-4 divide-y divide-slate-100">
            {objects.map((obj) => (
              <div key={obj.object_key} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                <div className="flex items-center gap-2.5 min-w-0">
                  <FileText className="h-4 w-4 shrink-0 text-blue-600" />
                  <div className="min-w-0">
                    <p className="truncate font-medium text-slate-900">{obj.original_filename}</p>
                    <p className="text-[11px] text-slate-500">
                      {obj.category} · {(obj.size_bytes / 1024).toFixed(1)} KB · {obj.storage_backend}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleDownloadObject(obj)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" /> Download
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-4 text-xs text-slate-500">No files stored under this project yet.</p>
        )}
      </section>
    </div>
  )
}
