import { Loader2 } from 'lucide-react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'

export default function ProtectedRoute() {
  const { status, isAuthenticated, sessionNotice } = useAuth()
  const location = useLocation()

  if (status === 'loading') {
    return (
      <div
        role="status"
        className="flex min-h-screen flex-col items-center justify-center gap-3 bg-slate-100 text-slate-700"
      >
        <Loader2 className="h-7 w-7 animate-spin text-blue-600" />
        <p className="text-sm font-medium">Restoring your HOMEVISION AI workspace...</p>
      </div>
    )
  }

  if (!isAuthenticated) {
    return (
      <Navigate
        to="/login"
        replace
        state={{
          from: location,
          notice: sessionNotice || '',
        }}
      />
    )
  }

  return <Outlet />
}
