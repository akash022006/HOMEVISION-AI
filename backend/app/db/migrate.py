"""Safe, idempotent legacy data migration with backup, dry-run, integrity checks, and explicit ownership."""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
from pathlib import Path
import sqlite3

from app.config import get_settings
from app.db.database import DatabaseStore, LEGACY_USER_ID
from app.schemas import LegacyMigrationReportResponse, ModelCustomizationConfig, ModelMetadataResponse
from app.services.storage import StorageBackend, build_storage_backend


def create_sqlite_backup(db_path: Path) -> Path | None:
    """Create a transactional hot backup of the SQLite database prior to migration."""
    if not db_path.exists():
        return None
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    backup_path = db_path.with_name(f"{db_path.name}.bak.{stamp}")
    src = sqlite3.connect(str(db_path))
    dst = sqlite3.connect(str(backup_path))
    try:
        src.backup(dst)
    finally:
        dst.close()
        src.close()
    return backup_path


def run_legacy_migration(
    *,
    db: DatabaseStore,
    models_dir: Path,
    storage: StorageBackend | None = None,
    dry_run: bool = True,
    target_owner_email: str | None = None,
) -> LegacyMigrationReportResponse:
    """Safely migrate legacy disk models and quarantined records with explicit ownership policy.

    Never deletes source files on disk and never silently assigns legacy records to an arbitrary user.
    """
    logs: list[str] = []
    integrity_failures: list[str] = []
    integrity_verified = 0
    models_scanned = 0
    models_migrated = 0

    target_user_id = LEGACY_USER_ID
    resolved_email: str | None = None
    if target_owner_email:
        user_rec = db.get_user_auth_by_email(target_owner_email)
        if user_rec is None or not user_rec["is_active"]:
            raise ValueError(
                f"Target owner account '{target_owner_email}' does not exist or is inactive."
            )
        target_user_id = user_rec["id"]
        resolved_email = user_rec["email"]
        logs.append(f"Explicit target owner resolved: {resolved_email} ({target_user_id}).")
    else:
        logs.append(
            f"No target owner specified; legacy projects stay quarantined under locked '{LEGACY_USER_ID}'."
        )

    backup_path: Path | None = None
    if not dry_run:
        backup_path = create_sqlite_backup(db.db_path)
        if backup_path is not None:
            logs.append(f"SQLite backup created at {backup_path.name}.")

    if not models_dir.exists():
        logs.append(f"Models directory {models_dir} does not exist; 0 disk models scanned.")
    else:
        for folder in sorted(models_dir.iterdir()):
            if not folder.is_dir():
                continue
            meta_path = folder / "metadata.json"
            if not meta_path.exists():
                continue
            models_scanned += 1
            try:
                meta = ModelMetadataResponse.model_validate_json(
                    meta_path.read_text(encoding="utf-8")
                )
            except Exception as exc:
                integrity_failures.append(f"{folder.name}: invalid metadata.json ({exc})")
                continue

            glb_path = folder / "house.glb"
            if not glb_path.exists():
                integrity_failures.append(f"{meta.model_id}: missing house.glb file.")
                continue

            glb_bytes = glb_path.read_bytes()
            if not glb_bytes.startswith(b"glTF"):
                integrity_failures.append(f"{meta.model_id}: invalid GLB magic bytes.")
                continue

            integrity_verified += 1
            existing = db.get_model(meta.model_id)
            if existing is not None:
                # Only reassign if explicitly targeting a real owner and currently quarantined under LEGACY_USER_ID
                if target_owner_email and target_user_id != LEGACY_USER_ID:
                    existing_proj = db.get_project_for_user(f"proj-{meta.model_id}", LEGACY_USER_ID)
                    if existing_proj is not None:
                        logs.append(
                            f"[{'DRY-RUN' if dry_run else 'ASSIGN'}] Reassign legacy model {meta.model_id} -> {resolved_email}."
                        )
                        if not dry_run:
                            with db._lock, db._connect() as conn:
                                conn.execute(
                                    "UPDATE projects SET user_id = ? WHERE id = ? AND user_id = ?",
                                    (target_user_id, f"proj-{meta.model_id}", LEGACY_USER_ID),
                                )
                                conn.execute(
                                    "UPDATE models_3d SET user_id = ? WHERE model_id = ? AND user_id = ?",
                                    (target_user_id, meta.model_id, LEGACY_USER_ID),
                                )
                            models_migrated += 1
                        else:
                            models_migrated += 1
                continue

            custom_path = folder / "customization.json"
            if custom_path.exists() and meta.customization is None:
                try:
                    meta = meta.model_copy(
                        update={
                            "customization": ModelCustomizationConfig.model_validate_json(
                                custom_path.read_text(encoding="utf-8")
                            )
                        }
                    )
                except Exception as exc:
                    integrity_failures.append(f"{meta.model_id}: warning reading customization.json ({exc})")

            req_path = folder / "request.json"
            req_json = req_path.read_text(encoding="utf-8") if req_path.exists() else None
            glb_object_key: str | None = None

            if dry_run:
                logs.append(
                    f"[DRY-RUN] Would import {meta.model_id} ({len(glb_bytes)} bytes) for owner {target_user_id}."
                )
                models_migrated += 1
            else:
                if storage is not None:
                    glb_object_key = f"users/{target_user_id}/projects/proj-{meta.model_id}/glb_model/{meta.model_id}.glb"
                    info = storage.put_bytes(glb_object_key, glb_bytes, "model/gltf-binary")
                    proj_id = db.upsert_model(
                        meta,
                        request_json=req_json,
                        user_id=target_user_id,
                        glb_object_key=glb_object_key,
                    )
                    db.register_storage_object(
                        object_key=info.object_key,
                        owner_user_id=target_user_id,
                        project_id=proj_id,
                        category="glb_model",
                        original_filename=f"{meta.model_id}.glb",
                        content_type="model/gltf-binary",
                        size_bytes=len(glb_bytes),
                        sha256=hashlib.sha256(glb_bytes).hexdigest(),
                        storage_backend=info.backend_name,
                    )
                else:
                    db.upsert_model(meta, request_json=req_json, user_id=target_user_id)
                models_migrated += 1
                logs.append(f"Migrated {meta.model_id} into SQLite (source files preserved on disk).")

    rollback_note = (
        f"To roll back, stop the backend and copy '{backup_path.name}' back over '{db.db_path.name}'. "
        "Source files under generated_models/ are never deleted by migration."
        if backup_path is not None
        else "Dry-run made zero database or storage modifications. Real runs create a timestamped .bak SQLite copy before applying."
    )

    return LegacyMigrationReportResponse(
        dry_run=dry_run,
        db_path=str(db.db_path),
        backup_path=str(backup_path) if backup_path else None,
        target_owner_user_id=target_user_id,
        target_owner_email=resolved_email,
        models_scanned=models_scanned,
        models_migrated=models_migrated,
        integrity_verified=integrity_verified,
        integrity_failures=integrity_failures,
        logs=logs,
        rollback_instructions=rollback_note,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="HOMEVISION AI Safe Legacy SQLite & Storage Migration")
    parser.add_argument("--apply", action="store_true", help="Apply migration (default is dry-run).")
    parser.add_argument(
        "--target-owner-email",
        default=None,
        help="Explicit existing user email to assign legacy models to.",
    )
    args = parser.parse_args()
    settings = get_settings()
    db = DatabaseStore(settings.db_path)
    storage = build_storage_backend(settings)
    report = run_legacy_migration(
        db=db,
        models_dir=settings.models_dir,
        storage=storage,
        dry_run=not args.apply,
        target_owner_email=args.target_owner_email,
    )
    print(report.model_dump_json(indent=2))


if __name__ == "__main__":
    main()
