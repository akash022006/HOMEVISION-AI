export const CANVAS_WIDTH = 1200
export const CANVAS_HEIGHT = 800
export const GRID_SIZE_PX = 20
export const STORAGE_KEY = 'homevision_floor_plan_editor_v1'

export const UNIT_CONFIG = {
  Feet: { label: 'Feet', short: 'ft', areaShort: 'sq ft', defaultPixelsPerUnit: 20, defaultWallThickness: 0.5 },
  Inches: { label: 'Inches', short: 'in', areaShort: 'sq in', defaultPixelsPerUnit: 2, defaultWallThickness: 6 },
  Metres: { label: 'Metres', short: 'm', areaShort: 'sq m', defaultPixelsPerUnit: 40, defaultWallThickness: 0.15 },
}

export const ROOM_TYPES = [
  'Living Room',
  'Bedroom',
  'Kitchen',
  'Bathroom',
  'Dining Room',
  'Hallway',
  'Utility Room',
  'Other',
]

export const ROOM_COLORS = {
  'Living Room': { fill: 'rgba(37, 99, 235, 0.12)', stroke: '#2563EB' },
  Bedroom: { fill: 'rgba(79, 70, 229, 0.12)', stroke: '#4F46E5' },
  Kitchen: { fill: 'rgba(217, 119, 6, 0.12)', stroke: '#D97706' },
  Bathroom: { fill: 'rgba(13, 148, 136, 0.12)', stroke: '#0D9488' },
  'Dining Room': { fill: 'rgba(190, 24, 93, 0.12)', stroke: '#BE185D' },
  Hallway: { fill: 'rgba(14, 116, 144, 0.12)', stroke: '#0E7490' },
  'Utility Room': { fill: 'rgba(101, 163, 13, 0.12)', stroke: '#65A30D' },
  Other: { fill: 'rgba(71, 85, 105, 0.12)', stroke: '#475569' },
}

export function createId(prefix = 'item') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

export function getUnitMeta(unit = 'Feet') {
  return UNIT_CONFIG[unit] ?? UNIT_CONFIG.Feet
}

export function snapValue(value, gridSize = GRID_SIZE_PX, enabled = true) {
  if (!enabled) {
    return Math.round(value * 10) / 10
  }
  return Math.round(value / gridSize) * gridSize
}

export function snapPoint(point, gridSize = GRID_SIZE_PX, enabled = true) {
  return {
    x: snapValue(point.x, gridSize, enabled),
    y: snapValue(point.y, gridSize, enabled),
  }
}

export function distanceBetween(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y)
}

export function pixelsToReal(pixels, pixelsPerUnit) {
  if (!Number.isFinite(pixelsPerUnit) || pixelsPerUnit <= 0) {
    return 0
  }
  return pixels / pixelsPerUnit
}

export function realToPixels(realValue, pixelsPerUnit) {
  if (!Number.isFinite(pixelsPerUnit) || pixelsPerUnit <= 0) {
    return 0
  }
  return realValue * pixelsPerUnit
}

export function formatRealLength(pixels, pixelsPerUnit, unit) {
  const meta = getUnitMeta(unit)
  const val = pixelsToReal(pixels, pixelsPerUnit)
  const decimals = unit === 'Inches' ? 1 : 2
  return `${val.toFixed(decimals)} ${meta.short}`
}

export function formatRealArea(widthPx, heightPx, pixelsPerUnit, unit) {
  const meta = getUnitMeta(unit)
  const w = pixelsToReal(widthPx, pixelsPerUnit)
  const h = pixelsToReal(heightPx, pixelsPerUnit)
  const area = w * h
  return `${area.toFixed(1)} ${meta.areaShort}`
}

export function calculateCalibration(p1, p2, realDistance, unit) {
  const pixelDistance = distanceBetween(p1, p2)
  const parsedReal = Number(realDistance)
  if (!Number.isFinite(pixelDistance) || pixelDistance <= 1) {
    throw new Error('Please select two distinct points on the canvas.')
  }
  if (!Number.isFinite(parsedReal) || parsedReal <= 0) {
    throw new Error('Please enter an actual distance greater than 0.')
  }
  return {
    calibrated: true,
    p1,
    p2,
    pixelDistance,
    realDistance: parsedReal,
    unit,
    pixelsPerUnit: pixelDistance / parsedReal,
  }
}

export function distancePointToSegment(p, a, b) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lenSq = dx * dx + dy * dy
  if (lenSq === 0) {
    return { distance: distanceBetween(p, a), t: 0, proj: { x: a.x, y: a.y } }
  }
  const rawT = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq
  const t = Math.max(0, Math.min(1, rawT))
  const proj = { x: a.x + t * dx, y: a.y + t * dy }
  return { distance: distanceBetween(p, proj), t, proj }
}

export function getOpeningGeometry(opening, walls) {
  if (opening.wallId) {
    const wall = walls.find((w) => w.id === opening.wallId)
    if (wall) {
      const t = Math.max(0.05, Math.min(0.95, opening.t ?? 0.5))
      const x = wall.x1 + (wall.x2 - wall.x1) * t
      const y = wall.y1 + (wall.y2 - wall.y1) * t
      const angle = (Math.atan2(wall.y2 - wall.y1, wall.x2 - wall.x1) * 180) / Math.PI
      return { x, y, angle, wall }
    }
  }
  return {
    x: opening.x,
    y: opening.y,
    angle: opening.angle ?? 0,
    wall: null,
  }
}

export function findNearestWall(walls, point, maxDistance = 24) {
  let best = null
  for (const wall of walls) {
    const res = distancePointToSegment(point, { x: wall.x1, y: wall.y1 }, { x: wall.x2, y: wall.y2 })
    if (res.distance <= maxDistance && (!best || res.distance < best.distance)) {
      best = { wall, ...res }
    }
  }
  return best
}

export function findOpeningAtPoint(openings, walls, point, maxDistance = 18) {
  for (let i = openings.length - 1; i >= 0; i -= 1) {
    const opening = openings[i]
    const geom = getOpeningGeometry(opening, walls)
    if (distanceBetween(point, geom) <= maxDistance) {
      return opening
    }
  }
  return null
}

export function findRoomAtPoint(rooms, point) {
  for (let i = rooms.length - 1; i >= 0; i -= 1) {
    const room = rooms[i]
    if (
      point.x >= room.x &&
      point.x <= room.x + room.width &&
      point.y >= room.y &&
      point.y <= room.y + room.height
    ) {
      return room
    }
  }
  return null
}

export function createInitialDocument(unit = 'Feet') {
  const unitMeta = getUnitMeta(unit)
  return {
    walls: [],
    rooms: [],
    openings: [],
    calibration: {
      calibrated: false,
      p1: null,
      p2: null,
      pixelDistance: 0,
      realDistance: 0,
      unit: unitMeta.label,
      pixelsPerUnit: unitMeta.defaultPixelsPerUnit,
    },
    defaultWallThickness: unitMeta.defaultWallThickness,
  }
}

export function createHistoryState(initialDoc) {
  return {
    past: [],
    present: initialDoc,
    future: [],
  }
}

export function commitHistory(history, nextDoc) {
  return {
    past: [...history.past.slice(-49), history.present],
    present: nextDoc,
    future: [],
  }
}

export function undoHistory(history) {
  if (history.past.length === 0) {
    return history
  }
  const previous = history.past[history.past.length - 1]
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
  }
}

export function redoHistory(history) {
  if (history.future.length === 0) {
    return history
  }
  const next = history.future[0]
  return {
    past: [...history.past, history.present],
    present: next,
    future: history.future.slice(1),
  }
}

export function saveEditorProject(payload) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload))
    return { saved: true, imageOmitted: false }
  } catch (err) {
    // Retry without embedded data URL if image exceeds localStorage quota.
    try {
      const compact = {
        ...payload,
        projectMeta: {
          ...payload.projectMeta,
          imageUrl: '',
        },
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(compact))
      return { saved: true, imageOmitted: true }
    } catch {
      return { saved: false, error: err instanceof Error ? err.message : 'Storage unavailable' }
    }
  }
}

export function loadSavedEditorProject() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return null
    }
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || !parsed.document) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}

export function clearSavedEditorProject() {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Ignore storage errors when clearing.
  }
}

export function mapOcrRecognitionToDocument({
  recognition,
  approvedRooms = [],
  approvedWalls = [],
  approvedOpenings = [],
  applySuggestedCalibration = false,
  currentDocument,
  mergeWithExisting = true,
}) {
  const imgW = recognition?.image_dimensions?.width || CANVAS_WIDTH
  const imgH = recognition?.image_dimensions?.height || CANVAS_HEIGHT
  const scale = Math.min(CANVAS_WIDTH / imgW, CANVAS_HEIGHT / imgH)
  const offsetX = (CANVAS_WIDTH - imgW * scale) / 2
  const offsetY = (CANVAS_HEIGHT - imgH * scale) / 2

  const toCanvasX = (ix) => Math.round((offsetX + ix * scale) * 10) / 10
  const toCanvasY = (iy) => Math.round((offsetY + iy * scale) * 10) / 10

  const unitMeta = getUnitMeta(currentDocument?.calibration?.unit || 'Feet')
  let nextCalibration = { ...currentDocument.calibration }
  if (
    applySuggestedCalibration &&
    recognition?.suggested_calibration?.pixels_per_unit > 0
  ) {
    const cal = recognition.suggested_calibration
    nextCalibration = {
      calibrated: true,
      p1: { x: offsetX, y: offsetY },
      p2: { x: offsetX + cal.pixels_per_unit * scale, y: offsetY },
      pixelDistance: cal.pixels_per_unit * scale,
      realDistance: 1,
      unit: cal.unit || nextCalibration.unit,
      pixelsPerUnit: Math.round(cal.pixels_per_unit * scale * 100) / 100,
    }
  }

  const rawMappedWalls = approvedWalls
    .map((w) => {
      const x1 = toCanvasX(w.x1)
      const y1 = toCanvasY(w.y1)
      const x2 = toCanvasX(w.x2)
      const y2 = toCanvasY(w.y2)
      const lenPx = Math.hypot(x2 - x1, y2 - y1)
      if (lenPx < 18) return null
      const nextId = createId('wall')
      const thicknessUnit = w.estimated_thickness_px && nextCalibration.pixelsPerUnit > 0
        ? Math.max(0.1, Math.round(((w.estimated_thickness_px * scale) / nextCalibration.pixelsPerUnit) * 100) / 100)
        : currentDocument.defaultWallThickness || unitMeta.defaultWallThickness
      return {
        origId: w.id,
        wall: {
          id: nextId,
          x1,
          y1,
          x2,
          y2,
          thickness: thicknessUnit,
        },
        lenPx,
        angle: ((Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI + 180) % 180,
      }
    })
    .filter(Boolean)
    .sort((a, b) => b.lenPx - a.lenPx)

  const rawRecordByOrigId = new Map(rawMappedWalls.map((r) => [r.origId, r]))
  const pxPerMeter = nextCalibration.pixelsPerUnit / (unitMeta.metersPerUnit || 1)

  const pointToSegDist = (px, py, w) => {
    const dx = w.x2 - w.x1
    const dy = w.y2 - w.y1
    const l2 = dx * dx + dy * dy
    if (l2 === 0) return Math.hypot(px - w.x1, py - w.y1)
    const proj = Math.max(0, Math.min(1, ((px - w.x1) * dx + (py - w.y1) * dy) / l2))
    return Math.hypot(px - (w.x1 + proj * dx), py - (w.y1 + proj * dy))
  }

  // Mirror backend _deduplicate_overlapping_walls so opening host IDs are never orphaned in 3D
  const wallIdMap = new Map()
  const keptWallRecords = []
  for (const cand of rawMappedWalls) {
    const dup = keptWallRecords.find((kept) => {
      const diff = Math.abs(cand.angle - kept.angle)
      const angleDiff = Math.min(diff, 180 - diff)
      if (angleDiff > 10) return false
      const thicknessPx = Math.max(cand.wall.thickness, kept.wall.thickness) * nextCalibration.pixelsPerUnit
      const maxDist = Math.max(12, thicknessPx * 0.75)
      const segDist = Math.min(
        pointToSegDist(cand.wall.x1, cand.wall.y1, kept.wall),
        pointToSegDist(cand.wall.x2, cand.wall.y2, kept.wall),
        pointToSegDist((cand.wall.x1 + cand.wall.x2) / 2, (cand.wall.y1 + cand.wall.y2) / 2, kept.wall),
      )
      if (segDist > maxDist) return false
      const ux = (kept.wall.x2 - kept.wall.x1) / kept.lenPx
      const uy = (kept.wall.y2 - kept.wall.y1) / kept.lenPx
      const p1 = (cand.wall.x1 - kept.wall.x1) * ux + (cand.wall.y1 - kept.wall.y1) * uy
      const p2 = (cand.wall.x2 - kept.wall.x1) * ux + (cand.wall.y2 - kept.wall.y1) * uy
      const lo = Math.max(0, Math.min(p1, p2))
      const hi = Math.min(kept.lenPx, Math.max(p1, p2))
      return Math.max(0, hi - lo) >= cand.lenPx * 0.80
    })
    if (dup) {
      wallIdMap.set(cand.origId, dup.wall.id)
    } else {
      wallIdMap.set(cand.origId, cand.wall.id)
      keptWallRecords.push(cand)
    }
  }
  const mappedWalls = keptWallRecords.map((r) => r.wall)

  const mappedRooms = approvedRooms.map((r) => {
    const box = r.bbox || { x: 0, y: 0, width: 100, height: 100 }
    return {
      id: createId('room'),
      name: (r.editedName ?? r.suggested_name ?? 'Room').trim() || 'Room',
      type: r.editedType ?? r.suggested_type ?? 'Other',
      x: toCanvasX(box.x),
      y: toCanvasY(box.y),
      width: Math.max(20, Math.round(box.width * scale * 10) / 10),
      height: Math.max(20, Math.round(box.height * scale * 10) / 10),
    }
  })

  const mappedWallsById = new Map(mappedWalls.map((w) => [w.id, w]))
  const intervalsByWall = new Map()
  const mappedOpenings = []
  const minWidthFor3D = Math.max(12, Math.ceil(pxPerMeter * 0.45))
  const edgeMarginPx = Math.max(6, pxPerMeter * 0.08)

  for (const op of approvedOpenings) {
    const mappedWallId = op.wall_id ? wallIdMap.get(op.wall_id) || null : null
    const hostWall = mappedWallId ? mappedWallsById.get(mappedWallId) : null
    if (!hostWall) {
      continue
    }
    const wallLenPx = Math.hypot(hostWall.x2 - hostWall.x1, hostWall.y2 - hostWall.y1)
    if (wallLenPx < minWidthFor3D + edgeMarginPx * 2.5) {
      continue
    }
    const rawWidthPx = Math.max(minWidthFor3D, Math.round((op.width_px || 36) * scale))
    const widthPx = Math.min(rawWidthPx, Math.floor(wallLenPx - edgeMarginPx * 2.2))
    if (widthPx < minWidthFor3D) {
      continue
    }

    let rawT = typeof op.t === 'number' ? op.t : 0.5
    const origRecord = op.wall_id ? rawRecordByOrigId.get(op.wall_id) : null
    if (origRecord && origRecord.wall.id !== mappedWallId) {
      const ow = origRecord.wall
      const cx = ow.x1 + rawT * (ow.x2 - ow.x1)
      const cy = ow.y1 + rawT * (ow.y2 - ow.y1)
      rawT = ((cx - hostWall.x1) * (hostWall.x2 - hostWall.x1) + (cy - hostWall.y1) * (hostWall.y2 - hostWall.y1)) / (wallLenPx * wallLenPx)
    }

    const halfFrac = widthPx / (2 * wallLenPx)
    const minCenterFrac = halfFrac + edgeMarginPx / wallLenPx
    if (minCenterFrac >= 0.49) {
      continue
    }
    const safeT = Number(Math.max(minCenterFrac, Math.min(1 - minCenterFrac, rawT)).toFixed(3))

    const existing = intervalsByWall.get(mappedWallId) || []
    const gapFrac = Math.max(0.02, (pxPerMeter * 0.04) / wallLenPx)
    const lo = safeT - halfFrac - gapFrac
    const hi = safeT + halfFrac + gapFrac
    if (existing.some(([eLo, eHi]) => !(hi <= eLo || lo >= eHi))) {
      continue
    }
    existing.push([lo, hi])
    intervalsByWall.set(mappedWallId, existing)

    const projX = hostWall.x1 + safeT * (hostWall.x2 - hostWall.x1)
    const projY = hostWall.y1 + safeT * (hostWall.y2 - hostWall.y1)
    mappedOpenings.push({
      id: createId(op.kind === 'window' ? 'win' : 'door'),
      type: op.kind === 'window' ? 'window' : 'door',
      wallId: mappedWallId,
      t: safeT,
      x: Math.round(projX * 10) / 10,
      y: Math.round(projY * 10) / 10,
      widthPx,
    })
  }

  return {
    ...currentDocument,
    calibration: nextCalibration,
    walls: mergeWithExisting ? [...currentDocument.walls, ...mappedWalls] : mappedWalls,
    rooms: mergeWithExisting ? [...currentDocument.rooms, ...mappedRooms] : mappedRooms,
    openings: mergeWithExisting ? [...currentDocument.openings, ...mappedOpenings] : mappedOpenings,
  }
}
