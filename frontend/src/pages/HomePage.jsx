import { ArrowRight, Building2, Layers, Sparkles } from 'lucide-react'
import { Link } from 'react-router-dom'

const PLACEHOLDER_MODULES = [
  {
    icon: Building2,
    title: 'Architectural Concepting',
    description: 'Structured workspace placeholder for spatial planning and massing studies.',
  },
  {
    icon: Layers,
    title: 'Floor Plan & Layout',
    description: 'Modular canvas placeholder for room zoning, dimensions, and layout iterations.',
  },
  {
    icon: Sparkles,
    title: 'AI Design Assistant',
    description: 'Upcoming intelligent guidance for materials, lighting, and facade styles.',
  },
]

export default function HomePage() {
  return (
    <section className="mx-auto max-w-6xl px-6 py-20">
      <div className="mx-auto max-w-3xl text-center">
        <span className="inline-flex items-center gap-2 rounded-full border border-sky-200 bg-sky-50 px-3.5 py-1 text-xs font-medium text-sky-700">
          <Sparkles className="h-3.5 w-3.5" />
          Architectural AI Platform
        </span>

        <h1 className="mt-6 text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl">
          HOMEVISION AI
        </h1>

        <p className="mt-4 text-base leading-relaxed text-slate-600 sm:text-lg">
          A clean frontend foundation for AI-assisted residential and architectural design.
          Core modules will be connected in upcoming steps.
        </p>

        <div className="mt-8 flex justify-center">
          <Link
            to="/dashboard"
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-slate-800"
          >
            Open Dashboard
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>

      <div className="mt-16 grid gap-6 sm:grid-cols-3">
        {PLACEHOLDER_MODULES.map((item) => {
          const Icon = item.icon
          return (
            <div
              key={item.title}
              className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                <Icon className="h-5 w-5" />
              </div>
              <h2 className="mt-4 text-base font-semibold text-slate-900">
                {item.title}
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                {item.description}
              </p>
            </div>
          )
        })}
      </div>
    </section>
  )
}
