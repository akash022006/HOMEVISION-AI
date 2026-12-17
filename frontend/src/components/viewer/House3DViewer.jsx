import { OrbitControls } from '@react-three/drei'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { AlertTriangle, Box, Loader2 } from 'lucide-react'
import { Component, useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { authFetch } from '../../services/authApi'
import { getFurnitureSpec, validateFurniturePlacement } from '../../services/furnitureCatalog'
import {
  DEFAULT_CUSTOMIZATION,
  LIGHTING_PRESETS,
  createSurfaceThreeMaterial,
  ensureBoxPlanarUVs,
} from '../../services/proceduralMaterials'

class WebGLErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  render() {
    if (this.state.error) {
      return (
        <div
          role="alert"
          className="flex h-full min-h-[420px] flex-col items-center justify-center rounded-2xl border border-rose-200 bg-rose-50/70 p-8 text-center"
        >
          <AlertTriangle className="h-10 w-10 text-rose-600" />
          <p className="mt-3 text-sm font-semibold text-rose-900">
            Unable to initialize 3D WebGL viewport
          </p>
          <p className="mt-1 max-w-md text-xs text-rose-700">
            {this.state.error.message || 'WebGL is unavailable in this browser environment.'}
          </p>
        </div>
      )
    }
    return this.props.children
  }
}

function disposeObject3D(root) {
  if (!root) return
  root.traverse((obj) => {
    if (obj.geometry) {
      obj.geometry.dispose()
    }
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
      mats.forEach((mat) => mat?.dispose?.())
    }
  })
}

function CameraController({ bounds, viewCommand, controlsEnabled }) {
  const { camera } = useThree()
  const controlsRef = useRef(null)

  useEffect(() => {
    const controls = controlsRef.current
    if (!bounds || !controls) return

    const { center, fitDist } = bounds
    const preset = viewCommand?.preset || 'perspective'
    const nextPos = new THREE.Vector3()

    if (preset === 'top') {
      nextPos.set(center.x, center.y + fitDist * 1.4, center.z + 0.01)
    } else if (preset === 'front') {
      nextPos.set(center.x, center.y + fitDist * 0.18, center.z + fitDist * 1.2)
    } else if (preset === 'side') {
      nextPos.set(center.x + fitDist * 1.2, center.y + fitDist * 0.18, center.z)
    } else {
      nextPos.set(
        center.x + fitDist * 0.78,
        center.y + fitDist * 0.62,
        center.z + fitDist * 0.88,
      )
    }

    camera.position.copy(nextPos)
    camera.near = Math.max(0.05, fitDist * 0.005)
    camera.far = Math.max(200, fitDist * 20)
    camera.updateProjectionMatrix()

    controls.target.copy(center)
    controls.minDistance = Math.max(1.0, fitDist * 0.18)
    controls.maxDistance = Math.max(40, fitDist * 5)
    controls.update()
  }, [bounds, camera, viewCommand])

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enabled={controlsEnabled}
      enableDamping
      dampingFactor={0.08}
      enableRotate
      enablePan
      enableZoom
      maxPolarAngle={Math.PI / 2 - 0.02}
    />
  )
}

function RoomLabelProjector({ rooms, showRoomLabels, labelRefs }) {
  const { camera, size } = useThree()
  const projectedVec = useMemo(() => new THREE.Vector3(), [])

  useFrame(() => {
    if (!showRoomLabels || !rooms.length) return
    for (const room of rooms) {
      const el = labelRefs.current[room.id]
      if (!el) continue
      if (room.center_x_m === null || room.center_x_m === undefined) {
        el.style.opacity = '0'
        continue
      }
      projectedVec.set(room.center_x_m, 0.35, room.center_z_m).project(camera)
      if (projectedVec.z > 1 || projectedVec.z < -1) {
        el.style.opacity = '0'
        continue
      }
      const x = (projectedVec.x * 0.5 + 0.5) * size.width
      const y = (-projectedVec.y * 0.5 + 0.5) * size.height
      el.style.opacity = '1'
      el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`
    }
  })

  return null
}

function createProceduralRoofGeometry(style, minX, maxX, minZ, maxZ, yBase, roofHeight = 1.2) {
  const overhang = 0.35
  const x0 = minX - overhang
  const x1 = maxX + overhang
  const z0 = minZ - overhang
  const z1 = maxZ + overhang

  if (style === 'flat') {
    const geom = new THREE.BoxGeometry(x1 - x0, 0.25, z1 - z0)
    geom.translate((x0 + x1) / 2, yBase + 0.125, (z0 + z1) / 2)
    return geom
  }

  const yPeak = yBase + roofHeight
  const spanX = x1 - x0
  const spanZ = z1 - z0
  const geom = new THREE.BufferGeometry()

  let verts
  let indices

  if (style === 'hip') {
    if (spanX >= spanZ) {
      const inset = Math.min(spanX * 0.35, spanZ * 0.45)
      const zMid = (z0 + z1) / 2
      const rx0 = x0 + inset
      const rx1 = x1 - inset
      verts = new Float32Array([
        x0, yBase, z0,
        x1, yBase, z0,
        x1, yBase, z1,
        x0, yBase, z1,
        rx0, yPeak, zMid,
        rx1, yPeak, zMid,
      ])
      indices = [0, 4, 1, 1, 4, 5, 3, 2, 5, 3, 5, 4, 0, 3, 4, 1, 5, 2, 0, 1, 2, 0, 2, 3]
    } else {
      const inset = Math.min(spanZ * 0.35, spanX * 0.45)
      const xMid = (x0 + x1) / 2
      const rz0 = z0 + inset
      const rz1 = z1 - inset
      verts = new Float32Array([
        x0, yBase, z0,
        x1, yBase, z0,
        x1, yBase, z1,
        x0, yBase, z1,
        xMid, yPeak, rz0,
        xMid, yPeak, rz1,
      ])
      indices = [0, 3, 5, 0, 5, 4, 1, 4, 5, 1, 5, 2, 0, 4, 1, 3, 2, 5, 0, 1, 2, 0, 2, 3]
    }
  } else if (spanX >= spanZ) {
    const zMid = (z0 + z1) / 2
    verts = new Float32Array([
      x0, yBase, z0,
      x0, yBase, z1,
      x0, yPeak, zMid,
      x1, yBase, z0,
      x1, yBase, z1,
      x1, yPeak, zMid,
    ])
    indices = [0, 1, 2, 3, 5, 4, 0, 2, 5, 0, 5, 3, 1, 4, 5, 1, 5, 2, 0, 3, 4, 0, 4, 1]
  } else {
    const xMid = (x0 + x1) / 2
    verts = new Float32Array([
      x0, yBase, z0,
      x1, yBase, z0,
      xMid, yPeak, z0,
      x0, yBase, z1,
      x1, yBase, z1,
      xMid, yPeak, z1,
    ])
    indices = [0, 2, 1, 3, 4, 5, 0, 3, 5, 0, 5, 2, 1, 2, 5, 1, 5, 4, 0, 1, 4, 0, 4, 3]
  }

  geom.setAttribute('position', new THREE.BufferAttribute(verts, 3))
  geom.setIndex(indices)
  geom.computeVertexNormals()
  ensureBoxPlanarUVs(geom)
  return geom
}

function LiveRoofMesh({ bounds, roofConfig, showRoof }) {
  const geom = useMemo(() => {
    if (!bounds || !showRoof || !roofConfig || roofConfig.style === 'none') {
      return null
    }
    const minX = bounds.footprintMinX
    const maxX = bounds.footprintMaxX
    const minZ = bounds.footprintMinZ
    const maxZ = bounds.footprintMaxZ
    const yBase = bounds.roofBaseY
    return createProceduralRoofGeometry(roofConfig.style, minX, maxX, minZ, maxZ, yBase)
  }, [bounds, roofConfig, showRoof])

  const mat = useMemo(() => {
    if (!roofConfig) return null
    return createSurfaceThreeMaterial(roofConfig.material || 'slate', roofConfig.color || '#334155')
  }, [roofConfig])

  useEffect(() => {
    return () => {
      geom?.dispose()
    }
  }, [geom])

  useEffect(() => {
    return () => {
      mat?.dispose()
    }
  }, [mat])

  if (!geom || !mat) return null
  return <mesh name="live_custom_roof" geometry={geom} material={mat} castShadow receiveShadow />
}

function FurnitureMeshItem({
  item,
  isSelected,
  isInvalid,
  onSelect,
  onDragStart,
  onDragMove,
  onDragEnd,
}) {
  const spec = getFurnitureSpec(item.item_type)
  const { width_m: w, depth_m: d, height_m: h } = spec
  const baseColor = isInvalid ? '#ef4444' : item.color || spec.default_color
  const rotRad = (item.rotation_deg || 0) * (Math.PI / 180)
  const draggingRef = useRef(false)
  const floorPlane = useMemo(() => new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), [])
  const hitPoint = useMemo(() => new THREE.Vector3(), [])

  const handlePointerDown = (event) => {
    event.stopPropagation()
    onSelect(item.id)
    draggingRef.current = true
    event.target.setPointerCapture?.(event.pointerId)
    onDragStart()
  }

  const handlePointerMove = (event) => {
    if (!draggingRef.current) return
    event.stopPropagation()
    if (event.ray.intersectPlane(floorPlane, hitPoint)) {
      onDragMove(item.id, Number(hitPoint.x.toFixed(2)), Number(hitPoint.z.toFixed(2)))
    }
  }

  const handlePointerUp = (event) => {
    if (!draggingRef.current) return
    event.stopPropagation()
    draggingRef.current = false
    event.target.releasePointerCapture?.(event.pointerId)
    onDragEnd(item.id)
  }

  return (
    <group
      name={`interactive_furniture_${item.id}`}
      position={[item.x_m, 0, item.z_m]}
      rotation={[0, rotRad, 0]}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
    >
      {item.item_type === 'sofa' && (
        <>
          <mesh position={[0, h * 0.24, 0]} castShadow receiveShadow>
            <boxGeometry args={[w, h * 0.48, d]} />
            <meshStandardMaterial color={baseColor} roughness={0.78} />
          </mesh>
          <mesh position={[0, h * 0.74, -d * 0.39]} castShadow receiveShadow>
            <boxGeometry args={[w, h * 0.52, d * 0.22]} />
            <meshStandardMaterial color={baseColor} roughness={0.78} />
          </mesh>
          <mesh position={[-w * 0.44, h * 0.55, 0]} castShadow receiveShadow>
            <boxGeometry args={[w * 0.12, h * 0.35, d]} />
            <meshStandardMaterial color={baseColor} roughness={0.78} />
          </mesh>
          <mesh position={[w * 0.44, h * 0.55, 0]} castShadow receiveShadow>
            <boxGeometry args={[w * 0.12, h * 0.35, d]} />
            <meshStandardMaterial color={baseColor} roughness={0.78} />
          </mesh>
        </>
      )}

      {item.item_type === 'bed' && (
        <>
          <mesh position={[0, h * 0.29, 0]} castShadow receiveShadow>
            <boxGeometry args={[w, h * 0.58, d]} />
            <meshStandardMaterial color={baseColor} roughness={0.82} />
          </mesh>
          <mesh position={[0, h * 0.62, d * 0.04]} castShadow receiveShadow>
            <boxGeometry args={[w * 0.92, h * 0.12, d * 0.86]} />
            <meshStandardMaterial color="#f8fafc" roughness={0.9} />
          </mesh>
          <mesh position={[0, h * 0.79, -d * 0.46]} castShadow receiveShadow>
            <boxGeometry args={[w, h * 0.42, d * 0.08]} />
            <meshStandardMaterial color="#334155" roughness={0.65} />
          </mesh>
        </>
      )}

      {item.item_type === 'dining_table' && (
        <>
          <mesh position={[0, h - 0.03, 0]} castShadow receiveShadow>
            <boxGeometry args={[w, 0.06, d]} />
            <meshStandardMaterial color={baseColor} roughness={0.55} />
          </mesh>
          {[-1, 1].map((sx) =>
            [-1, 1].map((sz) => (
              <mesh
                key={`${sx}_${sz}`}
                position={[sx * (w / 2 - 0.08), (h - 0.06) / 2, sz * (d / 2 - 0.08)]}
                castShadow
                receiveShadow
              >
                <boxGeometry args={[0.07, h - 0.06, 0.07]} />
                <meshStandardMaterial color={baseColor} roughness={0.65} />
              </mesh>
            )),
          )}
        </>
      )}

      {item.item_type === 'chair' && (
        <>
          <mesh position={[0, h * 0.23, 0]} castShadow receiveShadow>
            <boxGeometry args={[w * 0.85, h * 0.46, d * 0.85]} />
            <meshStandardMaterial color={baseColor} roughness={0.7} />
          </mesh>
          <mesh position={[0, h * 0.5, 0]} castShadow receiveShadow>
            <boxGeometry args={[w, 0.08, d]} />
            <meshStandardMaterial color={baseColor} roughness={0.7} />
          </mesh>
          <mesh position={[0, h * 0.77, -d / 2 + 0.035]} castShadow receiveShadow>
            <boxGeometry args={[w, h * 0.46, 0.07]} />
            <meshStandardMaterial color={baseColor} roughness={0.7} />
          </mesh>
        </>
      )}

      {(item.item_type === 'wardrobe' || item.item_type === 'kitchen_counter') && (
        <mesh position={[0, h / 2, 0]} castShadow receiveShadow>
          <boxGeometry args={[w, h, d]} />
          <meshStandardMaterial color={baseColor} roughness={0.6} />
        </mesh>
      )}

      {isSelected && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
          <ringGeometry args={[Math.max(w, d) * 0.58, Math.max(w, d) * 0.65, 32]} />
          <meshBasicMaterial color={isInvalid ? '#ef4444' : '#2563eb'} />
        </mesh>
      )}
    </group>
  )
}

function HouseSceneContent({
  glbScene,
  bounds,
  showGrid,
  showRoof,
  showRoomLabels,
  rooms,
  labelRefs,
  viewCommand,
  customization,
  isReloadedExport,
  selectedFurnitureId,
  invalidFurnitureIds,
  onSelectRoom,
  onSelectFurniture,
  onDragFurniture,
  onCommitFurnitureDrag,
}) {
  const [isDraggingFurniture, setIsDraggingFurniture] = useState(false)
  const createdMaterialsRef = useRef([])

  useEffect(() => {
    if (!glbScene) return

    // Dispose previously applied dynamic materials when re-applying customization.
    createdMaterialsRef.current.forEach((m) => m.dispose())
    createdMaterialsRef.current = []

    const activeCustom = customization || DEFAULT_CUSTOMIZATION

    glbScene.traverse((obj) => {
      const name = (obj.name || '').toLowerCase()

      if (name.startsWith('roof')) {
        // In interactive mode, LiveRoofMesh renders customizable roof styles; hide GLB roof.
        obj.visible = isReloadedExport ? showRoof : false
      } else if (name.startsWith('ceiling')) {
        obj.visible = showRoof
      }

      if (!obj.isMesh) return
      const isGlass = name.startsWith('window_glass')
      obj.castShadow = !isGlass
      obj.receiveShadow = !isGlass

      if (isReloadedExport || isGlass || name.startsWith('furniture_')) {
        return
      }

      ensureBoxPlanarUVs(obj.geometry)

      let nextMat = null
      if (name.startsWith('floor_')) {
        const roomId = obj.name.slice('floor_'.length)
        const roomOv = activeCustom.room_overrides?.[roomId]
        const matType = roomOv?.floor_material || activeCustom.floor.material
        const color = roomOv?.floor_color || activeCustom.floor.color
        nextMat = createSurfaceThreeMaterial(matType, color)
      } else if (name.startsWith('wall_')) {
        nextMat = createSurfaceThreeMaterial(activeCustom.walls.material, activeCustom.walls.color)
      } else if (name.startsWith('ceiling_')) {
        nextMat = createSurfaceThreeMaterial(
          activeCustom.ceiling.material,
          activeCustom.ceiling.color,
        )
      }

      if (nextMat) {
        createdMaterialsRef.current.push(nextMat)
        obj.material = nextMat
      }
    })

    return () => {
      createdMaterialsRef.current.forEach((m) => m.dispose())
      createdMaterialsRef.current = []
    }
  }, [customization, glbScene, isReloadedExport, showRoof])

  const lighting = LIGHTING_PRESETS[customization?.lighting_preset || 'daylight'] || LIGHTING_PRESETS.daylight
  const center = bounds?.center ?? new THREE.Vector3(0, 1.5, 0)
  const minY = bounds?.minY ?? -0.2
  const maxExtent = bounds ? Math.max(bounds.size.x, bounds.size.z, 10) : 16
  const gridSize = Math.ceil(maxExtent * 2.2)

  const handleGlbClick = (event) => {
    if (!onSelectRoom) return
    const name = event.object?.name || ''
    if (name.startsWith('floor_')) {
      event.stopPropagation()
      onSelectRoom(name.slice('floor_'.length))
    }
  }

  return (
    <>
      <color attach="background" args={[lighting.bg]} />
      <ambientLight intensity={lighting.ambient} />
      <hemisphereLight
        args={[lighting.hemiSky, lighting.hemiGround, lighting.hemiIntensity]}
      />
      <directionalLight
        position={[
          center.x + lighting.sunOffset[0],
          lighting.sunOffset[1],
          center.z + lighting.sunOffset[2],
        ]}
        color={lighting.sunColor}
        intensity={lighting.sunIntensity}
        castShadow
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
        shadow-camera-near={1}
        shadow-camera-far={80}
        shadow-camera-left={-maxExtent}
        shadow-camera-right={maxExtent}
        shadow-camera-top={maxExtent}
        shadow-camera-bottom={-maxExtent}
        shadow-bias={-0.0005}
      />
      <directionalLight position={[center.x - 12, 10, center.z - 10]} intensity={0.28} />

      {lighting.interiorIntensity > 0 &&
        rooms
          .filter((r) => r.center_x_m !== null && r.center_x_m !== undefined)
          .slice(0, 6)
          .map((room) => (
            <pointLight
              key={`light_${room.id}`}
              position={[room.center_x_m, 2.35, room.center_z_m]}
              color="#fde68a"
              intensity={lighting.interiorIntensity}
              distance={9}
              decay={1.8}
            />
          ))}

      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[center.x, minY - 0.005, center.z]}
        receiveShadow
        onClick={() => onSelectFurniture?.(null)}
      >
        <planeGeometry args={[gridSize * 2, gridSize * 2]} />
        <shadowMaterial opacity={lighting.id === 'night' ? 0.35 : 0.18} />
      </mesh>

      {showGrid && (
        <gridHelper
          args={[
            gridSize,
            Math.max(10, gridSize),
            lighting.id === 'daylight' ? '#94a3b8' : '#475569',
            lighting.id === 'daylight' ? '#cbd5e1' : '#334155',
          ]}
          position={[center.x, minY - 0.002, center.z]}
        />
      )}

      {glbScene && <primitive object={glbScene} onClick={handleGlbClick} />}

      {!isReloadedExport && (
        <LiveRoofMesh
          bounds={bounds}
          roofConfig={customization?.roof}
          showRoof={showRoof}
        />
      )}

      {!isReloadedExport &&
        (customization?.furniture || []).map((item) => (
          <FurnitureMeshItem
            key={item.id}
            item={item}
            isSelected={selectedFurnitureId === item.id}
            isInvalid={invalidFurnitureIds.has(item.id)}
            onSelect={(id) => onSelectFurniture?.(id)}
            onDragStart={() => setIsDraggingFurniture(true)}
            onDragMove={(id, x, z) => onDragFurniture?.(id, x, z)}
            onDragEnd={(id) => {
              setIsDraggingFurniture(false)
              onCommitFurnitureDrag?.(id)
            }}
          />
        ))}

      <RoomLabelProjector
        rooms={rooms}
        showRoomLabels={showRoomLabels}
        labelRefs={labelRefs}
      />

      <CameraController
        bounds={bounds}
        viewCommand={viewCommand}
        controlsEnabled={!isDraggingFurniture}
      />
    </>
  )
}

export default function House3DViewer({
  glbUrl,
  modelMetadata,
  viewCommand,
  showGrid,
  showRoof,
  showRoomLabels,
  viewerRef,
  customization = DEFAULT_CUSTOMIZATION,
  isReloadedExport = false,
  selectedFurnitureId = null,
  onSelectRoom,
  onSelectFurniture,
  onDragFurniture,
  onCommitFurnitureDrag,
}) {
  const labelRefs = useRef({})
  const [glbScene, setGlbScene] = useState(null)
  const [loadStatus, setLoadStatus] = useState(glbUrl ? 'loading' : 'idle')
  const [progress, setProgress] = useState(0)
  const [loadError, setLoadError] = useState('')

  useEffect(() => {
    if (!glbUrl) {
      setGlbScene((prev) => {
        disposeObject3D(prev)
        return null
      })
      setLoadStatus('idle')
      setProgress(0)
      setLoadError('')
      return undefined
    }

    const controller = new AbortController()
    let active = true

    setLoadStatus('loading')
    setProgress(5)
    setLoadError('')

    async function loadGlb() {
      try {
        const response = await authFetch(glbUrl, { signal: controller.signal })
        if (!response.ok) {
          throw new Error(`Failed to fetch 3D GLB model (HTTP ${response.status}).`)
        }

        let buffer
        const totalBytes = Number(response.headers.get('content-length') || 0)
        if (response.body && typeof response.body.getReader === 'function') {
          const reader = response.body.getReader()
          const chunks = []
          let received = 0
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            chunks.push(value)
            received += value.byteLength
            if (active && totalBytes > 0) {
              setProgress(Math.min(92, Math.round((received / totalBytes) * 90)))
            }
          }
          const combined = new Uint8Array(received)
          let offset = 0
          for (const chunk of chunks) {
            combined.set(chunk, offset)
            offset += chunk.byteLength
          }
          buffer = combined.buffer
        } else {
          buffer = await response.arrayBuffer()
        }

        if (!active) return
        setProgress(95)

        const loader = new GLTFLoader()
        loader.parse(
          buffer,
          '',
          (gltf) => {
            if (!active) {
              disposeObject3D(gltf.scene)
              return
            }
            setGlbScene((prev) => {
              disposeObject3D(prev)
              return gltf.scene
            })
            setProgress(100)
            setLoadStatus('loaded')
          },
          (parseError) => {
            if (!active) return
            setLoadStatus('error')
            setLoadError(
              parseError?.message || 'The downloaded GLB file could not be parsed by Three.js.',
            )
          },
        )
      } catch (err) {
        if (!active || err?.name === 'AbortError') return
        setLoadStatus('error')
        setLoadError(err instanceof Error ? err.message : 'Unable to load 3D model.')
      }
    }

    loadGlb()

    return () => {
      active = false
      controller.abort()
    }
  }, [glbUrl])

  useEffect(() => {
    return () => {
      disposeObject3D(glbScene)
    }
  }, [glbScene])

  const bounds = useMemo(() => {
    if (!glbScene) return null
    const box = new THREE.Box3().setFromObject(glbScene)
    if (box.isEmpty()) return null

    // Compute structural footprint box (excluding overhanging roof) for live roof placement.
    const footprintBox = new THREE.Box3()
    let hasFootprint = false
    let roofBaseY = 3.15
    glbScene.traverse((obj) => {
      if (!obj.isMesh) return
      const name = (obj.name || '').toLowerCase()
      if (!name.startsWith('roof')) {
        footprintBox.expandByObject(obj)
        hasFootprint = true
        if (name.startsWith('ceiling') || name.startsWith('wall_')) {
          const objBox = new THREE.Box3().setFromObject(obj)
          if (objBox.max.y > roofBaseY || name.startsWith('ceiling')) {
            roofBaseY = objBox.max.y
          }
        }
      }
    })

    const center = box.getCenter(new THREE.Vector3())
    const size = box.getSize(new THREE.Vector3())
    const maxDim = Math.max(size.x, size.y, size.z, 2)
    const fovRad = THREE.MathUtils.degToRad(45)
    const fitDist = (maxDim / 2 / Math.tan(fovRad / 2)) * 1.45
    const fp = hasFootprint ? footprintBox : box

    return {
      center,
      size,
      fitDist,
      minY: box.min.y,
      footprintMinX: fp.min.x,
      footprintMaxX: fp.max.x,
      footprintMinZ: fp.min.z,
      footprintMaxZ: fp.max.z,
      roofBaseY,
    }
  }, [glbScene])

  const rooms = modelMetadata?.rooms ?? []
  const invalidFurnitureIds = useMemo(() => {
    const invalid = new Set()
    const list = customization?.furniture || []
    for (const item of list) {
      const check = validateFurniturePlacement(item, list, modelMetadata)
      if (!check.valid) {
        invalid.add(item.id)
      }
    }
    return invalid
  }, [customization?.furniture, modelMetadata])

  return (
    <div
      ref={viewerRef}
      data-testid="house-3d-viewport"
      className="relative h-[460px] w-full overflow-hidden rounded-2xl border border-slate-200 bg-[#eef2f7] shadow-xs sm:h-[580px]"
    >
      {loadStatus === 'idle' && (
        <div className="flex h-full flex-col items-center justify-center p-8 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white text-blue-600 shadow-xs ring-1 ring-slate-200">
            <Box className="h-7 w-7" />
          </div>
          <h3 className="mt-4 text-base font-bold text-slate-900">No 3D Model Loaded</h3>
          <p className="mt-1.5 max-w-md text-sm text-slate-600">
            Select an existing generated model above or generate a new single-story 3D house from
            the 2D Floor Plan Editor.
          </p>
        </div>
      )}

      {loadStatus === 'loading' && (
        <div
          role="status"
          className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#eef2f7]/90 p-6 text-center backdrop-blur-xs"
        >
          <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            Loading 3D GLB model... {progress}%
          </p>
          <div className="mt-2 h-2 w-48 overflow-hidden rounded-full bg-slate-200">
            <div
              className="h-full rounded-full bg-blue-600 transition-all duration-200"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      )}

      {loadStatus === 'error' && (
        <div
          role="alert"
          className="flex h-full flex-col items-center justify-center p-8 text-center"
        >
          <AlertTriangle className="h-10 w-10 text-rose-600" />
          <h3 className="mt-3 text-base font-bold text-slate-900">Failed to Load 3D Model</h3>
          <p className="mt-1.5 max-w-md text-sm text-rose-700">{loadError}</p>
        </div>
      )}

      {loadStatus === 'loaded' && glbScene && (
        <WebGLErrorBoundary>
          <Canvas
            shadows
            dpr={[1, 2]}
            style={{ width: '100%', height: '100%', display: 'block' }}
            camera={{ fov: 45, position: [12, 10, 12] }}
            gl={{ antialias: true, preserveDrawingBuffer: true }}
          >
            <HouseSceneContent
              glbScene={glbScene}
              bounds={bounds}
              showGrid={showGrid}
              showRoof={showRoof}
              showRoomLabels={showRoomLabels}
              rooms={rooms}
              labelRefs={labelRefs}
              viewCommand={viewCommand}
              customization={customization}
              isReloadedExport={isReloadedExport}
              selectedFurnitureId={selectedFurnitureId}
              invalidFurnitureIds={invalidFurnitureIds}
              onSelectRoom={onSelectRoom}
              onSelectFurniture={onSelectFurniture}
              onDragFurniture={onDragFurniture}
              onCommitFurnitureDrag={onCommitFurnitureDrag}
            />
          </Canvas>
        </WebGLErrorBoundary>
      )}

      {loadStatus === 'loaded' && showRoomLabels && rooms.length > 0 && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          {rooms
            .filter((room) => room.center_x_m !== null && room.center_x_m !== undefined)
            .map((room) => (
              <div
                key={room.id}
                ref={(el) => {
                  if (el) {
                    labelRefs.current[room.id] = el
                  } else {
                    delete labelRefs.current[room.id]
                  }
                }}
                style={{ left: 0, top: 0, opacity: 0 }}
                className="absolute rounded-lg border border-slate-200/90 bg-white/95 px-2.5 py-1 text-center shadow-md backdrop-blur-xs whitespace-nowrap"
              >
                <p className="text-[11px] font-bold text-slate-900">{room.name}</p>
                <p className="text-[10px] font-medium text-slate-500">
                  {room.width_m.toFixed(1)}m × {room.length_m.toFixed(1)}m ·{' '}
                  {room.area_sqm.toFixed(1)} m²
                </p>
              </div>
            ))}
        </div>
      )}

      {loadStatus === 'loaded' && (
        <div className="pointer-events-none absolute bottom-3 left-3 rounded-lg bg-white/85 px-3 py-1.5 text-[11px] font-medium text-slate-600 shadow-xs backdrop-blur-xs">
          {isReloadedExport
            ? 'Viewing exported customized GLB · Drag to rotate · Scroll to zoom'
            : 'Drag to rotate · Click room floor to customize · Drag furniture to reposition'}
        </div>
      )}
    </div>
  )
}
