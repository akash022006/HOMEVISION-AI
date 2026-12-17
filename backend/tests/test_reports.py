"""Pytest suite for Step 9 Architectural Report & PDF Generation endpoints."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient
import pytest

from app.config import get_settings
import app.main as main_mod
from tests.test_house_generator import _two_bedroom_house_payload


def test_architectural_report_json_and_pdf_export(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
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
        json={"email": "reports@homevision.ai", "password": "StrongPassword!123", "display_name": "Reports User"},
    )
    assert reg.status_code == 201
    client.headers.update({"Authorization": f"Bearer {reg.json()['access_token']}"})
    gen_res = client.post("/api/models/generate", json=_two_bedroom_house_payload())
    assert gen_res.status_code == 200
    model_id = gen_res.json()["model_id"]

    # Customize materials + add furniture so report reflects active customization
    custom_payload = {
        "walls": {"material": "paint", "color": "#f1f5f9"},
        "floor": {"material": "marble", "color": "#e2e8f0"},
        "ceiling": {"material": "paint", "color": "#f8fafc"},
        "roof": {"style": "hip", "material": "terracotta", "color": "#b45309"},
        "room_overrides": {},
        "lighting_preset": "evening",
        "furniture": [
            {"id": "f-sofa", "item_type": "sofa", "x_m": 2.5, "z_m": 2.5, "rotation_deg": 0.0, "room_id": "r-living"},
            {"id": "f-bed", "item_type": "bed", "x_m": 2.5, "z_m": 6.5, "rotation_deg": 0.0, "room_id": "r-bed1"},
        ],
    }
    put_res = client.put(f"/api/models/{model_id}/customization", json=custom_payload)
    assert put_res.status_code == 200

    rpt_res = client.get(f"/api/models/{model_id}/report")
    assert rpt_res.status_code == 200
    report = rpt_res.json()

    assert report["model_id"] == model_id
    assert report["total_floor_area_sqm"] == pytest.approx(80.0, abs=0.05)
    assert report["total_floor_area_sqft"] == pytest.approx(861.11, abs=0.5)
    assert report["room_count"] == 5
    assert report["door_count"] == 3
    assert report["window_count"] == 2
    assert len(report["furniture_inventory"]) == 2
    assert "marble" in report["material_selections"]["floor"]
    assert "terracotta" in report["material_selections"]["roof"]
    assert report["estimated_total_cost_usd"] > 0
    assert len(report["assumptions"]) >= 4
    assert "non-certified" in report["disclaimer"].lower()

    pdf_res = client.get(f"/api/models/{model_id}/report/pdf")
    assert pdf_res.status_code == 200
    assert pdf_res.headers["content-type"] == "application/pdf"
    assert pdf_res.content.startswith(b"%PDF-")
    assert len(pdf_res.content) > 1500

    # Confirm report rows were persisted in SQLite
    db_status = client.get("/api/db/status").json()
    assert db_status["total_db_reports"] >= 2
