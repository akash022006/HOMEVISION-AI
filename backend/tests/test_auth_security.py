"""Security & ownership Pytest suite for Step 10 authentication, tokens, CSRF, and cross-user isolation."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
import logging
from pathlib import Path

from fastapi.testclient import TestClient
import jwt
import pytest

from app.config import get_settings
from app.db.database import DatabaseStore
import app.main as main_mod
from app.services.auth import create_access_token
from tests.test_house_generator import _two_bedroom_house_payload


def _init_env(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    *,
    rate_limit: int = 50,
) -> TestClient:
    monkeypatch.setenv("DB_PATH", str(tmp_path / "sec.db"))
    monkeypatch.setenv("MODELS_DIR", str(tmp_path / "models"))
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setenv("JWT_SECRET_KEY", "test-super-secret-jwt-key-32-chars-minimum-123456")
    monkeypatch.setenv("AUTH_RATE_LIMIT_PER_MINUTE", str(rate_limit))
    monkeypatch.setattr(main_mod, "settings", get_settings())
    monkeypatch.setattr(main_mod, "_db_cache", {})
    monkeypatch.setattr(main_mod, "_storage_cache", {})
    main_mod._rate_limiter.reset()
    main_mod.app.dependency_overrides.clear()
    return TestClient(main_mod.app)


def _register_user(client: TestClient, email: str, password: str = "StrongPass!99", name: str = "User") -> dict:
    res = client.post(
        "/api/auth/register",
        json={"email": email, "password": password, "display_name": name},
    )
    assert res.status_code == 201, res.text
    return res.json()


def test_registration_password_validation_duplicates_and_no_secret_leaks(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    client = _init_env(tmp_path, monkeypatch)

    # Weak passwords rejected
    for weak_pw in ("Short1!", "lowercase123!", "UPPERCASE123!", "NoDigitsHere!", "NoSpecialChar123"):
        res = client.post(
            "/api/auth/register",
            json={"email": "weak@homevision.ai", "password": weak_pw, "display_name": "Weak"},
        )
        assert res.status_code == 422

    # Valid registration succeeds and never exposes password hash or JWT secret
    body = _register_user(client, "alice@homevision.ai", "AliceStrong!123", "Alice Studio")
    assert "password_hash" not in body["user"]
    assert "test-super-secret-jwt-key" not in str(body)

    # DB stores salted scrypt hash, never plaintext password
    db = DatabaseStore(tmp_path / "sec.db")
    stored = db.get_user_auth_by_email("alice@homevision.ai")
    assert stored is not None
    assert stored["password_hash"].startswith("scrypt$")
    assert "AliceStrong!123" not in stored["password_hash"]

    # Duplicate email rejected (409)
    dup = client.post(
        "/api/auth/register",
        json={"email": "alice@homevision.ai", "password": "AliceStrong!123", "display_name": "Alice2"},
    )
    assert dup.status_code == 409

    # Invalid login credentials rejected (401)
    bad_pw = client.post(
        "/api/auth/login",
        json={"email": "alice@homevision.ai", "password": "WrongPassword!1"},
    )
    assert bad_pw.status_code == 401
    unknown_user = client.post(
        "/api/auth/login",
        json={"email": "nobody@homevision.ai", "password": "WrongPassword!1"},
    )
    assert unknown_user.status_code == 401

    # Verify zero secrets leaked in logs
    log_blob = "\n".join(r.getMessage() for r in caplog.records)
    assert "AliceStrong!123" not in log_blob
    assert "test-super-secret-jwt-key" not in log_blob
    assert "scrypt$" not in log_blob


def test_rate_limiting_and_jwt_expiry_and_forged_tokens(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    client = _init_env(tmp_path, monkeypatch, rate_limit=4)
    _register_user(client, "ratetest@homevision.ai", "ValidPass!123", "Rate User")

    # Exceed login rate limit (4 allowed per minute)
    for _ in range(4):
        client.post(
            "/api/auth/login",
            json={"email": "ratetest@homevision.ai", "password": "WrongPassword!1"},
        )
    limited = client.post(
        "/api/auth/login",
        json={"email": "ratetest@homevision.ai", "password": "ValidPass!123"},
    )
    assert limited.status_code == 429

    # Unauthenticated request rejected (401)
    anon_client = TestClient(main_mod.app)
    assert anon_client.get("/api/projects").status_code == 401
    assert anon_client.get("/api/models").status_code == 401

    # Expired JWT rejected (401)
    expired_jwt = create_access_token(
        user_id="usr-123",
        email="ratetest@homevision.ai",
        settings=main_mod.settings,
        expires_delta=timedelta(seconds=-10),
    )
    exp_res = client.get("/api/auth/me", headers={"Authorization": f"Bearer {expired_jwt}"})
    assert exp_res.status_code == 401

    # Forged/invalid JWT rejected (401)
    forged_jwt = jwt.encode(
        {"sub": "usr-123", "type": "access", "exp": 9999999999},
        "attacker-wrong-secret",
        algorithm="HS256",
    )
    forged_res = client.get("/api/auth/me", headers={"Authorization": f"Bearer {forged_jwt}"})
    assert forged_res.status_code == 401


def test_refresh_rotation_replay_detection_concurrent_refresh_and_logout(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    client = _init_env(tmp_path, monkeypatch)
    client.post(
        "/api/auth/register",
        json={"email": "rot@homevision.ai", "password": "RotatePass!123", "display_name": "Rotator"},
    )
    refresh_1 = client.cookies.get("hv_refresh_token")
    csrf_1 = client.cookies.get("hv_csrf_token")
    assert refresh_1 and csrf_1

    # Cookie-based state-changing request without CSRF header MUST fail with 403
    no_csrf = client.post("/api/projects", json={"name": "Blocked Project"})
    assert no_csrf.status_code == 403

    # Cookie-based POST WITH matching X-CSRF-Token succeeds
    with_csrf = client.post(
        "/api/projects",
        json={"name": "CSRF Protected Project"},
        headers={"X-CSRF-Token": csrf_1},
    )
    assert with_csrf.status_code == 201

    # Refresh token rotation works and invalidates refresh_1
    ref_res = client.post("/api/auth/refresh", headers={"X-CSRF-Token": csrf_1})
    assert ref_res.status_code == 200
    refresh_2 = client.cookies.get("hv_refresh_token")
    assert refresh_2 and refresh_2 != refresh_1

    # Replay attempt using old refresh_1 MUST fail (401) AND revoke family (so refresh_2 is ALSO killed!)
    attacker_client = TestClient(main_mod.app)
    replay_res = attacker_client.post("/api/auth/refresh", json={"refresh_token": refresh_1})
    assert replay_res.status_code == 401
    after_replay = attacker_client.post("/api/auth/refresh", json={"refresh_token": refresh_2})
    assert after_replay.status_code == 401

    # New login -> test concurrent refresh race (only 1 succeeds, 1 fails)
    login_res = client.post(
        "/api/auth/login",
        json={"email": "rot@homevision.ai", "password": "RotatePass!123"},
    )
    assert login_res.status_code == 200
    concurrent_token = client.cookies.get("hv_refresh_token")

    def _attempt_refresh() -> int:
        c = TestClient(main_mod.app)
        return c.post("/api/auth/refresh", json={"refresh_token": concurrent_token}).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: _attempt_refresh(), range(2)))
    assert sorted(results) == [200, 401]

    # Logout revokes active refresh token
    client_logout = TestClient(main_mod.app)
    client_logout.post(
        "/api/auth/login",
        json={"email": "rot@homevision.ai", "password": "RotatePass!123"},
    )
    tok_to_revoke = client_logout.cookies.get("hv_refresh_token")
    csrf_out = client_logout.cookies.get("hv_csrf_token")
    out_res = client_logout.post("/api/auth/logout", headers={"X-CSRF-Token": csrf_out})
    assert out_res.status_code == 200
    assert client_logout.post("/api/auth/refresh", json={"refresh_token": tok_to_revoke}).status_code == 401


def test_cross_user_isolation_across_projects_models_ai_reports_and_storage(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    client = _init_env(tmp_path, monkeypatch)

    # User A creates project, 3D model, attachment
    alice_client = TestClient(main_mod.app)
    alice_auth = _register_user(alice_client, "alice@studio.ai", "AlicePass!123", "Alice")
    alice_headers = {"Authorization": f"Bearer {alice_auth['access_token']}"}

    proj_res = alice_client.post(
        "/api/projects",
        json={"name": "Alice Secret Villa", "house_type": "Modern Villa", "floors": 2},
        headers=alice_headers,
    )
    assert proj_res.status_code == 201
    alice_proj_id = proj_res.json()["id"]

    payload = _two_bedroom_house_payload()
    payload["project_id"] = alice_proj_id
    gen_res = alice_client.post("/api/models/generate", json=payload, headers=alice_headers)
    assert gen_res.status_code == 200
    alice_model_id = gen_res.json()["model_id"]

    png_bytes = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
    up_res = alice_client.post(
        f"/api/storage/projects/{alice_proj_id}/attachments",
        data={"category": "floor_plan"},
        files={"file": ("secret-plan.png", png_bytes, "image/png")},
        headers=alice_headers,
    )
    assert up_res.status_code == 201
    alice_obj_key = up_res.json()["object_key"]

    # User B registers and MUST NOT see or access ANY of Alice's resources!
    bob_client = TestClient(main_mod.app)
    bob_auth = _register_user(bob_client, "bob@studio.ai", "BobStrong!123", "Bob")
    bob_headers = {"Authorization": f"Bearer {bob_auth['access_token']}"}

    assert bob_client.get("/api/projects", headers=bob_headers).json() == []
    assert bob_client.get("/api/models", headers=bob_headers).json() == []

    # Cross-user direct ID access must consistently return 404 without leaking resource details
    assert bob_client.get(f"/api/projects/{alice_proj_id}", headers=bob_headers).status_code == 404
    assert bob_client.patch(f"/api/projects/{alice_proj_id}", json={"name": "Hacked"}, headers=bob_headers).status_code == 404
    assert bob_client.delete(f"/api/projects/{alice_proj_id}", headers=bob_headers).status_code == 404
    assert bob_client.get(f"/api/models/{alice_model_id}", headers=bob_headers).status_code == 404
    assert bob_client.get(f"/api/models/{alice_model_id}/download", headers=bob_headers).status_code == 404
    assert bob_client.get(f"/api/models/{alice_model_id}/customization", headers=bob_headers).status_code == 404
    assert bob_client.put(f"/api/models/{alice_model_id}/customization", json={"lighting_preset": "night"}, headers=bob_headers).status_code == 404
    assert bob_client.post(f"/api/models/{alice_model_id}/export", headers=bob_headers).status_code == 404
    assert bob_client.post(f"/api/models/{alice_model_id}/ai/analyze", json={}, headers=bob_headers).status_code == 404
    assert bob_client.post(f"/api/models/{alice_model_id}/ai/interior", json={"theme": "Modern"}, headers=bob_headers).status_code == 404
    assert bob_client.get(f"/api/models/{alice_model_id}/ai/chat", headers=bob_headers).status_code == 404
    assert bob_client.post(f"/api/models/{alice_model_id}/ai/chat", json={"message": "Leak info"}, headers=bob_headers).status_code == 404
    assert bob_client.get(f"/api/models/{alice_model_id}/report", headers=bob_headers).status_code == 404
    assert bob_client.get(f"/api/models/{alice_model_id}/report/pdf", headers=bob_headers).status_code == 404
    assert bob_client.get(f"/api/storage/projects/{alice_proj_id}/objects", headers=bob_headers).status_code == 404
    assert bob_client.get(f"/api/storage/objects/{alice_obj_key}", headers=bob_headers).status_code == 404
    assert bob_client.delete(f"/api/storage/objects/{alice_obj_key}", headers=bob_headers).status_code == 404
