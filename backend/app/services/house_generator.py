"""Parametric 3D architectural house generation engine using Shapely, NumPy, and Trimesh."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import uuid

import numpy as np
import shapely
from shapely import affinity
from shapely.geometry import LineString, Polygon, box as shapely_box
from shapely.ops import unary_union
import trimesh
from trimesh.visual.material import PBRMaterial

from ..schemas import (
    ExportCustomizedModelResponse,
    FurnitureItemConfig,
    GenerationOptions,
    ModelCounts3D,
    ModelCustomizationConfig,
    ModelDimensions3D,
    ModelGenerateRequest,
    ModelMetadataResponse,
    ModelValidationReport,
    RoomInput,
    RoomMetadata3D,
    WallInput,
    WallSegment3D,
)

UNIT_TO_METERS = {
    "Feet": 0.3048,
    "Inches": 0.0254,
    "Metres": 1.0,
}

MATERIAL_PROPS = {
    "wood": {"roughness": 0.62, "metallic": 0.04},
    "marble": {"roughness": 0.25, "metallic": 0.08},
    "concrete": {"roughness": 0.88, "metallic": 0.04},
    "ceramic": {"roughness": 0.34, "metallic": 0.06},
    "paint": {"roughness": 0.80, "metallic": 0.02},
    "slate": {"roughness": 0.68, "metallic": 0.06},
    "terracotta": {"roughness": 0.72, "metallic": 0.03},
    "shingles": {"roughness": 0.84, "metallic": 0.02},
    "metal": {"roughness": 0.32, "metallic": 0.65},
}

FURNITURE_SPECS = {
    "sofa": {"width_m": 1.9, "depth_m": 0.85, "height_m": 0.78, "default_color": "#475569"},
    "bed": {"width_m": 2.0, "depth_m": 1.6, "height_m": 0.65, "default_color": "#64748b"},
    "dining_table": {"width_m": 1.6, "depth_m": 0.9, "height_m": 0.75, "default_color": "#92400e"},
    "chair": {"width_m": 0.65, "depth_m": 0.65, "height_m": 0.82, "default_color": "#b45309"},
    "wardrobe": {"width_m": 1.2, "depth_m": 0.6, "height_m": 2.0, "default_color": "#78350f"},
    "kitchen_counter": {"width_m": 1.8, "depth_m": 0.7, "height_m": 0.9, "default_color": "#94a3b8"},
}


def _hex_to_rgba(hex_color: str, alpha: int = 255) -> list[int]:
    cleaned = hex_color.lstrip("#")
    return [int(cleaned[0:2], 16), int(cleaned[2:4], 16), int(cleaned[4:6], 16), alpha]


def _make_surface_material(name: str, material_type: str, hex_color: str) -> PBRMaterial:
    props = MATERIAL_PROPS.get(material_type, MATERIAL_PROPS["paint"])
    return PBRMaterial(
        name=name,
        baseColorFactor=_hex_to_rgba(hex_color, 255),
        metallicFactor=props["metallic"],
        roughnessFactor=props["roughness"],
    )


class GeometryValidationError(ValueError):
    """Raised when input floor-plan geometry fails validation."""

    def __init__(self, errors: list[str]) -> None:
        self.errors = errors
        super().__init__("; ".join(errors))


@dataclass
class _NormalizedWall:
    id: str
    x1_m: float
    z1_m: float
    x2_m: float
    z2_m: float
    length_m: float
    thickness_m: float
    classification: str = "exterior"


@dataclass
class _NormalizedRoom:
    id: str
    name: str
    room_type: str
    poly_xz: Polygon
    width_m: float
    length_m: float
    area_sqm: float


@dataclass
class _NormalizedOpening:
    id: str
    kind: str
    wall_id: str
    s_start_m: float
    s_end_m: float
    y_bottom_m: float
    y_top_m: float


def _px_to_meters(px: float, pixels_per_unit: float, meters_per_unit: float) -> float:
    return (px / pixels_per_unit) * meters_per_unit


def _make_material(name: str, rgba: list[int], roughness: float = 0.75) -> PBRMaterial:
    return PBRMaterial(
        name=name,
        baseColorFactor=rgba,
        metallicFactor=0.05,
        roughnessFactor=roughness,
    )


def _extrude_polygon_2d(poly_2d: Polygon, height: float) -> trimesh.Trimesh:
    """Triangulate a 2D Shapely polygon (with optional holes) and extrude along +Z."""
    if not poly_2d.is_valid:
        poly_2d = poly_2d.buffer(0)

    tris = shapely.constrained_delaunay_triangles(poly_2d)
    verts: list[list[float]] = []
    vmap: dict[tuple[float, float], int] = {}
    faces: list[list[int]] = []

    for tri in tris.geoms:
        coords = list(tri.exterior.coords)[:3]
        if len(coords) < 3:
            continue
        a, b, c = coords
        # Ensure CCW winding in 2D so extruded normals point strictly outward.
        cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
        if abs(cross) <= 1e-12:
            continue
        if cross < 0:
            coords = [a, c, b]

        tri_indices: list[int] = []
        for x, y in coords:
            key = (round(float(x), 7), round(float(y), 7))
            if key not in vmap:
                vmap[key] = len(verts)
                verts.append([float(x), float(y)])
            tri_indices.append(vmap[key])
        faces.append(tri_indices)

    if not faces:
        raise GeometryValidationError(["Polygon triangulation produced no valid faces."])

    return trimesh.creation.extrude_triangulation(
        np.array(verts, dtype=float),
        np.array(faces, dtype=int),
        height=height,
    )


def _extrude_xz_polygon_y_up(
    poly_xz: Polygon,
    y_bottom: float,
    height: float,
    material: PBRMaterial,
) -> trimesh.Trimesh:
    """Extrude a 2D (X, Z) Shapely polygon upward along +Y preserving outward normals."""
    # Map (x, z) -> (x, -z) so rotating extruded mesh by Rx(-pi/2) yields (x, y_up, z) with det=+1.
    coords_ext = [(float(x), -float(z)) for x, z in poly_xz.exterior.coords]
    holes = [
        [(float(x), -float(z)) for x, z in interior.coords]
        for interior in poly_xz.interiors
    ]
    poly_2d = Polygon(coords_ext, holes=holes)
    mesh = _extrude_polygon_2d(poly_2d, height=height)
    rot_x = trimesh.transformations.rotation_matrix(-math.pi / 2.0, [1, 0, 0])
    mesh.apply_transform(rot_x)
    mesh.apply_translation([0.0, y_bottom, 0.0])
    mesh.visual = trimesh.visual.TextureVisuals(material=material)
    return mesh


def _extrude_wall_with_openings(
    wall: _NormalizedWall,
    wall_height_m: float,
    openings: list[_NormalizedOpening],
    material: PBRMaterial,
) -> trimesh.Trimesh | list[trimesh.Trimesh]:
    """Build 3D wall mesh by subtracting 2D openings in wall-local (s, y) space and extruding."""
    elevation_poly = Polygon([
        (0.0, 0.0),
        (wall.length_m, 0.0),
        (wall.length_m, wall_height_m),
        (0.0, wall_height_m),
    ])

    for op in openings:
        hole = Polygon([
            (op.s_start_m, op.y_bottom_m),
            (op.s_end_m, op.y_bottom_m),
            (op.s_end_m, op.y_top_m),
            (op.s_start_m, op.y_top_m),
        ])
        elevation_poly = elevation_poly.difference(hole)

    if elevation_poly.is_empty:
        return []

    geoms = (
        list(elevation_poly.geoms)
        if elevation_poly.geom_type == "MultiPolygon"
        else [elevation_poly]
    )

    dx = wall.x2_m - wall.x1_m
    dz = wall.z2_m - wall.z1_m
    ux = dx / wall.length_m
    uz = dz / wall.length_m
    # Basis [T | U | N] with det = +1: T=(ux,0,uz), U=(0,1,0), N=(-uz,0,ux)
    nx = -uz
    nz = ux

    transform = np.array(
        [
            [ux, 0.0, nx, wall.x1_m],
            [0.0, 1.0, 0.0, 0.0],
            [uz, 0.0, nz, wall.z1_m],
            [0.0, 0.0, 0.0, 1.0],
        ],
        dtype=float,
    )

    meshes: list[trimesh.Trimesh] = []
    for piece in geoms:
        if piece.area <= 1e-6:
            continue
        mesh = _extrude_polygon_2d(piece, height=wall.thickness_m)
        mesh.apply_translation([0.0, 0.0, -wall.thickness_m / 2.0])
        mesh.apply_transform(transform)
        mesh.visual = trimesh.visual.TextureVisuals(material=material)
        meshes.append(mesh)

    return meshes


def _build_gable_roof(
    bounds: tuple[float, float, float, float],
    y_base: float,
    roof_height_m: float,
    overhang_m: float,
    material: PBRMaterial,
) -> trimesh.Trimesh:
    """Create a solid triangular-prism pitched gable roof over the footprint bounding box."""
    min_x, min_z, max_x, max_z = bounds
    x0 = min_x - overhang_m
    x1 = max_x + overhang_m
    z0 = min_z - overhang_m
    z1 = max_z + overhang_m
    y_peak = y_base + roof_height_m

    span_x = x1 - x0
    span_z = z1 - z0

    if span_x >= span_z:
        # Ridge runs parallel to X axis along mid Z
        z_mid = (z0 + z1) / 2.0
        vertices = np.array(
            [
                [x0, y_base, z0],  # 0: left-back eave
                [x0, y_base, z1],  # 1: left-front eave
                [x0, y_peak, z_mid],  # 2: left ridge
                [x1, y_base, z0],  # 3: right-back eave
                [x1, y_base, z1],  # 4: right-front eave
                [x1, y_peak, z_mid],  # 5: right ridge
            ],
            dtype=float,
        )
        faces = np.array(
            [
                [0, 2, 1],  # left gable
                [3, 4, 5],  # right gable
                [0, 3, 5],
                [0, 5, 2],  # back slope
                [1, 2, 5],
                [1, 5, 4],  # front slope
                [0, 1, 4],
                [0, 4, 3],  # soffit bottom
            ],
            dtype=int,
        )
    else:
        # Ridge runs parallel to Z axis along mid X
        x_mid = (x0 + x1) / 2.0
        vertices = np.array(
            [
                [x0, y_base, z0],  # 0
                [x1, y_base, z0],  # 1
                [x_mid, y_peak, z0],  # 2
                [x0, y_base, z1],  # 3
                [x1, y_base, z1],  # 4
                [x_mid, y_peak, z1],  # 5
            ],
            dtype=float,
        )
        faces = np.array(
            [
                [0, 1, 2],  # back gable
                [3, 5, 4],  # front gable
                [0, 2, 5],
                [0, 5, 3],  # left slope
                [1, 4, 5],
                [1, 5, 2],  # right slope
                [0, 3, 4],
                [0, 4, 1],  # soffit bottom
            ],
            dtype=int,
        )

    mesh = trimesh.Trimesh(vertices=vertices, faces=faces, process=True)
    if mesh.volume < 0:
        mesh.invert()
    mesh.visual = trimesh.visual.TextureVisuals(material=material)
    return mesh


def _build_hip_roof(
    bounds: tuple[float, float, float, float],
    y_base: float,
    roof_height_m: float,
    overhang_m: float,
    material: PBRMaterial,
) -> trimesh.Trimesh:
    """Create a 4-slope hip roof prism over the footprint bounding box."""
    min_x, min_z, max_x, max_z = bounds
    x0 = min_x - overhang_m
    x1 = max_x + overhang_m
    z0 = min_z - overhang_m
    z1 = max_z + overhang_m
    y_peak = y_base + roof_height_m

    span_x = x1 - x0
    span_z = z1 - z0
    if span_x >= span_z:
        inset = min(span_x * 0.35, span_z * 0.45)
        z_mid = (z0 + z1) / 2.0
        rx0, rx1 = x0 + inset, x1 - inset
        rz0, rz1 = z_mid, z_mid
    else:
        inset = min(span_z * 0.35, span_x * 0.45)
        x_mid = (x0 + x1) / 2.0
        rx0, rx1 = x_mid, x_mid
        rz0, rz1 = z0 + inset, z1 - inset

    vertices = np.array(
        [
            [x0, y_base, z0],   # 0 back-left
            [x1, y_base, z0],   # 1 back-right
            [x1, y_base, z1],   # 2 front-right
            [x0, y_base, z1],   # 3 front-left
            [rx0, y_peak, rz0], # 4 ridge A
            [rx1, y_peak, rz1], # 5 ridge B
        ],
        dtype=float,
    )
    if span_x >= span_z:
        faces = np.array(
            [
                [0, 1, 5],
                [0, 5, 4],  # back slope
                [3, 4, 5],
                [3, 5, 2],  # front slope
                [0, 4, 3],  # left hip
                [1, 2, 5],  # right hip
                [0, 3, 2],
                [0, 2, 1],  # soffit bottom
            ],
            dtype=int,
        )
    else:
        faces = np.array(
            [
                [0, 4, 3],
                [3, 4, 5],  # left slope -> fix below via volume check
                [1, 2, 5],
                [1, 5, 4],
                [0, 1, 4],  # back hip
                [3, 5, 2],  # front hip
                [0, 3, 2],
                [0, 2, 1],
            ],
            dtype=int,
        )

    mesh = trimesh.Trimesh(vertices=vertices, faces=faces, process=True)
    if mesh.volume < 0:
        mesh.invert()
    mesh.visual = trimesh.visual.TextureVisuals(material=material)
    return mesh


def _furniture_footprint_polygon(item: FurnitureItemConfig) -> Polygon:
    spec = FURNITURE_SPECS[item.item_type]
    hw = spec["width_m"] / 2.0
    hd = spec["depth_m"] / 2.0
    base = shapely_box(-hw, -hd, hw, hd)
    rotated = affinity.rotate(base, -item.rotation_deg, origin=(0.0, 0.0))
    return affinity.translate(rotated, xoff=item.x_m, yoff=item.z_m)


def _validate_furniture_items(
    items: list[FurnitureItemConfig],
    rooms: list[_NormalizedRoom],
    walls: list[_NormalizedWall],
) -> None:
    """Validate that placed furniture stays inside floor boundaries and avoids collisions."""
    if not items:
        return
    errors: list[str] = []
    floor_union = unary_union([r.poly_xz for r in rooms]).buffer(0.03) if rooms else None
    wall_polys = [
        LineString([(w.x1_m, w.z1_m), (w.x2_m, w.z2_m)]).buffer(max(0.02, w.thickness_m / 2.0 - 0.02))
        for w in walls
    ]
    placed_polys: list[tuple[str, Polygon]] = []

    for item in items:
        poly = _furniture_footprint_polygon(item)
        if floor_union is not None and not floor_union.contains(poly):
            errors.append(
                f"Furniture '{item.item_type}' ({item.id}) extends outside room floor boundaries."
            )
        for wall, wpoly in zip(walls, wall_polys):
            if poly.intersects(wpoly):
                errors.append(
                    f"Furniture '{item.item_type}' ({item.id}) collides with wall '{wall.id}'."
                )
                break
        for other_id, other_poly in placed_polys:
            if poly.intersection(other_poly).area > 1e-3:
                errors.append(
                    f"Furniture '{item.item_type}' ({item.id}) overlaps furniture '{other_id}'."
                )
                break
        placed_polys.append((item.id, poly))

    if errors:
        raise GeometryValidationError(errors)


def _build_furniture_mesh(item: FurnitureItemConfig) -> trimesh.Trimesh:
    """Construct a composite Y-up 3D furniture mesh transformed to world (x_m, 0, z_m)."""
    spec = FURNITURE_SPECS[item.item_type]
    w, d, h = spec["width_m"], spec["depth_m"], spec["height_m"]
    color = item.color or spec["default_color"]
    mat = _make_surface_material(
        name=f"furniture_{item.item_type}_{color.lstrip('#').lower()}",
        material_type="wood" if item.item_type in {"dining_table", "wardrobe", "chair"} else "paint",
        hex_color=color,
    )

    parts: list[trimesh.Trimesh] = []
    if item.item_type == "sofa":
        seat = trimesh.creation.box([w, h * 0.48, d])
        seat.apply_translation([0.0, h * 0.24, 0.0])
        back = trimesh.creation.box([w, h * 0.52, d * 0.22])
        back.apply_translation([0.0, h * 0.74, -d * 0.39])
        arm_l = trimesh.creation.box([w * 0.12, h * 0.35, d])
        arm_l.apply_translation([-w * 0.44, h * 0.55, 0.0])
        arm_r = trimesh.creation.box([w * 0.12, h * 0.35, d])
        arm_r.apply_translation([w * 0.44, h * 0.55, 0.0])
        parts = [seat, back, arm_l, arm_r]
    elif item.item_type == "bed":
        base = trimesh.creation.box([w, h * 0.58, d])
        base.apply_translation([0.0, h * 0.29, 0.0])
        headboard = trimesh.creation.box([w, h * 0.42, d * 0.08])
        headboard.apply_translation([0.0, h * 0.79, -d * 0.46])
        parts = [base, headboard]
    elif item.item_type == "dining_table":
        top = trimesh.creation.box([w, 0.06, d])
        top.apply_translation([0.0, h - 0.03, 0.0])
        parts = [top]
        for sx in (-1, 1):
            for sz in (-1, 1):
                leg = trimesh.creation.box([0.07, h - 0.06, 0.07])
                leg.apply_translation([sx * (w / 2 - 0.08), (h - 0.06) / 2, sz * (d / 2 - 0.08)])
                parts.append(leg)
    elif item.item_type == "chair":
        seat = trimesh.creation.box([w, 0.08, d])
        seat.apply_translation([0.0, h * 0.5, 0.0])
        back = trimesh.creation.box([w, h * 0.46, 0.07])
        back.apply_translation([0.0, h * 0.77, -d / 2 + 0.035])
        base = trimesh.creation.box([w * 0.85, h * 0.46, d * 0.85])
        base.apply_translation([0.0, h * 0.23, 0.0])
        parts = [base, seat, back]
    else:
        body = trimesh.creation.box([w, h, d])
        body.apply_translation([0.0, h / 2.0, 0.0])
        parts = [body]

    combined = trimesh.util.concatenate(parts)
    rot_y = trimesh.transformations.rotation_matrix(math.radians(item.rotation_deg), [0, 1, 0])
    combined.apply_transform(rot_y)
    combined.apply_translation([item.x_m, 0.0, item.z_m])
    combined.visual = trimesh.visual.TextureVisuals(material=mat)
    return combined


def _deduplicate_overlapping_walls(
    walls: list[_NormalizedWall],
) -> tuple[list[_NormalizedWall], int, dict[str, _NormalizedWall]]:
    """Remove duplicate or fully overlapping collinear walls and track host rebinding."""
    kept: list[_NormalizedWall] = []
    removed = 0
    rebound: dict[str, _NormalizedWall] = {}

    for cand in sorted(walls, key=lambda w: w.length_m, reverse=True):
        cand_line = LineString([(cand.x1_m, cand.z1_m), (cand.x2_m, cand.z2_m)])
        cand_dir = ((cand.x2_m - cand.x1_m) / cand.length_m, (cand.z2_m - cand.z1_m) / cand.length_m)
        merged_host: _NormalizedWall | None = None

        for existing in kept:
            ex_dir = (
                (existing.x2_m - existing.x1_m) / existing.length_m,
                (existing.z2_m - existing.z1_m) / existing.length_m,
            )
            dot = abs(cand_dir[0] * ex_dir[0] + cand_dir[1] * ex_dir[1])
            if dot < 0.985:  # > ~10 deg apart
                continue

            ex_line = LineString([(existing.x1_m, existing.z1_m), (existing.x2_m, existing.z2_m)])
            if cand_line.distance(ex_line) > max(cand.thickness_m, existing.thickness_m) * 0.75:
                continue

            # Check overlap length along existing wall direction.
            ex_buf = ex_line.buffer(max(cand.thickness_m, existing.thickness_m) * 0.6)
            overlap_len = cand_line.intersection(ex_buf).length
            if overlap_len >= cand.length_m * 0.85:
                merged_host = existing
                break

        if merged_host is not None:
            removed += 1
            rebound[cand.id] = merged_host
        else:
            kept.append(cand)

    return kept, removed, rebound


def _count_wall_components(walls: list[_NormalizedWall], tolerance_m: float = 0.25) -> int:
    """Count connected components of wall segments using endpoint proximity."""
    if not walls:
        return 0
    n = len(walls)
    adj: list[list[int]] = [[] for _ in range(n)]
    lines = [LineString([(w.x1_m, w.z1_m), (w.x2_m, w.z2_m)]) for w in walls]

    for i in range(n):
        for j in range(i + 1, n):
            if lines[i].distance(lines[j]) <= tolerance_m:
                adj[i].append(j)
                adj[j].append(i)

    visited = [False] * n
    components = 0
    for start in range(n):
        if visited[start]:
            continue
        components += 1
        stack = [start]
        visited[start] = True
        while stack:
            cur = stack.pop()
            for nxt in adj[cur]:
                if not visited[nxt]:
                    visited[nxt] = True
                    stack.append(nxt)
    return components


def _validate_and_normalize(
    req: ModelGenerateRequest,
) -> tuple[
    list[_NormalizedWall],
    list[_NormalizedRoom],
    dict[str, list[_NormalizedOpening]],
    list[str],
    int,
    int,
]:
    """Validate input geometry strictly without silently inventing missing dimensions."""
    errors: list[str] = []
    warnings: list[str] = []

    cal = req.calibration
    if cal.pixels_per_unit is None or not math.isfinite(cal.pixels_per_unit) or cal.pixels_per_unit <= 0:
        errors.append("Missing or invalid calibration pixels_per_unit (must be > 0).")

    opts: GenerationOptions = req.options
    if opts.wall_height_m <= 0:
        errors.append("wall_height_m must be greater than 0.")
    if opts.floor_thickness_m <= 0:
        errors.append("floor_thickness_m must be greater than 0.")
    if opts.door_height_m <= 0 or opts.door_height_m >= opts.wall_height_m:
        errors.append("door_height_m must be > 0 and less than wall_height_m.")
    if opts.window_sill_m < 0 or opts.window_height_m <= 0 or (opts.window_sill_m + opts.window_height_m) >= opts.wall_height_m:
        errors.append("window_sill_m + window_height_m must fit strictly within wall_height_m.")

    if not req.walls and not req.rooms:
        errors.append("At least one valid wall or room is required to generate a 3D model.")

    if errors:
        raise GeometryValidationError(errors)

    ppu = float(cal.pixels_per_unit)
    meters_per_unit = UNIT_TO_METERS[cal.unit]

    # 1. Validate & normalize rooms
    norm_rooms: list[_NormalizedRoom] = []
    for r in req.rooms:
        if r.polygon and len(r.polygon) >= 3:
            pts = [
                (_px_to_meters(p.x, ppu, meters_per_unit), _px_to_meters(p.y, ppu, meters_per_unit))
                for p in r.polygon
            ]
            poly = Polygon(pts)
            if not poly.is_valid or poly.area <= 1e-4:
                errors.append(f"Room '{r.name or r.id}' has an invalid or zero-area polygon.")
                continue
            min_x, min_z, max_x, max_z = poly.bounds
            norm_rooms.append(
                _NormalizedRoom(
                    id=r.id,
                    name=r.name.strip() or r.id,
                    room_type=r.type,
                    poly_xz=poly,
                    width_m=max_x - min_x,
                    length_m=max_z - min_z,
                    area_sqm=poly.area,
                )
            )
        else:
            if r.x is None or r.y is None or r.width is None or r.height is None:
                errors.append(f"Room '{r.name or r.id}' is missing x, y, width, or height dimensions.")
                continue
            if r.width <= 0 or r.height <= 0:
                errors.append(f"Room '{r.name or r.id}' must have positive width and height.")
                continue
            x0 = _px_to_meters(r.x, ppu, meters_per_unit)
            z0 = _px_to_meters(r.y, ppu, meters_per_unit)
            w_m = _px_to_meters(r.width, ppu, meters_per_unit)
            l_m = _px_to_meters(r.height, ppu, meters_per_unit)
            poly = Polygon([(x0, z0), (x0 + w_m, z0), (x0 + w_m, z0 + l_m), (x0, z0 + l_m)])
            norm_rooms.append(
                _NormalizedRoom(
                    id=r.id,
                    name=r.name.strip() or r.id,
                    room_type=r.type,
                    poly_xz=poly,
                    width_m=w_m,
                    length_m=l_m,
                    area_sqm=poly.area,
                )
            )

    # 2. Validate & normalize walls
    raw_walls: list[_NormalizedWall] = []
    for w in req.walls:
        if w.thickness is None or not math.isfinite(w.thickness) or w.thickness <= 0:
            errors.append(f"Wall '{w.id}' is missing a valid positive thickness.")
            continue
        x1_m = _px_to_meters(w.x1, ppu, meters_per_unit)
        z1_m = _px_to_meters(w.y1, ppu, meters_per_unit)
        x2_m = _px_to_meters(w.x2, ppu, meters_per_unit)
        z2_m = _px_to_meters(w.y2, ppu, meters_per_unit)
        length_m = math.hypot(x2_m - x1_m, z2_m - z1_m)
        if not math.isfinite(length_m) or length_m <= 0.02:
            errors.append(f"Wall '{w.id}' has zero or degenerate length.")
            continue
        thickness_m = w.thickness * meters_per_unit
        raw_walls.append(
            _NormalizedWall(
                id=w.id,
                x1_m=x1_m,
                z1_m=z1_m,
                x2_m=x2_m,
                z2_m=z2_m,
                length_m=length_m,
                thickness_m=thickness_m,
            )
        )

    if errors:
        raise GeometryValidationError(errors)

    raw_wall_map = {w.id: w for w in raw_walls}
    deduped_walls, removed_dups, merged_wall_map = _deduplicate_overlapping_walls(raw_walls)
    if removed_dups > 0:
        warnings.append(f"Removed {removed_dups} duplicate overlapping wall segment(s).")

    # Classify interior vs exterior walls against room union boundary if rooms are provided.
    if norm_rooms and deduped_walls:
        building_footprint = unary_union([r.poly_xz for r in norm_rooms])
        exterior_boundary = building_footprint.boundary
        for wall in deduped_walls:
            mid = LineString([(wall.x1_m, wall.z1_m), (wall.x2_m, wall.z2_m)]).interpolate(0.5, normalized=True)
            dist_to_ext = mid.distance(exterior_boundary)
            is_inside = building_footprint.contains(mid)
            if is_inside and dist_to_ext > max(0.15, wall.thickness_m):
                wall.classification = "interior"
            else:
                wall.classification = "exterior"

    # Check wall connectivity
    components = _count_wall_components(deduped_walls)
    if components > 1:
        msg = f"Disconnected wall geometry detected ({components} separate wall groups)."
        if opts.require_connected_walls:
            raise GeometryValidationError([msg])
        warnings.append(msg)

    # 3. Validate & bind openings strictly to existing walls (do not invent positions)
    wall_map = {w.id: w for w in deduped_walls}
    openings_by_wall: dict[str, list[_NormalizedOpening]] = {w.id: [] for w in deduped_walls}

    for op in req.openings:
        effective_t = op.t
        host: _NormalizedWall | None = None
        if op.wall_id and op.wall_id in wall_map:
            host = wall_map[op.wall_id]
        elif op.wall_id and op.wall_id in merged_wall_map and op.wall_id in raw_wall_map:
            host = merged_wall_map[op.wall_id]
            orig = raw_wall_map[op.wall_id]
            if effective_t is not None:
                px = orig.x1_m + effective_t * (orig.x2_m - orig.x1_m)
                pz = orig.z1_m + effective_t * (orig.z2_m - orig.z1_m)
                hx, hz = host.x2_m - host.x1_m, host.z2_m - host.z1_m
                effective_t = ((px - host.x1_m) * hx + (pz - host.z1_m) * hz) / (host.length_m ** 2)
        if host is None:
            errors.append(
                f"{op.type.title()} '{op.id}' does not reference a valid host wall_id."
            )
            continue

        if effective_t is None or not (0.0 < effective_t < 1.0):
            errors.append(f"{op.type.title()} '{op.id}' requires position ratio 't' strictly between 0 and 1.")
            continue

        if op.width_m is not None:
            op_width_m = op.width_m
        elif op.width_px is not None:
            op_width_m = _px_to_meters(op.width_px, ppu, meters_per_unit)
        else:
            errors.append(f"{op.type.title()} '{op.id}' is missing width_m or width_px.")
            continue

        if op_width_m <= 0.1:
            errors.append(f"{op.type.title()} '{op.id}' width must be greater than 0.1 m.")
            continue

        center_s = effective_t * host.length_m
        s_start = center_s - op_width_m / 2.0
        s_end = center_s + op_width_m / 2.0
        if s_start < 0.05 or s_end > host.length_m - 0.05:
            errors.append(
                f"{op.type.title()} '{op.id}' (width {op_width_m:.2f} m) extends past host wall '{host.id}' (length {host.length_m:.2f} m)."
            )
            continue

        y_bottom = 0.0 if op.type == "door" else opts.window_sill_m
        y_top = opts.door_height_m if op.type == "door" else (opts.window_sill_m + opts.window_height_m)

        # Reject overlapping openings on the same wall
        overlap_found = False
        for existing in openings_by_wall[host.id]:
            if not (s_end <= existing.s_start_m + 0.02 or s_start >= existing.s_end_m - 0.02):
                errors.append(
                    f"{op.type.title()} '{op.id}' overlaps opening '{existing.id}' on wall '{host.id}'."
                )
                overlap_found = True
                break
        if overlap_found:
            continue

        openings_by_wall[host.id].append(
            _NormalizedOpening(
                id=op.id,
                kind=op.type,
                wall_id=host.id,
                s_start_m=s_start,
                s_end_m=s_end,
                y_bottom_m=y_bottom,
                y_top_m=y_top,
            )
        )

    if errors:
        raise GeometryValidationError(errors)

    return deduped_walls, norm_rooms, openings_by_wall, warnings, components, removed_dups


def _assemble_house_scene(
    req: ModelGenerateRequest,
    customization: ModelCustomizationConfig | None = None,
) -> tuple[
    trimesh.Scene,
    list[RoomMetadata3D],
    list[WallSegment3D],
    ModelCounts3D,
    ModelValidationReport,
    str,
]:
    """Build a complete Y-up Trimesh scene with optional PBR customization and furniture."""
    walls, rooms, openings_by_wall, warnings, components, removed_dups = _validate_and_normalize(req)
    opts = req.options
    unit = req.calibration.unit
    meters_per_unit = UNIT_TO_METERS[unit]

    if customization is not None:
        _validate_furniture_items(customization.furniture, rooms, walls)

    scene = trimesh.Scene()

    if customization is not None:
        mat_floor = _make_surface_material(
            f"floor_{customization.floor.material}_{customization.floor.color.lstrip('#').lower()}",
            customization.floor.material,
            customization.floor.color,
        )
        mat_ext_wall = _make_surface_material(
            f"wall_ext_{customization.walls.material}_{customization.walls.color.lstrip('#').lower()}",
            customization.walls.material,
            customization.walls.color,
        )
        mat_int_wall = _make_surface_material(
            f"wall_int_{customization.walls.material}_{customization.walls.color.lstrip('#').lower()}",
            customization.walls.material,
            customization.walls.color,
        )
        mat_ceiling = _make_surface_material(
            f"ceiling_{customization.ceiling.material}_{customization.ceiling.color.lstrip('#').lower()}",
            customization.ceiling.material,
            customization.ceiling.color,
        )
        mat_roof = _make_surface_material(
            f"roof_{customization.roof.material}_{customization.roof.color.lstrip('#').lower()}",
            customization.roof.material,
            customization.roof.color,
        )
    else:
        mat_floor = _make_material("floor_slab", [214, 207, 199, 255], roughness=0.85)
        mat_ext_wall = _make_material("exterior_wall", [241, 245, 249, 255], roughness=0.75)
        mat_int_wall = _make_material("interior_wall", [226, 232, 240, 255], roughness=0.8)
        mat_ceiling = _make_material("ceiling_slab", [248, 250, 252, 255], roughness=0.85)
        mat_roof = _make_material("roof_slate", [51, 65, 85, 255], roughness=0.65)

    mat_glass = PBRMaterial(
        name="window_glass",
        baseColorFactor=[125, 211, 252, 110],
        metallicFactor=0.1,
        roughnessFactor=0.15,
        alphaMode="BLEND",
    )

    # 1. Floor slabs per room
    room_metadata: list[RoomMetadata3D] = []
    for room in rooms:
        room_mat = mat_floor
        if customization and room.id in customization.room_overrides:
            ov = customization.room_overrides[room.id]
            ov_mat = ov.floor_material or customization.floor.material
            ov_col = ov.floor_color or customization.floor.color
            room_mat = _make_surface_material(
                f"room_{room.id}_{ov_mat}_{ov_col.lstrip('#').lower()}",
                ov_mat,
                ov_col,
            )

        floor_mesh = _extrude_xz_polygon_y_up(
            room.poly_xz,
            y_bottom=-opts.floor_thickness_m,
            height=opts.floor_thickness_m,
            material=room_mat,
        )
        scene.add_geometry(floor_mesh, node_name=f"floor_{room.id}", geom_name=f"floor_{room.id}")
        label_point = room.poly_xz.representative_point()
        min_x, min_z, max_x, max_z = room.poly_xz.bounds
        room_metadata.append(
            RoomMetadata3D(
                id=room.id,
                name=room.name,
                type=room.room_type,
                width_m=round(room.width_m, 3),
                length_m=round(room.length_m, 3),
                area_sqm=round(room.area_sqm, 3),
                width_unit=round(room.width_m / meters_per_unit, 2),
                length_unit=round(room.length_m / meters_per_unit, 2),
                area_unit=round(room.area_sqm / (meters_per_unit * meters_per_unit), 2),
                unit=unit,
                center_x_m=round(float(label_point.x), 3),
                center_z_m=round(float(label_point.y), 3),
                min_x_m=round(float(min_x), 3),
                min_z_m=round(float(min_z), 3),
                max_x_m=round(float(max_x), 3),
                max_z_m=round(float(max_z), 3),
            )
        )

    # 2. Walls & Openings
    door_count = 0
    window_count = 0
    ext_count = 0
    int_count = 0
    wall_segments_m: list[WallSegment3D] = []

    for wall in walls:
        wall_segments_m.append(
            WallSegment3D(
                id=wall.id,
                x1_m=round(wall.x1_m, 3),
                z1_m=round(wall.z1_m, 3),
                x2_m=round(wall.x2_m, 3),
                z2_m=round(wall.z2_m, 3),
                thickness_m=round(wall.thickness_m, 3),
                classification=wall.classification,
            )
        )
        if wall.classification == "interior":
            int_count += 1
            wall_mat = mat_int_wall
        else:
            ext_count += 1
            wall_mat = mat_ext_wall

        wall_openings = openings_by_wall.get(wall.id, [])
        for op in wall_openings:
            if op.kind == "door":
                door_count += 1
            else:
                window_count += 1

        meshes = _extrude_wall_with_openings(
            wall=wall,
            wall_height_m=opts.wall_height_m,
            openings=wall_openings,
            material=wall_mat,
        )
        for idx, piece in enumerate(meshes):
            node_name = f"wall_{wall.classification}_{wall.id}_{idx}"
            scene.add_geometry(piece, node_name=node_name, geom_name=node_name)

        dx = wall.x2_m - wall.x1_m
        dz = wall.z2_m - wall.z1_m
        ux = dx / wall.length_m
        uz = dz / wall.length_m
        nx = -uz
        nz = ux
        wall_transform = np.array(
            [
                [ux, 0.0, nx, wall.x1_m],
                [0.0, 1.0, 0.0, 0.0],
                [uz, 0.0, nz, wall.z1_m],
                [0.0, 0.0, 0.0, 1.0],
            ],
            dtype=float,
        )
        for op in wall_openings:
            if op.kind == "window":
                pane_poly = Polygon([
                    (op.s_start_m, op.y_bottom_m),
                    (op.s_end_m, op.y_bottom_m),
                    (op.s_end_m, op.y_top_m),
                    (op.s_start_m, op.y_top_m),
                ])
                pane_depth = 0.03
                pane = _extrude_polygon_2d(pane_poly, height=pane_depth)
                pane.apply_translation([0.0, 0.0, -pane_depth / 2.0])
                pane.apply_transform(wall_transform)
                pane.visual = trimesh.visual.TextureVisuals(material=mat_glass)
                scene.add_geometry(
                    pane,
                    node_name=f"window_glass_{op.id}",
                    geom_name=f"window_glass_{op.id}",
                )

    # 3. Ceiling & Roof over overall building footprint
    footprint_polys: list[Polygon] = [r.poly_xz for r in rooms]
    if not footprint_polys and walls:
        wall_lines = [
            LineString([(w.x1_m, w.z1_m), (w.x2_m, w.z2_m)]).buffer(w.thickness_m / 2.0)
            for w in walls
        ]
        footprint_polys = wall_lines

    has_ceiling = False
    has_roof = False
    effective_roof_style = (
        customization.roof.style
        if customization is not None
        else (opts.roof_style if opts.include_roof else "none")
    )

    if footprint_polys:
        footprint_union = unary_union(footprint_polys)
        footprint_geoms = (
            list(footprint_union.geoms)
            if footprint_union.geom_type == "MultiPolygon"
            else [footprint_union]
        )

        roof_base_y = opts.wall_height_m
        if opts.include_ceiling:
            ceiling_thickness = 0.15
            for idx, poly in enumerate(footprint_geoms):
                if poly.area <= 1e-4:
                    continue
                ceil_mesh = _extrude_xz_polygon_y_up(
                    poly,
                    y_bottom=opts.wall_height_m,
                    height=ceiling_thickness,
                    material=mat_ceiling,
                )
                scene.add_geometry(
                    ceil_mesh,
                    node_name=f"ceiling_{idx}",
                    geom_name=f"ceiling_{idx}",
                )
            has_ceiling = True
            roof_base_y += ceiling_thickness

        if effective_roof_style != "none":
            if effective_roof_style == "flat":
                overhang = footprint_union.buffer(0.30, join_style=2)
                roof_geoms = (
                    list(overhang.geoms)
                    if overhang.geom_type == "MultiPolygon"
                    else [overhang]
                )
                for idx, poly in enumerate(roof_geoms):
                    roof_mesh = _extrude_xz_polygon_y_up(
                        poly,
                        y_bottom=roof_base_y,
                        height=0.25,
                        material=mat_roof,
                    )
                    scene.add_geometry(
                        roof_mesh,
                        node_name=f"roof_flat_{idx}",
                        geom_name=f"roof_flat_{idx}",
                    )
            elif effective_roof_style == "hip":
                roof_mesh = _build_hip_roof(
                    bounds=footprint_union.bounds,
                    y_base=roof_base_y,
                    roof_height_m=opts.roof_height_m,
                    overhang_m=0.35,
                    material=mat_roof,
                )
                scene.add_geometry(roof_mesh, node_name="roof_hip", geom_name="roof_hip")
            else:
                roof_mesh = _build_gable_roof(
                    bounds=footprint_union.bounds,
                    y_base=roof_base_y,
                    roof_height_m=opts.roof_height_m,
                    overhang_m=0.35,
                    material=mat_roof,
                )
                scene.add_geometry(roof_mesh, node_name="roof_gable", geom_name="roof_gable")
            has_roof = True

    # 4. Placed furniture meshes
    if customization and customization.furniture:
        for item in customization.furniture:
            furn_mesh = _build_furniture_mesh(item)
            scene.add_geometry(
                furn_mesh,
                node_name=f"furniture_{item.id}",
                geom_name=f"furniture_{item.id}",
            )

    if len(scene.geometry) == 0:
        raise GeometryValidationError(["No 3D geometry could be produced from the supplied floor plan."])

    counts = ModelCounts3D(
        floors=len(rooms),
        walls=len(walls),
        exterior_walls=ext_count,
        interior_walls=int_count,
        doors=door_count,
        windows=window_count,
        has_ceiling=has_ceiling,
        has_roof=has_roof,
    )
    validation = ModelValidationReport(
        valid=True,
        disconnected_components=components,
        deduplicated_walls=removed_dups,
        warnings=warnings,
    )
    return scene, room_metadata, wall_segments_m, counts, validation, unit


def generate_house_model(
    req: ModelGenerateRequest,
    models_dir: Path,
    model_id: str | None = None,
) -> ModelMetadataResponse:
    """Validate 2D geometry, generate 3D meshes, export GLB, and persist metadata."""
    scene, room_metadata, wall_segments_m, counts, validation, unit = _assemble_house_scene(req)

    # Export GLB & save metadata + source request for future re-export
    assigned_id = model_id or f"model-{uuid.uuid4().hex[:12]}"
    model_folder = models_dir / assigned_id
    model_folder.mkdir(parents=True, exist_ok=True)
    glb_path = model_folder / "house.glb"
    meta_path = model_folder / "metadata.json"
    req_path = model_folder / "request.json"

    glb_bytes = scene.export(file_type="glb")
    glb_path.write_bytes(glb_bytes)
    req_path.write_text(req.model_dump_json(indent=2), encoding="utf-8")

    extents = scene.extents
    dimensions = ModelDimensions3D(
        width_m=round(float(extents[0]), 3),
        height_m=round(float(extents[1]), 3),
        depth_m=round(float(extents[2]), 3),
    )

    metadata = ModelMetadataResponse(
        model_id=assigned_id,
        project_name=req.project_name.strip() or "HOMEVISION Project",
        status="completed",
        created_at=datetime.now(timezone.utc).isoformat(),
        glb_path=str(glb_path),
        download_url=f"/api/models/{assigned_id}/download",
        file_size_bytes=len(glb_bytes),
        unit_system=unit,
        dimensions_m=dimensions,
        counts=counts,
        rooms=room_metadata,
        wall_segments_m=wall_segments_m,
        validation=validation,
    )
    meta_path.write_text(metadata.model_dump_json(indent=2), encoding="utf-8")
    return metadata


def save_model_customization(
    models_dir: Path,
    model_id: str,
    customization: ModelCustomizationConfig,
) -> ModelMetadataResponse | None:
    """Persist customization JSON alongside a generated model and update metadata."""
    safe_id = Path(model_id).name
    model_folder = models_dir / safe_id
    meta_path = model_folder / "metadata.json"
    req_path = model_folder / "request.json"
    if not meta_path.exists():
        return None

    # Validate furniture bounds & collisions against source request geometry if available.
    if req_path.exists() and customization.furniture:
        req = ModelGenerateRequest.model_validate(json.loads(req_path.read_text(encoding="utf-8")))
        walls, rooms, *_ = _validate_and_normalize(req)
        _validate_furniture_items(customization.furniture, rooms, walls)

    saved_custom = customization.model_copy(
        update={"updated_at": datetime.now(timezone.utc).isoformat()}
    )
    custom_path = model_folder / "customization.json"
    custom_path.write_text(saved_custom.model_dump_json(indent=2), encoding="utf-8")

    meta = ModelMetadataResponse.model_validate(json.loads(meta_path.read_text(encoding="utf-8")))
    updated_meta = meta.model_copy(update={"customization": saved_custom})
    meta_path.write_text(updated_meta.model_dump_json(indent=2), encoding="utf-8")
    return updated_meta


def load_model_customization(
    models_dir: Path,
    model_id: str,
) -> ModelCustomizationConfig | None:
    """Load saved customization JSON for a model, or default config if model exists without one."""
    safe_id = Path(model_id).name
    model_folder = models_dir / safe_id
    if not (model_folder / "metadata.json").exists():
        return None
    custom_path = model_folder / "customization.json"
    if not custom_path.exists():
        return ModelCustomizationConfig()
    return ModelCustomizationConfig.model_validate(
        json.loads(custom_path.read_text(encoding="utf-8"))
    )


def export_customized_model(
    models_dir: Path,
    model_id: str,
    customization_override: ModelCustomizationConfig | None = None,
) -> ExportCustomizedModelResponse | None:
    """Rebuild and export a customized GLB model with preserved materials, roof style, and furniture."""
    safe_id = Path(model_id).name
    model_folder = models_dir / safe_id
    req_path = model_folder / "request.json"
    meta_path = model_folder / "metadata.json"
    if not meta_path.exists() or not req_path.exists():
        return None

    if customization_override is not None:
        updated_meta = save_model_customization(models_dir, safe_id, customization_override)
        customization = updated_meta.customization if updated_meta else customization_override
    else:
        customization = load_model_customization(models_dir, safe_id) or ModelCustomizationConfig()

    req = ModelGenerateRequest.model_validate(json.loads(req_path.read_text(encoding="utf-8")))
    scene, *_ = _assemble_house_scene(req, customization=customization)

    custom_glb_path = model_folder / "customized.glb"
    glb_bytes = scene.export(file_type="glb")
    custom_glb_path.write_bytes(glb_bytes)

    material_names = sorted(
        {
            geom.visual.material.name
            for geom in scene.geometry.values()
            if getattr(getattr(geom, "visual", None), "material", None) is not None
            and geom.visual.material.name
        }
    )

    return ExportCustomizedModelResponse(
        model_id=safe_id,
        download_url=f"/api/models/{safe_id}/download?variant=customized",
        glb_path=str(custom_glb_path),
        file_size_bytes=len(glb_bytes),
        material_names=material_names,
        furniture_count=len(customization.furniture),
        customization=customization,
    )


def load_model_metadata(models_dir: Path, model_id: str) -> ModelMetadataResponse | None:
    """Load persisted model metadata by ID."""
    safe_id = Path(model_id).name
    meta_path = models_dir / safe_id / "metadata.json"
    if not meta_path.exists():
        return None
    raw = json.loads(meta_path.read_text(encoding="utf-8"))
    return ModelMetadataResponse.model_validate(raw)


def list_models_metadata(models_dir: Path) -> list[ModelMetadataResponse]:
    """List all persisted 3D models sorted newest-first."""
    if not models_dir.exists():
        return []
    items: list[ModelMetadataResponse] = []
    for child in models_dir.iterdir():
        if not child.is_dir():
            continue
        meta_path = child / "metadata.json"
        glb_path = child / "house.glb"
        if not meta_path.exists() or not glb_path.exists():
            continue
        try:
            raw = json.loads(meta_path.read_text(encoding="utf-8"))
            items.append(ModelMetadataResponse.model_validate(raw))
        except (OSError, ValueError):
            continue
    items.sort(key=lambda m: m.created_at, reverse=True)
    return items


def resolve_model_glb_path(
    models_dir: Path,
    model_id: str,
    variant: str = "default",
) -> Path | None:
    """Resolve exported GLB file path for a generated model."""
    safe_id = Path(model_id).name
    filename = "customized.glb" if variant == "customized" else "house.glb"
    glb_path = models_dir / safe_id / filename
    return glb_path if glb_path.exists() else None
