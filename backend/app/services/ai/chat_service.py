"""Context-aware AI Chat service with room references and non-destructive 3D proposals."""

from __future__ import annotations

from datetime import datetime, timezone
import json
import uuid
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas import (
    AIChatRequest,
    AIChatResponse,
    AIProviderMeta,
    ChatMessageRecord,
    ModelCustomizationConfig,
    ModelMetadataResponse,
    RoofCustomizationConfig,
    RoomCustomizationOverride,
    SurfaceMaterialConfig,
)
from app.services.ai.architectural_assistant import build_model_context_snapshot
from app.services.ai.interior_designer import sanitize_hex_color
from app.services.ai.provider import AIProvider


class _DraftChatPatch(BaseModel):
    has_changes: bool = False
    wall_material: Literal["wood", "marble", "concrete", "ceramic", "paint"] | None = None
    wall_color: str | None = None
    floor_material: Literal["wood", "marble", "concrete", "ceramic", "paint"] | None = None
    floor_color: str | None = None
    ceiling_material: Literal["wood", "marble", "concrete", "ceramic", "paint"] | None = None
    ceiling_color: str | None = None
    roof_style: Literal["gable", "flat", "hip", "none"] | None = None
    roof_material: Literal["slate", "terracotta", "shingles", "metal", "concrete"] | None = None
    roof_color: str | None = None
    lighting_preset: Literal["daylight", "evening", "night"] | None = None
    room_override_id: str | None = None
    room_floor_material: Literal["wood", "marble", "concrete", "ceramic", "paint"] | None = None
    room_floor_color: str | None = None
    room_accent_color: str | None = None


class _ChatAIDraft(BaseModel):
    reply: str
    referenced_rooms: list[str] = Field(default_factory=list)
    proposed_patch: _DraftChatPatch = Field(default_factory=_DraftChatPatch)


def _apply_chat_patch(
    current: ModelCustomizationConfig,
    patch: _DraftChatPatch,
    valid_room_ids: set[str],
) -> ModelCustomizationConfig | None:
    if not patch.has_changes:
        return None

    walls = current.walls.model_copy()
    if patch.wall_material:
        walls.material = patch.wall_material
    if patch.wall_color:
        walls.color = sanitize_hex_color(patch.wall_color, walls.color)

    floor = current.floor.model_copy()
    if patch.floor_material:
        floor.material = patch.floor_material
    if patch.floor_color:
        floor.color = sanitize_hex_color(patch.floor_color, floor.color)

    ceiling = current.ceiling.model_copy()
    if patch.ceiling_material:
        ceiling.material = patch.ceiling_material
    if patch.ceiling_color:
        ceiling.color = sanitize_hex_color(patch.ceiling_color, ceiling.color)

    roof = current.roof.model_copy()
    if patch.roof_style:
        roof.style = patch.roof_style
    if patch.roof_material:
        roof.material = patch.roof_material
    if patch.roof_color:
        roof.color = sanitize_hex_color(patch.roof_color, roof.color)

    room_overrides = dict(current.room_overrides)
    if patch.room_override_id and patch.room_override_id in valid_room_ids:
        existing_override = room_overrides.get(patch.room_override_id) or RoomCustomizationOverride()
        room_overrides[patch.room_override_id] = RoomCustomizationOverride(
            floor_material=patch.room_floor_material or existing_override.floor_material,
            floor_color=sanitize_hex_color(
                patch.room_floor_color,
                existing_override.floor_color or current.floor.color,
            )
            if patch.room_floor_color
            else existing_override.floor_color,
            accent_color=sanitize_hex_color(
                patch.room_accent_color,
                existing_override.accent_color or "#3b82f6",
            )
            if patch.room_accent_color
            else existing_override.accent_color,
        )

    return ModelCustomizationConfig(
        walls=SurfaceMaterialConfig(material=walls.material, color=walls.color),
        floor=SurfaceMaterialConfig(material=floor.material, color=floor.color),
        ceiling=SurfaceMaterialConfig(material=ceiling.material, color=ceiling.color),
        roof=RoofCustomizationConfig(style=roof.style, material=roof.material, color=roof.color),
        room_overrides=room_overrides,
        lighting_preset=patch.lighting_preset or current.lighting_preset,
        furniture=list(current.furniture),
    )


def run_chat_turn_with_ai(
    *,
    metadata: ModelMetadataResponse,
    current_customization: ModelCustomizationConfig,
    prior_history: list[ChatMessageRecord],
    request: AIChatRequest,
    provider: AIProvider,
) -> tuple[ChatMessageRecord, ChatMessageRecord, AIProviderMeta]:
    """Run one context-aware AI chat turn and return (user_record, assistant_record, meta)."""
    context_json = build_model_context_snapshot(
        metadata,
        customization=current_customization,
        selected_room_id=request.selected_room_id,
    )
    recent_turns = [
        {"role": msg.role, "content": msg.content, "selected_room_id": msg.selected_room_id}
        for msg in prior_history[-10:]
    ]

    system_instruction = (
        "You are HOMEVISION AI's architectural & interior copilot inside the 3D Workspace. "
        "Answer questions accurately using ONLY the verified floor-plan dimensions and customization JSON. "
        "Never fabricate dimensions. If the user asks to change materials, colors, roof, lighting, or a specific room look, "
        "set proposed_patch.has_changes = true and fill only the relevant fields with valid 6-digit hex colors so the UI can "
        "offer a safe Preview / Approve / Reject banner without overwriting the user's model automatically. "
        "Otherwise keep proposed_patch.has_changes = false."
    )
    prompt = (
        f"Project Context:\n{context_json}\n\n"
        f"Recent Conversation History:\n{json.dumps(recent_turns, indent=2)}\n\n"
        f"Current User Message (selected_room_id={request.selected_room_id}):\n{request.message}"
    )

    draft, model_used = provider.generate_structured(
        system_instruction=system_instruction,
        prompt=prompt,
        response_schema=_ChatAIDraft,
        temperature=0.25,
    )

    valid_room_ids = {r.id for r in metadata.rooms}
    valid_room_names = {r.name: r.name for r in metadata.rooms}
    referenced = [
        r for r in draft.referenced_rooms if r in valid_room_ids or r in valid_room_names
    ]
    if request.selected_room_id and request.selected_room_id in valid_room_ids and request.selected_room_id not in referenced:
        referenced.insert(0, request.selected_room_id)

    proposed_cfg = _apply_chat_patch(current_customization, draft.proposed_patch, valid_room_ids)

    now = datetime.now(timezone.utc).isoformat()
    user_record = ChatMessageRecord(
        id=f"msg-u-{uuid.uuid4().hex[:8]}",
        role="user",
        content=request.message.strip(),
        selected_room_id=request.selected_room_id,
        proposed_changes=None,
        referenced_rooms=[],
        created_at=now,
    )
    assistant_record = ChatMessageRecord(
        id=f"msg-a-{uuid.uuid4().hex[:8]}",
        role="assistant",
        content=draft.reply.strip(),
        selected_room_id=request.selected_room_id,
        proposed_changes=proposed_cfg,
        referenced_rooms=referenced,
        created_at=datetime.now(timezone.utc).isoformat(),
    )
    meta = AIProviderMeta(
        provider=provider.provider_name,
        model=model_used,
        disclaimer="AI chat advice and proposed 3D edits require explicit user approval before applying.",
    )
    return user_record, assistant_record, meta
