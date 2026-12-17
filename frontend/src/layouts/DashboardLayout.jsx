import { Search, X } from 'lucide-react'
import { useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import Sidebar from '../components/dashboard/Sidebar'
import TopHeader from '../components/dashboard/TopHeader'

const ROUTE_TITLES = {
  '/dashboard': 'Dashboard',
  '/dashboard/new-project': 'Upload Floor Plan',
  '/dashboard/upload-floor-plan': 'Upload Floor Plan',
  '/dashboard/floor-plan-editor': 'Floor Plan Editor',
  '/dashboard/projects': 'My Projects',
  '/dashboard/floor-plans': 'Floor Plan Library',
  '/dashboard/workspace-3d': '3D Workspace',
  '/dashboard/interior': 'Interior Design',
  '/dashboard/exterior': 'Exterior Design',
  '/dashboard/settings': 'Settings',
}

function getHeaderTitle(pathname) {
  if (ROUTE_TITLES[pathname]) {
    return ROUTE_TITLES[pathname]
  }
  if (pathname.startsWith('/dashboard/projects/')) {
    return 'Project Overview'
  }
  return 'Dashboard'
}

export default function DashboardLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const { pathname } = useLocation()

  const title = getHeaderTitle(pathname)

  return (
    <div className="flex min-h-screen bg-slate-100/70 text-slate-900">
      <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopHeader
          title={title}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onOpenSidebar={() => setSidebarOpen(true)}
        />

        <div className="border-b border-slate-200/80 bg-white px-4 py-2.5 md:hidden">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search projects, house types..."
              aria-label="Search projects"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-8 pl-9 text-sm text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-0.5 text-slate-400"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <main className="flex-1 p-4 sm:p-6 lg:p-8">
          <div className="mx-auto max-w-7xl">
            <Outlet context={{ searchQuery, setSearchQuery }} />
          </div>
        </main>
      </div>
    </div>
  )
}
