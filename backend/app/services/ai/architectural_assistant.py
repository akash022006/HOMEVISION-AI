"""AI Architectural Assistant service combining verified geometry with AI layout critique."""

from __future__ import annotations

import json
import uuid
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas import (
    AIProviderMeta,
    ArchitecturalAnalysisRequest,
    ArchitecturalInsightsResponse,
    BeforeAfterSuggestion,
    CirculationNote,
    LayoutFinding,
    ModelCustomizationConfig,
    ModelMetadataResponse,
    VerifiedGeometryMetrics,
    VerifiedRoomMetric,
)
from app.services.ai.provider import AIProvider


class _DraftFinding(BaseModel):
    category: str
    severity: Literal["info", "advisory", "warning"] = "advisory"
    room_id: str | None = None
    verified_measurement: str
    suggestion: str
    explanation: str


class _DraftCirculation(BaseModel):
    issue: str
    recommendation: str
    verified_context: str


class _DraftBeforeAfter(BaseModel):
    target: str
    before_state: str
    after_suggestion: str
    rationale: str


class _ArchAIDraft(BaseModel):
    summary: str
    efficiency_findings: list[_DraftFinding] = Field(default_factory=list)
    circulation_and_accessibility: list[_DraftCirculation] = Field(default_factory=list)
    before_after_suggestions: list[_DraftBeforeAfter] = Field(default_factory=list)


def compute_verified_metrics(metadata: ModelMetadataResponse) -> VerifiedGeometryMetrics:
    """Compute strictly deterministic room & structural counts from verified 3D metadata."""
    room_metrics: list[VerifiedRoomMetric] = []
    total_area = 0.0
    for room in metadata.rooms:
        w = max(0.01, float(room.width_m))
        length = max(0.01, float(room.length_m))
        area = round(float(room.area_sqm), 2)
        total_area += area
        longer = max(w, length)
        shorter = min(w, length)
        aspect = round(longer / shorter, 2) if shorter > 0 else 1.0
        room_metrics.append(
            VerifiedRoomMetric(
                id=room.id,
                name=room.name,
                type=room.type,
                width_m=round(w, 2),
                length_m=round(length, 2),
                area_sqm=area,
                aspect_ratio=aspect,
            )
        )

    return VerifiedGeometryMetrics(
        total_floor_area_sqm=round(total_area, 2),
        room_count=len(metadata.rooms),
        wall_count=metadata.counts.walls,
        exterior_wall_count=metadata.counts.exterior_walls,
        interior_wall_count=metadata.counts.interior_walls,
        door_count=metadata.counts.doors,
        window_count=metadata.counts.windows,
        rooms=room_metrics,
    )


def build_model_context_snapshot(
    metadata: ModelMetadataResponse,
    customization: ModelCustomizationConfig | None = None,
    selected_room_id: str | None = None,
) -> str:
    """Serialize verified geometry and customization context cleanly for AI prompts."""
    verified = compute_verified_metrics(metadata)
    room_bounds = [
        {
            "id": r.id,
            "name": r.name,
            "type": r.type,
            "width_m": round(r.width_m, 2),
            "length_m": round(r.length_m, 2),
            "area_sqm": round(r.area_sqm, 2),
            "center_x_m": round(r.center_x_m, 2) if r.center_x_m is not None else None,
            "center_z_m": round(r.center_z_m, 2) if r.center_z_m is not None else None,
            "min_x_m": round(r.min_x_m, 2) if r.min_x_m is not None else None,
            "max_x_m": round(r.max_x_m, 2) if r.max_x_m is not None else None,
            "min_z_m": round(r.min_z_m, 2) if r.min_z_m is not None else None,
            "max_z_m": round(r.max_z_m, 2) if r.max_z_m is not None else None,
        }
        for r in metadata.rooms
    ]
    payload = {
        "model_id": metadata.model_id,
        "project_name": metadata.project_name,
        "unit_system": metadata.unit_system,
        "dimensions_m": metadata.dimensions_m.model_dump(),
        "verified_metrics": verified.model_dump(),
        "rooms_with_bounds_m": room_bounds,
        "validation_warnings": metadata.validation.warnings,
        "selected_room_id": selected_room_id,
        "current_customization": customization.model_dump() if customization else None,
    }
    return json.dumps(payload, indent=2)


def analyze_architecture_with_ai(
    *,
    metadata: ModelMetadataResponse,
    customization: ModelCustomizationConfig | None,
    request: ArchitecturalAnalysisRequest,
    provider: AIProvider,
) -> ArchitecturalInsightsResponse:
    """Analyze verified floor-plan/3D geometry and produce grounded architectural insights."""
    verified = compute_verified_metrics(metadata)
    context_json = build_model_context_snapshot(
        metadata,
        customization=customization,
        selected_room_id=request.selected_room_id,
    )

    system_instruction = (
        "You are a licensed architectural reviewer inside HOMEVISION AI. "
        "Critique the provided verified single-story residential floor-plan geometry. "
        "STRICT RULES: "
        "1. Never invent measurements that contradict the JSON data; cite exact numbers in verified_measurement and verified_context. "
        "2. Clearly separate verified geometry facts from AI design suggestions. "
        "3. Evaluate room proportions (aspect ratios), inefficient space, daylight/window count, door circulation, and accessibility clearance. "
        "4. Provide concrete before_after_suggestions referencing real room names or IDs from the JSON."
    )
    focus_clause = f"User focus: {request.focus}" if request.focus else "Provide a balanced spatial & circulation review."
    prompt = (
        f"{focus_clause}\n\n"
        f"Verified 3D Floor Plan Context (metric units in _m / _sqm):\n{context_json}"
    )

    draft, model_used = provider.generate_structured(
        system_instruction=system_instruction,
        prompt=prompt,
        response_schema=_ArchAIDraft,
        temperature=0.2,
    )

    valid_room_ids = {r.id for r in metadata.rooms}
    findings = [
        LayoutFinding(
            id=f"finding-{idx + 1}-{uuid.uuid4().hex[:6]}",
            category=item.category,
            severity=item.severity,
            room_id=item.room_id if item.room_id in valid_room_ids else None,
            verified_measurement=item.verified_measurement,
            suggestion=item.suggestion,
            explanation=item.explanation,
        )
        for idx, item in enumerate(draft.efficiency_findings[:8])
    ]
    circulation = [
        CirculationNote(
            id=f"circ-{idx + 1}-{uuid.uuid4().hex[:6]}",
            issue=item.issue,
            recommendation=item.recommendation,
            verified_context=item.verified_context,
        )
        for idx, item in enumerate(draft.circulation_and_accessibility[:6])
    ]
    before_after = [
        BeforeAfterSuggestion(
            id=f"ba-{idx + 1}-{uuid.uuid4().hex[:6]}",
            target=item.target,
            before_state=item.before_state,
            after_suggestion=item.after_suggestion,
            rationale=item.rationale,
        )
        for idx, item in enumerate(draft.before_after_suggestions[:6])
    ]

    return ArchitecturalInsightsResponse(
        model_id=metadata.model_id,
        project_name=metadata.project_name,
        verified_metrics=verified,
        efficiency_findings=findings,
        circulation_and_accessibility=circulation,
        before_after_suggestions=before_after,
        summary=draft.summary,
        provider_info=AIProviderMeta(
            provider=provider.provider_name,
            model=model_used,
            disclaimer=(
                "AI architectural suggestions are advisory design ideas derived from verified model "
                "dimensions. They do not replace stamped structural, MEP, or building-code review."
            ),
        ),
    )
