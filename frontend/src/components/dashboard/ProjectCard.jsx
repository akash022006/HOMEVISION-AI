import {
  Archive,
  ArchiveRestore,
  ArrowUpRight,
  Box,
  Calendar,
  Check,
  Copy,
  Layers3,
  Pencil,
  Trash2,
  X,
} from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import courtyardPavilionImg from '../../assets/projects/courtyard-pavilion.jpg'
import nordicGableImg from '../../assets/projects/nordic-gable.jpg'
import urbanTownhouseImg from '../../assets/projects/urban-townhouse.jpg'
import villaHorizonImg from '../../assets/projects/villa-horizon.jpg'

const FALLBACK_THUMBS = [villaHorizonImg, nordicGableImg, courtyardPavilionImg, urbanTownhouseImg]

const STATUS_STYLES = {
  completed: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  Completed: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  processing: 'border-blue-200 bg-blue-50 text-blue-700',
  Processing: 'border-blue-200 bg-blue-50 text-blue-700',
  draft: 'border-slate-200 bg-slate-100 text-slate-700',
  Draft: 'border-slate-200 bg-slate-100 text-slate-700',
  archived: 'border-amber-200 bg-amber-50 text-amber-800',
  Archived: 'border-amber-200 bg-amber-50 text-amber-800',
}

function pickThumbnail(project) {
  if (project.thumbnail) return project.thumbnail
  const seed = String(project.id || project.name || '')
    .split('')
    .reduce((acc, ch) => acc + ch.charCodeAt(0), 0)
  return FALLBACK_THUMBS[seed % FALLBACK_THUMBS.length]
}

function formatDate(raw) {
  if (!raw) return 'Just now'
  const dt = new Date(raw)
  if (Number.isNaN(dt.getTime())) return raw
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

export default function ProjectCard({
  project,
  onRename,
  onDuplicate,
  onArchive,
  onRestore,
  onDelete,
}) {
  const statusLabel =
    project.status ? project.status.charAt(0).toUpperCase() + project.status.slice(1) : 'Draft'
  const statusClass = STATUS_STYLES[project.status] ?? STATUS_STYLES.draft
  const houseType = project.house_type || project.houseType || 'Independent House'
  const modifiedLabel = formatDate(project.updated_at || project.lastModified)
  const thumbSrc = pickThumbnail(project)

  const [renaming, setRenaming] = useState(false)
  const [draftName, setDraftName] = useState(project.name)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busyAction, setBusyAction] = useState(false)

  async function submitRename(event) {
    event.preventDefault()
    const trimmed = draftName.trim()
    if (!trimmed || !onRename) return
    setBusyAction(true)
    try {
      await onRename(project.id, trimmed)
      setRenaming(false)
    } finally {
      setBusyAction(false)
    }
  }

  async function runAction(fn) {
    if (!fn || busyAction) return
    setBusyAction(true)
    try {
      await fn(project.id)
    } finally {
      setBusyAction(false)
    }
  }

  return (
    <article className="group flex flex-col overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:border-blue-200 hover:shadow-md">
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-slate-100">
        <img
          src={thumbSrc}
          alt={project.name}
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
          loading="lazy"
        />
        <span
          className={`absolute top-3 right-3 rounded-full border px-2.5 py-1 text-xs font-semibold backdrop-blur-xs ${statusClass}`}
        >
          {statusLabel}
        </span>
        {project.model_id && (
          <span className="absolute bottom-2.5 left-2.5 inline-flex items-center gap-1 rounded-md bg-slate-950/80 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-xs">
            <Box className="h-3 w-3 text-blue-400" />
            {project.room_count || 0} rooms · {(project.total_area_sqm || 0).toFixed(1)} m²
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col p-5">
        {renaming ? (
          <form onSubmit={submitRename} className="flex items-center gap-1.5">
            <input
              type="text"
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              aria-label={`Rename ${project.name}`}
              className="min-w-0 flex-1 rounded-lg border border-blue-400 px-2.5 py-1 text-sm font-semibold text-slate-900 outline-none"
              autoFocus
            />
            <button
              type="submit"
              disabled={busyAction}
              aria-label="Save project name"
              className="rounded-lg bg-blue-600 p-1.5 text-white hover:bg-blue-700"
            >
              <Check className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="Cancel rename"
              onClick={() => {
                setDraftName(project.name)
                setRenaming(false)
              }}
              className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </form>
        ) : (
          <div>
            <h3 className="truncate text-base font-semibold text-slate-900 transition-colors group-hover:text-blue-600">
              {project.name}
            </h3>
            <p className="mt-0.5 text-sm text-slate-500">{houseType}</p>
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-100 pt-3.5 text-xs text-slate-500">
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-600">
            <Layers3 className="h-3.5 w-3.5 text-blue-600" />
            {project.floors} {project.floors === 1 ? 'Floor' : 'Floors'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Calendar className="h-3.5 w-3.5 text-slate-400" />
            {modifiedLabel}
          </span>
        </div>

        {(onRename || onDuplicate || onArchive || onRestore || onDelete) && (
          <div className="mt-3 flex flex-wrap items-center gap-1 border-t border-slate-100 pt-3">
            {onRename && (
              <button
                type="button"
                disabled={busyAction}
                title="Rename project"
                aria-label={`Rename ${project.name}`}
                onClick={() => {
                  setDraftName(project.name)
                  setRenaming(true)
                }}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              >
                <Pencil className="h-3 w-3" /> Rename
              </button>
            )}
            {onDuplicate && (
              <button
                type="button"
                disabled={busyAction}
                title="Duplicate project"
                aria-label={`Duplicate ${project.name}`}
                onClick={() => runAction(onDuplicate)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              >
                <Copy className="h-3 w-3" /> Duplicate
              </button>
            )}
            {project.is_archived && onRestore && (
              <button
                type="button"
                disabled={busyAction}
                aria-label={`Restore ${project.name}`}
                onClick={() => runAction(onRestore)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50"
              >
                <ArchiveRestore className="h-3 w-3" /> Restore
              </button>
            )}
            {!project.is_archived && onArchive && (
              <button
                type="button"
                disabled={busyAction}
                aria-label={`Archive ${project.name}`}
                onClick={() => runAction(onArchive)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-amber-700 hover:bg-amber-50"
              >
                <Archive className="h-3 w-3" /> Archive
              </button>
            )}
            {onDelete && !confirmDelete && (
              <button
                type="button"
                disabled={busyAction}
                aria-label={`Delete ${project.name}`}
                onClick={() => setConfirmDelete(true)}
                className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50"
              >
                <Trash2 className="h-3 w-3" /> Delete
              </button>
            )}
            {onDelete && confirmDelete && (
              <div className="ml-auto flex items-center gap-1">
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => runAction(onDelete)}
                  className="rounded bg-rose-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-rose-700"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="rounded border border-slate-200 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        )}

        <div className="mt-4 flex gap-2">
          <Link
            to={`/dashboard/projects/${project.id}`}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-800 transition-all duration-150 hover:border-blue-600 hover:bg-blue-600 hover:text-white"
          >
            Open Project
            <ArrowUpRight className="h-4 w-4" />
          </Link>
          {project.model_id && (
            <Link
              to={`/dashboard/workspace-3d?modelId=${encodeURIComponent(project.model_id)}`}
              className="inline-flex items-center justify-center rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-600 hover:text-white"
              title="Open 3D Model"
            >
              3D
            </Link>
          )}
        </div>
      </div>
    </article>
  )
}
