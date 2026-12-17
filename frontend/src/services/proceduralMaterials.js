import * as THREE from 'three'

export const SURFACE_MATERIALS = [
  { id: 'wood', label: 'Wood', roughness: 0.62, metalness: 0.04, repeat: 2 },
  { id: 'marble', label: 'Marble', roughness: 0.25, metalness: 0.08, repeat: 2 },
  { id: 'concrete', label: 'Concrete', roughness: 0.88, metalness: 0.04, repeat: 3 },
  { id: 'ceramic', label: 'Ceramic', roughness: 0.34, metalness: 0.06, repeat: 4 },
  { id: 'paint', label: 'Paint', roughness: 0.8, metalness: 0.02, repeat: 2 },
]

export const ROOF_MATERIALS = [
  { id: 'slate', label: 'Slate', roughness: 0.68, metalness: 0.06, repeat: 3 },
  { id: 'terracotta', label: 'Terracotta', roughness: 0.72, metalness: 0.03, repeat: 4 },
  { id: 'shingles', label: 'Shingles', roughness: 0.84, metalness: 0.02, repeat: 4 },
  { id: 'metal', label: 'Standing Seam Metal', roughness: 0.32, metalness: 0.65, repeat: 4 },
  { id: 'concrete', label: 'Concrete', roughness: 0.88, metalness: 0.04, repeat: 3 },
]

export const ROOF_STYLES = [
  { id: 'gable', label: 'Gable Roof' },
  { id: 'flat', label: 'Flat Roof' },
  { id: 'hip', label: 'Hip Roof' },
  { id: 'none', label: 'No Roof' },
]

export const LIGHTING_PRESETS = {
  daylight: {
    id: 'daylight',
    label: 'Daylight',
    bg: '#eef2f7',
    ambient: 0.6,
    hemiSky: '#ffffff',
    hemiGround: '#cbd5e1',
    hemiIntensity: 0.5,
    sunColor: '#fffbeb',
    sunIntensity: 1.25,
    sunOffset: [14, 22, 12],
    interiorIntensity: 0.0,
  },
  evening: {
    id: 'evening',
    label: 'Evening',
    bg: '#232e42',
    ambient: 0.35,
    hemiSky: '#fbbf24',
    hemiGround: '#334155',
    hemiIntensity: 0.38,
    sunColor: '#fb923c',
    sunIntensity: 0.95,
    sunOffset: [18, 7, 14],
    interiorIntensity: 0.9,
  },
  night: {
    id: 'night',
    label: 'Night',
    bg: '#0b1324',
    ambient: 0.18,
    hemiSky: '#60a5fa',
    hemiGround: '#0f172a',
    hemiIntensity: 0.25,
    sunColor: '#93c5fd',
    sunIntensity: 0.38,
    sunOffset: [-10, 18, -8],
    interiorIntensity: 2.1,
  },
}

export const DEFAULT_CUSTOMIZATION = {
  walls: { material: 'paint', color: '#f1f5f9' },
  floor: { material: 'wood', color: '#d6cfc7' },
  ceiling: { material: 'paint', color: '#f8fafc' },
  roof: { style: 'gable', material: 'slate', color: '#334155' },
  room_overrides: {},
  lighting_preset: 'daylight',
  furniture: [],
}

const textureCache = new Map()

function getMaterialSpec(materialType) {
  return (
    SURFACE_MATERIALS.find((m) => m.id === materialType) ||
    ROOF_MATERIALS.find((m) => m.id === materialType) ||
    SURFACE_MATERIALS[4]
  )
}

export function getProceduralTexture(materialType) {
  if (textureCache.has(materialType)) {
    return textureCache.get(materialType)
  }
  if (typeof document === 'undefined') {
    return null
  }
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 256
  const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null
  if (!ctx) {
    return null
  }

  // Neutral white-grey base so multiplying by material.color preserves chosen color hue.
  ctx.fillStyle = '#ececec'
  ctx.fillRect(0, 0, 256, 256)

  if (materialType === 'wood') {
    for (let y = 0; y < 256; y += 32) {
      ctx.fillStyle = y % 64 === 0 ? '#e2e2e2' : '#f2f2f2'
      ctx.fillRect(0, y, 256, 31)
      ctx.fillStyle = 'rgba(90, 60, 40, 0.18)'
      ctx.fillRect(0, y + 30, 256, 2)
      for (let g = 0; g < 6; g += 1) {
        ctx.strokeStyle = 'rgba(110, 80, 50, 0.12)'
        ctx.beginPath()
        ctx.moveTo(0, y + 4 + g * 4)
        ctx.bezierCurveTo(85, y + 2 + g * 4, 170, y + 6 + g * 4, 256, y + 4 + g * 4)
        ctx.stroke()
      }
    }
  } else if (materialType === 'marble') {
    ctx.strokeStyle = 'rgba(110, 120, 135, 0.22)'
    ctx.lineWidth = 2
    for (let i = 0; i < 8; i += 1) {
      ctx.beginPath()
      ctx.moveTo(0, i * 32)
      ctx.bezierCurveTo(70, i * 32 + 24, 180, i * 32 - 20, 256, i * 32 + 12)
      ctx.stroke()
    }
  } else if (materialType === 'ceramic' || materialType === 'shingles' || materialType === 'terracotta') {
    const step = materialType === 'ceramic' ? 64 : 32
    ctx.strokeStyle = 'rgba(60, 60, 60, 0.24)'
    ctx.lineWidth = 2
    for (let i = 0; i <= 256; i += step) {
      ctx.beginPath()
      ctx.moveTo(i, 0)
      ctx.lineTo(i, 256)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(0, i)
      ctx.lineTo(256, i)
      ctx.stroke()
    }
  } else if (materialType === 'concrete' || materialType === 'slate') {
    for (let i = 0; i < 600; i += 1) {
      const x = (i * 73) % 256
      const y = (i * 137) % 256
      ctx.fillStyle = i % 2 === 0 ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.12)'
      ctx.fillRect(x, y, 3, 3)
    }
  } else if (materialType === 'metal') {
    for (let x = 0; x < 256; x += 32) {
      ctx.fillStyle = 'rgba(255,255,255,0.22)'
      ctx.fillRect(x, 0, 4, 256)
      ctx.fillStyle = 'rgba(0,0,0,0.14)'
      ctx.fillRect(x + 4, 0, 2, 256)
    }
  } else {
    // paint micro-stipple
    for (let i = 0; i < 240; i += 1) {
      const x = (i * 53) % 256
      const y = (i * 97) % 256
      ctx.fillStyle = 'rgba(0,0,0,0.03)'
      ctx.fillRect(x, y, 2, 2)
    }
  }

  const spec = getMaterialSpec(materialType)
  const texture = new THREE.CanvasTexture(canvas)
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.repeat.set(spec.repeat, spec.repeat)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.needsUpdate = true
  textureCache.set(materialType, texture)
  return texture
}

export function createSurfaceThreeMaterial(materialType, hexColor) {
  const spec = getMaterialSpec(materialType)
  const map = getProceduralTexture(materialType)
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(hexColor || '#f1f5f9'),
    map: map || null,
    roughness: spec.roughness,
    metalness: spec.metalness,
  })
}

export function ensureBoxPlanarUVs(geometry) {
  if (!geometry || geometry.getAttribute('uv')) {
    return
  }
  const pos = geometry.getAttribute('position')
  const norm = geometry.getAttribute('normal')
  if (!pos) return

  const uvs = new Float32Array(pos.count * 2)
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i)
    const y = pos.getY(i)
    const z = pos.getZ(i)
    const nx = norm ? Math.abs(norm.getX(i)) : 0
    const ny = norm ? Math.abs(norm.getY(i)) : 1
    const nz = norm ? Math.abs(norm.getZ(i)) : 0

    if (ny >= nx && ny >= nz) {
      uvs[i * 2] = x * 0.35
      uvs[i * 2 + 1] = z * 0.35
    } else if (nx >= nz) {
      uvs[i * 2] = z * 0.35
      uvs[i * 2 + 1] = y * 0.35
    } else {
      uvs[i * 2] = x * 0.35
      uvs[i * 2 + 1] = y * 0.35
    }
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
}
