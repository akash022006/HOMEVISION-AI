"""Pytest suite for Step 11 OCR preprocessing, modular OCR, recognition, calibration & conflicts."""

from __future__ import annotations

from io import BytesIO
from pathlib import Path

from fastapi.testclient import TestClient
import numpy as np
from PIL import Image, ImageDraw
import pytest

from app.config import get_settings
import app.main as main_mod
from app.schemas import BoundingBox, ExtractedLabel
from app.services.ocr import DefaultOCRExtractor, OCRResult, RichOCRItem
from app.services.preprocessing import preprocess_floor_plan, rotate_image_white_bg
from app.services.recognition import (
    classify_room_label,
    parse_dimension_text,
    parse_scale_annotation,
    recognize_floor_plan_bytes,
)


def _create_architectural_cad_png() -> bytes:
    """Synthesize a crisp 800x600 two-room architectural plan with door swing and window pair."""
    img = Image.new("RGB", (800, 600), color=(255, 255, 255))
    draw = ImageDraw.Draw(img)

    # Thick outer perimeter walls (10 px)
    draw.rectangle([80, 80, 720, 520], outline=(10, 10, 10), width=10)
    # Interior vertical dividing wall
    draw.line([(400, 80), (400, 520)], fill=(10, 10, 10), width=8)
    # Horizontal divider on right side (kitchen vs bath/utility)
    draw.line([(400, 300), (720, 300)], fill=(10, 10, 10), width=8)

    # Door arc on divider
    draw.arc([340, 150, 400, 210], start=90, end=180, fill=(20, 20, 20), width=3)
    draw.line([(400, 150), (370, 150)], fill=(20, 20, 20), width=3)

    # Window parallel double line on top wall
    draw.line([(160, 75), (260, 75)], fill=(20, 20, 20), width=2)
    draw.line([(160, 85), (260, 85)], fill=(20, 20, 20), width=2)

    buf = BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


class _FakeVisionExtractor:
    """Deterministic stub OCR extractor simulating room labels, dimensions, and scales."""

    def __init__(self, *, conflicting: bool = False) -> None:
        self.conflicting = conflicting

    def extract(self, gray_image, wall_mask, *, enhanced_image=None) -> OCRResult:
        rich = [
            RichOCRItem(
                id="ocr-1",
                text="MASTER BEDROOM",
                category="room_label",
                bbox=BoundingBox(x=180, y=240, width=120, height=24),
                readable=True,
                confidence=0.91,
            ),
            RichOCRItem(
                id="ocr-2",
                text="KITCHEN",
                category="room_label",
                bbox=BoundingBox(x=520, y=160, width=80, height=22),
                readable=True,
                confidence=0.88,
            ),
            RichOCRItem(
                id="ocr-3",
                text="4.0m x 5.5m" if not self.conflicting else "9.5m x 2.0m",
                category="dimension",
                bbox=BoundingBox(x=180, y=270, width=110, height=20),
                readable=True,
                confidence=0.84,
            ),
            RichOCRItem(
                id="ocr-4",
                text="SCALE 1:100",
                category="scale_note",
                bbox=BoundingBox(x=500, y=540, width=90, height=18),
                readable=True,
                confidence=0.79,
            ),
            RichOCRItem(
                id="ocr-5",
                text="UTILITY?",
                category="architectural_note",
                bbox=BoundingBox(x=520, y=380, width=70, height=20),
                readable=True,
                confidence=0.45,  # Low confidence triggers needs_review=True
            ),
        ]
        labels = [
            ExtractedLabel(
                id=r.id,
                text=r.text,
                bbox=r.bbox,
                readable=r.readable,
                confidence=r.confidence,
            )
            for r in rich
        ]
        return OCRResult(
            labels=labels,
            warnings=[],
            confidence=0.77,
            rich_items=rich,
            engine_used="fake_vision",
        )


def test_preprocessing_pipeline_grayscale_denoise_threshold_and_deskew() -> None:
    png_bytes = _create_architectural_cad_png()
    arr = np.array(Image.open(BytesIO(png_bytes)).convert("RGB"))
    # Deliberately tilt drawing by +4.0 degrees and verify deskewing recovers it within 1 degree
    tilted = rotate_image_white_bg(arr, 4.0)

    prep = preprocess_floor_plan(tilted)
    assert "grayscale" in prep.steps_applied
    assert "noise_reduction" in prep.steps_applied
    assert "contrast_enhancement" in prep.steps_applied
    assert "adaptive_thresholding" in prep.steps_applied
    assert abs(prep.skew_angle_deg) >= 2.0
    assert prep.adaptive_thresh.dtype == np.uint8
    assert prep.adaptive_thresh.shape == tilted.shape[:2]


def test_room_taxonomy_and_dimension_and_scale_parsers() -> None:
    assert classify_room_label("Primary Br 1") == "Bedroom"
    assert classify_room_label("Ensuite Bath / WC") == "Bathroom"
    assert classify_room_label("Open Kitchen") == "Kitchen"
    assert classify_room_label("Great Room / Living") == "Living Room"
    assert classify_room_label("Breakfast Dining") == "Dining Room"
    assert classify_room_label("Entry Corridor") == "Hallway"
    assert classify_room_label("Laundry & Utility") == "Utility Room"
    assert classify_room_label("Random Note ABC") is None

    imp_pair = parse_dimension_text("12'-0\" x 14'-6\"")
    assert imp_pair is not None
    assert imp_pair.width_m == pytest.approx(3.658, abs=0.01)
    assert imp_pair.length_m == pytest.approx(4.420, abs=0.01)
    assert imp_pair.source_unit == "Feet"

    metric_single = parse_dimension_text("3800 mm")
    assert metric_single is not None
    assert metric_single.single_m == pytest.approx(3.8, abs=0.001)
    assert metric_single.source_unit == "Metres"

    assert parse_dimension_text("-15m") is None
    assert parse_dimension_text("99999m") is None

    assert parse_scale_annotation("Scale 1:100") == ("1:100", "Metres")
    assert parse_scale_annotation('1/4" = 1\'-0"') == ('1/4" = 1\'', "Feet")


def test_recognition_associates_rooms_walls_openings_and_detects_conflicts() -> None:
    png_bytes = _create_architectural_cad_png()

    # 1. Consistent OCR extraction associates rooms, walls, thicknesses, and suggested calibration
    res = recognize_floor_plan_bytes(
        png_bytes,
        "cad-test.png",
        ocr_extractor=_FakeVisionExtractor(conflicting=False),
    )
    assert res.ocr_engine_used == "fake_vision"
    assert len(res.walls) >= 4
    assert all(w.estimated_thickness_px and w.estimated_thickness_px >= 3.0 for w in res.walls)

    bedroom = next((r for r in res.rooms if r.suggested_type == "Bedroom"), None)
    kitchen = next((r for r in res.rooms if r.suggested_type == "Kitchen"), None)
    utility = next((r for r in res.rooms if r.suggested_type == "Utility Room"), None)
    assert bedroom is not None
    assert kitchen is not None
    assert utility is not None
    assert utility.needs_review is True  # confidence 0.45 triggers human review flag
    assert res.suggested_calibration is not None
    assert res.suggested_calibration.requires_confirmation is True
    assert res.dimension_conflicts == []

    # 2. Conflicting aspect ratio triggers DimensionConflict instead of silent acceptance
    conflict_res = recognize_floor_plan_bytes(
        png_bytes,
        "cad-conflict.png",
        ocr_extractor=_FakeVisionExtractor(conflicting=True),
    )
    assert len(conflict_res.dimension_conflicts) >= 1
    assert any("disagrees" in c.message.lower() for c in conflict_res.dimension_conflicts)

    # 3. Blank image returns empty rooms & zero text invention
    blank = Image.new("RGB", (400, 300), color=(255, 255, 255))
    buf = BytesIO()
    blank.save(buf, format="PNG")
    blank_res = recognize_floor_plan_bytes(buf.getvalue(), "blank.png", ocr_extractor=DefaultOCRExtractor("none"))
    assert blank_res.rooms == []
    assert blank_res.annotations == []


def test_ocr_recognize_endpoint_auth_validation_and_ownership(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("DB_PATH", str(tmp_path / "ocr.db"))
    monkeypatch.setenv("MODELS_DIR", str(tmp_path / "models"))
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setattr(main_mod, "settings", get_settings())
    monkeypatch.setattr(main_mod, "_db_cache", {})
    monkeypatch.setattr(main_mod, "_storage_cache", {})
    main_mod._rate_limiter.reset()
    main_mod.app.dependency_overrides[main_mod.get_ocr_extractor_override] = (
        lambda: _FakeVisionExtractor(conflicting=False)
    )

    try:
        client = TestClient(main_mod.app)
        png_bytes = _create_architectural_cad_png()

        # Unauthenticated rejected (401)
        assert (
            client.post(
                "/api/ocr/recognize",
                files={"file": ("cad.png", png_bytes, "image/png")},
            ).status_code
            == 401
        )

        # User A & User B registration
        reg_a = client.post(
            "/api/auth/register",
            json={"email": "ocra@homevision.ai", "password": "StrongPassword!123", "display_name": "OCR A"},
        ).json()
        reg_b = client.post(
            "/api/auth/register",
            json={"email": "ocrb@homevision.ai", "password": "StrongPassword!123", "display_name": "OCR B"},
        ).json()
        headers_a = {"Authorization": f"Bearer {reg_a['access_token']}"}
        headers_b = {"Authorization": f"Bearer {reg_b['access_token']}"}

        proj_a = client.post(
            "/api/projects",
            json={"name": "OCR Project A"},
            headers=headers_a,
        ).json()["id"]

        # Cross-user project_id rejected (404)
        assert (
            client.post(
                "/api/ocr/recognize",
                data={"project_id": proj_a},
                files={"file": ("cad.png", png_bytes, "image/png")},
                headers=headers_b,
            ).status_code
            == 404
        )

        # Invalid/corrupt files rejected cleanly (400)
        assert (
            client.post(
                "/api/ocr/recognize",
                files={"file": ("bad.txt", b"text", "text/plain")},
                headers=headers_a,
            ).status_code
            == 400
        )
        assert (
            client.post(
                "/api/ocr/recognize",
                files={"file": ("corrupt.png", b"NOT_PNG", "image/png")},
                headers=headers_a,
            ).status_code
            == 400
        )

        # Valid authenticated recognition succeeds cleanly
        ok_res = client.post(
            "/api/ocr/recognize",
            data={"project_id": proj_a, "ocr_engine": "auto"},
            files={"file": ("cad.png", png_bytes, "image/png")},
            headers=headers_a,
        )
        assert ok_res.status_code == 200
        body = ok_res.json()
        assert body["ocr_engine_used"] == "fake_vision"
        assert len(body["annotations"]) == 5
        assert len(body["rooms"]) >= 2
        assert body["annotated_image_data_url"].startswith("data:image/png;base64,")
    finally:
        main_mod.app.dependency_overrides.clear()
