"""Modular object storage abstraction (local filesystem & optional S3-compatible)."""

from __future__ import annotations

from dataclasses import dataclass
import hashlib
import logging
from pathlib import Path
import re
from typing import Protocol
import uuid

from app.config import Settings

logger = logging.getLogger("homevision.storage")

ALLOWED_UPLOAD_CATEGORIES = {
    "floor_plan",
    "glb_model",
    "customized_glb",
    "report_pdf",
    "attachment",
}

ALLOWED_CATEGORY_RULES: dict[str, tuple[set[str], set[str]]] = {
    "floor_plan": (
        {".jpg", ".jpeg", ".png", ".pdf"},
        {"image/jpeg", "image/png", "application/pdf"},
    ),
    "attachment": (
        {".jpg", ".jpeg", ".png", ".pdf"},
        {"image/jpeg", "image/png", "application/pdf"},
    ),
    "glb_model": (
        {".glb"},
        {"model/gltf-binary", "application/octet-stream"},
    ),
    "customized_glb": (
        {".glb"},
        {"model/gltf-binary", "application/octet-stream"},
    ),
    "report_pdf": (
        {".pdf"},
        {"application/pdf"},
    ),
}

SAFE_KEY_SEGMENT_RE = re.compile(r"^[A-Za-z0-9._-]+$")


class StorageError(RuntimeError):
    """Base error raised for invalid storage operations."""


class StorageSecurityError(StorageError):
    """Raised on path traversal attempts or forbidden storage operations."""


class StorageValidationError(StorageError):
    """Raised when uploaded file size, extension, MIME, or magic header fails validation."""


class StoragePermissionError(StorageError):
    """Raised when underlying storage denies access or lacks permissions."""


class StorageNotFoundError(StorageError):
    """Raised when an object key cannot be found in storage."""


@dataclass(frozen=True)
class StoredObjectInfo:
    object_key: str
    content_type: str
    size_bytes: int
    sha256: str
    backend_name: str


class StorageBackend(Protocol):
    """Abstract storage interface supporting local disk and S3-compatible buckets."""

    backend_name: str

    def put_bytes(self, object_key: str, data: bytes, content_type: str) -> StoredObjectInfo:
        """Persist raw bytes under validated object_key."""

    def get_bytes(self, object_key: str) -> bytes:
        """Read full bytes for object_key."""

    def delete_object(self, object_key: str) -> bool:
        """Delete object_key if present."""

    def exists(self, object_key: str) -> bool:
        """Return whether object_key exists."""

    def get_signed_url(self, object_key: str, *, expires_in: int = 300) -> str | None:
        """Return presigned download URL for cloud objects, or None for local proxy streaming."""

    def list_keys(self, prefix: str = "") -> list[str]:
        """List stored object keys under optional prefix."""


def sanitize_original_filename(filename: str) -> str:
    """Inspect uploaded filename for traversal markers and return clean display basename."""
    raw = (filename or "").strip()
    if not raw or "\x00" in raw:
        raise StorageValidationError("Invalid filename.")
    if ".." in raw or "/" in raw or "\\" in raw:
        raise StorageSecurityError("Malicious filename containing path traversal characters is rejected.")
    clean = re.sub(r"[^A-Za-z0-9._ -]", "_", Path(raw).name).strip(" .")
    if not clean:
        raise StorageValidationError("Filename contains no valid characters.")
    return clean[:120]


def validate_object_key(object_key: str) -> str:
    """Validate logical object key segments against path traversal or injection."""
    cleaned = (object_key or "").strip()
    if not cleaned or cleaned.startswith("/") or "\\" in cleaned or "\x00" in cleaned:
        raise StorageSecurityError("Invalid storage object key.")
    parts = cleaned.split("/")
    if any(not part or part in {".", ".."} or not SAFE_KEY_SEGMENT_RE.match(part) for part in parts):
        raise StorageSecurityError("Unsafe storage object key segment.")
    return cleaned


def validate_upload_payload(
    *,
    filename: str,
    content_type: str | None,
    data: bytes,
    category: str,
    max_bytes: int,
) -> tuple[str, str, str]:
    """Validate category, filename safety, size limits, MIME type, and file magic bytes.

    Returns (clean_filename, normalized_extension, canonical_content_type).
    """
    if category not in ALLOWED_CATEGORY_RULES:
        raise StorageValidationError(f"Unsupported storage category '{category}'.")
    clean_name = sanitize_original_filename(filename)
    ext = Path(clean_name).suffix.lower()
    allowed_exts, allowed_mimes = ALLOWED_CATEGORY_RULES[category]
    if ext not in allowed_exts:
        raise StorageValidationError(
            f"Unsupported file extension '{ext or 'none'}' for {category}. Allowed: {', '.join(sorted(allowed_exts))}."
        )

    if not data:
        raise StorageValidationError("Uploaded file is empty.")
    if len(data) > max_bytes:
        max_mb = max(1, max_bytes // (1024 * 1024))
        raise StorageValidationError(f"File exceeds the {max_mb} MB maximum upload size limit.")

    norm_mime = (content_type or "").split(";")[0].strip().lower()
    if norm_mime and norm_mime not in allowed_mimes:
        raise StorageValidationError(f"Unsupported MIME type '{norm_mime}' for {category}.")

    # Inspect leading magic bytes to defeat spoofed file extensions
    if ext in {".jpg", ".jpeg"}:
        if not data.startswith(b"\xff\xd8\xff"):
            raise StorageValidationError("File content does not match JPEG magic header.")
        canonical_mime = "image/jpeg"
    elif ext == ".png":
        if not data.startswith(b"\x89PNG\r\n\x1a\n"):
            raise StorageValidationError("File content does not match PNG magic header.")
        canonical_mime = "image/png"
    elif ext == ".pdf":
        if not data.startswith(b"%PDF-"):
            raise StorageValidationError("File content does not match PDF magic header.")
        canonical_mime = "application/pdf"
    elif ext == ".glb":
        if not data.startswith(b"glTF"):
            raise StorageValidationError("File content does not match binary glTF (.glb) header.")
        canonical_mime = "model/gltf-binary"
    else:
        raise StorageValidationError("Unsupported file format.")

    return clean_name, ext, canonical_mime


def build_unique_object_key(
    *,
    user_id: str,
    project_id: str,
    category: str,
    ext: str,
) -> str:
    """Construct a collision-free object key isolated under user & project namespaces."""
    safe_user = re.sub(r"[^A-Za-z0-9_-]", "", user_id) or "user"
    safe_proj = re.sub(r"[^A-Za-z0-9_-]", "", project_id) or "project"
    safe_cat = re.sub(r"[^A-Za-z0-9_-]", "", category) or "file"
    safe_ext = ext if ext.startswith(".") and SAFE_KEY_SEGMENT_RE.match(ext) else ""
    key = f"users/{safe_user}/projects/{safe_proj}/{safe_cat}/{uuid.uuid4().hex}{safe_ext}"
    return validate_object_key(key)


class LocalStorageBackend:
    """Root-jailed local filesystem object storage backend."""

    backend_name = "local"

    def __init__(self, root_dir: Path) -> None:
        self.root_dir = Path(root_dir).resolve()
        self.root_dir.mkdir(parents=True, exist_ok=True)

    def _resolve_safe_path(self, object_key: str) -> Path:
        validated = validate_object_key(object_key)
        target = (self.root_dir / validated).resolve()
        try:
            target.relative_to(self.root_dir)
        except ValueError as exc:
            raise StorageSecurityError("Resolved storage path escaped root directory.") from exc
        return target

    def put_bytes(self, object_key: str, data: bytes, content_type: str) -> StoredObjectInfo:
        path = self._resolve_safe_path(object_key)
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        except PermissionError as exc:
            logger.warning("Local storage permission denied writing key=%s", object_key)
            raise StoragePermissionError("Storage permission denied while saving file.") from exc
        except OSError as exc:
            raise StorageError("Failed to write object to local storage.") from exc

        sha = hashlib.sha256(data).hexdigest()
        return StoredObjectInfo(
            object_key=object_key,
            content_type=content_type,
            size_bytes=len(data),
            sha256=sha,
            backend_name=self.backend_name,
        )

    def get_bytes(self, object_key: str) -> bytes:
        path = self._resolve_safe_path(object_key)
        if not path.exists() or not path.is_file():
            raise StorageNotFoundError(f"Stored object '{object_key}' not found.")
        try:
            return path.read_bytes()
        except PermissionError as exc:
            logger.warning("Local storage permission denied reading key=%s", object_key)
            raise StoragePermissionError("Storage permission denied while reading file.") from exc

    def delete_object(self, object_key: str) -> bool:
        path = self._resolve_safe_path(object_key)
        if not path.exists():
            return False
        try:
            path.unlink()
            return True
        except PermissionError as exc:
            raise StoragePermissionError("Storage permission denied while deleting file.") from exc

    def exists(self, object_key: str) -> bool:
        path = self._resolve_safe_path(object_key)
        return path.exists() and path.is_file()

    def get_signed_url(self, object_key: str, *, expires_in: int = 300) -> str | None:
        return None

    def list_keys(self, prefix: str = "") -> list[str]:
        keys: list[str] = []
        if not self.root_dir.exists():
            return keys
        for file_path in self.root_dir.rglob("*"):
            if file_path.is_file():
                rel = file_path.relative_to(self.root_dir).as_posix()
                if not prefix or rel.startswith(prefix):
                    keys.append(rel)
        return sorted(keys)


class S3StorageBackend:
    """Private S3-compatible object storage using boto3 and short-lived presigned GET URLs."""

    backend_name = "s3"

    def __init__(
        self,
        *,
        bucket: str,
        region: str = "us-east-1",
        endpoint_url: str = "",
        access_key_id: str = "",
        secret_access_key: str = "",
        presign_ttl_seconds: int = 300,
        client=None,
    ) -> None:
        self.bucket = bucket.strip()
        if not self.bucket:
            raise StorageError("S3_BUCKET must be set when STORAGE_BACKEND=s3.")
        self.presign_ttl_seconds = max(30, int(presign_ttl_seconds))
        if client is not None:
            self._client = client
        else:
            import boto3

            kwargs: dict = {"region_name": region}
            if endpoint_url:
                kwargs["endpoint_url"] = endpoint_url
            if access_key_id and secret_access_key:
                kwargs["aws_access_key_id"] = access_key_id
                kwargs["aws_secret_access_key"] = secret_access_key
            self._client = boto3.client("s3", **kwargs)

    @staticmethod
    def _map_boto_error(exc: Exception, operation: str) -> StorageError:
        code = ""
        response = getattr(exc, "response", None)
        if isinstance(response, dict):
            code = str(response.get("Error", {}).get("Code", ""))
        if code in {"AccessDenied", "403", "Forbidden"} or isinstance(exc, PermissionError):
            logger.warning("S3 permission denied during %s", operation)
            return StoragePermissionError("Cloud storage access denied.")
        if code in {"NoSuchKey", "404", "NotFound"}:
            return StorageNotFoundError("Stored cloud object not found.")
        return StorageError(f"Cloud storage {operation} failed.")

    def put_bytes(self, object_key: str, data: bytes, content_type: str) -> StoredObjectInfo:
        safe_key = validate_object_key(object_key)
        try:
            self._client.put_object(
                Bucket=self.bucket,
                Key=safe_key,
                Body=data,
                ContentType=content_type,
                ACL="private",
            )
        except Exception as exc:
            raise self._map_boto_error(exc, "put_object") from exc
        return StoredObjectInfo(
            object_key=safe_key,
            content_type=content_type,
            size_bytes=len(data),
            sha256=hashlib.sha256(data).hexdigest(),
            backend_name=self.backend_name,
        )

    def get_bytes(self, object_key: str) -> bytes:
        safe_key = validate_object_key(object_key)
        try:
            obj = self._client.get_object(Bucket=self.bucket, Key=safe_key)
            return obj["Body"].read()
        except Exception as exc:
            raise self._map_boto_error(exc, "get_object") from exc

    def delete_object(self, object_key: str) -> bool:
        safe_key = validate_object_key(object_key)
        try:
            self._client.delete_object(Bucket=self.bucket, Key=safe_key)
            return True
        except Exception as exc:
            raise self._map_boto_error(exc, "delete_object") from exc

    def exists(self, object_key: str) -> bool:
        safe_key = validate_object_key(object_key)
        try:
            self._client.head_object(Bucket=self.bucket, Key=safe_key)
            return True
        except Exception:
            return False

    def get_signed_url(self, object_key: str, *, expires_in: int = 300) -> str | None:
        safe_key = validate_object_key(object_key)
        ttl = min(max(30, expires_in), self.presign_ttl_seconds)
        try:
            return self._client.generate_presigned_url(
                "get_object",
                Params={"Bucket": self.bucket, "Key": safe_key},
                ExpiresIn=ttl,
            )
        except Exception as exc:
            raise self._map_boto_error(exc, "presign") from exc

    def list_keys(self, prefix: str = "") -> list[str]:
        try:
            res = self._client.list_objects_v2(Bucket=self.bucket, Prefix=prefix)
            return [item["Key"] for item in res.get("Contents", []) if "Key" in item]
        except Exception as exc:
            raise self._map_boto_error(exc, "list_objects") from exc


def build_storage_backend(settings: Settings) -> StorageBackend:
    """Instantiate configured storage backend (local disk by default, no cloud creds needed)."""
    if settings.storage_backend == "s3":
        return S3StorageBackend(
            bucket=settings.s3_bucket,
            region=settings.s3_region,
            endpoint_url=settings.s3_endpoint_url,
            access_key_id=settings.s3_access_key_id,
            secret_access_key=settings.s3_secret_access_key,
            presign_ttl_seconds=settings.s3_presign_ttl_seconds,
        )
    return LocalStorageBackend(settings.storage_dir)
