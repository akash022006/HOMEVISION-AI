export default function StatCard({ label, value, helper, icon: Icon, accentClass }) {
  return (
    <div className="group rounded-xl border border-slate-200/80 bg-white p-5 shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:border-blue-200 hover:shadow-md">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-slate-500">{label}</p>
          <p className="mt-2 text-3xl font-bold tracking-tight text-slate-900">{value}</p>
        </div>
        <div
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-transform duration-200 group-hover:scale-105 ${accentClass}`}
        >
          <Icon className="h-5 w-5" />
        </div>
      </div>
      {helper && <p className="mt-3 text-xs font-medium text-slate-500">{helper}</p>}
    </div>
  )
}
