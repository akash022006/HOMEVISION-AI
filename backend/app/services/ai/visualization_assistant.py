"""AI Visualization Assistant service for exterior styling, lighting, and prompts."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel

from app.schemas import (
    AIProviderMeta,
    ModelCustomizationConfig,
    ModelMetadataResponse,
    RoofCustomizationConfig,
    SurfaceMaterialConfig,
    VisualizationRequest,
    VisualizationResponse,
)
from app.services.ai.architectural_assistant import build_model_context_snapshot
from app.services.ai.interior_designer import sanitize_hex_color
from app.services.ai.provider import AIProvider


class _VisualizationAIDraft(BaseModel):
    exterior_style: str
    roof_recommendation: str
    lighting_recommendation: str
    exterior_finishes: str
    visualization_prompt: str
    proposed_roof_style: Literal["gable", "flat", "hip", "none"] = "gable"
    proposed_roof_material: Literal["slate", "terracotta", "shingles", "metal", "concrete"] = "slate"
    proposed_roof_color: str = "#334155"
    proposed_wall_material: Literal["wood", "marble", "concrete", "ceramic", "paint"] = "paint"
    proposed_wall_color: str = "#e2e8f0"
    proposed_lighting_preset: Literal["daylight", "evening", "night"] = "evening"


def generate_visualization_with_ai(
    *,
    metadata: ModelMetadataResponse,
    current_customization: ModelCustomizationConfig,
    request: VisualizationRequest,
    provider: AIProvider,
    concept_image_enabled: bool,
) -> VisualizationResponse:
    """Recommend exterior finishes, roof styles, lighting, and photorealistic render prompts."""
    context_json = build_model_context_snapshot(metadata, customization=current_customization)

    system_instruction = (
        "You are an architectural visualization specialist in HOMEVISION AI. "
        "Recommend cohesive exterior finishes, roof geometry/materials, lighting mood, and a detailed "
        "architectural rendering prompt tailored to the house footprint dimensions. "
        "Use valid 6-digit hex colors like '#334155'."
    )
    mood_clause = f"Preferred mood: {request.preferred_mood}." if request.preferred_mood else "Suggest a compelling architectural mood."
    prompt = f"{mood_clause}\n\nVerified 3D House Model Context:\n{context_json}"

    draft, model_used = provider.generate_structured(
        system_instruction=system_instruction,
        prompt=prompt,
        response_schema=_VisualizationAIDraft,
        temperature=0.35,
    )

    patch = current_customization.model_copy(
        update={
            "walls": SurfaceMaterialConfig(
                material=draft.proposed_wall_material,
                color=sanitize_hex_color(draft.proposed_wall_color, current_customization.walls.color),
            ),
            "roof": RoofCustomizationConfig(
                style=draft.proposed_roof_style,
                material=draft.proposed_roof_material,
                color=sanitize_hex_color(draft.proposed_roof_color, current_customization.roof.color),
            ),
            "lighting_preset": draft.proposed_lighting_preset,
        }
    )

    concept_image_data_url: str | None = None
    if request.generate_concept_image and concept_image_enabled:
        concept_image_data_url = provider.generate_concept_image(draft.visualization_prompt)
        if concept_image_data_url:
            image_note = (
                "Concept render generated as an artistic visualization only; it does not represent "
                "dimensionally exact CAD/3D geometry."
            )
        else:
            image_note = (
                "Concept image generation did not return an image for the current model/quota; "
                "use the visualization prompt above or apply the 3D exterior finish preview."
            )
    elif request.generate_concept_image and not concept_image_enabled:
        image_note = (
            "Concept image generation is disabled in backend configuration "
            "(ENABLE_CONCEPT_IMAGE_GEN=false). 3D finish & lighting preview is ready."
        )
    else:
        image_note = (
            "Text visualization guidance and 3D exterior finish preview generated. "
            "Concept renders, when enabled, are artistic references and not exact geometry."
        )

    return VisualizationResponse(
        model_id=metadata.model_id,
        exterior_style=draft.exterior_style,
        roof_recommendation=draft.roof_recommendation,
        lighting_recommendation=draft.lighting_recommendation,
        exterior_finishes=draft.exterior_finishes,
        visualization_prompt=draft.visualization_prompt,
        proposed_customization_patch=patch,
        concept_image_data_url=concept_image_data_url,
        image_generation_note=image_note,
        provider_info=AIProviderMeta(
            provider=provider.provider_name,
            model=model_used,
            disclaimer=(
                "Visualization recommendations and optional concept prompts are illustrative only. "
                "Your saved 3D model is not modified unless you approve and apply the preview."
            ),
        ),
    )
