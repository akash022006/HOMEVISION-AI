"""FastAPI and OpenCV floor plan analysis tests."""

from __future__ import annotations

import base64
from io import BytesIO
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image, ImageDraw
import pytest

from app.config import get_settings
import app.main as main_mod
from app.main import app

FIXTURE_PLAN_PATH = Path(__file__).resolve().parent / "fixtures" / "sample_floor_plan.jpg"


@pytest.fixture()
def authed_client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setenv("DB_PATH", str(tmp_path / "analyzer.db"))
    monkeypatch.setenv("MODELS_DIR", str(tmp_path / "models"))
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setattr(main_mod, "settings", get_settings())
    monkeypatch.setattr(main_mod, "_db_cache", {})
    monkeypatch.setattr(main_mod, "_storage_cache", {})
    main_mod._rate_limiter.reset()

    client = TestClient(app)
    reg = client.post(
        "/api/auth/register",
        json={
            "email": "analyzer@homevision.ai",
            "password": "StrongPassword!123",
            "display_name": "Analyzer User",
        },
    )
    assert reg.status_code == 201
    token = reg.json()["access_token"]
    client.headers.update({"Authorization": f"Bearer {token}"})
    return client


def _create_architectural_plan_png() -> bytes:
    """Create a crisp 2D architectural plan PNG with walls, enclosed rooms, windows, and a door arc."""
    img = Image.new("RGB", (800, 600), color=(255, 255, 255))
    draw = ImageDraw.Draw(img)

    # Outer perimeter walls
    draw.rectangle([80, 80, 720, 520], outline=(15, 15, 15), width=8)
    # Vertical interior dividing wall
    draw.line([(400, 80), (400, 520)], fill=(15, 15, 15), width=7)
    # Horizontal dividing wall on right side
    draw.line([(400, 300), (720, 300)], fill=(15, 15, 15), width=7)

    # Door swing arc at interior opening
    draw.arc([340, 140, 400, 200], start=90, end=180, fill=(20, 20, 20), width=3)
    draw.line([(400, 140), (370, 140)], fill=(20, 20, 20), width=3)

    # Window parallel lines on top wall
    draw.line([(160, 76), (260, 76)], fill=(20, 20, 20), width=2)
    draw.line([(160, 86), (260, 86)], fill=(20, 20, 20), width=2)

    buf = BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_health_endpoint() -> None:
    res = TestClient(app).get("/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


def test_analyze_valid_floor_plan_png(authed_client: TestClient) -> None:
    png_bytes = _create_architectural_plan_png()
    res = authed_client.post(
        "/api/analyze-floor-plan",
        files={"file": ("plan.png", png_bytes, "image/png")},
    )
    assert res.status_code == 200
    data = res.json()

    assert data["image_dimensions"] == {"width": 800, "height": 600, "channels": 3}
    assert len(data["walls"]) >= 4
    assert len(data["rooms"]) >= 2
    assert isinstance(data["warnings"], list)
    assert len(data["warnings"]) >= 1
    assert data["annotated_image_data_url"].startswith("data:image/png;base64,")

    # Verify annotated image decodes as a valid PNG of matching dimensions
    b64_part = data["annotated_image_data_url"].split(",", 1)[1]
    annotated = Image.open(BytesIO(base64.b64decode(b64_part)))
    assert annotated.size == (800, 600)


def test_blank_image_returns_empty_detections_without_faking(authed_client: TestClient) -> None:
    blank = Image.new("RGB", (400, 300), color=(255, 255, 255))
    buf = BytesIO()
    blank.save(buf, format="PNG")

    res = authed_client.post(
        "/api/analyze-floor-plan",
        files={"file": ("blank.png", buf.getvalue(), "image/png")},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["walls"] == []
    assert data["rooms"] == []
    assert data["doors"] == []
    assert data["windows"] == []
    assert data["confidence"]["overall"] == 0.0
    assert len(data["warnings"]) >= 1


def test_rejects_unsupported_and_corrupt_uploads(authed_client: TestClient) -> None:
    bad_ext = authed_client.post(
        "/api/analyze-floor-plan",
        files={"file": ("notes.txt", b"hello", "text/plain")},
    )
    assert bad_ext.status_code == 400

    bad_bytes = authed_client.post(
        "/api/analyze-floor-plan",
        files={"file": ("corrupt.png", b"not-a-png", "image/png")},
    )
    assert bad_bytes.status_code == 400


def test_analyze_real_architectural_floor_plan_jpg(authed_client: TestClient) -> None:
    assert FIXTURE_PLAN_PATH.exists()
    jpg_bytes = FIXTURE_PLAN_PATH.read_bytes()
    res = authed_client.post(
        "/api/analyze-floor-plan",
        files={"file": ("sample_floor_plan.jpg", jpg_bytes, "image/jpeg")},
    )
    assert res.status_code == 200
    data = res.json()

    assert data["image_dimensions"]["width"] > 0
    assert data["image_dimensions"]["height"] > 0
    assert len(data["walls"]) > 0
    assert data["annotated_image_data_url"].startswith("data:image/png;base64,")
    assert isinstance(data["warnings"], list)

    b64_part = data["annotated_image_data_url"].split(",", 1)[1]
    annotated = Image.open(BytesIO(base64.b64decode(b64_part)))
    assert annotated.size == (
        data["image_dimensions"]["width"],
        data["image_dimensions"]["height"],
    )
