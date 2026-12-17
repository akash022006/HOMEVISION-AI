"""Pytest suite for Step 10 project CRUD/lifecycle, local & S3 storage validation, and legacy migration."""

from __future__ import annotations

from io import BytesIO
from pathlib import Path

from fastapi.testclient import TestClient
import pytest

from app.config import get_settings
from app.db import DatabaseStore, run_legacy_migration
import app.main as main_mod
from app.schemas import ModelGenerateRequest
from app.services.house_generator import generate_house_model
from app.services.storage import LocalStorageBackend, S3StorageBackend
from tests.test_house_generator import _two_bedroom_house_payload


def _setup_client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[TestClient, dict[str, str]]:
    monkeypatch.setenv("DB_PATH", str(tmp_path / "proj.db"))
    monkeypatch.setenv("MODELS_DIR", str(tmp_path / "models"))
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setenv("MAX_UPLOAD_MB", "1")
    monkeypatch.setattr(main_mod, "settings", get_settings())
    monkeypatch.setattr(main_mod, "_db_cache", {})
    monkeypatch.setattr(main_mod, "_storage_cache", {})
    main_mod._rate_limiter.reset()
    main_mod.app.dependency_overrides.clear()

    client = TestClient(main_mod.app)
    reg = client.post(
        "/api/auth/register",
        json={
            "email": "architect@homevision.ai",
            "password": "StrongPassword!123",
            "display_name": "Lead Architect",
        },
    )
    assert reg.status_code == 201
    return client, {"Authorization": f"Bearer {reg.json()['access_token']}"}


def test_project_full_lifecycle_duplicate_archive_restore_and_delete_cleanup(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    client, headers = _setup_client(tmp_path, monkeypatch)

    # Create
    c_res = client.post(
        "/api/projects",
        json={"name": "Courtyard Villa", "house_type": "Villa", "floors": 2, "summary": "South aspect"},
        headers=headers,
    )
    assert c_res.status_code == 201
    proj_id = c_res.json()["id"]

    # Attach generated 3D model
    payload = _two_bedroom_house_payload()
    payload["project_id"] = proj_id
    gen_res = client.post("/api/models/generate", json=payload, headers=headers)
    assert gen_res.status_code == 200
    orig_model_id = gen_res.json()["model_id"]

    # Rename
    r_res = client.patch(f"/api/projects/{proj_id}", json={"name": "Renamed Villa"}, headers=headers)
    assert r_res.status_code == 200
    assert r_res.json()["name"] == "Renamed Villa"

    # Duplicate creates independent project & independent GLB model
    dup_res = client.post(f"/api/projects/{proj_id}/duplicate", headers=headers)
    assert dup_res.status_code == 201
    dup_proj = dup_res.json()
    assert dup_proj["id"] != proj_id
    assert dup_proj["name"] == "Renamed Villa (Copy)"
    assert dup_proj["model_id"] and dup_proj["model_id"] != orig_model_id
    assert (tmp_path / "models" / dup_proj["model_id"] / "house.glb").exists()

    # Archive hides from default listing; visible when include_archived=true; Restore brings it back
    arch_res = client.post(f"/api/projects/{proj_id}/archive", headers=headers)
    assert arch_res.status_code == 200
    assert arch_res.json()["is_archived"] is True
    assert arch_res.json()["status"] == "archived"

    active_ids = [p["id"] for p in client.get("/api/projects", headers=headers).json()]
    assert proj_id not in active_ids
    all_ids = [p["id"] for p in client.get("/api/projects?include_archived=true", headers=headers).json()]
    assert proj_id in all_ids

    rest_res = client.post(f"/api/projects/{proj_id}/restore", headers=headers)
    assert rest_res.status_code == 200
    assert rest_res.json()["is_archived"] is False
    assert rest_res.json()["status"] == "completed"

    # Delete removes DB records and cleans up GLB directory
    del_res = client.delete(f"/api/projects/{proj_id}", headers=headers)
    assert del_res.status_code == 200
    assert del_res.json()["deleted"] is True
    assert not (tmp_path / "models" / orig_model_id).exists()
    assert client.get(f"/api/models/{orig_model_id}", headers=headers).status_code == 404
    # Duplicate remains safely intact
    assert client.get(f"/api/projects/{dup_proj['id']}", headers=headers).status_code == 200


def test_storage_validation_malicious_filenames_oversized_and_permissions(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    client, headers = _setup_client(tmp_path, monkeypatch)
    proj_id = client.post("/api/projects", json={"name": "Storage Test"}, headers=headers).json()["id"]

    valid_png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64

    # 1. Malicious traversal filename rejected (400)
    bad_name = client.post(
        f"/api/storage/projects/{proj_id}/attachments",
        data={"category": "floor_plan"},
        files={"file": ("../../etc/passwd.png", valid_png, "image/png")},
        headers=headers,
    )
    assert bad_name.status_code == 400

    # 2. Invalid file extension rejected (400)
    bad_ext = client.post(
        f"/api/storage/projects/{proj_id}/attachments",
        data={"category": "attachment"},
        files={"file": ("payload.exe", b"MZ-bad", "application/octet-stream")},
        headers=headers,
    )
    assert bad_ext.status_code == 400

    # 3. Spoofed PNG magic header rejected (400)
    spoofed = client.post(
        f"/api/storage/projects/{proj_id}/attachments",
        data={"category": "floor_plan"},
        files={"file": ("fake.png", b"NOT_A_REAL_PNG", "image/png")},
        headers=headers,
    )
    assert spoofed.status_code == 400

    # 4. Oversized upload (> 1 MB test limit) rejected (400)
    oversized_png = b"\x89PNG\r\n\x1a\n" + b"\x01" * (1024 * 1024 + 50)
    big = client.post(
        f"/api/storage/projects/{proj_id}/attachments",
        data={"category": "floor_plan"},
        files={"file": ("huge.png", oversized_png, "image/png")},
        headers=headers,
    )
    assert big.status_code == 400

    # 5. Valid upload + orphan cleanup test
    ok = client.post(
        f"/api/storage/projects/{proj_id}/attachments",
        data={"category": "floor_plan"},
        files={"file": ("good-plan.png", valid_png, "image/png")},
        headers=headers,
    )
    assert ok.status_code == 201
    obj_key = ok.json()["object_key"]

    dl = client.get(f"/api/storage/objects/{obj_key}", headers=headers)
    assert dl.status_code == 200
    assert dl.headers.get("x-content-type-options") == "nosniff"

    # Drop an unreferenced orphan file inside this user's namespace
    user_id = client.get("/api/auth/me", headers=headers).json()["id"]
    local_backend = main_mod.get_storage_backend()
    assert isinstance(local_backend, LocalStorageBackend)
    local_backend.put_bytes(f"users/{user_id}/projects/{proj_id}/attachment/orphan.png", valid_png, "image/png")

    cleanup = client.post("/api/storage/cleanup-orphans", headers=headers)
    assert cleanup.status_code == 200
    assert cleanup.json()["removed_files"] == 1

    # 6. Storage permission failure simulated cleanly -> HTTP 403
    def _deny(*args, **kwargs):
        raise PermissionError("Simulated OS permission denied")

    monkeypatch.setattr(Path, "write_bytes", _deny)
    perm_fail = client.post(
        f"/api/storage/projects/{proj_id}/attachments",
        data={"category": "floor_plan"},
        files={"file": ("perm.png", valid_png, "image/png")},
        headers=headers,
    )
    assert perm_fail.status_code == 403


def test_s3_storage_backend_signed_urls_private_acl_and_permission_errors(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    class _FakeS3Client:
        def __init__(self) -> None:
            self.objects: dict[str, tuple[bytes, dict]] = {}
            self.deny_next = False

        def put_object(self, Bucket: str, Key: str, Body: bytes, ContentType: str, ACL: str):
            assert ACL == "private"
            if self.deny_next:
                raise PermissionError("AccessDenied")
            self.objects[Key] = (Body, {"content_type": ContentType, "acl": ACL})

        def get_object(self, Bucket: str, Key: str):
            data, _ = self.objects[Key]
            return {"Body": BytesIO(data)}

        def delete_object(self, Bucket: str, Key: str):
            self.objects.pop(Key, None)

        def head_object(self, Bucket: str, Key: str):
            if Key not in self.objects:
                raise KeyError(Key)

        def generate_presigned_url(self, op: str, Params: dict, ExpiresIn: int) -> str:
            return f"https://s3.example.test/{Params['Bucket']}/{Params['Key']}?X-Amz-Expires={ExpiresIn}"

        def list_objects_v2(self, Bucket: str, Prefix: str = "") -> dict:
            return {"Contents": [{"Key": k} for k in self.objects if k.startswith(Prefix)]}

    fake_s3 = _FakeS3Client()
    s3_backend = S3StorageBackend(bucket="homevision-private-bucket", presign_ttl_seconds=180, client=fake_s3)

    client, headers = _setup_client(tmp_path, monkeypatch)
    main_mod.app.dependency_overrides[main_mod.get_storage_backend] = lambda: s3_backend
    try:
        proj_id = client.post("/api/projects", json={"name": "S3 Project"}, headers=headers).json()["id"]
        valid_png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 40
        up = client.post(
            f"/api/storage/projects/{proj_id}/attachments",
            data={"category": "floor_plan"},
            files={"file": ("cloud-plan.png", valid_png, "image/png")},
            headers=headers,
        )
        assert up.status_code == 201
        obj_key = up.json()["object_key"]
        assert fake_s3.objects[obj_key][1]["acl"] == "private"

        signed_res = client.get(f"/api/storage/objects/{obj_key}?mode=signed", headers=headers)
        assert signed_res.status_code == 200
        assert "X-Amz-Expires=180" in signed_res.json()["signed_url"]

        fake_s3.deny_next = True
        deny_res = client.post(
            f"/api/storage/projects/{proj_id}/attachments",
            data={"category": "floor_plan"},
            files={"file": ("denied.png", valid_png, "image/png")},
            headers=headers,
        )
        assert deny_res.status_code == 403
    finally:
        main_mod.app.dependency_overrides.clear()


def test_legacy_migration_backup_dry_run_integrity_and_explicit_ownership_policy(
    tmp_path: Path,
) -> None:
    models_dir = tmp_path / "legacy_models"
    db_path = tmp_path / "legacy.db"
    storage = LocalStorageBackend(tmp_path / "storage")

    req = ModelGenerateRequest.model_validate(_two_bedroom_house_payload())
    good_meta = generate_house_model(req, models_dir=models_dir)

    # Create a second corrupted GLB folder to verify integrity check catches it safely
    bad_dir = models_dir / "model-corrupt001"
    bad_dir.mkdir(parents=True)
    (bad_dir / "metadata.json").write_text(
        good_meta.model_copy(update={"model_id": "model-corrupt001"}).model_dump_json(),
        encoding="utf-8",
    )
    (bad_dir / "house.glb").write_bytes(b"CORRUPTED_HEADER")

    db = DatabaseStore(db_path)

    # New user registered BEFORE migration MUST NOT automatically receive legacy models!
    from app.services.auth import hash_password

    target_user = db.create_user(
        email="owner@studio.ai",
        password_hash=hash_password("OwnerStrong!123"),
        display_name="Owner",
    )
    assert db.list_projects_for_user(target_user.id) == []

    # 1. Dry-run without owner verifies integrity without writing DB or backup
    dry = run_legacy_migration(
        db=db,
        models_dir=models_dir,
        storage=storage,
        dry_run=True,
        target_owner_email=None,
    )
    assert dry.dry_run is True
    assert dry.backup_path is None
    assert dry.models_scanned == 2
    assert dry.integrity_verified == 1
    assert len(dry.integrity_failures) == 1
    assert db.list_projects_for_user(target_user.id) == []

    # 2. Apply with explicit target_owner_email creates backup, migrates valid model, preserves source files
    applied = run_legacy_migration(
        db=db,
        models_dir=models_dir,
        storage=storage,
        dry_run=False,
        target_owner_email="owner@studio.ai",
    )
    assert applied.backup_path is not None
    assert Path(applied.backup_path).exists()
    assert applied.models_migrated == 1
    assert (models_dir / good_meta.model_id / "house.glb").exists()
    assert len(db.list_projects_for_user(target_user.id)) == 1
