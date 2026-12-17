import {
  Box,
  Compass,
  FolderKanban,
  Home,
  LayoutDashboard,
  LogOut,
  Map,
  Palette,
  PlusSquare,
  Settings,
  Sofa,
  UploadCloud,
  X,
} from 'lucide-react'
import { Link, NavLink, useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'

export const SIDEBAR_NAV_ITEMS = [
  { label: 'Dashboard', to: '/dashboard', icon: LayoutDashboard, end: true },
  { label: 'New Project', to: '/dashboard/new-project', icon: PlusSquare },
  { label: 'Upload Floor Plan', to: '/dashboard/upload-floor-plan', icon: UploadCloud },
  { label: 'My Projects', to: '/dashboard/projects', icon: FolderKanban },
  { label: 'Floor Plan Library', to: '/dashboard/floor-plans', icon: Map },
  { label: '3D Workspace', to: '/dashboard/workspace-3d', icon: Box },
  { label: 'Interior Design', to: '/dashboard/interior', icon: Sofa },
  { label: 'Exterior Design', to: '/dashboard/exterior', icon: Palette },
  { label: 'Settings', to: '/dashboard/settings', icon: Settings },
]

export default function Sidebar({ isOpen, onClose }) {
  const { logout } = useAuth()
  const navigate = useNavigate()

  async function handleLogout() {
    onClose?.()
    await logout()
    navigate('/login', { replace: true })
  }

  return (
    <>
      {isOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-xs lg:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-68 flex-col border-r border-slate-800/80 bg-[#0B1528] text-slate-300 transition-transform duration-200 ease-out lg:static lg:translate-x-0 ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-800/80 px-5">
          <Link
            to="/dashboard"
            onClick={onClose}
            className="flex items-center gap-3 text-white"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600 text-white shadow-xs">
              <Compass className="h-5 w-5" />
            </span>
            <div className="leading-tight">
              <span className="block text-sm font-bold tracking-wide text-white">
                HOMEVISION <span className="text-blue-400">AI</span>
              </span>
              <span className="block text-[11px] font-medium text-slate-400">
                Architectural Suite
              </span>
            </div>
          </Link>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-white lg:hidden"
            aria-label="Close navigation menu"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-5" aria-label="Sidebar">
          {SIDEBAR_NAV_ITEMS.map((item) => {
            const Icon = item.icon
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={onClose}
                className={({ isActive }) =>
                  `group flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-all duration-150 ${
                    isActive
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-300 hover:bg-slate-800/75 hover:text-white'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon
                      className={`h-4 w-4 shrink-0 transition-colors ${
                        isActive ? 'text-white' : 'text-slate-400 group-hover:text-blue-400'
                      }`}
                    />
                    <span>{item.label}</span>
                  </>
                )}
              </NavLink>
            )
          })}
        </nav>

        <div className="space-y-1 border-t border-slate-800/80 p-3">
          <Link
            to="/"
            onClick={onClose}
            className="flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-xs font-medium text-slate-400 transition-colors hover:bg-slate-800/75 hover:text-white"
          >
            <Home className="h-4 w-4 text-slate-400" />
            <span>Back to Landing Page</span>
          </Link>
          <button
            type="button"
            onClick={handleLogout}
            className="flex w-full items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-left text-xs font-medium text-rose-300 transition-colors hover:bg-rose-950/50 hover:text-rose-200"
          >
            <LogOut className="h-4 w-4 text-rose-400" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>
    </>
  )
}
