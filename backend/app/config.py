"""Application configuration loaded from environment variables."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
import secrets

from dotenv import load_dotenv

BACKEND_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(dotenv_path=BACKEND_ROOT / ".env", override=False)
load_dotenv(dotenv_path=BACKEND_ROOT.parent / ".env", override=False)

# Ephemeral runtime fallback if JWT_SECRET_KEY is not configured in environment.
_RUNTIME_JWT_SECRET = secrets.token_urlsafe(48)


@dataclass(frozen=True)
class Settings:
    """Backend runtime settings."""

    host: str
    port: int
    cors_origins: tuple[str, ...]
    max_upload_bytes: int
    ocr_engine: str
    models_dir: Path
    db_path: Path
    ai_provider: str
    gemini_api_key: str
    gemini_model: str
    ai_timeout_seconds: float
    enable_concept_image_gen: bool
    # Step 10: Auth & Storage settings
    jwt_secret_key: str
    access_token_expire_minutes: int
    refresh_token_expire_days: int
    cookie_secure: bool
    auth_rate_limit_per_minute: int
    storage_backend: str
    storage_dir: Path
    s3_bucket: str
    s3_region: str
    s3_endpoint_url: str
    s3_access_key_id: str
    s3_secret_access_key: str
    s3_presign_ttl_seconds: int


def get_settings() -> Settings:
    """Read runtime settings from environment variables."""
    raw_origins = os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173")
    origins = tuple(origin.strip() for origin in raw_origins.split(",") if origin.strip())
    max_mb = max(1, int(os.getenv("MAX_UPLOAD_MB", "20")))

    raw_models_dir = os.getenv("MODELS_DIR", "generated_models").strip() or "generated_models"
    models_path = Path(raw_models_dir)
    if not models_path.is_absolute():
        models_path = BACKEND_ROOT / models_path

    raw_db_path = os.getenv("DB_PATH", "homevision.db").strip() or "homevision.db"
    db_path = Path(raw_db_path)
    if not db_path.is_absolute():
        db_path = BACKEND_ROOT / db_path

    raw_storage_dir = os.getenv("STORAGE_DIR", "storage").strip() or "storage"
    storage_dir = Path(raw_storage_dir)
    if not storage_dir.is_absolute():
        storage_dir = BACKEND_ROOT / storage_dir

    env_jwt = os.getenv("JWT_SECRET_KEY", "").strip()
    jwt_secret = env_jwt if env_jwt and env_jwt != "change_me_to_long_random_secret" else _RUNTIME_JWT_SECRET

    return Settings(
        host=os.getenv("HOST", "127.0.0.1").strip() or "127.0.0.1",
        port=int(os.getenv("PORT", "8000")),
        cors_origins=origins,
        max_upload_bytes=max_mb * 1024 * 1024,
        ocr_engine=os.getenv("OCR_ENGINE", "none").strip().lower() or "none",
        models_dir=models_path,
        db_path=db_path,
        ai_provider=os.getenv("AI_PROVIDER", "gemini").strip().lower() or "gemini",
        gemini_api_key=os.getenv("GEMINI_API_KEY", "").strip(),
        gemini_model=os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite",
        ai_timeout_seconds=max(5.0, float(os.getenv("AI_TIMEOUT_SECONDS", "30"))),
        enable_concept_image_gen=os.getenv("ENABLE_CONCEPT_IMAGE_GEN", "false").strip().lower()
        in {"1", "true", "yes"},
        jwt_secret_key=jwt_secret,
        access_token_expire_minutes=max(1, int(os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", "15"))),
        refresh_token_expire_days=max(1, int(os.getenv("REFRESH_TOKEN_EXPIRE_DAYS", "7"))),
        cookie_secure=os.getenv("COOKIE_SECURE", "false").strip().lower() in {"1", "true", "yes"},
        auth_rate_limit_per_minute=max(3, int(os.getenv("AUTH_RATE_LIMIT_PER_MINUTE", "30"))),
        storage_backend=os.getenv("STORAGE_BACKEND", "local").strip().lower() or "local",
        storage_dir=storage_dir,
        s3_bucket=os.getenv("S3_BUCKET", "").strip(),
        s3_region=os.getenv("S3_REGION", "us-east-1").strip() or "us-east-1",
        s3_endpoint_url=os.getenv("S3_ENDPOINT_URL", "").strip(),
        s3_access_key_id=os.getenv("S3_ACCESS_KEY_ID", "").strip(),
        s3_secret_access_key=os.getenv("S3_SECRET_ACCESS_KEY", "").strip(),
        s3_presign_ttl_seconds=max(30, int(os.getenv("S3_PRESIGN_TTL_SECONDS", "300"))),
    )
