"""Pytest suite for Step 9 modular AI services and FastAPI AI endpoints."""

from __future__ import annotations

from pathlib import Path
from typing import TypeVar

from fastapi.testclient import TestClient
from pydantic import BaseModel
import pytest

from app.config import get_settings
import app.main as main_mod
from app.services.ai.architectural_assistant import _ArchAIDraft
from app.services.ai.chat_service import _ChatAIDraft
from app.services.ai.interior_designer import _InteriorAIDraft
from app.services.ai.provider import (
    AIProviderConfigurationError,
    AIProviderError,
    AIProviderTimeoutError,
)
from app.services.ai.visualization_assistant import _VisualizationAIDraft
from tests.test_house_generator import _two_bedroom_house_payload

TModel = TypeVar("TModel", bound=BaseModel)


class _StubAIProvider:
    provider_name = "stub-gemini"
    model_name = "gemini-3.5-flash-lite"

    def generate_structured(
        self,
        *,
        system_instruction: str,
        prompt: str,
        response_schema: type[TModel],
        temperature: float = 0.25,
    ) -> tuple[TModel, str]:
        if response_schema.__name__ == "_ArchAIDraft":
            draft = _ArchAIDraft.model_validate(
                {
                    "summary": "Balanced 80 sqm single-story two-bedroom layout with clear central circulation.",
                    "efficiency_findings": [
                        {
                            "category": "Daylight",
                            "severity": "advisory",
                            "room_id": "r-bed1",
                            "verified_measurement": "Bedroom 1 is 5.00m x 3.00m (15.00 sqm) with 0 windows attached directly.",
                            "suggestion": "Add an operable window on the west exterior wall of Bedroom 1.",
                            "explanation": "Provides natural cross-ventilation and egress light.",
                        }
                    ],
                    "circulation_and_accessibility": [
                        {
                            "issue": "Bathroom access path traverses Bedroom 2 area",
                            "recommendation": "Align hallway door near central spine wall at 0.90m clear width.",
                            "verified_context": "Total verified doors: 3; wall count: 8.",
                        }
                    ],
                    "before_after_suggestions": [
                        {
                            "target": "Bedroom 1 (r-bed1)",
                            "before_state": "Solid west wall with single door to Living Room",
                            "after_suggestion": "Introduce a 1.2m wide west-facing casement window",
                            "rationale": "Improves daylight distribution across the 15.00 sqm footprint.",
                        }
                    ],
                }
            )
            return draft, self.model_name  # type: ignore[return-value]

        if response_schema.__name__ == "_InteriorAIDraft":
            draft = _InteriorAIDraft.model_validate(
                {
                    "summary": "Scandinavian warm oak and soft daylight off-white finishes.",
                    "wall_material": "paint",
                    "wall_color": "#f8fafc",
                    "floor_material": "wood",
                    "floor_color": "#d6b892",
                    "ceiling_material": "paint",
                    "ceiling_color": "#ffffff",
                    "lighting_preset": "daylight",
                    "palette": [
                        {"name": "Nordic Birch", "hex": "#d6b892", "surface": "floor"},
                        {"name": "Chalk Matte", "hex": "#f8fafc", "surface": "walls"},
                    ],
                    "room_recommendations": [
                        {
                            "room_id": "r-living",
                            "room_name": "Living Room",
                            "recommended_floor_material": "wood",
                            "recommended_floor_color": "#d6b892",
                            "recommended_accent_color": "#3b82f6",
                            "suggested_furniture": ["3-seat sofa", "dining table"],
                            "layout_notes": "Center sofa facing north wall while keeping 1.1m walkway.",
                        }
                    ],
                    "furniture_placements": [
                        # Valid center placement inside Living Room (0..5, 0..5)
                        {
                            "room_id": "r-living",
                            "item_type": "sofa",
                            "x_m": 2.5,
                            "z_m": 2.5,
                            "rotation_deg": 0.0,
                            "color": "#64748b",
                        },
                        # Deliberately collides with sofa to test server-side validation filtering!
                        {
                            "room_id": "r-living",
                            "item_type": "chair",
                            "x_m": 2.5,
                            "z_m": 2.5,
                            "rotation_deg": 0.0,
                            "color": "#475569",
                        },
                    ],
                }
            )
            return draft, self.model_name  # type: ignore[return-value]

        if response_schema.__name__ == "_VisualizationAIDraft":
            draft = _VisualizationAIDraft.model_validate(
                {
                    "exterior_style": "Contemporary Nordic Pavilion",
                    "roof_recommendation": "Standing-seam slate hip roof with crisp charcoal fascia.",
                    "lighting_recommendation": "Warm 3000K evening twilight illumination.",
                    "exterior_finishes": "Limed mineral plaster walls with matte slate trim.",
                    "visualization_prompt": "Architectural twilight photograph of a 10m x 8m Nordic pavilion home with slate hip roof.",
                    "proposed_roof_style": "hip",
                    "proposed_roof_material": "slate",
                    "proposed_roof_color": "#1e293b",
                    "proposed_wall_material": "concrete",
                    "proposed_wall_color": "#e2e8f0",
                    "proposed_lighting_preset": "evening",
                }
            )
            return draft, self.model_name  # type: ignore[return-value]

        draft = _ChatAIDraft.model_validate(
            {
                "reply": "Living Room measures 5.00m x 5.00m (25.00 sqm). Here is a preview switching it to marble flooring.",
                "referenced_rooms": ["r-living"],
                "proposed_patch": {
                    "has_changes": True,
                    "lighting_preset": "evening",
                    "room_override_id": "r-living",
                    "room_floor_material": "marble",
                    "room_floor_color": "#e2e8f0",
                    "room_accent_color": "#2563eb",
                },
            }
        )
        return draft, self.model_name  # type: ignore[return-value]

    def generate_concept_image(self, prompt: str) -> str | None:
        return None


def _setup_isolated_client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, provider_override) -> tuple[TestClient, str]:
    monkeypatch.setenv("MODELS_DIR", str(tmp_path / "models"))
    monkeypatch.setenv("DB_PATH", str(tmp_path / "homevision.db"))
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setenv("ENABLE_CONCEPT_IMAGE_GEN", "false")
    monkeypatch.setattr(main_mod, "settings", get_settings())
    monkeypatch.setattr(main_mod, "_db_cache", {})
    monkeypatch.setattr(main_mod, "_storage_cache", {})
    main_mod._rate_limiter.reset()
    main_mod.app.dependency_overrides[main_mod.get_ai_provider] = lambda: provider_override

    client = TestClient(main_mod.app)
    reg = client.post(
        "/api/auth/register",
        json={"email": "aiuser@homevision.ai", "password": "StrongPassword!123", "display_name": "AI User"},
    )
    assert reg.status_code == 201
    client.headers.update({"Authorization": f"Bearer {reg.json()['access_token']}"})

    gen_res = client.post("/api/models/generate", json=_two_bedroom_house_payload())
    assert gen_res.status_code == 200
    return client, gen_res.json()["model_id"]


def test_ai_architectural_analysis_and_non_destructive_guarantees(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    client, model_id = _setup_isolated_client(tmp_path, monkeypatch, _StubAIProvider())
    try:
        res = client.post(
            f"/api/models/{model_id}/ai/analyze",
            json={"focus": "Daylight and bedrooms", "selected_room_id": "r-bed1"},
        )
        assert res.status_code == 200
        body = res.json()
        assert body["model_id"] == model_id
        assert body["verified_metrics"]["total_floor_area_sqm"] == pytest.approx(80.0, abs=0.05)
        assert body["verified_metrics"]["room_count"] == 5
        assert body["verified_metrics"]["wall_count"] == 8
        assert body["verified_metrics"]["door_count"] == 3
        assert body["verified_metrics"]["window_count"] == 2
        assert len(body["efficiency_findings"]) >= 1
        assert len(body["before_after_suggestions"]) >= 1
        assert "advisory" in body["provider_info"]["disclaimer"].lower()
    finally:
        main_mod.app.dependency_overrides.clear()


def test_ai_interior_design_validates_furniture_and_never_overwrites_model(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    client, model_id = _setup_isolated_client(tmp_path, monkeypatch, _StubAIProvider())
    try:
        before_custom = client.get(f"/api/models/{model_id}/customization").json()

        res = client.post(
            f"/api/models/{model_id}/ai/interior",
            json={"theme": "Scandinavian", "room_id": "r-living"},
        )
        assert res.status_code == 200
        body = res.json()
        assert body["theme"] == "Scandinavian"
        assert body["proposed_customization"]["walls"]["color"] == "#f8fafc"
        # Valid sofa kept, overlapping chair filtered out with transparent warning
        furniture = body["proposed_customization"]["furniture"]
        assert len(furniture) == 1
        assert furniture[0]["item_type"] == "sofa"
        assert any("Skipped proposed chair" in w for w in body["warnings"])

        # Crucial invariant: AI never silently overwrites saved customization!
        after_custom = client.get(f"/api/models/{model_id}/customization").json()
        assert after_custom == before_custom

        # Unknown room ID rejected cleanly (422)
        bad_room = client.post(
            f"/api/models/{model_id}/ai/interior",
            json={"theme": "Modern", "room_id": "non-existent-room"},
        )
        assert bad_room.status_code == 422

        # Unsupported theme rejected by Pydantic Literal validation (422)
        bad_theme = client.post(
            f"/api/models/{model_id}/ai/interior",
            json={"theme": "Baroque"},
        )
        assert bad_theme.status_code == 422
    finally:
        main_mod.app.dependency_overrides.clear()


def test_ai_visualization_and_chat_persistence(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    client, model_id = _setup_isolated_client(tmp_path, monkeypatch, _StubAIProvider())
    try:
        vis_res = client.post(
            f"/api/models/{model_id}/ai/visualize",
            json={"preferred_mood": "Evening twilight", "generate_concept_image": True},
        )
        assert vis_res.status_code == 200
        vis = vis_res.json()
        assert vis["exterior_style"] == "Contemporary Nordic Pavilion"
        assert vis["proposed_customization_patch"]["roof"]["style"] == "hip"
        assert vis["concept_image_data_url"] is None
        assert "disabled" in vis["image_generation_note"].lower()

        # Chat history initially empty
        assert client.get(f"/api/models/{model_id}/ai/chat").json() == []

        # Send chat message referencing r-living
        chat_res = client.post(
            f"/api/models/{model_id}/ai/chat",
            json={"message": "Suggest marble flooring for Living Room", "selected_room_id": "r-living"},
        )
        assert chat_res.status_code == 200
        chat_body = chat_res.json()
        assert len(chat_body["history"]) == 2
        assert chat_body["assistant_message"]["referenced_rooms"] == ["r-living"]
        assert (
            chat_body["assistant_message"]["proposed_changes"]["room_overrides"]["r-living"]["floor_material"]
            == "marble"
        )

        # Validation: empty chat message returns 422
        assert (
            client.post(f"/api/models/{model_id}/ai/chat", json={"message": ""}).status_code == 422
        )

        # Clear history
        del_res = client.delete(f"/api/models/{model_id}/ai/chat")
        assert del_res.status_code == 200
        assert del_res.json()["deleted"] == 2
        assert client.get(f"/api/models/{model_id}/ai/chat").json() == []
    finally:
        main_mod.app.dependency_overrides.clear()


def test_ai_provider_errors_and_timeouts_map_cleanly(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    class _TimeoutProvider(_StubAIProvider):
        def generate_structured(self, **kwargs):  # type: ignore[override]
            raise AIProviderTimeoutError("AI provider timed out after 30s.")

    class _BadGatewayProvider(_StubAIProvider):
        def generate_structured(self, **kwargs):  # type: ignore[override]
            raise AIProviderError("Upstream provider error")

    class _UnconfiguredProvider(_StubAIProvider):
        def generate_structured(self, **kwargs):  # type: ignore[override]
            raise AIProviderConfigurationError("GEMINI_API_KEY is not configured.")

    client, model_id = _setup_isolated_client(tmp_path, monkeypatch, _TimeoutProvider())
    try:
        assert client.post(f"/api/models/{model_id}/ai/analyze", json={}).status_code == 504

        main_mod.app.dependency_overrides[main_mod.get_ai_provider] = lambda: _BadGatewayProvider()
        assert client.post(f"/api/models/{model_id}/ai/interior", json={"theme": "Modern"}).status_code == 502

        main_mod.app.dependency_overrides[main_mod.get_ai_provider] = lambda: _UnconfiguredProvider()
        assert client.post(f"/api/models/{model_id}/ai/visualize", json={}).status_code == 503

        # Missing model -> 404
        assert client.post("/api/models/missing-id/ai/analyze", json={}).status_code == 404
    finally:
        main_mod.app.dependency_overrides.clear()


def test_live_gemini_provider_smoke_when_configured(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Verify real Gemini integration when GEMINI_API_KEY is present in settings."""
    real_settings = get_settings()
    if not real_settings.gemini_api_key or real_settings.gemini_api_key == "your_gemini_api_key_here":
        pytest.skip("GEMINI_API_KEY not configured for live smoke test")

    monkeypatch.setenv("MODELS_DIR", str(tmp_path / "models"))
    monkeypatch.setenv("DB_PATH", str(tmp_path / "homevision.db"))
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setattr(main_mod, "settings", get_settings())
    monkeypatch.setattr(main_mod, "_db_cache", {})
    monkeypatch.setattr(main_mod, "_storage_cache", {})
    main_mod._rate_limiter.reset()
    main_mod.app.dependency_overrides.clear()

    client = TestClient(main_mod.app)
    reg = client.post(
        "/api/auth/register",
        json={"email": "liveai@homevision.ai", "password": "StrongPassword!123", "display_name": "Live AI"},
    )
    assert reg.status_code == 201
    client.headers.update({"Authorization": f"Bearer {reg.json()['access_token']}"})
    gen_res = client.post("/api/models/generate", json=_two_bedroom_house_payload())
    assert gen_res.status_code == 200
    model_id = gen_res.json()["model_id"]

    res = client.post(
        f"/api/models/{model_id}/ai/analyze",
        json={"focus": "Brief overall room sizing summary"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["provider_info"]["provider"] == "gemini"
    assert body["verified_metrics"]["total_floor_area_sqm"] == pytest.approx(80.0, abs=0.05)
    assert len(body["summary"]) > 10
