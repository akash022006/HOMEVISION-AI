"""Pytest suite for SQLite CRUD and idempotent file-to-database migration."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient
import pytest

from app.config import get_settings
from app.db import DatabaseStore
import app.main as main_mod
from app.schemas import ChatMessageRecord, ModelCustomizationConfig, ModelGenerateRequest
from app.services.house_generator import generate_house_model, save_model_customization
from tests.test_house_generator import _two_bedroom_house_payload


def test_sqlite_crud_operations(tmp_path: Path) -> None:
    models_dir = tmp_path / "models"
    db = DatabaseStore(tmp_path / "crud.db")

    req = ModelGenerateRequest.model_validate(_two_bedroom_house_payload())
    meta = generate_house_model(req, models_dir=models_dir)
    db.upsert_model(meta, request_json=req.model_dump_json())

    loaded = db.get_model(meta.model_id)
    assert loaded is not None
    assert loaded.model_id == meta.model_id
    assert len(db.list_models()) == 1

    custom = ModelCustomizationConfig(lighting_preset="night")
    db.save_customization(meta.model_id, custom)
    loaded_custom = db.get_customization(meta.model_id)
    assert loaded_custom is not None
    assert loaded_custom.lighting_preset == "night"

    db.append_chat_messages(
        meta.model_id,
        [
            ChatMessageRecord(
                id="m1",
                role="user",
                content="Check living room size",
                created_at="2026-12-16T00:00:00+00:00",
            )
        ],
    )
    assert len(db.get_chat_history(meta.model_id)) == 1
    assert db.clear_chat_history(meta.model_id) == 1
    assert db.get_chat_history(meta.model_id) == []

    assert db.delete_model(meta.model_id) is True
    assert db.get_model(meta.model_id) is None


def test_file_to_sqlite_migration_is_idempotent_and_lossless(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    models_dir = tmp_path / "legacy_models"
    req = ModelGenerateRequest.model_validate(_two_bedroom_house_payload())
    meta = generate_house_model(req, models_dir=models_dir)
    save_model_customization(
        models_dir,
        meta.model_id,
        ModelCustomizationConfig(lighting_preset="evening"),
    )

    # Fresh database receives existing files cleanly via explicit migration policy
    monkeypatch.setenv("MODELS_DIR", str(models_dir))
    monkeypatch.setenv("DB_PATH", str(tmp_path / "migrated.db"))
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setattr(main_mod, "settings", get_settings())
    monkeypatch.setattr(main_mod, "_db_cache", {})
    monkeypatch.setattr(main_mod, "_storage_cache", {})
    main_mod._rate_limiter.reset()
    main_mod.app.dependency_overrides.clear()

    client = TestClient(main_mod.app)
    reg = client.post(
        "/api/auth/register",
        json={"email": "migrator@homevision.ai", "password": "StrongPassword!123", "display_name": "Migrator"},
    )
    assert reg.status_code == 201
    client.headers.update({"Authorization": f"Bearer {reg.json()['access_token']}"})

    status_res = client.get("/api/db/status")
    assert status_res.status_code == 200
    assert status_res.json()["total_db_models"] == 1

    # Explicit dry-run migration preserves files and reports lossless status
    dry = client.post(
        "/api/db/migrate",
        json={"dry_run": True, "target_owner_email": "migrator@homevision.ai"},
    )
    assert dry.status_code == 200
    assert dry.json()["dry_run"] is True
    assert dry.json()["models_migrated"] == 1
    assert dry.json()["integrity_verified"] == 1

    # Explicit real apply assigns quarantined legacy model to explicitly targeted user
    applied = client.post(
        "/api/db/migrate",
        json={"dry_run": False, "target_owner_email": "migrator@homevision.ai"},
    )
    assert applied.status_code == 200
    assert applied.json()["backup_path"] is not None
    assert applied.json()["models_migrated"] == 1

    # Second run is idempotent -> 0 newly migrated duplicates
    remig = client.post(
        "/api/db/migrate",
        json={"dry_run": False, "target_owner_email": "migrator@homevision.ai"},
    )
    assert remig.status_code == 200
    assert remig.json()["models_migrated"] == 0

    # Verify original local files remain intact on disk
    assert (models_dir / meta.model_id / "house.glb").exists()
    assert (models_dir / meta.model_id / "customization.json").exists()
    assert (models_dir / meta.model_id / "metadata.json").exists()

    # Verify migrated customization was imported into SQLite
    db_store = main_mod.get_db_store()
    migrated_custom = db_store.get_customization(meta.model_id)
    assert migrated_custom is not None
    assert migrated_custom.lighting_preset == "evening"
