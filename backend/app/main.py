"""FastAPI entrypoint for HOMEVISION AI backend (Auth, Projects, Storage, 3D, AI, Reports)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import secrets
import shutil
import uuid

from fastapi import Body, Depends, FastAPI, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse

from .config import get_settings
from .db import DatabaseStore, run_legacy_migration
from .schemas import (
    AIChatRequest,
    AIChatResponse,
    ArchitecturalAnalysisRequest,
    ArchitecturalInsightsResponse,
    ArchitecturalReportResponse,
    AuthTokenResponse,
    ChatMessageRecord,
    CleanupOrphansResponse,
    ExportCustomizedModelResponse,
    FloorPlanAnalysisResponse,
    InteriorDesignRequest,
    InteriorDesignResponse,
    LegacyMigrationReportResponse,
    LegacyMigrationRequest,
    LoginRequest,
    LogoutResponse,
    MigrationStatusResponse,
    ModelCustomizationConfig,
    ModelGenerateRequest,
    ModelMetadataResponse,
    OCRRecognitionResponse,
    ProjectCreateRequest,
    ProjectResponse,
    ProjectStorageListResponse,
    ProjectUpdateRequest,
    RefreshRequest,
    RegisterRequest,
    StoredObjectResponse,
    UserProfileResponse,
    VisualizationRequest,
    VisualizationResponse,
)
from .services.ai import (
    AIProvider,
    AIProviderConfigurationError,
    AIProviderError,
    AIProviderTimeoutError,
    build_ai_provider,
)
from .services.ai.architectural_assistant import analyze_architecture_with_ai
from .services.ai.chat_service import run_chat_turn_with_ai
from .services.ai.interior_designer import generate_interior_design_with_ai
from .services.ai.visualization_assistant import generate_visualization_with_ai
from .services.analyzer import analyze_floor_plan_bytes
from .services.auth import (
    CSRF_COOKIE_NAME,
    REFRESH_COOKIE_NAME,
    SlidingWindowRateLimiter,
    clear_auth_cookies,
    create_access_token,
    decode_access_token,
    extract_access_token_from_request,
    generate_refresh_token_pair,
    hash_password,
    hash_token,
    normalize_email,
    set_auth_cookies,
    validate_password_strength,
    verify_cookie_csrf,
    verify_password,
)
from .services.house_generator import (
    GeometryValidationError,
    export_customized_model,
    generate_house_model,
    load_model_customization,
    load_model_metadata,
    resolve_model_glb_path,
    save_model_customization,
)
from .services.ocr import DefaultOCRExtractor, build_ocr_extractor
from .services.recognition import recognize_floor_plan_bytes
from .services.report_generator import generate_architectural_report, generate_report_pdf_bytes
from .services.storage import (
    StorageBackend,
    StorageError,
    StorageNotFoundError,
    StoragePermissionError,
    StorageSecurityError,
    StorageValidationError,
    build_storage_backend,
    build_unique_object_key,
    validate_object_key,
    validate_upload_payload,
)

ALLOWED_EXTENSIONS = {".jpg", ".jpeg", ".png"}
ALLOWED_MIME_TYPES = {"image/jpeg", "image/png"}

settings = get_settings()
_db_cache: dict[str, DatabaseStore] = {}
_storage_cache: dict[str, StorageBackend] = {}
_rate_limiter = SlidingWindowRateLimiter(window_seconds=60)


def get_db_store() -> DatabaseStore:
    """Return a SQLite DatabaseStore aligned with the active settings.db_path."""
    key = str(settings.db_path)
    if key not in _db_cache:
        store = DatabaseStore(settings.db_path)
        store.migrate_from_files(settings.models_dir)
        _db_cache[key] = store
    return _db_cache[key]


def get_storage_backend() -> StorageBackend:
    """Return active storage backend (local disk or S3-compatible)."""
    key = f"{settings.storage_backend}:{settings.storage_dir}:{settings.s3_bucket}:{settings.s3_endpoint_url}"
    if key not in _storage_cache:
        _storage_cache[key] = build_storage_backend(settings)
    return _storage_cache[key]


def get_ai_provider() -> AIProvider:
    """Build configured AI provider, translating missing credentials into HTTP 503."""
    try:
        return build_ai_provider(settings)
    except AIProviderConfigurationError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


def _client_rate_key(request: Request, action: str) -> str:
    host = request.client.host if request.client and request.client.host else "unknown"
    return f"{action}:{host}"


def get_current_user(
    request: Request,
    db: DatabaseStore = Depends(get_db_store),
) -> UserProfileResponse:
    """Authenticate caller via Bearer JWT or HttpOnly cookie + CSRF verification."""
    token, used_cookie = extract_access_token_from_request(request)
    if not token:
        raise HTTPException(status_code=401, detail="Authentication required.")
    if used_cookie:
        verify_cookie_csrf(request)
    payload = decode_access_token(token, settings)
    user = db.get_user_by_id(payload["sub"])
    if user is None:
        raise HTTPException(status_code=401, detail="User session is invalid or inactive.")
    return user


def _load_owned_model_context_or_404(
    model_id: str,
    current_user: UserProfileResponse,
    db: DatabaseStore,
) -> tuple[ModelMetadataResponse, ModelCustomizationConfig, str]:
    """Load model & customization ONLY if current_user owns the project/model."""
    verified = db.verify_model_owner(model_id, current_user.id)
    if verified is None:
        raise HTTPException(status_code=404, detail="Model or resource not found.")
    meta, project_id = verified
    # Refresh file-backed metadata if present on local disk
    disk_meta = load_model_metadata(settings.models_dir, model_id)
    if disk_meta is not None:
        meta = disk_meta
    customization = (
        db.get_customization(model_id)
        or load_model_customization(settings.models_dir, model_id)
        or ModelCustomizationConfig()
    )
    return meta, customization, project_id


def _issue_session_tokens(
    *,
    response: Response,
    user: UserProfileResponse,
    db: DatabaseStore,
) -> AuthTokenResponse:
    access_token = create_access_token(user_id=user.id, email=user.email, settings=settings)
    token_id, raw_refresh, refresh_hash = generate_refresh_token_pair()
    family_id = f"fam-{uuid.uuid4().hex[:12]}"
    expires_at = (
        datetime.now(timezone.utc) + timedelta(days=settings.refresh_token_expire_days)
    ).isoformat()
    db.create_refresh_token(
        token_id=token_id,
        user_id=user.id,
        family_id=family_id,
        token_hash=refresh_hash,
        expires_at=expires_at,
    )
    csrf_token = secrets.token_urlsafe(32)
    set_auth_cookies(
        response,
        access_token=access_token,
        refresh_token=raw_refresh,
        csrf_token=csrf_token,
        settings=settings,
    )
    return AuthTokenResponse(
        access_token=access_token,
        expires_in_seconds=settings.access_token_expire_minutes * 60,
        user=user,
    )


def _handle_storage_error(exc: StorageError) -> HTTPException:
    if isinstance(exc, StorageSecurityError):
        return HTTPException(status_code=400, detail=str(exc))
    if isinstance(exc, StorageValidationError):
        return HTTPException(status_code=400, detail=str(exc))
    if isinstance(exc, StoragePermissionError):
        return HTTPException(status_code=403, detail=str(exc))
    if isinstance(exc, StorageNotFoundError):
        return HTTPException(status_code=404, detail="Stored object not found.")
    return HTTPException(status_code=500, detail="Storage operation failed.")


app = FastAPI(
    title="HOMEVISION AI API",
    version="0.2.0",
    description="Authenticated multi-user 2D/3D architectural workspace, AI design intelligence, reports, and cloud/local object storage.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=list(settings.cors_origins),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health_check() -> dict[str, str]:
    """Liveness check endpoint."""
    return {
        "status": "ok",
        "ocr_engine": settings.ocr_engine,
        "storage_backend": settings.storage_backend,
    }


# --- Step 10 Module 1: Authentication Endpoints ---


@app.post("/api/auth/register", response_model=AuthTokenResponse, status_code=201)
def register_user(
    request: Request,
    response: Response,
    payload: RegisterRequest,
    db: DatabaseStore = Depends(get_db_store),
) -> AuthTokenResponse:
    """Register a new user with scrypt-hashed password and set HttpOnly JWT + refresh cookies."""
    _rate_limiter.check(_client_rate_key(request, "register"), settings.auth_rate_limit_per_minute)
    try:
        email = normalize_email(payload.email)
        validate_password_strength(payload.password)
        pw_hash = hash_password(payload.password)
        user = db.create_user(
            email=email,
            password_hash=pw_hash,
            display_name=payload.display_name,
        )
    except ValueError as exc:
        msg = str(exc)
        status_code = 409 if "already exists" in msg.lower() else 422
        raise HTTPException(status_code=status_code, detail=msg) from exc

    return _issue_session_tokens(response=response, user=user, db=db)


@app.post("/api/auth/login", response_model=AuthTokenResponse)
def login_user(
    request: Request,
    response: Response,
    payload: LoginRequest,
    db: DatabaseStore = Depends(get_db_store),
) -> AuthTokenResponse:
    """Verify credentials, enforce rate limiting, and issue JWT + refresh cookies."""
    _rate_limiter.check(_client_rate_key(request, "login"), settings.auth_rate_limit_per_minute)
    try:
        email = normalize_email(payload.email)
    except ValueError as exc:
        raise HTTPException(status_code=401, detail="Invalid email or password.") from exc

    user_row = db.get_user_auth_by_email(email)
    if (
        user_row is None
        or not user_row["is_active"]
        or not verify_password(payload.password, user_row["password_hash"])
    ):
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    user = UserProfileResponse(
        id=user_row["id"],
        email=user_row["email"],
        display_name=user_row["display_name"],
        role=user_row["role"],
        created_at=user_row["created_at"],
    )
    return _issue_session_tokens(response=response, user=user, db=db)


@app.post("/api/auth/refresh", response_model=AuthTokenResponse)
def refresh_session(
    request: Request,
    response: Response,
    payload: RefreshRequest | None = Body(default=None),
    db: DatabaseStore = Depends(get_db_store),
) -> AuthTokenResponse:
    """Atomically rotate refresh token; detect replay/concurrent reuse and revoke family."""
    _rate_limiter.check(_client_rate_key(request, "refresh"), settings.auth_rate_limit_per_minute * 2)

    cookie_refresh = request.cookies.get(REFRESH_COOKIE_NAME)
    body_refresh = payload.refresh_token if payload else None
    raw_refresh = cookie_refresh or body_refresh

    if cookie_refresh and not (payload and payload.refresh_token):
        verify_cookie_csrf(request)

    if not raw_refresh:
        clear_auth_cookies(response)
        raise HTTPException(status_code=401, detail="Refresh token missing.")

    new_token_id, new_raw_refresh, new_hash = generate_refresh_token_pair()
    new_expires_at = (
        datetime.now(timezone.utc) + timedelta(days=settings.refresh_token_expire_days)
    ).isoformat()
    status, user, _family_id = db.rotate_refresh_token(
        presented_token_hash=hash_token(raw_refresh),
        new_token_id=new_token_id,
        new_token_hash=new_hash,
        new_expires_at=new_expires_at,
    )

    if status != "ok" or user is None:
        clear_auth_cookies(response)
        detail = (
            "Refresh token replay detected; session family revoked."
            if status == "revoked_reuse"
            else "Invalid or expired refresh token."
        )
        raise HTTPException(status_code=401, detail=detail)

    new_access = create_access_token(user_id=user.id, email=user.email, settings=settings)
    csrf_token = secrets.token_urlsafe(32)
    set_auth_cookies(
        response,
        access_token=new_access,
        refresh_token=new_raw_refresh,
        csrf_token=csrf_token,
        settings=settings,
    )
    return AuthTokenResponse(
        access_token=new_access,
        expires_in_seconds=settings.access_token_expire_minutes * 60,
        user=user,
    )


@app.post("/api/auth/logout", response_model=LogoutResponse)
def logout_user(
    request: Request,
    response: Response,
    payload: RefreshRequest | None = Body(default=None),
    db: DatabaseStore = Depends(get_db_store),
) -> LogoutResponse:
    """Revoke presented refresh token and clear authentication/CSRF cookies."""
    auth_header = request.headers.get("authorization", "").strip()
    if not auth_header and request.cookies.get(CSRF_COOKIE_NAME):
        verify_cookie_csrf(request)

    raw_refresh = request.cookies.get(REFRESH_COOKIE_NAME) or (
        payload.refresh_token if payload else None
    )
    if raw_refresh:
        db.revoke_refresh_token_by_hash(hash_token(raw_refresh))
    clear_auth_cookies(response)
    return LogoutResponse(logged_out=True)


@app.get("/api/auth/session")
def get_auth_session_status(
    request: Request,
    db: DatabaseStore = Depends(get_db_store),
) -> dict[str, object]:
    """Check current session status without emitting HTTP 401 for anonymous SPA boots."""
    token, _ = extract_access_token_from_request(request)
    if token:
        try:
            payload = decode_access_token(token, settings)
            user = db.get_user_by_id(payload["sub"])
            if user is not None:
                return {"authenticated": True, "user": user, "can_refresh": False}
        except HTTPException:
            pass
    has_refresh = bool(request.cookies.get(REFRESH_COOKIE_NAME))
    return {"authenticated": False, "user": None, "can_refresh": has_refresh}


@app.get("/api/auth/me", response_model=UserProfileResponse)
def get_current_user_profile(
    current_user: UserProfileResponse = Depends(get_current_user),
) -> UserProfileResponse:
    """Return currently authenticated user's profile."""
    return current_user


# --- Step 10 Module 4: Multi-User Project Management Endpoints ---


@app.get("/api/projects", response_model=list[ProjectResponse])
def list_user_projects(
    include_archived: bool = Query(default=False),
    status: str | None = Query(default=None),
    q: str | None = Query(default=None),
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
) -> list[ProjectResponse]:
    """List only projects owned by the authenticated user."""
    return db.list_projects_for_user(
        current_user.id,
        include_archived=include_archived,
        status=status,
        search=q,
    )


@app.post("/api/projects", response_model=ProjectResponse, status_code=201)
def create_user_project(
    payload: ProjectCreateRequest,
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
) -> ProjectResponse:
    """Create a new project owned by the authenticated user."""
    return db.create_project(
        user_id=current_user.id,
        name=payload.name,
        house_type=payload.house_type,
        floors=payload.floors,
        summary=payload.summary,
        status="draft",
    )


@app.get("/api/projects/{project_id}", response_model=ProjectResponse)
def get_user_project(
    project_id: str,
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
) -> ProjectResponse:
    """Fetch project details ONLY if owned by the authenticated user."""
    proj = db.get_project_for_user(project_id, current_user.id)
    if proj is None:
        raise HTTPException(status_code=404, detail="Project not found.")
    return proj


@app.patch("/api/projects/{project_id}", response_model=ProjectResponse)
def update_user_project(
    project_id: str,
    payload: ProjectUpdateRequest,
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
) -> ProjectResponse:
    """Rename or update an owned project."""
    updated = db.update_project_for_user(
        project_id,
        current_user.id,
        name=payload.name,
        house_type=payload.house_type,
        floors=payload.floors,
        summary=payload.summary,
        status=payload.status,
    )
    if updated is None:
        raise HTTPException(status_code=404, detail="Project not found.")
    return updated


@app.post("/api/projects/{project_id}/duplicate", response_model=ProjectResponse, status_code=201)
def duplicate_user_project(
    project_id: str,
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
    storage: StorageBackend = Depends(get_storage_backend),
) -> ProjectResponse:
    """Duplicate an owned project along with its floor plans, 3D model, and customization."""
    source = db.get_project_for_user(project_id, current_user.id)
    if source is None:
        raise HTTPException(status_code=404, detail="Project not found.")

    dup_proj = db.create_project(
        user_id=current_user.id,
        name=f"{source.name} (Copy)",
        house_type=source.house_type,
        floors=source.floors,
        summary=source.summary,
        status="draft" if not source.model_id else "completed",
    )

    if source.model_id:
        old_meta = db.get_model(source.model_id)
        if old_meta is not None:
            new_model_id = f"model-{uuid.uuid4().hex[:12]}"
            old_dir = settings.models_dir / Path(source.model_id).name
            new_dir = settings.models_dir / new_model_id
            new_dir.mkdir(parents=True, exist_ok=True)
            req_json: str | None = None
            glb_key: str | None = None

            if (old_dir / "request.json").exists():
                req_json = (old_dir / "request.json").read_text(encoding="utf-8")
                (new_dir / "request.json").write_text(req_json, encoding="utf-8")
            else:
                fp_rows = db.get_floor_plan_requests_for_project(project_id, current_user.id)
                if fp_rows:
                    req_json = fp_rows[0]["request_json"]

            old_glb = old_dir / "house.glb"
            new_glb = new_dir / "house.glb"
            if old_glb.exists():
                glb_bytes = old_glb.read_bytes()
                new_glb.write_bytes(glb_bytes)
                glb_key = build_unique_object_key(
                    user_id=current_user.id,
                    project_id=dup_proj.id,
                    category="glb_model",
                    ext=".glb",
                )
                info = storage.put_bytes(glb_key, glb_bytes, "model/gltf-binary")
                db.register_storage_object(
                    object_key=info.object_key,
                    owner_user_id=current_user.id,
                    project_id=dup_proj.id,
                    category="glb_model",
                    original_filename=f"{new_model_id}.glb",
                    content_type="model/gltf-binary",
                    size_bytes=len(glb_bytes),
                    sha256=hashlib.sha256(glb_bytes).hexdigest(),
                    storage_backend=info.backend_name,
                )

            cloned_meta = old_meta.model_copy(
                update={
                    "model_id": new_model_id,
                    "project_name": dup_proj.name,
                    "glb_path": str(new_glb),
                    "download_url": f"/api/models/{new_model_id}/download",
                    "created_at": datetime.now(timezone.utc).isoformat(),
                }
            )
            (new_dir / "metadata.json").write_text(cloned_meta.model_dump_json(indent=2), encoding="utf-8")
            if cloned_meta.customization is not None:
                (new_dir / "customization.json").write_text(
                    cloned_meta.customization.model_dump_json(indent=2),
                    encoding="utf-8",
                )
            db.upsert_model(
                cloned_meta,
                request_json=req_json,
                user_id=current_user.id,
                project_id=dup_proj.id,
                glb_object_key=glb_key,
            )

    refreshed = db.get_project_for_user(dup_proj.id, current_user.id)
    return refreshed or dup_proj


@app.post("/api/projects/{project_id}/archive", response_model=ProjectResponse)
def archive_user_project(
    project_id: str,
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
) -> ProjectResponse:
    """Archive an owned project without deleting files."""
    archived = db.archive_project_for_user(project_id, current_user.id)
    if archived is None:
        raise HTTPException(status_code=404, detail="Project not found.")
    return archived


@app.post("/api/projects/{project_id}/restore", response_model=ProjectResponse)
def restore_user_project(
    project_id: str,
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
) -> ProjectResponse:
    """Restore an archived project to its previous active status."""
    restored = db.restore_project_for_user(project_id, current_user.id)
    if restored is None:
        raise HTTPException(status_code=404, detail="Project not found.")
    return restored


@app.delete("/api/projects/{project_id}")
def delete_user_project(
    project_id: str,
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
    storage: StorageBackend = Depends(get_storage_backend),
) -> dict[str, object]:
    """Safely delete an owned project and clean up all associated GLB files & storage objects."""
    deleted, model_ids, storage_keys = db.delete_project_for_user(project_id, current_user.id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Project not found.")

    for mid in model_ids:
        folder = settings.models_dir / Path(mid).name
        if folder.exists():
            shutil.rmtree(folder, ignore_errors=True)
    for key in storage_keys:
        try:
            storage.delete_object(key)
        except StorageError:
            pass
    return {"deleted": True, "project_id": project_id, "removed_models": len(model_ids)}


# --- Step 10 Module 5: Storage Abstraction Endpoints ---


@app.post("/api/storage/projects/{project_id}/attachments", response_model=StoredObjectResponse, status_code=201)
async def upload_project_storage_object(
    project_id: str,
    file: UploadFile = File(...),
    category: str = Form(default="attachment"),
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
    storage: StorageBackend = Depends(get_storage_backend),
) -> StoredObjectResponse:
    """Validate and upload a file for an owned project using safe unique keys."""
    if db.get_project_for_user(project_id, current_user.id) is None:
        raise HTTPException(status_code=404, detail="Project not found.")

    raw_bytes = await file.read()
    try:
        clean_name, ext, canonical_mime = validate_upload_payload(
            filename=file.filename or "",
            content_type=file.content_type,
            data=raw_bytes,
            category=category,
            max_bytes=settings.max_upload_bytes,
        )
        key = build_unique_object_key(
            user_id=current_user.id,
            project_id=project_id,
            category=category,
            ext=ext,
        )
        info = storage.put_bytes(key, raw_bytes, canonical_mime)
    except StorageError as exc:
        raise _handle_storage_error(exc) from exc

    return db.register_storage_object(
        object_key=info.object_key,
        owner_user_id=current_user.id,
        project_id=project_id,
        category=category,
        original_filename=clean_name,
        content_type=canonical_mime,
        size_bytes=info.size_bytes,
        sha256=info.sha256,
        storage_backend=info.backend_name,
    )


@app.get("/api/storage/projects/{project_id}/objects", response_model=ProjectStorageListResponse)
def list_project_storage_objects(
    project_id: str,
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
) -> ProjectStorageListResponse:
    """List stored objects belonging to an owned project."""
    if db.get_project_for_user(project_id, current_user.id) is None:
        raise HTTPException(status_code=404, detail="Project not found.")
    return ProjectStorageListResponse(
        project_id=project_id,
        objects=db.list_storage_objects_for_project(project_id, current_user.id),
    )


@app.get("/api/storage/objects/{object_key:path}")
def download_storage_object(
    object_key: str,
    mode: str = Query(default="stream", pattern="^(stream|signed)$"),
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
    storage: StorageBackend = Depends(get_storage_backend),
):
    """Download an owned storage object via safe stream or S3 presigned URL."""
    try:
        validated_key = validate_object_key(object_key)
    except StorageError as exc:
        raise _handle_storage_error(exc) from exc

    record = db.get_storage_object_for_user(validated_key, current_user.id)
    if record is None:
        raise HTTPException(status_code=404, detail="Stored object not found.")

    try:
        signed_url = storage.get_signed_url(validated_key, expires_in=settings.s3_presign_ttl_seconds)
        if signed_url:
            if mode == "signed":
                return JSONResponse({"signed_url": signed_url, "expires_in": settings.s3_presign_ttl_seconds})
            return RedirectResponse(url=signed_url, status_code=307)
        data = storage.get_bytes(validated_key)
    except StorageError as exc:
        raise _handle_storage_error(exc) from exc

    return Response(
        content=data,
        media_type=record.content_type,
        headers={
            "Content-Disposition": f'attachment; filename="{record.original_filename}"',
            "X-Content-Type-Options": "nosniff",
        },
    )


@app.delete("/api/storage/objects/{object_key:path}")
def delete_storage_object(
    object_key: str,
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
    storage: StorageBackend = Depends(get_storage_backend),
) -> dict[str, object]:
    """Delete an owned object from storage and metadata registry."""
    try:
        validated_key = validate_object_key(object_key)
    except StorageError as exc:
        raise _handle_storage_error(exc) from exc

    if db.get_storage_object_for_user(validated_key, current_user.id) is None:
        raise HTTPException(status_code=404, detail="Stored object not found.")

    try:
        storage.delete_object(validated_key)
    except StorageError as exc:
        raise _handle_storage_error(exc) from exc

    db.delete_storage_object_for_user(validated_key, current_user.id)
    return {"deleted": True, "object_key": validated_key}


@app.post("/api/storage/cleanup-orphans", response_model=CleanupOrphansResponse)
def cleanup_user_orphan_storage_objects(
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
    storage: StorageBackend = Depends(get_storage_backend),
) -> CleanupOrphansResponse:
    """Remove orphaned storage objects under current user's namespace not referenced in DB."""
    prefix = f"users/{current_user.id}/"
    known_keys = db.list_user_storage_keys(current_user.id)
    removed: list[str] = []
    try:
        existing_keys = storage.list_keys(prefix=prefix)
        for key in existing_keys:
            if key not in known_keys:
                if storage.delete_object(key):
                    removed.append(key)
    except StorageError as exc:
        raise _handle_storage_error(exc) from exc
    return CleanupOrphansResponse(removed_files=len(removed), removed_keys=removed)


# --- Floor Plan OpenCV Analysis (Protected) ---


async def _read_and_validate_raster_upload(file: UploadFile) -> tuple[str, bytes]:
    filename = file.filename or "uploaded-image"
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file format '{ext or 'unknown'}'. Only JPG, JPEG, and PNG images are accepted.",
        )

    content_type = (file.content_type or "").lower()
    if content_type and content_type not in ALLOWED_MIME_TYPES:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported MIME type '{content_type}'. Expected image/jpeg or image/png.",
        )

    payload = await file.read()
    if not payload:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    if len(payload) > settings.max_upload_bytes:
        max_mb = settings.max_upload_bytes // (1024 * 1024)
        raise HTTPException(
            status_code=413,
            detail=f"File exceeds the {max_mb} MB maximum upload limit.",
        )
    return filename, payload


def get_ocr_extractor_override() -> object | None:
    """Optional dependency hook for injecting custom OCRExtractor instances in tests."""
    return None


@app.post("/api/analyze-floor-plan", response_model=FloorPlanAnalysisResponse)
async def analyze_floor_plan(
    file: UploadFile = File(...),
    current_user: UserProfileResponse = Depends(get_current_user),
) -> FloorPlanAnalysisResponse:
    """Validate an uploaded JPG/JPEG/PNG floor plan and run OpenCV analysis."""
    filename, payload = await _read_and_validate_raster_upload(file)
    try:
        ocr_extractor = DefaultOCRExtractor(engine_name=settings.ocr_engine)
        return analyze_floor_plan_bytes(payload, filename=filename, ocr_extractor=ocr_extractor)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/ocr/recognize", response_model=OCRRecognitionResponse)
async def recognize_floor_plan_ocr(
    file: UploadFile = File(...),
    ocr_engine: str = Form(default="auto"),
    project_id: str | None = Form(default=None),
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
    extractor_override: object | None = Depends(get_ocr_extractor_override),
) -> OCRRecognitionResponse:
    """Run preprocessing, modular OCR, room/wall/opening recognition, and scale calibration analysis."""
    if project_id:
        if db.get_project_for_user(project_id, current_user.id) is None:
            raise HTTPException(status_code=404, detail="Project not found.")

    filename, payload = await _read_and_validate_raster_upload(file)
    extractor = extractor_override or build_ocr_extractor(
        engine_name=ocr_engine,
        gemini_api_key=settings.gemini_api_key,
        gemini_model=settings.gemini_model,
    )
    try:
        return recognize_floor_plan_bytes(
            payload,
            filename=filename,
            ocr_extractor=extractor,  # type: ignore[arg-type]
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


# --- Protected 3D Models, Customization & Export ---


@app.get("/api/models", response_model=list[ModelMetadataResponse])
def list_models(
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
) -> list[ModelMetadataResponse]:
    """List only 3D house models owned by the authenticated user."""
    return db.list_models_for_user(current_user.id)


@app.post("/api/models/generate", response_model=ModelMetadataResponse)
def generate_model(
    payload: ModelGenerateRequest,
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
    storage: StorageBackend = Depends(get_storage_backend),
) -> ModelMetadataResponse:
    """Validate 2D floor plan geometry, build a 3D GLB model, and persist under current_user ownership."""
    if payload.project_id:
        if db.get_project_for_user(payload.project_id, current_user.id) is None:
            raise HTTPException(status_code=404, detail="Target project not found.")

    try:
        meta = generate_house_model(payload, models_dir=settings.models_dir)
    except GeometryValidationError as exc:
        raise HTTPException(
            status_code=422,
            detail={"message": "Invalid floor-plan geometry.", "errors": exc.errors},
        ) from exc

    # Make model folder & DB ownership cleanly bound to current_user (handle shared geometry hash collisions)
    existing_proj = db.verify_model_owner(meta.model_id, current_user.id)
    if existing_proj is None and db.get_model(meta.model_id) is not None:
        # Another user already owns this exact geometry hash -> isolate copy under a fresh unique model_id
        unique_id = f"model-{uuid.uuid4().hex[:12]}"
        old_dir = settings.models_dir / Path(meta.model_id).name
        new_dir = settings.models_dir / unique_id
        shutil.copytree(old_dir, new_dir, dirs_exist_ok=True)
        meta = meta.model_copy(
            update={
                "model_id": unique_id,
                "glb_path": str(new_dir / "house.glb"),
                "download_url": f"/api/models/{unique_id}/download",
            }
        )
        (new_dir / "metadata.json").write_text(meta.model_dump_json(indent=2), encoding="utf-8")

    project_id = db.upsert_model(
        meta,
        request_json=payload.model_dump_json(),
        user_id=current_user.id,
        project_id=payload.project_id,
    )

    glb_file = Path(meta.glb_path)
    if glb_file.exists():
        glb_bytes = glb_file.read_bytes()
        obj_key = build_unique_object_key(
            user_id=current_user.id,
            project_id=project_id,
            category="glb_model",
            ext=".glb",
        )
        info = storage.put_bytes(obj_key, glb_bytes, "model/gltf-binary")
        db.register_storage_object(
            object_key=info.object_key,
            owner_user_id=current_user.id,
            project_id=project_id,
            category="glb_model",
            original_filename=f"{meta.model_id}.glb",
            content_type="model/gltf-binary",
            size_bytes=info.size_bytes,
            sha256=info.sha256,
            storage_backend=info.backend_name,
        )
        db.upsert_model(
            meta,
            request_json=None,
            user_id=current_user.id,
            project_id=project_id,
            glb_object_key=info.object_key,
        )

    return meta


@app.get("/api/models/{model_id}", response_model=ModelMetadataResponse)
def get_model_metadata(
    model_id: str,
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
) -> ModelMetadataResponse:
    """Retrieve metadata for an owned 3D house model."""
    meta, _, _ = _load_owned_model_context_or_404(model_id, current_user, db)
    return meta


@app.get("/api/models/{model_id}/download")
def download_model_glb(
    model_id: str,
    variant: str = Query(default="default", pattern="^(default|customized)$"),
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
) -> FileResponse:
    """Download the exported GLB file for an owned 3D house model."""
    _load_owned_model_context_or_404(model_id, current_user, db)
    glb_path = resolve_model_glb_path(settings.models_dir, model_id, variant=variant)
    if glb_path is None:
        raise HTTPException(status_code=404, detail="GLB model not found.")
    suffix = "-customized" if variant == "customized" else ""
    return FileResponse(
        path=glb_path,
        media_type="model/gltf-binary",
        filename=f"{Path(model_id).name}{suffix}.glb",
        headers={"X-Content-Type-Options": "nosniff"},
    )


@app.get("/api/models/{model_id}/customization", response_model=ModelCustomizationConfig)
def get_model_customization(
    model_id: str,
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
) -> ModelCustomizationConfig:
    """Retrieve saved customization configuration for an owned model."""
    _, customization, _ = _load_owned_model_context_or_404(model_id, current_user, db)
    return customization


@app.put("/api/models/{model_id}/customization", response_model=ModelMetadataResponse)
def put_model_customization(
    model_id: str,
    payload: ModelCustomizationConfig,
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
) -> ModelMetadataResponse:
    """Validate and save customization configuration for an owned generated 3D model."""
    _load_owned_model_context_or_404(model_id, current_user, db)
    try:
        updated = save_model_customization(settings.models_dir, model_id, payload)
    except GeometryValidationError as exc:
        raise HTTPException(
            status_code=422,
            detail={"message": "Invalid customization geometry.", "errors": exc.errors},
        ) from exc
    if updated is None:
        raise HTTPException(status_code=404, detail="Model not found.")
    if updated.customization is not None:
        db.save_customization(model_id, updated.customization)
    return updated


@app.post("/api/models/{model_id}/export", response_model=ExportCustomizedModelResponse)
def export_customized_glb(
    model_id: str,
    payload: ModelCustomizationConfig | None = Body(default=None),
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
    storage: StorageBackend = Depends(get_storage_backend),
) -> ExportCustomizedModelResponse:
    """Rebuild and export a customized GLB for an owned model and persist to storage."""
    _, _, project_id = _load_owned_model_context_or_404(model_id, current_user, db)
    try:
        exported = export_customized_model(
            settings.models_dir,
            model_id,
            customization_override=payload,
        )
    except GeometryValidationError as exc:
        raise HTTPException(
            status_code=422,
            detail={"message": "Invalid customization geometry.", "errors": exc.errors},
        ) from exc
    if exported is None:
        raise HTTPException(status_code=404, detail="Model or source geometry not found.")

    db.save_customization(model_id, exported.customization)
    glb_path = Path(exported.glb_path)
    if glb_path.exists():
        data = glb_path.read_bytes()
        obj_key = build_unique_object_key(
            user_id=current_user.id,
            project_id=project_id,
            category="customized_glb",
            ext=".glb",
        )
        info = storage.put_bytes(obj_key, data, "model/gltf-binary")
        db.register_storage_object(
            object_key=info.object_key,
            owner_user_id=current_user.id,
            project_id=project_id,
            category="customized_glb",
            original_filename=f"{model_id}-customized.glb",
            content_type="model/gltf-binary",
            size_bytes=info.size_bytes,
            sha256=info.sha256,
            storage_backend=info.backend_name,
        )
        db.set_customized_glb_object_key(model_id, info.object_key)
    return exported


# --- Step 9/10: Protected AI Architectural Intelligence, Reports & Migration ---


def _handle_ai_exception(exc: AIProviderError) -> HTTPException:
    if isinstance(exc, AIProviderConfigurationError):
        return HTTPException(status_code=503, detail=str(exc))
    if isinstance(exc, AIProviderTimeoutError):
        return HTTPException(status_code=504, detail=str(exc))
    return HTTPException(status_code=502, detail=str(exc))


@app.post("/api/models/{model_id}/ai/analyze", response_model=ArchitecturalInsightsResponse)
def ai_analyze_architecture(
    model_id: str,
    payload: ArchitecturalAnalysisRequest = Body(default_factory=ArchitecturalAnalysisRequest),
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
    provider: AIProvider = Depends(get_ai_provider),
) -> ArchitecturalInsightsResponse:
    """Analyze owned floor-plan & 3D geometry and return grounded layout & circulation insights."""
    meta, customization, _ = _load_owned_model_context_or_404(model_id, current_user, db)
    try:
        return analyze_architecture_with_ai(
            metadata=meta,
            customization=customization,
            request=payload,
            provider=provider,
        )
    except AIProviderError as exc:
        raise _handle_ai_exception(exc) from exc


@app.post("/api/models/{model_id}/ai/interior", response_model=InteriorDesignResponse)
def ai_interior_design(
    model_id: str,
    payload: InteriorDesignRequest = Body(default_factory=InteriorDesignRequest),
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
    provider: AIProvider = Depends(get_ai_provider),
) -> InteriorDesignResponse:
    """Generate theme-based interior design & validated furniture preview proposals for an owned model."""
    meta, customization, _ = _load_owned_model_context_or_404(model_id, current_user, db)
    if payload.room_id and payload.room_id not in {r.id for r in meta.rooms}:
        raise HTTPException(status_code=422, detail=f"Unknown room_id '{payload.room_id}'.")
    try:
        return generate_interior_design_with_ai(
            models_dir=settings.models_dir,
            metadata=meta,
            current_customization=customization,
            request=payload,
            provider=provider,
        )
    except AIProviderError as exc:
        raise _handle_ai_exception(exc) from exc


@app.post("/api/models/{model_id}/ai/visualize", response_model=VisualizationResponse)
def ai_visualization_assistant(
    model_id: str,
    payload: VisualizationRequest = Body(default_factory=VisualizationRequest),
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
    provider: AIProvider = Depends(get_ai_provider),
) -> VisualizationResponse:
    """Recommend exterior styles, roof materials, lighting presets, and render prompts."""
    meta, customization, _ = _load_owned_model_context_or_404(model_id, current_user, db)
    try:
        return generate_visualization_with_ai(
            metadata=meta,
            current_customization=customization,
            request=payload,
            provider=provider,
            concept_image_enabled=settings.enable_concept_image_gen,
        )
    except AIProviderError as exc:
        raise _handle_ai_exception(exc) from exc


@app.get("/api/models/{model_id}/ai/chat", response_model=list[ChatMessageRecord])
def get_ai_chat_history(
    model_id: str,
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
) -> list[ChatMessageRecord]:
    """Retrieve persisted per-model AI chat history for an owned model."""
    _load_owned_model_context_or_404(model_id, current_user, db)
    return db.get_chat_history(model_id)


@app.post("/api/models/{model_id}/ai/chat", response_model=AIChatResponse)
def post_ai_chat_message(
    model_id: str,
    payload: AIChatRequest,
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
    provider: AIProvider = Depends(get_ai_provider),
) -> AIChatResponse:
    """Send a message to the context-aware architectural AI chat copilot for an owned model."""
    meta, customization, _ = _load_owned_model_context_or_404(model_id, current_user, db)
    if payload.selected_room_id and payload.selected_room_id not in {r.id for r in meta.rooms}:
        raise HTTPException(status_code=422, detail=f"Unknown selected_room_id '{payload.selected_room_id}'.")
    prior = db.get_chat_history(model_id)
    try:
        user_msg, assistant_msg, meta_info = run_chat_turn_with_ai(
            metadata=meta,
            current_customization=customization,
            prior_history=prior,
            request=payload,
            provider=provider,
        )
    except AIProviderError as exc:
        raise _handle_ai_exception(exc) from exc

    db.append_chat_messages(model_id, [user_msg, assistant_msg])
    updated_history = db.get_chat_history(model_id)
    return AIChatResponse(
        model_id=model_id,
        assistant_message=assistant_msg,
        history=updated_history,
        provider_info=meta_info,
    )


@app.delete("/api/models/{model_id}/ai/chat")
def clear_ai_chat_history(
    model_id: str,
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
) -> dict[str, int]:
    """Clear persisted AI conversation history for an owned model."""
    _load_owned_model_context_or_404(model_id, current_user, db)
    deleted = db.clear_chat_history(model_id)
    return {"deleted": deleted}


@app.get("/api/models/{model_id}/report", response_model=ArchitecturalReportResponse)
def get_architectural_report(
    model_id: str,
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
) -> ArchitecturalReportResponse:
    """Generate and persist an architectural summary, material takeoff, and preliminary cost report."""
    meta, customization, _ = _load_owned_model_context_or_404(model_id, current_user, db)
    report = generate_architectural_report(metadata=meta, customization=customization)
    db.save_report(report, user_id=current_user.id)
    return report


@app.get("/api/models/{model_id}/report/pdf")
def download_architectural_report_pdf(
    model_id: str,
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
    storage: StorageBackend = Depends(get_storage_backend),
) -> Response:
    """Download the architectural report as PDF and store a copy under user storage."""
    meta, customization, project_id = _load_owned_model_context_or_404(model_id, current_user, db)
    report = generate_architectural_report(metadata=meta, customization=customization)
    pdf_bytes = generate_report_pdf_bytes(report)

    obj_key = build_unique_object_key(
        user_id=current_user.id,
        project_id=project_id,
        category="report_pdf",
        ext=".pdf",
    )
    info = storage.put_bytes(obj_key, pdf_bytes, "application/pdf")
    db.register_storage_object(
        object_key=info.object_key,
        owner_user_id=current_user.id,
        project_id=project_id,
        category="report_pdf",
        original_filename=f"{model_id}-report.pdf",
        content_type="application/pdf",
        size_bytes=info.size_bytes,
        sha256=info.sha256,
        storage_backend=info.backend_name,
    )
    db.save_report(report, user_id=current_user.id, pdf_object_key=info.object_key)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{Path(model_id).name}-report.pdf"',
            "X-Content-Type-Options": "nosniff",
        },
    )


@app.post("/api/db/migrate", response_model=LegacyMigrationReportResponse)
def run_file_to_db_migration(
    payload: LegacyMigrationRequest = Body(default_factory=LegacyMigrationRequest),
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
    storage: StorageBackend = Depends(get_storage_backend),
) -> LegacyMigrationReportResponse:
    """Run safe legacy migration (supports dry-run & explicit target ownership policy)."""
    target_email = payload.target_owner_email
    if target_email and target_email.strip().lower() != current_user.email and current_user.role != "admin":
        raise HTTPException(
            status_code=403,
            detail="Only administrators can assign legacy projects to another user's email.",
        )
    try:
        return run_legacy_migration(
            db=db,
            models_dir=settings.models_dir,
            storage=storage,
            dry_run=payload.dry_run,
            target_owner_email=target_email,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/db/status", response_model=MigrationStatusResponse)
def get_db_migration_status(
    current_user: UserProfileResponse = Depends(get_current_user),
    db: DatabaseStore = Depends(get_db_store),
) -> MigrationStatusResponse:
    """Return SQLite persistence row counts and database path."""
    return db.get_status()
