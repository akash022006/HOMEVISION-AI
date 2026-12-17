import { Compass } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

export default function Navbar() {
  const { isAuthenticated, user, logout } = useAuth()

  return (
    <header className="border-b border-slate-200 bg-white/80 backdrop-blur-sm">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
        <Link to="/" className="flex items-center gap-2.5 text-slate-900">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-white">
            <Compass className="h-5 w-5" />
          </span>
          <span className="text-lg font-semibold tracking-tight">
            HOMEVISION <span className="text-sky-600">AI</span>
          </span>
        </Link>

        <nav className="flex items-center gap-4 text-sm font-medium text-slate-600 sm:gap-6">
          <Link to="/" className="transition-colors hover:text-slate-900">
            Overview
          </Link>
          {isAuthenticated ? (
            <>
              <span className="hidden text-xs text-slate-500 sm:inline">{user?.display_name}</span>
              <Link
                to="/dashboard"
                className="rounded-lg bg-blue-600 px-3.5 py-1.5 text-white transition-colors hover:bg-blue-700"
              >
                Dashboard
              </Link>
              <button
                type="button"
                onClick={() => logout()}
                className="text-xs font-semibold text-slate-600 hover:text-slate-900"
              >
                Sign Out
              </button>
            </>
          ) : (
            <>
              <Link to="/login" className="transition-colors hover:text-slate-900">
                Sign In
              </Link>
              <Link
                to="/register"
                className="rounded-lg bg-blue-600 px-3.5 py-1.5 text-white transition-colors hover:bg-blue-700"
              >
                Get Started
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  )
}
