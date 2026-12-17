import { Plus, Sparkles } from 'lucide-react'
import { Link } from 'react-router-dom'

export default function WelcomeBanner() {
  return (
    <section className="relative overflow-hidden rounded-2xl border border-slate-200/80 bg-gradient-to-r from-[#0B1730] via-[#102347] to-[#16346B] p-6 text-white shadow-sm sm:p-8">
      <div className="relative z-10 flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
        <div className="max-w-2xl">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-400/30 bg-blue-500/15 px-3 py-1 text-xs font-medium text-blue-200">
            <Sparkles className="h-3.5 w-3.5" />
            Architectural Studio
          </span>
          <h2 className="mt-3 text-2xl font-bold tracking-tight text-white sm:text-3xl">
            Welcome to HOMEVISION AI
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-300 sm:text-base">
            Transform your floor plans into interactive 3D homes.
          </p>
        </div>

        <div className="shrink-0">
          <Link
            to="/dashboard/new-project"
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition-all duration-200 hover:bg-blue-500 hover:shadow-md active:scale-[0.99]"
          >
            <Plus className="h-4 w-4" />
            Create New Project
          </Link>
        </div>
      </div>

      <div className="pointer-events-none absolute -top-16 -right-12 h-56 w-56 rounded-full bg-blue-500/15 blur-2xl" />
      <div className="pointer-events-none absolute -bottom-20 right-36 h-48 w-48 rounded-full bg-sky-400/10 blur-2xl" />
    </section>
  )
}
