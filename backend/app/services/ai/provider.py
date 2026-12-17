"""Pluggable AI provider abstraction and Gemini implementation."""

from __future__ import annotations

import base64
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeoutError
import logging
from typing import Protocol, TypeVar
import time

from google import genai
from google.genai import types
from google.genai.errors import APIError
from pydantic import BaseModel

from app.config import Settings

logger = logging.getLogger("homevision.ai")

TModel = TypeVar("TModel", bound=BaseModel)

FALLBACK_GEMINI_MODELS = (
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-4-hydrogen",
    "gemini-3.8-flash",
)


class AIProviderError(RuntimeError):
    """Base error raised when an AI provider call fails."""


class AIProviderConfigurationError(AIProviderError):
    """Raised when required provider credentials or config are missing."""


class AIProviderTimeoutError(AIProviderError):
    """Raised when an AI provider request exceeds configured timeout."""


class AIProvider(Protocol):
    """Abstract interface for interchangeable LLM/AI providers."""

    provider_name: str
    model_name: str

    def generate_structured(
        self,
        *,
        system_instruction: str,
        prompt: str,
        response_schema: type[TModel],
        temperature: float = 0.25,
    ) -> tuple[TModel, str]:
        """Generate a validated Pydantic object and return (model_instance, model_used)."""

    def generate_concept_image(self, prompt: str) -> str | None:
        """Generate an optional concept image data URL when enabled and supported."""


def _sanitize_error_message(raw: object) -> str:
    """Ensure API keys or bearer secrets are never echoed into logs or API errors."""
    text = str(raw or "Unknown AI provider error")
    for marker in ("AIza", "AQ.", "key="):
        if marker in text:
            idx = text.find(marker)
            return text[:idx] + "[REDACTED]"
    return text[:320]


class GeminiAIProvider:
    """Google Gemini AI provider using google-genai SDK with timeout and model fallback."""

    provider_name = "gemini"

    def __init__(
        self,
        *,
        api_key: str,
        model_name: str = "gemini-3.5-flash-lite",
        timeout_seconds: int = 30,
        enable_concept_image_gen: bool = False,
    ) -> None:
        cleaned_key = (api_key or "").strip()
        if not cleaned_key or cleaned_key == "your_gemini_api_key_here":
            raise AIProviderConfigurationError(
                "GEMINI_API_KEY is not configured. Add a valid key to backend/.env or root .env."
            )
        self._api_key = cleaned_key
        self.model_name = (model_name or "gemini-3.5-flash-lite").strip()
        self.timeout_seconds = max(5, int(timeout_seconds))
        self.enable_concept_image_gen = bool(enable_concept_image_gen)
        self._client = genai.Client(api_key=self._api_key)

    def _candidate_models(self) -> list[str]:
        candidates = [self.model_name]
        for fallback in FALLBACK_GEMINI_MODELS:
            if fallback not in candidates:
                candidates.append(fallback)
        # Re-try primary model once after fallback rotation in case of brief 503 burst.
        if len(candidates) > 1:
            candidates.append(self.model_name)
        return candidates

    def _invoke_with_timeout(self, fn, *, timeout_seconds: int | None = None):
        effective_timeout = timeout_seconds if timeout_seconds is not None else self.timeout_seconds
        pool = ThreadPoolExecutor(max_workers=1)
        future = pool.submit(fn)
        try:
            return future.result(timeout=effective_timeout)
        except FutureTimeoutError as exc:
            future.cancel()
            raise AIProviderTimeoutError(
                f"AI provider timed out after {effective_timeout}s."
            ) from exc
        finally:
            pool.shutdown(wait=False, cancel_futures=True)

    def generate_structured(
        self,
        *,
        system_instruction: str,
        prompt: str,
        response_schema: type[TModel],
        temperature: float = 0.25,
    ) -> tuple[TModel, str]:
        last_error: Exception | None = None
        candidates = self._candidate_models()
        for idx, candidate_model in enumerate(candidates):
            try:
                def _call():
                    return self._client.models.generate_content(
                        model=candidate_model,
                        contents=prompt,
                        config=types.GenerateContentConfig(
                            system_instruction=system_instruction,
                            response_mime_type="application/json",
                            response_schema=response_schema,
                            temperature=temperature,
                        ),
                    )

                attempt_timeout = (
                    min(self.timeout_seconds, 12)
                    if idx < len(candidates) - 1
                    else self.timeout_seconds
                )
                response = self._invoke_with_timeout(_call, timeout_seconds=attempt_timeout)
                parsed = getattr(response, "parsed", None)
                if isinstance(parsed, response_schema):
                    return parsed, candidate_model
                text = (getattr(response, "text", None) or "").strip()
                if not text:
                    raise AIProviderError("AI provider returned an empty response.")
                return response_schema.model_validate_json(text), candidate_model
            except AIProviderTimeoutError as exc:
                last_error = exc
                logger.warning("Gemini request timed out on model=%s", candidate_model)
                if idx < len(candidates) - 1:
                    continue
                raise
            except APIError as exc:
                last_error = exc
                status_code = getattr(exc, "code", None)
                logger.warning(
                    "Gemini APIError status=%s model=%s msg=%s",
                    status_code,
                    candidate_model,
                    _sanitize_error_message(exc),
                )
                # Retry next candidate only on transient rate-limit, overload, or unavailable model.
                if status_code in (404, 429, 500, 503):
                    if idx < len(candidates) - 1:
                        time.sleep(1.0)
                    continue
                raise AIProviderError(
                    f"AI provider request failed ({status_code}): {_sanitize_error_message(exc)}"
                ) from exc
            except Exception as exc:
                last_error = exc
                logger.warning(
                    "Gemini structured parse/call failed on model=%s err=%s",
                    candidate_model,
                    _sanitize_error_message(exc),
                )
                break

        if isinstance(last_error, AIProviderTimeoutError):
            raise last_error
        raise AIProviderError(
            f"AI provider failed after retries: {_sanitize_error_message(last_error)}"
        )

    def generate_concept_image(self, prompt: str) -> str | None:
        if not self.enable_concept_image_gen:
            return None
        try:
            def _call():
                return self._client.models.generate_images(
                    model="imagen-3.0-generate-002",
                    prompt=prompt,
                    config=types.GenerateImagesConfig(
                        number_of_images=1,
                        aspect_ratio="16:9",
                    ),
                )

            res = self._invoke_with_timeout(_call)
            generated = getattr(res, "generated_images", None) or []
            if generated and getattr(generated[0], "image", None):
                img_bytes = getattr(generated[0].image, "image_bytes", None)
                if img_bytes:
                    b64 = base64.b64encode(img_bytes).decode("ascii")
                    return f"data:image/png;base64,{b64}"
        except Exception as exc:
            logger.info("Optional concept image generation skipped: %s", _sanitize_error_message(exc))
        return None


def build_ai_provider(settings: Settings) -> AIProvider:
    """Factory that builds the configured AI provider from application settings."""
    provider_name = (settings.ai_provider or "gemini").strip().lower()
    if provider_name == "gemini":
        return GeminiAIProvider(
            api_key=settings.gemini_api_key,
            model_name=settings.gemini_model,
            timeout_seconds=settings.ai_timeout_seconds,
            enable_concept_image_gen=settings.enable_concept_image_gen,
        )
    raise AIProviderConfigurationError(f"Unsupported AI_PROVIDER '{settings.ai_provider}'.")
