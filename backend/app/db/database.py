"""SQLite persistence layer, auth token rotation, ownership enforcement, and safe migrations."""

from __future__ import annotations

from datetime import datetime, timezone
import json
from pathlib import Path
import sqlite3
from threading import Lock
import uuid

from app.schemas import (
    ArchitecturalReportResponse,
    ChatMessageRecord,
    MigrationStatusResponse,
    ModelCustomizationConfig,
    ModelMetadataResponse,
    ProjectResponse,
    StoredObjectResponse,
    UserProfileResponse,
)

LEGACY_USER_ID = "local-architect"
LEGACY_USER_EMAIL = "legacy-quarantine@homevision.local"


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


class DatabaseStore:
    """Thread-safe SQLite store with transactional migrations, ownership checks, and token rotation."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = Lock()
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        return conn

    @staticmethod
    def _table_columns(conn: sqlite3.Connection, table_name: str) -> set[str]:
        rows = conn.execute(f"PRAGMA table_info({table_name})").fetchall()
        return {row["name"] for row in rows}

    @staticmethod
    def _add_column_if_missing(
        conn: sqlite3.Connection,
        table: str,
        column: str,
        ddl_definition: str,
        existing_cols: set[str],
    ) -> None:
        if column not in existing_cols:
            conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {ddl_definition}")
            existing_cols.add(column)

    def _init_schema(self) -> None:
        with self._lock, self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS schema_migrations (
                    version INTEGER PRIMARY KEY,
                    name TEXT NOT NULL,
                    applied_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS users (
                    id TEXT PRIMARY KEY,
                    email TEXT UNIQUE,
                    display_name TEXT NOT NULL,
                    password_hash TEXT NOT NULL DEFAULT '',
                    role TEXT NOT NULL DEFAULT 'architect',
                    is_active INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL DEFAULT ''
                );

                CREATE TABLE IF NOT EXISTS refresh_tokens (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    family_id TEXT NOT NULL,
                    token_hash TEXT UNIQUE NOT NULL,
                    expires_at TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    revoked_at TEXT,
                    replaced_by_id TEXT,
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS projects (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'draft',
                    house_type TEXT NOT NULL DEFAULT 'Independent House',
                    floors INTEGER NOT NULL DEFAULT 1,
                    summary TEXT NOT NULL DEFAULT '',
                    is_archived INTEGER NOT NULL DEFAULT 0,
                    previous_status TEXT NOT NULL DEFAULT 'draft',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS floor_plans (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL,
                    user_id TEXT NOT NULL DEFAULT 'local-architect',
                    name TEXT NOT NULL DEFAULT 'Floor Plan',
                    unit_system TEXT NOT NULL DEFAULT 'feet',
                    request_json TEXT NOT NULL,
                    source_file_key TEXT,
                    mime_type TEXT,
                    file_size_bytes INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS models_3d (
                    model_id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL,
                    user_id TEXT NOT NULL DEFAULT 'local-architect',
                    project_name TEXT NOT NULL,
                    glb_path TEXT NOT NULL,
                    glb_object_key TEXT,
                    customized_glb_object_key TEXT,
                    file_size_bytes INTEGER NOT NULL DEFAULT 0,
                    metadata_json TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS customizations (
                    model_id TEXT PRIMARY KEY,
                    config_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY (model_id) REFERENCES models_3d(model_id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS ai_conversations (
                    id TEXT PRIMARY KEY,
                    model_id TEXT NOT NULL,
                    role TEXT NOT NULL,
                    content TEXT NOT NULL,
                    selected_room_id TEXT,
                    proposed_changes_json TEXT,
                    referenced_rooms_json TEXT NOT NULL DEFAULT '[]',
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (model_id) REFERENCES models_3d(model_id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS reports (
                    id TEXT PRIMARY KEY,
                    model_id TEXT NOT NULL,
                    user_id TEXT NOT NULL DEFAULT 'local-architect',
                    pdf_object_key TEXT,
                    report_json TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (model_id) REFERENCES models_3d(model_id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS storage_objects (
                    object_key TEXT PRIMARY KEY,
                    owner_user_id TEXT NOT NULL,
                    project_id TEXT,
                    category TEXT NOT NULL,
                    original_filename TEXT NOT NULL,
                    content_type TEXT NOT NULL,
                    size_bytes INTEGER NOT NULL,
                    sha256 TEXT NOT NULL,
                    storage_backend TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
                    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
                );
                """
            )

            # Transactional additive migrations for pre-Step-10 Step 9 SQLite databases
            user_cols = self._table_columns(conn, "users")
            self._add_column_if_missing(conn, "users", "password_hash", "TEXT NOT NULL DEFAULT ''", user_cols)
            self._add_column_if_missing(conn, "users", "role", "TEXT NOT NULL DEFAULT 'architect'", user_cols)
            self._add_column_if_missing(conn, "users", "is_active", "INTEGER NOT NULL DEFAULT 1", user_cols)
            self._add_column_if_missing(conn, "users", "updated_at", "TEXT NOT NULL DEFAULT ''", user_cols)

            proj_cols = self._table_columns(conn, "projects")
            self._add_column_if_missing(conn, "projects", "house_type", "TEXT NOT NULL DEFAULT 'Independent House'", proj_cols)
            self._add_column_if_missing(conn, "projects", "floors", "INTEGER NOT NULL DEFAULT 1", proj_cols)
            self._add_column_if_missing(conn, "projects", "summary", "TEXT NOT NULL DEFAULT ''", proj_cols)
            self._add_column_if_missing(conn, "projects", "is_archived", "INTEGER NOT NULL DEFAULT 0", proj_cols)
            self._add_column_if_missing(conn, "projects", "previous_status", "TEXT NOT NULL DEFAULT 'draft'", proj_cols)

            fp_cols = self._table_columns(conn, "floor_plans")
            self._add_column_if_missing(conn, "floor_plans", "user_id", "TEXT NOT NULL DEFAULT 'local-architect'", fp_cols)
            self._add_column_if_missing(conn, "floor_plans", "name", "TEXT NOT NULL DEFAULT 'Floor Plan'", fp_cols)
            self._add_column_if_missing(conn, "floor_plans", "source_file_key", "TEXT", fp_cols)
            self._add_column_if_missing(conn, "floor_plans", "mime_type", "TEXT", fp_cols)
            self._add_column_if_missing(conn, "floor_plans", "file_size_bytes", "INTEGER NOT NULL DEFAULT 0", fp_cols)

            m_cols = self._table_columns(conn, "models_3d")
            self._add_column_if_missing(conn, "models_3d", "user_id", "TEXT NOT NULL DEFAULT 'local-architect'", m_cols)
            self._add_column_if_missing(conn, "models_3d", "glb_object_key", "TEXT", m_cols)
            self._add_column_if_missing(conn, "models_3d", "customized_glb_object_key", "TEXT", m_cols)
            self._add_column_if_missing(conn, "models_3d", "file_size_bytes", "INTEGER NOT NULL DEFAULT 0", m_cols)

            r_cols = self._table_columns(conn, "reports")
            self._add_column_if_missing(conn, "reports", "user_id", "TEXT NOT NULL DEFAULT 'local-architect'", r_cols)
            self._add_column_if_missing(conn, "reports", "pdf_object_key", "TEXT", r_cols)

            # Sync models_3d.user_id with their owning projects.user_id for pre-Step-10 rows
            conn.execute(
                """
                UPDATE models_3d
                SET user_id = (SELECT p.user_id FROM projects p WHERE p.id = models_3d.project_id)
                WHERE EXISTS (SELECT 1 FROM projects p WHERE p.id = models_3d.project_id)
                """
            )

            # Indexes for fast ownership & token lookups
            conn.executescript(
                """
                CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email);
                CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id);
                CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family ON refresh_tokens(family_id);
                CREATE INDEX IF NOT EXISTS idx_projects_user_status ON projects(user_id, is_archived, status);
                CREATE INDEX IF NOT EXISTS idx_models_user ON models_3d(user_id);
                CREATE INDEX IF NOT EXISTS idx_models_project ON models_3d(project_id);
                CREATE INDEX IF NOT EXISTS idx_storage_owner ON storage_objects(owner_user_id, project_id);
                CREATE INDEX IF NOT EXISTS idx_ai_conv_model_created ON ai_conversations(model_id, created_at);
                CREATE INDEX IF NOT EXISTS idx_reports_model ON reports(model_id);
                """
            )

            self._ensure_legacy_sentinel_locked(conn)
            conn.execute(
                """
                INSERT OR IGNORE INTO schema_migrations (version, name, applied_at)
                VALUES (10, 'step10_auth_ownership_storage', ?)
                """,
                (_utc_now(),),
            )

    def _ensure_legacy_sentinel_locked(self, conn: sqlite3.Connection) -> str:
        """Locked sentinel owner for pre-auth legacy projects; never loggable via password."""
        row = conn.execute("SELECT id FROM users WHERE id = ?", (LEGACY_USER_ID,)).fetchone()
        now = _utc_now()
        if row is None:
            conn.execute(
                """
                INSERT INTO users (id, email, display_name, password_hash, role, is_active, created_at, updated_at)
                VALUES (?, ?, ?, '!locked-legacy-account', 'legacy', 0, ?, ?)
                """,
                (LEGACY_USER_ID, LEGACY_USER_EMAIL, "Legacy Quarantine", now, now),
            )
        else:
            conn.execute(
                """
                UPDATE users
                SET password_hash = '!locked-legacy-account', role = 'legacy', is_active = 0
                WHERE id = ? AND (password_hash = '' OR password_hash IS NULL)
                """,
                (LEGACY_USER_ID,),
            )
        return LEGACY_USER_ID

    # --- User & Authentication CRUD ---

    def create_user(
        self,
        *,
        email: str,
        password_hash: str,
        display_name: str,
        role: str = "architect",
    ) -> UserProfileResponse:
        user_id = f"usr-{uuid.uuid4().hex[:12]}"
        now = _utc_now()
        cleaned_email = email.strip().lower()
        cleaned_name = display_name.strip()
        with self._lock, self._connect() as conn:
            existing = conn.execute(
                "SELECT id FROM users WHERE email = ?",
                (cleaned_email,),
            ).fetchone()
            if existing is not None:
                raise ValueError("An account with this email already exists.")
            conn.execute(
                """
                INSERT INTO users (id, email, display_name, password_hash, role, is_active, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, 1, ?, ?)
                """,
                (user_id, cleaned_email, cleaned_name, password_hash, role, now, now),
            )
        return UserProfileResponse(
            id=user_id,
            email=cleaned_email,
            display_name=cleaned_name,
            role=role,
            created_at=now,
        )

    def get_user_auth_by_email(self, email: str) -> dict | None:
        cleaned = email.strip().lower()
        with self._lock, self._connect() as conn:
            row = conn.execute(
                """
                SELECT id, email, display_name, password_hash, role, is_active, created_at
                FROM users
                WHERE email = ?
                """,
                (cleaned,),
            ).fetchone()
            return dict(row) if row is not None else None

    def get_user_by_id(self, user_id: str) -> UserProfileResponse | None:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                """
                SELECT id, email, display_name, role, is_active, created_at
                FROM users
                WHERE id = ? AND is_active = 1
                """,
                (user_id,),
            ).fetchone()
            if row is None:
                return None
            return UserProfileResponse(
                id=row["id"],
                email=row["email"],
                display_name=row["display_name"],
                role=row["role"],
                created_at=row["created_at"],
            )

    def create_refresh_token(
        self,
        *,
        token_id: str,
        user_id: str,
        family_id: str,
        token_hash: str,
        expires_at: str,
    ) -> None:
        now = _utc_now()
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO refresh_tokens (id, user_id, family_id, token_hash, expires_at, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (token_id, user_id, family_id, token_hash, expires_at, now),
            )

    def rotate_refresh_token(
        self,
        *,
        presented_token_hash: str,
        new_token_id: str,
        new_token_hash: str,
        new_expires_at: str,
    ) -> tuple[str, UserProfileResponse | None, str | None]:
        """Atomically rotate a valid refresh token or revoke its entire family on replay.

        Returns (status, user_profile, family_id) where status is one of:
        'ok' | 'invalid' | 'revoked_reuse' | 'expired'.
        """
        now = _utc_now()
        with self._lock:
            conn = self._connect()
            try:
                conn.execute("BEGIN IMMEDIATE")
                row = conn.execute(
                    """
                    SELECT rt.*, u.id AS u_id, u.email AS u_email, u.display_name AS u_name,
                           u.role AS u_role, u.is_active AS u_active, u.created_at AS u_created
                    FROM refresh_tokens rt
                    JOIN users u ON u.id = rt.user_id
                    WHERE rt.token_hash = ?
                    """,
                    (presented_token_hash,),
                ).fetchone()

                if row is None or not row["u_active"]:
                    conn.rollback()
                    return "invalid", None, None

                if row["revoked_at"] is not None:
                    # Token replay or concurrent stale token detected -> revoke entire token family!
                    conn.execute(
                        """
                        UPDATE refresh_tokens
                        SET revoked_at = ?
                        WHERE family_id = ? AND revoked_at IS NULL
                        """,
                        (now, row["family_id"]),
                    )
                    conn.commit()
                    return "revoked_reuse", None, row["family_id"]

                if row["expires_at"] <= now:
                    conn.execute(
                        "UPDATE refresh_tokens SET revoked_at = ? WHERE id = ?",
                        (now, row["id"]),
                    )
                    conn.commit()
                    return "expired", None, row["family_id"]

                upd = conn.execute(
                    """
                    UPDATE refresh_tokens
                    SET revoked_at = ?, replaced_by_id = ?
                    WHERE id = ? AND revoked_at IS NULL
                    """,
                    (now, new_token_id, row["id"]),
                )
                if upd.rowcount != 1:
                    conn.rollback()
                    return "revoked_reuse", None, row["family_id"]

                conn.execute(
                    """
                    INSERT INTO refresh_tokens (id, user_id, family_id, token_hash, expires_at, created_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (new_token_id, row["user_id"], row["family_id"], new_token_hash, new_expires_at, now),
                )
                conn.commit()

                user = UserProfileResponse(
                    id=row["u_id"],
                    email=row["u_email"],
                    display_name=row["u_name"],
                    role=row["u_role"],
                    created_at=row["u_created"],
                )
                return "ok", user, row["family_id"]
            finally:
                conn.close()

    def revoke_refresh_token_by_hash(self, token_hash: str) -> bool:
        now = _utc_now()
        with self._lock, self._connect() as conn:
            cur = conn.execute(
                """
                UPDATE refresh_tokens
                SET revoked_at = ?
                WHERE token_hash = ? AND revoked_at IS NULL
                """,
                (now, token_hash),
            )
            return cur.rowcount > 0

    def revoke_all_user_refresh_tokens(self, user_id: str) -> int:
        now = _utc_now()
        with self._lock, self._connect() as conn:
            cur = conn.execute(
                "UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
                (now, user_id),
            )
            return cur.rowcount

    # --- Project CRUD & Ownership ---

    def _row_to_project_response(self, row: sqlite3.Row) -> ProjectResponse:
        model_id = row["model_id"]
        room_count = 0
        total_area_sqm = 0.0
        download_url = None
        if model_id and row["metadata_json"]:
            try:
                meta = ModelMetadataResponse.model_validate_json(row["metadata_json"])
                room_count = len(meta.rooms)
                total_area_sqm = round(sum(float(r.area_sqm) for r in meta.rooms), 2)
                download_url = meta.download_url
            except Exception:
                pass
        return ProjectResponse(
            id=row["id"],
            user_id=row["user_id"],
            name=row["name"],
            house_type=row["house_type"] or "Independent House",
            floors=int(row["floors"] or 1),
            status=row["status"],
            is_archived=bool(row["is_archived"]),
            summary=row["summary"] or "",
            model_id=model_id,
            model_download_url=download_url,
            room_count=room_count,
            total_area_sqm=total_area_sqm,
            created_at=row["created_at"],
            updated_at=row["updated_at"],
        )

    def create_project(
        self,
        *,
        user_id: str,
        name: str,
        house_type: str = "Independent House",
        floors: int = 1,
        summary: str = "",
        status: str = "draft",
        project_id: str | None = None,
    ) -> ProjectResponse:
        pid = project_id or f"proj-{uuid.uuid4().hex[:12]}"
        now = _utc_now()
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO projects (
                    id, user_id, name, status, house_type, floors, summary,
                    is_archived, previous_status, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
                """,
                (pid, user_id, name.strip(), status, house_type.strip(), int(floors), summary.strip(), status, now, now),
            )
            row = conn.execute(
                """
                SELECT p.*, m.model_id, m.metadata_json
                FROM projects p
                LEFT JOIN models_3d m ON m.project_id = p.id
                WHERE p.id = ?
                """,
                (pid,),
            ).fetchone()
            return self._row_to_project_response(row)

    def list_projects_for_user(
        self,
        user_id: str,
        *,
        include_archived: bool = False,
        status: str | None = None,
        search: str | None = None,
    ) -> list[ProjectResponse]:
        clauses = ["p.user_id = ?"]
        params: list = [user_id]
        if not include_archived:
            clauses.append("p.is_archived = 0")
        if status:
            clauses.append("LOWER(p.status) = ?")
            params.append(status.strip().lower())
        if search and search.strip():
            clauses.append("(LOWER(p.name) LIKE ? OR LOWER(p.house_type) LIKE ? OR LOWER(p.summary) LIKE ?)")
            term = f"%{search.strip().lower()}%"
            params.extend([term, term, term])

        sql = f"""
            SELECT p.*,
                   (SELECT m.model_id FROM models_3d m WHERE m.project_id = p.id ORDER BY m.created_at DESC LIMIT 1) AS model_id,
                   (SELECT m.metadata_json FROM models_3d m WHERE m.project_id = p.id ORDER BY m.created_at DESC LIMIT 1) AS metadata_json
            FROM projects p
            WHERE {' AND '.join(clauses)}
            ORDER BY p.updated_at DESC, p.created_at DESC
        """
        with self._lock, self._connect() as conn:
            rows = conn.execute(sql, params).fetchall()
            return [self._row_to_project_response(r) for r in rows]

    def get_project_for_user(self, project_id: str, user_id: str) -> ProjectResponse | None:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                """
                SELECT p.*,
                       (SELECT m.model_id FROM models_3d m WHERE m.project_id = p.id ORDER BY m.created_at DESC LIMIT 1) AS model_id,
                       (SELECT m.metadata_json FROM models_3d m WHERE m.project_id = p.id ORDER BY m.created_at DESC LIMIT 1) AS metadata_json
                FROM projects p
                WHERE p.id = ? AND p.user_id = ?
                """,
                (project_id, user_id),
            ).fetchone()
            return self._row_to_project_response(row) if row is not None else None

    def update_project_for_user(
        self,
        project_id: str,
        user_id: str,
        *,
        name: str | None = None,
        house_type: str | None = None,
        floors: int | None = None,
        summary: str | None = None,
        status: str | None = None,
    ) -> ProjectResponse | None:
        now = _utc_now()
        with self._lock, self._connect() as conn:
            existing = conn.execute(
                "SELECT * FROM projects WHERE id = ? AND user_id = ?",
                (project_id, user_id),
            ).fetchone()
            if existing is None:
                return None

            next_name = name.strip() if name is not None else existing["name"]
            next_type = house_type.strip() if house_type is not None else existing["house_type"]
            next_floors = int(floors) if floors is not None else existing["floors"]
            next_summary = summary.strip() if summary is not None else existing["summary"]
            next_status = status if status is not None else existing["status"]
            next_archived = 1 if next_status == "archived" else existing["is_archived"]

            conn.execute(
                """
                UPDATE projects
                SET name = ?, house_type = ?, floors = ?, summary = ?, status = ?, is_archived = ?, updated_at = ?
                WHERE id = ? AND user_id = ?
                """,
                (next_name, next_type, next_floors, next_summary, next_status, next_archived, now, project_id, user_id),
            )
            if name is not None:
                conn.execute(
                    "UPDATE models_3d SET project_name = ?, updated_at = ? WHERE project_id = ? AND user_id = ?",
                    (next_name, now, project_id, user_id),
                )
        return self.get_project_for_user(project_id, user_id)

    def archive_project_for_user(self, project_id: str, user_id: str) -> ProjectResponse | None:
        now = _utc_now()
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT status, is_archived, previous_status FROM projects WHERE id = ? AND user_id = ?",
                (project_id, user_id),
            ).fetchone()
            if row is None:
                return None
            prev_status = row["status"] if not row["is_archived"] and row["status"] != "archived" else row["previous_status"]
            conn.execute(
                """
                UPDATE projects
                SET is_archived = 1, status = 'archived', previous_status = ?, updated_at = ?
                WHERE id = ? AND user_id = ?
                """,
                (prev_status or "draft", now, project_id, user_id),
            )
        return self.get_project_for_user(project_id, user_id)

    def restore_project_for_user(self, project_id: str, user_id: str) -> ProjectResponse | None:
        now = _utc_now()
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT previous_status FROM projects WHERE id = ? AND user_id = ?",
                (project_id, user_id),
            ).fetchone()
            if row is None:
                return None
            has_model = (
                conn.execute("SELECT 1 FROM models_3d WHERE project_id = ? LIMIT 1", (project_id,)).fetchone()
                is not None
            )
            restored_status = row["previous_status"] if row["previous_status"] and row["previous_status"] != "archived" else (
                "completed" if has_model else "draft"
            )
            conn.execute(
                """
                UPDATE projects
                SET is_archived = 0, status = ?, updated_at = ?
                WHERE id = ? AND user_id = ?
                """,
                (restored_status, now, project_id, user_id),
            )
        return self.get_project_for_user(project_id, user_id)

    def delete_project_for_user(
        self,
        project_id: str,
        user_id: str,
    ) -> tuple[bool, list[str], list[str]]:
        """Delete project if owned by user and return (deleted, model_ids, storage_keys)."""
        with self._lock, self._connect() as conn:
            existing = conn.execute(
                "SELECT id FROM projects WHERE id = ? AND user_id = ?",
                (project_id, user_id),
            ).fetchone()
            if existing is None:
                return False, [], []

            model_rows = conn.execute(
                "SELECT model_id FROM models_3d WHERE project_id = ?",
                (project_id,),
            ).fetchall()
            model_ids = [r["model_id"] for r in model_rows]

            obj_rows = conn.execute(
                "SELECT object_key FROM storage_objects WHERE project_id = ? AND owner_user_id = ?",
                (project_id, user_id),
            ).fetchall()
            storage_keys = [r["object_key"] for r in obj_rows]

            conn.execute("DELETE FROM projects WHERE id = ? AND user_id = ?", (project_id, user_id))
            return True, model_ids, storage_keys

    def get_floor_plan_requests_for_project(self, project_id: str, user_id: str) -> list[dict]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                """
                SELECT fp.*
                FROM floor_plans fp
                JOIN projects p ON p.id = fp.project_id
                WHERE fp.project_id = ? AND p.user_id = ?
                """,
                (project_id, user_id),
            ).fetchall()
            return [dict(r) for r in rows]

    # --- Models & Ownership ---

    def upsert_model(
        self,
        metadata: ModelMetadataResponse,
        *,
        request_json: str | None = None,
        user_id: str | None = None,
        project_id: str | None = None,
        glb_object_key: str | None = None,
    ) -> str:
        """Create or update project, floor plan, model_3d, and optional customization records."""
        now = _utc_now()
        owner_id = user_id or LEGACY_USER_ID
        resolved_project_id = project_id or f"proj-{metadata.model_id}"
        with self._lock, self._connect() as conn:
            if owner_id == LEGACY_USER_ID:
                self._ensure_legacy_sentinel_locked(conn)
            existing_proj = conn.execute(
                "SELECT id, user_id FROM projects WHERE id = ?",
                (resolved_project_id,),
            ).fetchone()
            if existing_proj is None:
                conn.execute(
                    """
                    INSERT INTO projects (
                        id, user_id, name, status, house_type, floors, summary,
                        is_archived, previous_status, created_at, updated_at
                    ) VALUES (?, ?, ?, 'completed', 'Independent House', 1, ?, 0, 'completed', ?, ?)
                    """,
                    (
                        resolved_project_id,
                        owner_id,
                        metadata.project_name,
                        f"3D model ({len(metadata.rooms)} rooms)",
                        metadata.created_at or now,
                        now,
                    ),
                )
            else:
                if existing_proj["user_id"] != owner_id:
                    raise PermissionError("Cannot attach model to another user's project.")
                conn.execute(
                    """
                    UPDATE projects
                    SET status = CASE WHEN is_archived = 1 THEN status ELSE 'completed' END,
                        previous_status = 'completed',
                        updated_at = ?
                    WHERE id = ?
                    """,
                    (now, resolved_project_id),
                )

            if request_json is not None:
                plan_id = f"plan-{metadata.model_id}"
                conn.execute(
                    """
                    INSERT INTO floor_plans (id, project_id, user_id, name, unit_system, request_json, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET unit_system = excluded.unit_system, request_json = excluded.request_json
                    """,
                    (
                        plan_id,
                        resolved_project_id,
                        owner_id,
                        metadata.project_name,
                        metadata.unit_system,
                        request_json,
                        metadata.created_at or now,
                    ),
                )

            conn.execute(
                """
                INSERT INTO models_3d (
                    model_id, project_id, user_id, project_name, glb_path,
                    glb_object_key, file_size_bytes, metadata_json, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(model_id) DO UPDATE SET
                    project_id = excluded.project_id,
                    user_id = excluded.user_id,
                    project_name = excluded.project_name,
                    glb_path = excluded.glb_path,
                    glb_object_key = COALESCE(excluded.glb_object_key, models_3d.glb_object_key),
                    file_size_bytes = excluded.file_size_bytes,
                    metadata_json = excluded.metadata_json,
                    updated_at = excluded.updated_at
                """,
                (
                    metadata.model_id,
                    resolved_project_id,
                    owner_id,
                    metadata.project_name,
                    metadata.glb_path,
                    glb_object_key,
                    metadata.file_size_bytes,
                    metadata.model_dump_json(),
                    metadata.created_at or now,
                    now,
                ),
            )
            if metadata.customization is not None:
                conn.execute(
                    """
                    INSERT INTO customizations (model_id, config_json, updated_at)
                    VALUES (?, ?, ?)
                    ON CONFLICT(model_id) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at
                    """,
                    (metadata.model_id, metadata.customization.model_dump_json(), now),
                )
        return resolved_project_id

    def verify_model_owner(self, model_id: str, user_id: str) -> tuple[ModelMetadataResponse, str] | None:
        """Return (ModelMetadataResponse, project_id) strictly if user owns the project/model."""
        with self._lock, self._connect() as conn:
            row = conn.execute(
                """
                SELECT m.metadata_json, m.project_id
                FROM models_3d m
                JOIN projects p ON p.id = m.project_id
                WHERE m.model_id = ? AND p.user_id = ?
                """,
                (model_id, user_id),
            ).fetchone()
            if row is None:
                return None
            return ModelMetadataResponse.model_validate_json(row["metadata_json"]), row["project_id"]

    def get_model(self, model_id: str) -> ModelMetadataResponse | None:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT metadata_json FROM models_3d WHERE model_id = ?",
                (model_id,),
            ).fetchone()
            if row is None:
                return None
            return ModelMetadataResponse.model_validate_json(row["metadata_json"])

    def list_models_for_user(self, user_id: str) -> list[ModelMetadataResponse]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                """
                SELECT m.metadata_json
                FROM models_3d m
                JOIN projects p ON p.id = m.project_id
                WHERE p.user_id = ?
                ORDER BY m.created_at DESC
                """,
                (user_id,),
            ).fetchall()
            return [ModelMetadataResponse.model_validate_json(r["metadata_json"]) for r in rows]

    def list_models(self) -> list[ModelMetadataResponse]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT metadata_json FROM models_3d ORDER BY created_at DESC"
            ).fetchall()
            return [ModelMetadataResponse.model_validate_json(r["metadata_json"]) for r in rows]

    def delete_model(self, model_id: str) -> bool:
        with self._lock, self._connect() as conn:
            cur = conn.execute("DELETE FROM models_3d WHERE model_id = ?", (model_id,))
            conn.execute("DELETE FROM projects WHERE id = ?", (f"proj-{model_id}",))
            return cur.rowcount > 0

    def save_customization(self, model_id: str, config: ModelCustomizationConfig) -> None:
        now = _utc_now()
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT metadata_json FROM models_3d WHERE model_id = ?",
                (model_id,),
            ).fetchone()
            if row is None:
                return
            conn.execute(
                """
                INSERT INTO customizations (model_id, config_json, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(model_id) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at
                """,
                (model_id, config.model_dump_json(), now),
            )
            meta = ModelMetadataResponse.model_validate_json(row["metadata_json"])
            updated_meta = meta.model_copy(update={"customization": config})
            conn.execute(
                "UPDATE models_3d SET metadata_json = ?, updated_at = ? WHERE model_id = ?",
                (updated_meta.model_dump_json(), now, model_id),
            )

    def get_customization(self, model_id: str) -> ModelCustomizationConfig | None:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT config_json FROM customizations WHERE model_id = ?",
                (model_id,),
            ).fetchone()
            if row is None:
                return None
            return ModelCustomizationConfig.model_validate_json(row["config_json"])

    def set_customized_glb_object_key(self, model_id: str, object_key: str) -> None:
        with self._lock, self._connect() as conn:
            conn.execute(
                "UPDATE models_3d SET customized_glb_object_key = ?, updated_at = ? WHERE model_id = ?",
                (object_key, _utc_now(), model_id),
            )

    # --- Storage Objects Registry & Ownership ---

    def register_storage_object(
        self,
        *,
        object_key: str,
        owner_user_id: str,
        project_id: str | None,
        category: str,
        original_filename: str,
        content_type: str,
        size_bytes: int,
        sha256: str,
        storage_backend: str,
    ) -> StoredObjectResponse:
        now = _utc_now()
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO storage_objects (
                    object_key, owner_user_id, project_id, category,
                    original_filename, content_type, size_bytes, sha256,
                    storage_backend, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(object_key) DO UPDATE SET
                    size_bytes = excluded.size_bytes,
                    sha256 = excluded.sha256,
                    storage_backend = excluded.storage_backend
                """,
                (
                    object_key,
                    owner_user_id,
                    project_id,
                    category,
                    original_filename,
                    content_type,
                    size_bytes,
                    sha256,
                    storage_backend,
                    now,
                ),
            )
        return StoredObjectResponse(
            object_key=object_key,
            project_id=project_id,
            category=category,
            original_filename=original_filename,
            content_type=content_type,
            size_bytes=size_bytes,
            sha256=sha256,
            storage_backend=storage_backend,
            download_url=f"/api/storage/objects/{object_key}",
            created_at=now,
        )

    def get_storage_object_for_user(self, object_key: str, user_id: str) -> StoredObjectResponse | None:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                """
                SELECT * FROM storage_objects
                WHERE object_key = ? AND owner_user_id = ?
                """,
                (object_key, user_id),
            ).fetchone()
            if row is None:
                return None
            return StoredObjectResponse(
                object_key=row["object_key"],
                project_id=row["project_id"],
                category=row["category"],
                original_filename=row["original_filename"],
                content_type=row["content_type"],
                size_bytes=row["size_bytes"],
                sha256=row["sha256"],
                storage_backend=row["storage_backend"],
                download_url=f"/api/storage/objects/{row['object_key']}",
                created_at=row["created_at"],
            )

    def list_storage_objects_for_project(self, project_id: str, user_id: str) -> list[StoredObjectResponse]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                """
                SELECT * FROM storage_objects
                WHERE project_id = ? AND owner_user_id = ?
                ORDER BY created_at DESC
                """,
                (project_id, user_id),
            ).fetchall()
            return [
                StoredObjectResponse(
                    object_key=r["object_key"],
                    project_id=r["project_id"],
                    category=r["category"],
                    original_filename=r["original_filename"],
                    content_type=r["content_type"],
                    size_bytes=r["size_bytes"],
                    sha256=r["sha256"],
                    storage_backend=r["storage_backend"],
                    download_url=f"/api/storage/objects/{r['object_key']}",
                    created_at=r["created_at"],
                )
                for r in rows
            ]

    def list_user_storage_keys(self, user_id: str) -> set[str]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT object_key FROM storage_objects WHERE owner_user_id = ?",
                (user_id,),
            ).fetchall()
            return {r["object_key"] for r in rows}

    def delete_storage_object_for_user(self, object_key: str, user_id: str) -> bool:
        with self._lock, self._connect() as conn:
            cur = conn.execute(
                "DELETE FROM storage_objects WHERE object_key = ? AND owner_user_id = ?",
                (object_key, user_id),
            )
            return cur.rowcount > 0

    # --- Chat & Reports ---

    def append_chat_messages(self, model_id: str, messages: list[ChatMessageRecord]) -> None:
        with self._lock, self._connect() as conn:
            for msg in messages:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO ai_conversations (
                        id, model_id, role, content, selected_room_id,
                        proposed_changes_json, referenced_rooms_json, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        msg.id,
                        model_id,
                        msg.role,
                        msg.content,
                        msg.selected_room_id,
                        msg.proposed_changes.model_dump_json() if msg.proposed_changes else None,
                        json.dumps(msg.referenced_rooms),
                        msg.created_at,
                    ),
                )

    def get_chat_history(self, model_id: str) -> list[ChatMessageRecord]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                """
                SELECT id, role, content, selected_room_id, proposed_changes_json,
                       referenced_rooms_json, created_at
                FROM ai_conversations
                WHERE model_id = ?
                ORDER BY created_at ASC, rowid ASC
                """,
                (model_id,),
            ).fetchall()
            records: list[ChatMessageRecord] = []
            for r in rows:
                proposed = (
                    ModelCustomizationConfig.model_validate_json(r["proposed_changes_json"])
                    if r["proposed_changes_json"]
                    else None
                )
                records.append(
                    ChatMessageRecord(
                        id=r["id"],
                        role=r["role"],
                        content=r["content"],
                        selected_room_id=r["selected_room_id"],
                        proposed_changes=proposed,
                        referenced_rooms=json.loads(r["referenced_rooms_json"] or "[]"),
                        created_at=r["created_at"],
                    )
                )
            return records

    def clear_chat_history(self, model_id: str) -> int:
        with self._lock, self._connect() as conn:
            cur = conn.execute("DELETE FROM ai_conversations WHERE model_id = ?", (model_id,))
            return cur.rowcount

    def save_report(
        self,
        report: ArchitecturalReportResponse,
        *,
        user_id: str | None = None,
        pdf_object_key: str | None = None,
    ) -> str:
        report_id = f"rpt-{uuid.uuid4().hex[:10]}"
        with self._lock, self._connect() as conn:
            resolved_uid = user_id
            if not resolved_uid:
                row = conn.execute(
                    "SELECT user_id FROM models_3d WHERE model_id = ?",
                    (report.model_id,),
                ).fetchone()
                resolved_uid = row["user_id"] if row else LEGACY_USER_ID
            conn.execute(
                """
                INSERT INTO reports (id, model_id, user_id, pdf_object_key, report_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (report_id, report.model_id, resolved_uid, pdf_object_key, report.model_dump_json(), report.generated_at),
            )
        return report_id

    def list_reports(self, model_id: str) -> list[ArchitecturalReportResponse]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT report_json FROM reports WHERE model_id = ? ORDER BY created_at DESC",
                (model_id,),
            ).fetchall()
            return [ArchitecturalReportResponse.model_validate_json(r["report_json"]) for r in rows]

    def migrate_from_files(
        self,
        models_dir: Path,
        *,
        target_user_id: str | None = None,
    ) -> MigrationStatusResponse:
        """Idempotently import file-based models into SQLite under explicit ownership."""
        migrated_now = 0
        resolved_owner = target_user_id or LEGACY_USER_ID
        if models_dir.exists():
            for folder in sorted(models_dir.iterdir()):
                if not folder.is_dir():
                    continue
                meta_path = folder / "metadata.json"
                if not meta_path.exists():
                    continue
                try:
                    meta = ModelMetadataResponse.model_validate_json(
                        meta_path.read_text(encoding="utf-8")
                    )
                except Exception:
                    continue

                existing = self.get_model(meta.model_id)
                if existing is not None:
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
                    except Exception:
                        pass

                req_path = folder / "request.json"
                req_json = req_path.read_text(encoding="utf-8") if req_path.exists() else None
                self.upsert_model(meta, request_json=req_json, user_id=resolved_owner)
                migrated_now += 1

        return self.get_status(migrated_override=migrated_now)

    def get_status(self, *, migrated_override: int = 0) -> MigrationStatusResponse:
        with self._lock, self._connect() as conn:
            models_count = conn.execute("SELECT COUNT(*) FROM models_3d").fetchone()[0]
            conv_count = conn.execute("SELECT COUNT(*) FROM ai_conversations").fetchone()[0]
            reports_count = conn.execute("SELECT COUNT(*) FROM reports").fetchone()[0]
        return MigrationStatusResponse(
            db_path=str(self.db_path),
            migrated_models=migrated_override,
            total_db_models=int(models_count),
            total_db_conversations=int(conv_count),
            total_db_reports=int(reports_count),
        )
