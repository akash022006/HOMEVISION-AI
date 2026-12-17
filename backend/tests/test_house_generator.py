"""Pytest suite for parametric 3D house generation engine and FastAPI endpoints."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient
import pytest
import trimesh

from app.config import get_settings
from app.main import app
from app.schemas import ModelGenerateRequest
from app.services.house_generator import GeometryValidationError, generate_house_model


def _two_bedroom_house_payload(*, include_openings: bool = True, **option_overrides) -> dict:
    """Synthetic 10m x 8m two-bedroom house floor plan (scale: 40 px = 1 Metre).

    Rooms (in metres):
      - Living Room: (0, 0) -> (5, 5) = 25 sq m
      - Kitchen:     (5, 0) -> (10, 4) = 20 sq m
      - Bedroom 1:   (0, 5) -> (5, 8) = 15 sq m
      - Bedroom 2:   (5, 4) -> (8, 8) = 12 sq m
      - Bathroom:    (8, 4) -> (10, 8) = 8 sq m
    """
    ppu = 40.0  # 40 px = 1.0 m
    walls = [
        # Exterior perimeter (10m x 8m)
        {"id": "w-north", "x1": 0, "y1": 0, "x2": 10 * ppu, "y2": 0, "thickness": 0.25},
        {"id": "w-east", "x1": 10 * ppu, "y1": 0, "x2": 10 * ppu, "y2": 8 * ppu, "thickness": 0.25},
        {"id": "w-south", "x1": 10 * ppu, "y1": 8 * ppu, "x2": 0, "y2": 8 * ppu, "thickness": 0.25},
        {"id": "w-west", "x1": 0, "y1": 8 * ppu, "x2": 0, "y2": 0, "thickness": 0.25},
        # Interior partitions
        {"id": "w-spine-v", "x1": 5 * ppu, "y1": 0, "x2": 5 * ppu, "y2": 8 * ppu, "thickness": 0.15},
        {"id": "w-living-bed1", "x1": 0, "y1": 5 * ppu, "x2": 5 * ppu, "y2": 5 * ppu, "thickness": 0.15},
        {"id": "w-kit-south", "x1": 5 * ppu, "y1": 4 * ppu, "x2": 10 * ppu, "y2": 4 * ppu, "thickness": 0.15},
        {"id": "w-bed2-bath", "x1": 8 * ppu, "y1": 4 * ppu, "x2": 8 * ppu, "y2": 8 * ppu, "thickness": 0.15},
    ]

    rooms = [
        {"id": "r-living", "name": "Living Room", "type": "Living Room", "x": 0, "y": 0, "width": 5 * ppu, "height": 5 * ppu},
        {"id": "r-kitchen", "name": "Kitchen", "type": "Kitchen", "x": 5 * ppu, "y": 0, "width": 5 * ppu, "height": 4 * ppu},
        {"id": "r-bed1", "name": "Bedroom 1", "type": "Bedroom", "x": 0, "y": 5 * ppu, "width": 5 * ppu, "height": 3 * ppu},
        {"id": "r-bed2", "name": "Bedroom 2", "type": "Bedroom", "x": 5 * ppu, "y": 4 * ppu, "width": 3 * ppu, "height": 4 * ppu},
        {"id": "r-bath", "name": "Bathroom", "type": "Bathroom", "x": 8 * ppu, "y": 4 * ppu, "width": 2 * ppu, "height": 4 * ppu},
    ]

    openings = []
    if include_openings:
        openings = [
            # Front entry door on north wall, interior doors, and windows
            {"id": "d-entry", "type": "door", "wallId": "w-north", "t": 0.25, "widthPx": 1.0 * ppu},
            {"id": "d-bed1", "type": "door", "wallId": "w-living-bed1", "t": 0.5, "widthPx": 0.9 * ppu},
            {"id": "d-bed2", "type": "door", "wallId": "w-kit-south", "t": 0.3, "widthPx": 0.9 * ppu},
            {"id": "win-living", "type": "window", "wallId": "w-west", "t": 0.35, "widthPx": 1.8 * ppu},
            {"id": "win-kit", "type": "window", "wallId": "w-east", "t": 0.25, "widthPx": 1.5 * ppu},
        ]

    options = {
        "wall_height_m": 3.0,
        "floor_thickness_m": 0.2,
        "include_ceiling": True,
        "include_roof": True,
        "roof_style": "gable",
        "roof_height_m": 1.2,
        **option_overrides,
    }

    return {
        "project_name": "Two-Bedroom Synthetic Residence",
        "calibration": {"unit": "Metres", "pixelsPerUnit": ppu},
        "walls": walls,
        "rooms": rooms,
        "openings": openings,
        "options": options,
    }


def test_two_bedroom_floor_wall_room_and_glb_reload(tmp_path: Path) -> None:
    payload = _two_bedroom_house_payload()
    req = ModelGenerateRequest.model_validate(payload)
    meta = generate_house_model(req, models_dir=tmp_path, model_id="two-bed-test")

    assert meta.counts.floors == 5
    assert meta.counts.walls == 8
    assert meta.counts.exterior_walls == 4
    assert meta.counts.interior_walls == 4
    assert meta.counts.doors == 3
    assert meta.counts.windows == 2
    assert meta.counts.has_ceiling is True
    assert meta.counts.has_roof is True

    # Verify preserved room names, IDs, dimensions, and areas (total 80 sq m)
    by_name = {r.name: r for r in meta.rooms}
    assert set(by_name.keys()) == {"Living Room", "Kitchen", "Bedroom 1", "Bedroom 2", "Bathroom"}
    assert by_name["Living Room"].area_sqm == pytest.approx(25.0, abs=0.01)
    assert by_name["Bedroom 1"].width_m == pytest.approx(5.0, abs=0.01)
    assert by_name["Bedroom 1"].length_m == pytest.approx(3.0, abs=0.01)
    assert by_name["Living Room"].center_x_m == pytest.approx(2.5, abs=0.1)
    assert by_name["Living Room"].center_z_m == pytest.approx(2.5, abs=0.1)
    assert sum(r.area_sqm for r in meta.rooms) == pytest.approx(80.0, abs=0.01)

    # Verify exported GLB reloads cleanly with real 3D geometry & preserved scale
    glb_file = Path(meta.glb_path)
    assert glb_file.exists()
    assert glb_file.read_bytes()[:4] == b"glTF"

    reloaded = trimesh.load(str(glb_file))
    assert isinstance(reloaded, trimesh.Scene)
    assert len(reloaded.geometry) >= 15

    # Roof overhang = 0.35m on both sides => 10.7m wide x 8.7m deep; height = 0.2 + 3.0 + 0.15 + 1.2 = 4.55m
    extents = reloaded.extents
    assert extents[0] == pytest.approx(10.7, abs=0.05)
    assert extents[1] == pytest.approx(4.55, abs=0.05)
    assert extents[2] == pytest.approx(8.7, abs=0.05)

    # Roof node is distinct so frontend viewer can toggle roof visibility
    assert any(name.startswith("roof_") for name in reloaded.geometry)


def test_openings_carve_actual_3d_holes_and_are_not_invented(tmp_path: Path) -> None:
    solid_req = ModelGenerateRequest.model_validate(
        _two_bedroom_house_payload(include_openings=False, include_ceiling=False, include_roof=False)
    )
    open_req = ModelGenerateRequest.model_validate(
        _two_bedroom_house_payload(include_openings=True, include_ceiling=False, include_roof=False)
    )

    solid_meta = generate_house_model(solid_req, models_dir=tmp_path, model_id="solid")
    open_meta = generate_house_model(open_req, models_dir=tmp_path, model_id="with-openings")

    assert solid_meta.counts.doors == 0
    assert solid_meta.counts.windows == 0
    assert open_meta.counts.doors == 3
    assert open_meta.counts.windows == 2

    solid_scene = trimesh.load(solid_meta.glb_path)
    open_scene = trimesh.load(open_meta.glb_path)

    # Compare north wall volume (has 1.0m x 2.1m x 0.25m doorway subtracted = 0.525 m^3 less)
    solid_north = solid_scene.geometry["wall_exterior_w-north_0"]
    open_north = open_scene.geometry["wall_exterior_w-north_0"]
    assert solid_north.volume - open_north.volume == pytest.approx(1.0 * 2.1 * 0.25, abs=0.02)


def test_wall_deduplication_and_optional_ceiling_roof(tmp_path: Path) -> None:
    payload = _two_bedroom_house_payload(include_ceiling=False, include_roof=False)
    # Add an overlapping duplicate wall right on top of w-north
    payload["walls"].append(
        {"id": "w-north-dup", "x1": 0, "y1": 0, "x2": 400, "y2": 0, "thickness": 0.25}
    )

    meta = generate_house_model(ModelGenerateRequest.model_validate(payload), models_dir=tmp_path)
    assert meta.validation.deduplicated_walls == 1
    assert meta.counts.walls == 8
    assert meta.counts.has_ceiling is False
    assert meta.counts.has_roof is False
    # Without ceiling/roof, height is floor_thickness (0.2) + wall_height (3.0) = 3.2m
    assert meta.dimensions_m.height_m == pytest.approx(3.2, abs=0.05)


def test_invalid_geometry_and_disconnected_walls_validation(tmp_path: Path) -> None:
    # 1. Missing calibration pixelsPerUnit
    bad_cal = _two_bedroom_house_payload()
    bad_cal["calibration"]["pixelsPerUnit"] = 0
    with pytest.raises(GeometryValidationError, match="pixels_per_unit"):
        generate_house_model(ModelGenerateRequest.model_validate(bad_cal), models_dir=tmp_path)

    # 2. Missing wall thickness / degenerate wall
    bad_wall = _two_bedroom_house_payload()
    bad_wall["walls"][0]["thickness"] = None
    bad_wall["walls"][1]["x2"] = bad_wall["walls"][1]["x1"]
    bad_wall["walls"][1]["y2"] = bad_wall["walls"][1]["y1"]
    with pytest.raises(GeometryValidationError, match="thickness"):
        generate_house_model(ModelGenerateRequest.model_validate(bad_wall), models_dir=tmp_path)

    # 3. Opening referencing nonexistent wall
    bad_opening = _two_bedroom_house_payload()
    bad_opening["openings"][0]["wallId"] = "nonexistent-wall"
    with pytest.raises(GeometryValidationError, match="wall_id"):
        generate_house_model(ModelGenerateRequest.model_validate(bad_opening), models_dir=tmp_path)

    # 4. Disconnected walls rejected when require_connected_walls=True
    disconnected = _two_bedroom_house_payload(require_connected_walls=True)
    disconnected["walls"].append(
        {"id": "w-island", "x1": 700, "y1": 700, "x2": 800, "y2": 700, "thickness": 0.2}
    )
    with pytest.raises(GeometryValidationError, match="Disconnected wall"):
        generate_house_model(ModelGenerateRequest.model_validate(disconnected), models_dir=tmp_path)


def test_models_api_generate_get_and_download(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import app.main as main_mod

    monkeypatch.setenv("MODELS_DIR", str(tmp_path / "models"))
    monkeypatch.setenv("DB_PATH", str(tmp_path / "models.db"))
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setattr(main_mod, "settings", get_settings())
    monkeypatch.setattr(main_mod, "_db_cache", {})
    monkeypatch.setattr(main_mod, "_storage_cache", {})
    main_mod._rate_limiter.reset()
    client = TestClient(app)
    reg = client.post(
        "/api/auth/register",
        json={"email": "models1@homevision.ai", "password": "StrongPassword!123", "display_name": "Models One"},
    )
    client.headers.update({"Authorization": f"Bearer {reg.json()['access_token']}"})

    payload = _two_bedroom_house_payload()
    gen_res = client.post("/api/models/generate", json=payload)
    assert gen_res.status_code == 200
    body = gen_res.json()
    model_id = body["model_id"]
    assert body["status"] == "completed"
    assert body["counts"]["floors"] == 5
    assert body["download_url"] == f"/api/models/{model_id}/download"

    get_res = client.get(f"/api/models/{model_id}")
    assert get_res.status_code == 200
    assert get_res.json()["model_id"] == model_id

    list_res = client.get("/api/models")
    assert list_res.status_code == 200
    listed_ids = [item["model_id"] for item in list_res.json()]
    assert model_id in listed_ids

    dl_res = client.get(f"/api/models/{model_id}/download")
    assert dl_res.status_code == 200
    assert dl_res.headers["content-type"] == "model/gltf-binary"
    assert dl_res.content[:4] == b"glTF"

    # Invalid geometry returns HTTP 422 with clear error list
    bad_payload = _two_bedroom_house_payload()
    bad_payload["walls"] = []
    bad_payload["rooms"] = []
    err_res = client.post("/api/models/generate", json=bad_payload)
    assert err_res.status_code == 422
    assert "errors" in err_res.json()["detail"]

    # Unknown model ID returns 404
    assert client.get("/api/models/missing-id").status_code == 404
    assert client.get("/api/models/missing-id/download").status_code == 404


def test_customization_save_export_and_glb_material_preservation(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import io
    import app.main as main_mod

    monkeypatch.setenv("MODELS_DIR", str(tmp_path / "models"))
    monkeypatch.setenv("DB_PATH", str(tmp_path / "custom.db"))
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setattr(main_mod, "settings", get_settings())
    monkeypatch.setattr(main_mod, "_db_cache", {})
    monkeypatch.setattr(main_mod, "_storage_cache", {})
    main_mod._rate_limiter.reset()
    client = TestClient(app)
    reg = client.post(
        "/api/auth/register",
        json={"email": "models2@homevision.ai", "password": "StrongPassword!123", "display_name": "Models Two"},
    )
    client.headers.update({"Authorization": f"Bearer {reg.json()['access_token']}"})

    gen_res = client.post("/api/models/generate", json=_two_bedroom_house_payload())
    assert gen_res.status_code == 200
    model_id = gen_res.json()["model_id"]

    custom_payload = {
        "walls": {"material": "concrete", "color": "#cbd5e1"},
        "floor": {"material": "wood", "color": "#c89d7c"},
        "ceiling": {"material": "paint", "color": "#f8fafc"},
        "roof": {"style": "hip", "material": "terracotta", "color": "#9a3412"},
        "room_overrides": {
            "r-bed1": {"floor_material": "marble", "floor_color": "#e2e8f0"}
        },
        "lighting_preset": "evening",
        "furniture": [
            {
                "id": "furn-sofa-1",
                "item_type": "sofa",
                "x_m": 2.5,
                "z_m": 2.5,
                "rotation_deg": 90.0,
                "room_id": "r-living",
                "color": "#1e40af",
            },
            {
                "id": "furn-bed-1",
                "item_type": "bed",
                "x_m": 2.5,
                "z_m": 6.5,
                "rotation_deg": 0.0,
                "room_id": "r-bed1",
                "color": "#475569",
            },
        ],
    }

    save_res = client.put(f"/api/models/{model_id}/customization", json=custom_payload)
    assert save_res.status_code == 200
    assert save_res.json()["customization"]["lighting_preset"] == "evening"

    get_custom = client.get(f"/api/models/{model_id}/customization")
    assert get_custom.status_code == 200
    assert get_custom.json()["roof"]["style"] == "hip"
    assert len(get_custom.json()["furniture"]) == 2

    export_res = client.post(f"/api/models/{model_id}/export")
    assert export_res.status_code == 200
    export_body = export_res.json()
    assert export_body["furniture_count"] == 2
    assert export_body["download_url"] == f"/api/models/{model_id}/download?variant=customized"

    dl_res = client.get(export_body["download_url"])
    assert dl_res.status_code == 200
    assert dl_res.content[:4] == b"glTF"

    # Reload exported GLB and verify customized materials, hip roof, and furniture are preserved
    reloaded = trimesh.load(io.BytesIO(dl_res.content), file_type="glb")
    assert isinstance(reloaded, trimesh.Scene)
    assert "roof_hip" in reloaded.geometry
    assert "furniture_furn-sofa-1" in reloaded.geometry
    assert "furniture_furn-bed-1" in reloaded.geometry

    roof_mat = reloaded.geometry["roof_hip"].visual.material
    assert roof_mat.baseColorFactor.tolist() == [154, 52, 18, 255]  # #9a3412

    bed_floor_mat = reloaded.geometry["floor_r-bed1"].visual.material
    assert bed_floor_mat.baseColorFactor.tolist() == [226, 232, 240, 255]  # #e2e8f0

    wall_mat = reloaded.geometry["wall_exterior_w-north_0"].visual.material
    assert wall_mat.baseColorFactor.tolist() == [203, 213, 225, 255]  # #cbd5e1


def test_furniture_boundary_and_collision_validation(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import app.main as main_mod

    monkeypatch.setenv("MODELS_DIR", str(tmp_path / "models"))
    monkeypatch.setenv("DB_PATH", str(tmp_path / "furn.db"))
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setattr(main_mod, "settings", get_settings())
    monkeypatch.setattr(main_mod, "_db_cache", {})
    monkeypatch.setattr(main_mod, "_storage_cache", {})
    main_mod._rate_limiter.reset()
    client = TestClient(app)
    reg = client.post(
        "/api/auth/register",
        json={"email": "models3@homevision.ai", "password": "StrongPassword!123", "display_name": "Models Three"},
    )
    client.headers.update({"Authorization": f"Bearer {reg.json()['access_token']}"})

    gen_res = client.post("/api/models/generate", json=_two_bedroom_house_payload())
    model_id = gen_res.json()["model_id"]

    # 1. Outside room floor boundary
    out_of_bounds = {
        "furniture": [
            {"id": "f-oob", "item_type": "sofa", "x_m": 20.0, "z_m": 20.0, "rotation_deg": 0.0}
        ]
    }
    oob_res = client.put(f"/api/models/{model_id}/customization", json=out_of_bounds)
    assert oob_res.status_code == 422
    assert "outside room floor boundaries" in oob_res.json()["detail"]["errors"][0]

    # 2. Overlapping furniture items
    overlapping = {
        "furniture": [
            {"id": "f-1", "item_type": "sofa", "x_m": 2.5, "z_m": 2.5, "rotation_deg": 0.0},
            {"id": "f-2", "item_type": "bed", "x_m": 2.7, "z_m": 2.5, "rotation_deg": 0.0},
        ]
    }
    overlap_res = client.put(f"/api/models/{model_id}/customization", json=overlapping)
    assert overlap_res.status_code == 422
    assert "overlaps" in overlap_res.json()["detail"]["errors"][0]

    # 3. Colliding with interior spine wall at x=5.0
    wall_hit = {
        "furniture": [
            {"id": "f-wall", "item_type": "sofa", "x_m": 5.0, "z_m": 2.5, "rotation_deg": 0.0}
        ]
    }
    wall_res = client.put(f"/api/models/{model_id}/customization", json=wall_hit)
    assert wall_res.status_code == 422
    assert "collides with wall" in wall_res.json()["detail"]["errors"][0]
