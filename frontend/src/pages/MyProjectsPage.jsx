import { AlertCircle, Loader2, Plus } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import ProjectCard from '../components/dashboard/ProjectCard'
import {
  archiveProject,
  createProject,
  deleteProject,
  duplicateProject,
  listProjects,
  restoreProject,
  updateProject,
} from '../services/projectsApi'

const STATUS_TABS = ['All', 'Completed', 'Processing', 'Draft', 'Archived']

export default function MyProjectsPage() {
  const [activeStatus, setActiveStatus] = useState('All')
  const [projects, setProjects] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [showCreateForm, setShowCreateForm] = useState(false)
  const [newName, setNewName] = useState('')
  const [houseType, setHouseType] = useState('Independent House')
  const [floors, setFloors] = useState(1)
  const [creating, setCreating] = useState(false)

  const { searchQuery = '' } = useOutletContext() ?? {}
  const normalized = searchQuery.trim().toLowerCase()

  const refresh = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const items = await listProjects({ includeArchived: true })
      setProjects(Array.isArray(items) ? items : [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch your projects.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  async function handleCreate(event) {
    event.preventDefault()
    if (!newName.trim() || creating) return
    setCreating(true)
    setError('')
    try {
      const created = await createProject({
        name: newName.trim(),
        houseType,
        floors: Number(floors) || 1,
      })
      setProjects((prev) => [created, ...prev])
      setNewName('')
      setShowCreateForm(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create project.')
    } finally {
      setCreating(false)
    }
  }

  async function handleRename(id, nextName) {
    const updated = await updateProject(id, { name: nextName })
    setProjects((prev) => prev.map((p) => (p.id === id ? updated : p)))
  }

  async function handleDuplicate(id) {
    const copy = await duplicateProject(id)
    setProjects((prev) => [copy, ...prev])
  }

  async function handleArchive(id) {
    const updated = await archiveProject(id)
    setProjects((prev) => prev.map((p) => (p.id === id ? updated : p)))
  }

  async function handleRestore(id) {
    const updated = await restoreProject(id)
    setProjects((prev) => prev.map((p) => (p.id === id ? updated : p)))
  }

  async function handleDelete(id) {
    await deleteProject(id)
    setProjects((prev) => prev.filter((p) => p.id !== id))
  }

  const visibleProjects = projects.filter((project) => {
    const st = (project.status || 'draft').toLowerCase()
    const matchesStatus =
      activeStatus === 'All'
        ? !project.is_archived
        : activeStatus === 'Archived'
          ? Boolean(project.is_archived) || st === 'archived'
          : !project.is_archived && st === activeStatus.toLowerCase()
    const matchesSearch =
      !normalized ||
      project.name.toLowerCase().includes(normalized) ||
      (project.house_type || '').toLowerCase().includes(normalized)
    return matchesStatus && matchesSearch
  })

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-xl font-bold text-slate-900">All Architectural Projects</h2>
          <p className="mt-1 text-sm text-slate-500">
            Create, rename, duplicate, archive, and manage your private floor plans and 3D homes.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowCreateForm((prev) => !prev)}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-blue-700"
        >
          <Plus className="h-4 w-4" />
          New Project
        </button>
      </div>

      {showCreateForm && (
        <form
          onSubmit={handleCreate}
          className="flex flex-wrap items-end gap-3 rounded-xl border border-blue-200 bg-white p-4 shadow-xs"
        >
          <div className="min-w-52 flex-1">
            <label htmlFor="projects-create-name" className="block text-xs font-semibold text-slate-700">
              Project Name
            </label>
            <input
              id="projects-create-name"
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. Modern Lakeside Retreat"
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500"
            />
          </div>
          <div>
            <label htmlFor="projects-create-type" className="block text-xs font-semibold text-slate-700">
              House Type
            </label>
            <select
              id="projects-create-type"
              value={houseType}
              onChange={(e) => setHouseType(e.target.value)}
              className="mt-1 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800"
            >
              <option value="Independent House">Independent House</option>
              <option value="Villa">Villa</option>
              <option value="Apartment">Apartment</option>
            </select>
          </div>
          <div>
            <label htmlFor="projects-create-floors" className="block text-xs font-semibold text-slate-700">
              Floors
            </label>
            <input
              id="projects-create-floors"
              type="number"
              min="1"
              max="5"
              value={floors}
              onChange={(e) => setFloors(e.target.value)}
              className="mt-1 w-20 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800"
            />
          </div>
          <button
            type="submit"
            disabled={creating}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
          >
            {creating ? 'Creating...' : 'Create'}
          </button>
        </form>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
        >
          <AlertCircle className="h-4 w-4 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {STATUS_TABS.map((status) => (
          <button
            key={status}
            type="button"
            onClick={() => setActiveStatus(status)}
            className={`rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors ${
              activeStatus === status
                ? 'bg-slate-900 text-white'
                : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            {status}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-10 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
          Loading projects...
        </div>
      ) : visibleProjects.length > 0 ? (
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
          {visibleProjects.map((project) => (
            <ProjectCard
              key={project.id}
              project={project}
              onRename={handleRename}
              onDuplicate={handleDuplicate}
              onArchive={handleArchive}
              onRestore={handleRestore}
              onDelete={handleDelete}
            />
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-12 text-center">
          <p className="text-sm font-medium text-slate-700">
            No projects match the selected filter.
          </p>
        </div>
      )}
    </div>
  )
}
