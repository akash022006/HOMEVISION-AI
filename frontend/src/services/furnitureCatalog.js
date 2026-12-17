export const FURNITURE_CATALOG = [
  {
    item_type: 'sofa',
    label: 'Sofa',
    width_m: 1.9,
    depth_m: 0.85,
    height_m: 0.78,
    default_color: '#475569',
  },
  {
    item_type: 'bed',
    label: 'Double Bed',
    width_m: 2.0,
    depth_m: 1.6,
    height_m: 0.65,
    default_color: '#64748b',
  },
  {
    item_type: 'dining_table',
    label: 'Dining Table',
    width_m: 1.6,
    depth_m: 0.9,
    height_m: 0.75,
    default_color: '#92400e',
  },
  {
    item_type: 'chair',
    label: 'Accent Chair',
    width_m: 0.65,
    depth_m: 0.65,
    height_m: 0.82,
    default_color: '#b45309',
  },
  {
    item_type: 'wardrobe',
    label: 'Wardrobe',
    width_m: 1.2,
    depth_m: 0.6,
    height_m: 2.0,
    default_color: '#78350f',
  },
  {
    item_type: 'kitchen_counter',
    label: 'Kitchen Counter',
    width_m: 1.8,
    depth_m: 0.7,
    height_m: 0.9,
    default_color: '#94a3b8',
  },
]

export function getFurnitureSpec(itemType) {
  return FURNITURE_CATALOG.find((item) => item.item_type === itemType) || FURNITURE_CATALOG[0]
}

export function getFurnitureCorners(item) {
  const spec = getFurnitureSpec(item.item_type)
  const hw = spec.width_m / 2
  const hd = spec.depth_m / 2
  const rad = (-(item.rotation_deg || 0) * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)

  const local = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ]

  return local.map(([lx, lz]) => ({
    x: item.x_m + lx * cos - lz * sin,
    z: item.z_m + lx * sin + lz * cos,
  }))
}

function getRoomBounds(room) {
  if (
    room.min_x_m !== null &&
    room.min_x_m !== undefined &&
    room.max_x_m !== null &&
    room.max_x_m !== undefined
  ) {
    return {
      minX: room.min_x_m,
      maxX: room.max_x_m,
      minZ: room.min_z_m,
      maxZ: room.max_z_m,
    }
  }
  const cx = room.center_x_m ?? room.width_m / 2
  const cz = room.center_z_m ?? room.length_m / 2
  return {
    minX: cx - room.width_m / 2,
    maxX: cx + room.width_m / 2,
    minZ: cz - room.length_m / 2,
    maxZ: cz + room.length_m / 2,
  }
}

function isPointInsideAnyRoom(point, rooms, tolerance = 0.04) {
  for (const room of rooms) {
    const b = getRoomBounds(room)
    if (
      point.x >= b.minX - tolerance &&
      point.x <= b.maxX + tolerance &&
      point.z >= b.minZ - tolerance &&
      point.z <= b.maxZ + tolerance
    ) {
      return true
    }
  }
  return false
}

function projectPolygon(poly, axisX, axisZ) {
  let min = Infinity
  let max = -Infinity
  for (const p of poly) {
    const val = p.x * axisX + p.z * axisZ
    if (val < min) min = val
    if (val > max) max = val
  }
  return { min, max }
}

export function polygonsOverlapSAT(polyA, polyB, margin = 0.01) {
  const polys = [polyA, polyB]
  for (const poly of polys) {
    for (let i = 0; i < poly.length; i += 1) {
      const p1 = poly[i]
      const p2 = poly[(i + 1) % poly.length]
      const edgeX = p2.x - p1.x
      const edgeZ = p2.z - p1.z
      const len = Math.hypot(edgeX, edgeZ)
      if (len < 1e-6) continue
      const axisX = -edgeZ / len
      const axisZ = edgeX / len

      const projA = projectPolygon(polyA, axisX, axisZ)
      const projB = projectPolygon(polyB, axisX, axisZ)
      if (projA.max <= projB.min + margin || projB.max <= projA.min + margin) {
        return false
      }
    }
  }
  return true
}

function buildWallPolygon(wall) {
  const dx = wall.x2_m - wall.x1_m
  const dz = wall.z2_m - wall.z1_m
  const len = Math.hypot(dx, dz)
  if (len < 1e-6) return null
  const nx = (-dz / len) * Math.max(0.02, wall.thickness_m / 2 - 0.03)
  const nz = (dx / len) * Math.max(0.02, wall.thickness_m / 2 - 0.03)
  return [
    { x: wall.x1_m + nx, z: wall.z1_m + nz },
    { x: wall.x2_m + nx, z: wall.z2_m + nz },
    { x: wall.x2_m - nx, z: wall.z2_m - nz },
    { x: wall.x1_m - nx, z: wall.z1_m - nz },
  ]
}

export function validateFurniturePlacement(candidate, allFurniture, modelMetadata) {
  const corners = getFurnitureCorners(candidate)
  const rooms = modelMetadata?.rooms ?? []
  const walls = modelMetadata?.wall_segments_m ?? []

  if (rooms.length > 0) {
    const allInside = corners.every((pt) => isPointInsideAnyRoom(pt, rooms))
    if (!allInside) {
      return {
        valid: false,
        reason: 'Furniture position extends outside room floor boundaries.',
      }
    }
  }

  for (const wall of walls) {
    const wallPoly = buildWallPolygon(wall)
    if (wallPoly && polygonsOverlapSAT(corners, wallPoly, 0.005)) {
      return {
        valid: false,
        reason: `Collides with wall (${wall.id}).`,
      }
    }
  }

  for (const other of allFurniture) {
    if (other.id === candidate.id) continue
    const otherCorners = getFurnitureCorners(other)
    if (polygonsOverlapSAT(corners, otherCorners, 0.01)) {
      const otherSpec = getFurnitureSpec(other.item_type)
      return {
        valid: false,
        reason: `Overlaps ${otherSpec.label} (${other.id}).`,
      }
    }
  }

  return { valid: true, reason: null }
}

export function findRoomPlacementCandidate(room, existingFurniture, itemType, modelMetadata) {
  const spec = getFurnitureSpec(itemType)
  const b = getRoomBounds(room)
  const cx = (b.minX + b.maxX) / 2
  const cz = (b.minZ + b.maxZ) / 2

  const offsets = [
    [0, 0],
    [-0.9, -0.7],
    [0.9, -0.7],
    [-0.9, 0.7],
    [0.9, 0.7],
    [0, -1.1],
    [0, 1.1],
    [-1.4, 0],
    [1.4, 0],
  ]

  for (const [ox, oz] of offsets) {
    const candidate = {
      id: `furn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      item_type: itemType,
      x_m: Number((cx + ox).toFixed(2)),
      z_m: Number((cz + oz).toFixed(2)),
      rotation_deg: 0,
      room_id: room.id,
      color: spec.default_color,
    }
    const check = validateFurniturePlacement(candidate, existingFurniture, modelMetadata)
    if (check.valid) {
      return { candidate, check }
    }
  }

  // Return centered candidate along with its validation failure reason so caller can surface error cleanly.
  const fallback = {
    id: `furn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    item_type: itemType,
    x_m: Number(cx.toFixed(2)),
    z_m: Number(cz.toFixed(2)),
    rotation_deg: 0,
    room_id: room.id,
    color: spec.default_color,
  }
  return {
    candidate: fallback,
    check: validateFurniturePlacement(fallback, existingFurniture, modelMetadata),
  }
}
