export const PROPERTY_TYPES = ['Independent House', 'Villa', 'Apartment']
export const FLOOR_OPTIONS = ['1', '2', '3 or more']
export const MEASUREMENT_UNITS = ['Feet', 'Inches', 'Metres']
export const ARCHITECTURAL_STYLES = ['Modern', 'Traditional', 'Contemporary', 'Minimalist']

const UNIT_AREA_SUFFIX = {
  Feet: 'sq ft',
  Inches: 'sq in',
  Metres: 'sq m',
}

export default function HouseConfigForm({ values, onChange }) {
  const areaSuffix = UNIT_AREA_SUFFIX[values.measurementUnit] ?? 'sq ft'

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
      <div className="border-b border-slate-100 pb-4">
        <h2 className="text-lg font-semibold text-slate-900">House Configuration</h2>
        <p className="mt-1 text-sm text-slate-500">
          Define your project details and spatial proportions before opening the editor.
        </p>
      </div>

      <div className="mt-6 grid gap-5 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label htmlFor="project-name" className="block text-sm font-medium text-slate-700">
            Project name <span className="text-rose-500">*</span>
          </label>
          <input
            id="project-name"
            type="text"
            value={values.projectName}
            onChange={(e) => onChange('projectName', e.target.value)}
            placeholder="e.g., Sunset Ridge Villa"
            className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-500/15 focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="property-type" className="block text-sm font-medium text-slate-700">
            Property type
          </label>
          <select
            id="property-type"
            value={values.propertyType}
            onChange={(e) => onChange('propertyType', e.target.value)}
            className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-500/15 focus:outline-none"
          >
            {PROPERTY_TYPES.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="floors-count" className="block text-sm font-medium text-slate-700">
            Number of floors
          </label>
          <select
            id="floors-count"
            value={values.floors}
            onChange={(e) => onChange('floors', e.target.value)}
            className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-500/15 focus:outline-none"
          >
            {FLOOR_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="measurement-unit" className="block text-sm font-medium text-slate-700">
            Measurement unit
          </label>
          <select
            id="measurement-unit"
            value={values.measurementUnit}
            onChange={(e) => onChange('measurementUnit', e.target.value)}
            className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-500/15 focus:outline-none"
          >
            {MEASUREMENT_UNITS.map((unit) => (
              <option key={unit} value={unit}>
                {unit}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="plot-area" className="block text-sm font-medium text-slate-700">
            Approximate plot area <span className="text-rose-500">*</span>
          </label>
          <div className="relative mt-1.5">
            <input
              id="plot-area"
              type="number"
              min="1"
              step="any"
              value={values.plotArea}
              onChange={(e) => onChange('plotArea', e.target.value)}
              placeholder="e.g., 2400"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pr-16 pl-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-500/15 focus:outline-none"
            />
            <span className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 text-xs font-medium text-slate-500">
              {areaSuffix}
            </span>
          </div>
        </div>

        <div className="sm:col-span-2">
          <label
            htmlFor="architectural-style"
            className="block text-sm font-medium text-slate-700"
          >
            Architectural style
          </label>
          <select
            id="architectural-style"
            value={values.architecturalStyle}
            onChange={(e) => onChange('architecturalStyle', e.target.value)}
            className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-500/15 focus:outline-none"
          >
            {ARCHITECTURAL_STYLES.map((style) => (
              <option key={style} value={style}>
                {style}
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
  )
}
