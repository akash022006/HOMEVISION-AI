import {
  AlertCircle,
  Archive,
  ArrowRight,
  CheckCircle2,
  Clock3,
  FolderKanban,
  Loader2,
  Plus,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Link, useOutletContext } from 'react-router-dom'
import ProjectCard from '../components/dashboard/ProjectCard'
import QuickActions from '../components/dashboard/QuickActions'
import StatCard from '../components/dashboard/StatCard'
import WelcomeBanner from '../components/dashboard/WelcomeBanner'
import { useAuth } from '../context/AuthContext'
import { QUICK_ACTIONS } from '../data/dashboardData'
import {
  archiveProject,
  createProject,
  deleteProject,
  duplicateProject,
  listProjects,
  restoreProject,
  updateProject,
} from '../services/projectsApi'

export default function DashboardPage() {
  const { user } = useAuth()
  const { searchQuery = '', setSearchQuery } = useOutletContext() ?? {}
  const [projects, setProjects] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [newName, setNewName] = useState('')
  const [houseType, setHouseType] = useState('Independent House')
  const [creating, setCreating] = useState(false)

  const loadProjects = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await listProjects({ includeArchived: true })
      setProjects(Array.isArray(data) ? data : [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load your projects.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadProjects()
  }, [loadProjects])

  async function handleQuickCreate(event) {
    event.preventDefault()
    if (!newName.trim() || creating) return
    setCreating(true)
    setError('')
    try {
      const created = await createProject({
        name: newName.trim(),
        houseType,
        floors: 1,
      })
      setProjects((prev) => [created, ...prev])
      setNewName('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create project.')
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

  const activeProjects = projects.filter((p) => !p.is_archived)
  const completedCount = projects.filter((p) => p.status === 'completed' || Boolean(p.model_id)).length
  const draftCount = projects.filter((p) => p.status === 'draft' || p.status === 'processing').length
  const archivedCount = projects.filter((p) => p.is_archived || p.status === 'archived').length

  const stats = [
    {
      label: 'Total Projects',
      value: projects.length,
      helper: `Owned by ${user?.display_name || 'your studio'}`,
      icon: FolderKanban,
      accentClass: 'bg-blue-50 text-blue-600',
    },
    {
      label: 'Completed Models',
      value: completedCount,
      helper: 'Ready for 3D walkthrough',
      icon: CheckCircle2,
      accentClass: 'bg-emerald-50 text-emerald-600',
    },
    {
      label: 'Processing Projects',
      value: draftCount,
      helper: 'Active drafts & uploads',
      icon: Clock3,
      accentClass: 'bg-amber-50 text-amber-600',
    },
    {
      label: 'Archived Designs',
      value: archivedCount,
      helper: 'Preserved in workspace',
      icon: Archive,
      accentClass: 'bg-indigo-50 text-indigo-600',
    },
  ]

  const normalized = searchQuery.trim().toLowerCase()
  const filteredProjects = normalized
    ? activeProjects.filter(
        (project) =>
          project.name.toLowerCase().includes(normalized) ||
          (project.house_type || '').toLowerCase().includes(normalized) ||
          (project.status || '').toLowerCase().includes(normalized),
      )
    : activeProjects.slice(0, 8)

  return (
    <div className="space-y-8">
      <WelcomeBanner />

      <section aria-label="Project statistics">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {stats.map((stat) => (
            <StatCard key={stat.label} {...stat} />
          ))}
        </div>
      </section>

      <QuickActions actions={QUICK_ACTIONS} />

      {/* Inline Quick Project Creation */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Create New Studio Project</h2>
            <p className="text-xs text-slate-500">
              Start an isolated workspace container for your floor plan, 3D model, and reports.
            </p>
          </div>
          <form onSubmit={handleQuickCreate} className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. Oakridge Courtyard Villa"
              aria-label="New project name"
              className="w-56 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 focus:bg-white"
            />
            <select
              value={houseType}
              onChange={(e) => setHouseType(e.target.value)}
              aria-label="House type"
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-sm text-slate-800 outline-none focus:border-blue-500"
            >
              <option value="Independent House">Independent House</option>
              <option value="Villa">Villa</option>
              <option value="Apartment">Apartment</option>
            </select>
            <button
              type="submit"
              disabled={creating || !newName.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              Create Project
            </button>
          </form>
        </div>
      </section>

      <section>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Recent Projects</h2>
            <p className="text-sm text-slate-500">
              {normalized
                ? `Showing ${filteredProjects.length} matching project(s) for "${searchQuery}"`
                : 'Your private architectural projects and 3D workspaces'}
            </p>
          </div>

          <Link
            to="/dashboard/projects"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-blue-600 transition-colors hover:text-blue-700"
          >
            View all projects
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-4 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
          >
            <AlertCircle className="h-4 w-4 text-rose-600" />
            <span>{error}</span>
          </div>
        )}

        {loading ? (
          <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-8 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
            Loading your studio projects...
          </div>
        ) : filteredProjects.length > 0 ? (
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
            {filteredProjects.map((project) => (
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
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
            <p className="text-sm font-medium text-slate-700">
              {normalized
                ? `No projects matched "${searchQuery}".`
                : 'You do not have any projects yet. Create one above or upload a floor plan to begin.'}
            </p>
            {setSearchQuery && normalized && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="mt-3 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                Clear search
              </button>
            )}
          </div>
        )}
      </section>
    </div>
  )
}
