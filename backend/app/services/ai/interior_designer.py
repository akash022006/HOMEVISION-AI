"""AI Interior Designer service generating previewable theme & furniture proposals."""

from __future__ import annotations

import json
from pathlib import Path
import re
import uuid
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas import (
    AIProviderMeta,
    ColorSwatchItem,
    FurnitureItemConfig,
    InteriorDesignRequest,
    InteriorDesignResponse,
    ModelCustomizationConfig,
    ModelGenerateRequest,
    ModelMetadataResponse,
    RoomCustomizationOverride,
    RoomDesignRecommendation,
    SurfaceMaterialConfig,
)
from app.services.ai.architectural_assistant import build_model_context_snapshot
from app.services.ai.provider import AIProvider
from app.services.house_generator import (
    FURNITURE_SPECS,
    GeometryValidationError,
    _validate_and_normalize,
    _validate_furniture_items,
)

HEX_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
SurfaceMaterialLiteral = Literal["wood", "marble", "concrete", "ceramic", "paint"]
FurnitureLiteral = Literal["sofa", "bed", "dining_table", "chair", "wardrobe", "kitchen_counter"]


class _DraftSwatch(BaseModel):
    name: str
    hex: str
    surface: str


class _DraftRoomRec(BaseModel):
    room_id: str
    room_name: str
    recommended_floor_material: SurfaceMaterialLiteral = "wood"
    recommended_floor_color: str = "#c9a87c"
    recommended_accent_color: str = "#3b82f6"
    suggested_furniture: list[str] = Field(default_factory=list)
    layout_notes: str


class _DraftFurniturePlacement(BaseModel):
    room_id: str
    item_type: FurnitureLiteral
    x_m: float
    z_m: float
    rotation_deg: float = 0.0
    color: str | None = None


class _InteriorAIDraft(BaseModel):
    summary: str
    wall_material: SurfaceMaterialLiteral = "paint"
    wall_color: str = "#f1f5f9"
    floor_material: SurfaceMaterialLiteral = "wood"
    floor_color: str = "#d6cfc7"
    ceiling_material: SurfaceMaterialLiteral = "paint"
    ceiling_color: str = "#f8fafc"
    lighting_preset: Literal["daylight", "evening", "night"] = "daylight"
    palette: list[_DraftSwatch] = Field(default_factory=list)
    room_recommendations: list[_DraftRoomRec] = Field(default_factory=list)
    furniture_placements: list[_DraftFurniturePlacement] = Field(default_factory=list)


def sanitize_hex_color(value: str | None, fallback: str) -> str:
    if value and HEX_COLOR_RE.match(value.strip()):
        return value.strip().lower()
    return fallback


def validate_candidate_furniture(
    candidates: list[FurnitureItemConfig],
    models_dir: Path,
    model_id: str,
    metadata: ModelMetadataResponse,
) -> tuple[list[FurnitureItemConfig], list[str]]:
    """Keep only furniture items that satisfy floor boundaries and collision checks."""
    safe_id = Path(model_id).name
    req_path = models_dir / safe_id / "request.json"
    warnings: list[str] = []

    if req_path.exists():
        req = ModelGenerateRequest.model_validate(json.loads(req_path.read_text(encoding="utf-8")))
        walls, rooms, *_ = _validate_and_normalize(req)
        accepted: list[FurnitureItemConfig] = []
        for item in candidates:
            trial = [*accepted, item]
            try:
                _validate_furniture_items(trial, rooms, walls)
                accepted.append(item)
            except GeometryValidationError as exc:
                warnings.append(
                    f"Skipped proposed {item.item_type} ({item.id}): {'; '.join(exc.errors)}"
                )
        return accepted, warnings

    # Fallback when request.json is absent (e.g. legacy imported artifact): clamp/check room bbox.
    accepted = []
    for item in candidates:
        spec = FURNITURE_SPECS.get(item.item_type)
        half_w = (spec["width_m"] / 2.0) if spec else 0.4
        half_d = (spec["depth_m"] / 2.0) if spec else 0.4
        inside_any = False
        for room in metadata.rooms:
            if (
                room.min_x_m is not None
                and room.max_x_m is not None
                and room.min_z_m is not None
                and room.max_z_m is not None
            ):
                if (
                    room.min_x_m + half_w <= item.x_m <= room.max_x_m - half_w
                    and room.min_z_m + half_d <= item.z_m <= room.max_z_m - half_d
                ):
                    inside_any = True
                    break
        if inside_any:
            accepted.append(item)
        else:
            warnings.append(f"Skipped out-of-bounds {item.item_type} at ({item.x_m:.2f}, {item.z_m:.2f}).")
    return accepted, warnings


def generate_interior_design_with_ai(
    *,
    models_dir: Path,
    metadata: ModelMetadataResponse,
    current_customization: ModelCustomizationConfig,
    request: InteriorDesignRequest,
    provider: AIProvider,
) -> InteriorDesignResponse:
    """Produce a theme-specific, space-checked interior design proposal for user preview."""
    context_json = build_model_context_snapshot(
        metadata,
        customization=current_customization,
        selected_room_id=request.room_id,
    )

    available_furniture = [
        f"{key} (w={spec['width_m']}m, d={spec['depth_m']}m)"
        for key, spec in FURNITURE_SPECS.items()
    ]

    system_instruction = (
        "You are an expert residential interior designer in HOMEVISION AI. "
        "Design a cohesive interior concept matching the requested theme while respecting exact room dimensions and coordinates. "
        "RULES: "
        "1. Use ONLY 6-digit hex colors like '#e2e8f0'. "
        "2. For every room in rooms_with_bounds_m (or specifically selected_room_id if given), provide a RoomRec matching exact room_id and room_name. "
        "3. Suggest furniture_placements ONLY from supported item_types: sofa, bed, dining_table, chair, wardrobe, kitchen_counter. "
        "4. Place each item well inside the target room's min_x_m..max_x_m and min_z_m..max_z_m bounds (leave at least 0.6m from bounds so items do not hit walls), and avoid placing two items at the exact same (x_m, z_m). "
        f"Supported catalog sizes: {', '.join(available_furniture)}."
    )
    target_clause = (
        f"Theme: {request.theme}. Target focus room_id: {request.room_id}."
        if request.room_id
        else f"Theme: {request.theme}. Cover every room in the floor plan."
    )
    notes_clause = f"\nUser preferences: {request.notes}" if request.notes else ""
    prompt = f"{target_clause}{notes_clause}\n\nVerified House Context:\n{context_json}"

    draft, model_used = provider.generate_structured(
        system_instruction=system_instruction,
        prompt=prompt,
        response_schema=_InteriorAIDraft,
        temperature=0.35,
    )

    rooms_by_id = {r.id: r for r in metadata.rooms}
    room_recs: list[RoomDesignRecommendation] = []
    merged_room_overrides = dict(current_customization.room_overrides)

    for rec in draft.room_recommendations:
        matched_room = rooms_by_id.get(rec.room_id)
        rid = matched_room.id if matched_room else rec.room_id
        rname = matched_room.name if matched_room else rec.room_name
        floor_hex = sanitize_hex_color(rec.recommended_floor_color, "#c9a87c")
        accent_hex = sanitize_hex_color(rec.recommended_accent_color, "#3b82f6")

        room_recs.append(
            RoomDesignRecommendation(
                room_id=rid,
                room_name=rname,
                recommended_floor_material=rec.recommended_floor_material,
                recommended_floor_color=floor_hex,
                suggested_furniture=rec.suggested_furniture[:6],
                layout_notes=rec.layout_notes,
            )
        )
        if matched_room is not None:
            merged_room_overrides[rid] = RoomCustomizationOverride(
                floor_material=rec.recommended_floor_material,
                floor_color=floor_hex,
                accent_color=accent_hex,
            )

    candidate_furniture: list[FurnitureItemConfig] = []
    for idx, item in enumerate(draft.furniture_placements[:12]):
        room_obj = rooms_by_id.get(item.room_id)
        x_m = float(item.x_m)
        z_m = float(item.z_m)
        # Keep coordinates inside room bounding box if slightly drifted
        if room_obj and all(
            v is not None
            for v in (room_obj.min_x_m, room_obj.max_x_m, room_obj.min_z_m, room_obj.max_z_m)
        ):
            spec = FURNITURE_SPECS[item.item_type]
            margin_x = min(0.85, (room_obj.width_m * 0.25)) + spec["width_m"] * 0.25
            margin_z = min(0.85, (room_obj.length_m * 0.25)) + spec["depth_m"] * 0.25
            lo_x = (room_obj.min_x_m or 0.0) + margin_x
            hi_x = (room_obj.max_x_m or 0.0) - margin_x
            lo_z = (room_obj.min_z_m or 0.0) + margin_z
            hi_z = (room_obj.max_z_m or 0.0) - margin_z
            if lo_x <= hi_x:
                x_m = max(lo_x, min(hi_x, x_m))
            elif room_obj.center_x_m is not None:
                x_m = room_obj.center_x_m
            if lo_z <= hi_z:
                z_m = max(lo_z, min(hi_z, z_m))
            elif room_obj.center_z_m is not None:
                z_m = room_obj.center_z_m

        candidate_furniture.append(
            FurnitureItemConfig(
                id=f"ai-{item.item_type}-{idx + 1}-{uuid.uuid4().hex[:5]}",
                item_type=item.item_type,
                x_m=round(x_m, 2),
                z_m=round(z_m, 2),
                rotation_deg=round(float(item.rotation_deg) % 360.0, 1),
                room_id=room_obj.id if room_obj else None,
                color=sanitize_hex_color(
                    item.color,
                    FURNITURE_SPECS[item.item_type]["default_color"],
                ),
            )
        )

    # Preserve existing user furniture if scoped to a single room; otherwise replace with validated suite.
    base_furniture = (
        [f for f in current_customization.furniture if f.room_id != request.room_id]
        if request.room_id
        else []
    )
    validated_furniture, validation_warnings = validate_candidate_furniture(
        [*base_furniture, *candidate_furniture],
        models_dir,
        metadata.model_id,
        metadata,
    )

    proposed_customization = ModelCustomizationConfig(
        walls=SurfaceMaterialConfig(
            material=draft.wall_material,
            color=sanitize_hex_color(draft.wall_color, current_customization.walls.color),
        ),
        floor=SurfaceMaterialConfig(
            material=draft.floor_material,
            color=sanitize_hex_color(draft.floor_color, current_customization.floor.color),
        ),
        ceiling=SurfaceMaterialConfig(
            material=draft.ceiling_material,
            color=sanitize_hex_color(draft.ceiling_color, current_customization.ceiling.color),
        ),
        roof=current_customization.roof.model_copy(),
        room_overrides=merged_room_overrides,
        lighting_preset=draft.lighting_preset,
        furniture=validated_furniture,
    )

    palette = [
        ColorSwatchItem(
            name=sw.name,
            hex=sanitize_hex_color(sw.hex, "#64748b"),
            surface=sw.surface,
        )
        for sw in draft.palette[:6]
    ]

    return InteriorDesignResponse(
        model_id=metadata.model_id,
        theme=request.theme,
        summary=draft.summary,
        palette=palette,
        room_recommendations=room_recs,
        proposed_customization=proposed_customization,
        warnings=validation_warnings,
        provider_info=AIProviderMeta(
            provider=provider.provider_name,
            model=model_used,
            disclaimer=(
                "Interior design suggestions are a preview proposal only. Your saved 3D model "
                "remains unchanged until you click Approve & Apply."
            ),
        ),
    )
