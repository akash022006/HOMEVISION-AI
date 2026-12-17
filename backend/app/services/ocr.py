"""Modular OCR integration and providers for architectural floor plans."""

from __future__ import annotations

from dataclasses import dataclass, field
from io import BytesIO
import logging
import shutil
import subprocess
from typing import Literal, Protocol

import cv2
from google import genai
from google.genai import types
import numpy as np
from PIL import Image
from pydantic import BaseModel, Field

from ..schemas import BoundingBox, ExtractedLabel

logger = logging.getLogger("homevision.ocr")

OCRCategory = Literal[
    "room_label",
    "dimension",
    "door_label",
    "window_label",
    "scale_note",
    "title",
    "architectural_note",
    "unknown",
]


@dataclass(frozen=True)
class RichOCRItem:
    id: str
    text: str | None
    category: OCRCategory
    bbox: BoundingBox
    readable: bool
    confidence: float
    reason: str | None = None


@dataclass(frozen=True)
class OCRResult:
    """Result from running an OCR extractor over a floor plan image."""

    labels: list[ExtractedLabel]
    warnings: list[str]
    confidence: float
    rich_items: list[RichOCRItem] = field(default_factory=list)
    engine_used: str = "none"


class OCRExtractor(Protocol):
    """Pluggable OCR interface so any OCR backend can be wired without changing callers."""

    def extract(
        self,
        gray_image: np.ndarray,
        wall_mask: np.ndarray,
        *,
        enhanced_image: np.ndarray | None = None,
    ) -> OCRResult:
        """Detect and read text/dimension regions from a floor plan image."""


class _VisionOCRItemDraft(BaseModel):
    text: str
    category: OCRCategory = "architectural_note"
    ymin: int = Field(ge=0, le=1000)
    xmin: int = Field(ge=0, le=1000)
    ymax: int = Field(ge=0, le=1000)
    xmax: int = Field(ge=0, le=1000)
    confidence: float = Field(ge=0.0, le=1.0)


class _VisionOCRDraft(BaseModel):
    items: list[_VisionOCRItemDraft] = Field(default_factory=list)


def detect_unreadable_text_regions(
    gray_image: np.ndarray,
    wall_mask: np.ndarray,
    max_regions: int = 30,
) -> list[ExtractedLabel]:
    """Locate compact text-like candidate regions without inventing any text values."""
    kernel_wall = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5))
    walls_dilated = cv2.dilate(wall_mask, kernel_wall, iterations=1)

    _, thresh = cv2.threshold(gray_image, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    non_wall = cv2.bitwise_and(thresh, cv2.bitwise_not(walls_dilated))

    kernel_text = cv2.getStructuringElement(cv2.MORPH_RECT, (11, 3))
    grouped = cv2.morphologyEx(non_wall, cv2.MORPH_CLOSE, kernel_text)

    contours, _ = cv2.findContours(grouped, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    height, width = gray_image.shape[:2]
    candidates: list[ExtractedLabel] = []

    for contour in contours:
        x, y, w, h = cv2.boundingRect(contour)
        area = w * h
        if w < 12 or h < 6 or w > width * 0.35 or h > height * 0.12:
            continue
        if area < 90 or area > (width * height * 0.03):
            continue
        aspect = w / float(h)
        if aspect < 0.8 or aspect > 16.0:
            continue

        candidates.append(
            ExtractedLabel(
                id=f"label-cand-{len(candidates) + 1}",
                text=None,
                bbox=BoundingBox(x=int(x), y=int(y), width=int(w), height=int(h)),
                readable=False,
                confidence=0.0,
                reason="OCR engine not configured; text/dimension region could not be read.",
            )
        )
        if len(candidates) >= max_regions:
            break

    return candidates


def _is_essentially_blank(gray_image: np.ndarray) -> bool:
    """Check whether image contains almost no foreground ink pixels."""
    dark_ratio = float(np.mean(gray_image < 235))
    return dark_ratio < 0.0005


class DefaultOCRExtractor:
    """Default safe OCR fallback that locates text-like boxes and marks them unreadable."""

    def __init__(self, engine_name: str = "none") -> None:
        self.engine_name = engine_name

    def extract(
        self,
        gray_image: np.ndarray,
        wall_mask: np.ndarray,
        *,
        enhanced_image: np.ndarray | None = None,
    ) -> OCRResult:
        candidates = detect_unreadable_text_regions(gray_image, wall_mask)
        rich = [
            RichOCRItem(
                id=c.id,
                text=None,
                category="unknown",
                bbox=c.bbox,
                readable=False,
                confidence=0.0,
                reason=c.reason,
            )
            for c in candidates
        ]
        warnings: list[str] = []
        if self.engine_name == "none":
            if candidates:
                warnings.append(
                    f"OCR is not configured (OCR_ENGINE=none): detected {len(candidates)} "
                    "candidate text/dimension region(s) marked unreadable."
                )
            else:
                warnings.append(
                    "OCR is not configured (OCR_ENGINE=none); no dimension measurements were extracted."
                )
        else:
            warnings.append(
                f"Configured OCR engine '{self.engine_name}' is unavailable; "
                "dimension regions are marked unreadable."
            )

        return OCRResult(
            labels=candidates,
            warnings=warnings,
            confidence=0.0,
            rich_items=rich,
            engine_used="none",
        )


class TesseractOCRExtractor:
    """Tesseract CLI TSV OCR extractor when tesseract binary is installed on host."""

    def __init__(self, executable_path: str | None = None) -> None:
        self.executable = executable_path or shutil.which("tesseract")

    def is_available(self) -> bool:
        return bool(self.executable)

    def extract(
        self,
        gray_image: np.ndarray,
        wall_mask: np.ndarray,
        *,
        enhanced_image: np.ndarray | None = None,
    ) -> OCRResult:
        if not self.executable:
            return DefaultOCRExtractor("tesseract").extract(gray_image, wall_mask)

        target = enhanced_image if enhanced_image is not None else gray_image
        if _is_essentially_blank(target):
            return OCRResult(
                labels=[],
                warnings=["Image contains negligible foreground ink; no OCR text detected."],
                confidence=0.0,
                rich_items=[],
                engine_used="tesseract",
            )

        buf = BytesIO()
        Image.fromarray(target).save(buf, format="PNG")
        try:
            proc = subprocess.run(
                [self.executable, "stdin", "stdout", "--psm", "11", "tsv"],
                input=buf.getvalue(),
                capture_output=True,
                timeout=20,
                check=False,
            )
        except Exception as exc:
            logger.warning("Tesseract execution failed: %s", exc)
            return OCRResult(
                labels=[],
                warnings=["Tesseract execution failed; manual review required."],
                confidence=0.0,
                rich_items=[],
                engine_used="tesseract",
            )

        lines = proc.stdout.decode("utf-8", errors="ignore").splitlines()
        labels: list[ExtractedLabel] = []
        rich_items: list[RichOCRItem] = []
        for idx, row in enumerate(lines[1:]):
            cols = row.split("\t")
            if len(cols) < 12:
                continue
            text = cols[11].strip()
            if not text:
                continue
            try:
                x, y, w, h = int(cols[6]), int(cols[7]), int(cols[8]), int(cols[9])
                conf_raw = float(cols[10])
            except ValueError:
                continue
            if conf_raw < 0:
                continue
            conf = round(max(0.0, min(1.0, conf_raw / 100.0)), 2)
            item_id = f"ocr-tess-{len(labels) + 1}-{idx}"
            bbox = BoundingBox(x=max(0, x), y=max(0, y), width=max(4, w), height=max(4, h))
            labels.append(
                ExtractedLabel(
                    id=item_id,
                    text=text,
                    bbox=bbox,
                    readable=True,
                    confidence=conf,
                )
            )
            rich_items.append(
                RichOCRItem(
                    id=item_id,
                    text=text,
                    category="architectural_note",
                    bbox=bbox,
                    readable=True,
                    confidence=conf,
                )
            )

        overall_conf = (
            round(float(np.mean([i.confidence for i in rich_items])), 2) if rich_items else 0.0
        )
        return OCRResult(
            labels=labels,
            warnings=[],
            confidence=overall_conf,
            rich_items=rich_items,
            engine_used="tesseract",
        )


class GeminiVisionOCRExtractor:
    """Modular AI Vision OCR extractor using Google Gemini multimodal structured output."""

    def __init__(
        self,
        *,
        api_key: str,
        model_name: str = "gemini-3.5-flash-lite",
    ) -> None:
        self._api_key = (api_key or "").strip()
        self.model_name = (model_name or "gemini-3.5-flash-lite").strip()
        self._client = (
            genai.Client(api_key=self._api_key)
            if self._api_key and self._api_key != "your_gemini_api_key_here"
            else None
        )

    def is_available(self) -> bool:
        return self._client is not None

    def extract(
        self,
        gray_image: np.ndarray,
        wall_mask: np.ndarray,
        *,
        enhanced_image: np.ndarray | None = None,
    ) -> OCRResult:
        if self._client is None:
            return DefaultOCRExtractor("gemini_vision").extract(gray_image, wall_mask)

        target = enhanced_image if enhanced_image is not None else gray_image
        if _is_essentially_blank(target):
            return OCRResult(
                labels=[],
                warnings=["Image appears blank; skipping Vision OCR without inventing labels."],
                confidence=0.0,
                rich_items=[],
                engine_used="gemini_vision",
            )

        height, width = target.shape[:2]
        buf = BytesIO()
        Image.fromarray(target).convert("RGB").save(buf, format="PNG")
        png_bytes = buf.getvalue()

        system_prompt = (
            "You are a precision architectural floor-plan OCR reader. Extract ONLY verbatim text annotations visible "
            "in the image along with normalized bounding boxes in [0..1000] coordinates (ymin, xmin, ymax, xmax) "
            "and honest confidence (0.0 to 1.0). "
            "Classify each item into one of: room_label, dimension, door_label, window_label, scale_note, title, "
            "architectural_note, unknown. "
            "STRICT RULE: Never guess or invent room names or numbers that are illegible or missing."
        )
        candidate_models = []
        for m in (self.model_name, "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.8-flash"):
            if m and m not in candidate_models:
                candidate_models.append(m)

        draft: _VisionOCRDraft | None = None
        last_err: str | None = None
        used_model = self.model_name
        for m in candidate_models:
            try:
                response = self._client.models.generate_content(
                    model=m,
                    contents=[
                        types.Part.from_bytes(data=png_bytes, mime_type="image/png"),
                        "Read all legible room labels, dimensions, door/window tags, scale annotations, and notes.",
                    ],
                    config=types.GenerateContentConfig(
                        system_instruction=system_prompt,
                        response_mime_type="application/json",
                        response_schema=_VisionOCRDraft,
                        temperature=0.1,
                    ),
                )
                parsed = getattr(response, "parsed", None)
                if isinstance(parsed, _VisionOCRDraft):
                    draft = parsed
                    used_model = m
                    break
                text_body = (getattr(response, "text", None) or "").strip()
                if text_body:
                    draft = _VisionOCRDraft.model_validate_json(text_body)
                    used_model = m
                    break
            except Exception as exc:
                last_err = str(exc)[:180]
                logger.warning("Gemini Vision OCR candidate model=%s failed: %s", m, last_err)
                continue

        if draft is None:
            fallback = DefaultOCRExtractor("none").extract(gray_image, wall_mask)
            return OCRResult(
                labels=fallback.labels,
                warnings=[
                    "Vision OCR service was temporarily unavailable; falling back to unreadable region detection.",
                    *fallback.warnings,
                ],
                confidence=0.0,
                rich_items=fallback.rich_items,
                engine_used="none",
            )

        labels: list[ExtractedLabel] = []
        rich_items: list[RichOCRItem] = []
        for idx, item in enumerate(draft.items[:60]):
            clean_text = (item.text or "").strip()
            if not clean_text:
                continue
            x1 = int(max(0, min(width - 1, round((item.xmin / 1000.0) * width))))
            y1 = int(max(0, min(height - 1, round((item.ymin / 1000.0) * height))))
            x2 = int(max(x1 + 4, min(width, round((item.xmax / 1000.0) * width))))
            y2 = int(max(y1 + 4, min(height, round((item.ymax / 1000.0) * height))))
            bbox = BoundingBox(x=x1, y=y1, width=x2 - x1, height=y2 - y1)
            conf = round(float(item.confidence), 2)
            item_id = f"ocr-vis-{idx + 1}"
            labels.append(
                ExtractedLabel(
                    id=item_id,
                    text=clean_text,
                    bbox=bbox,
                    readable=conf >= 0.35,
                    confidence=conf,
                    reason=None if conf >= 0.35 else "Low OCR confidence; verify text manually.",
                )
            )
            rich_items.append(
                RichOCRItem(
                    id=item_id,
                    text=clean_text,
                    category=item.category,
                    bbox=bbox,
                    readable=conf >= 0.35,
                    confidence=conf,
                    reason=None if conf >= 0.35 else "Low OCR confidence; verify text manually.",
                )
            )

        overall_conf = round(float(np.mean([r.confidence for r in rich_items])), 2) if rich_items else 0.0
        return OCRResult(
            labels=labels,
            warnings=[],
            confidence=overall_conf,
            rich_items=rich_items,
            engine_used=f"gemini_vision:{used_model}",
        )


def build_ocr_extractor(
    *,
    engine_name: str = "auto",
    gemini_api_key: str = "",
    gemini_model: str = "gemini-3.5-flash-lite",
) -> OCRExtractor:
    """Resolve requested OCR engine into an instantiated OCRExtractor."""
    normalized = (engine_name or "auto").strip().lower()
    if normalized == "none":
        return DefaultOCRExtractor("none")
    if normalized == "tesseract":
        tess = TesseractOCRExtractor()
        return tess if tess.is_available() else DefaultOCRExtractor("tesseract")
    if normalized == "gemini_vision":
        vis = GeminiVisionOCRExtractor(api_key=gemini_api_key, model_name=gemini_model)
        return vis if vis.is_available() else DefaultOCRExtractor("gemini_vision")
    if normalized == "auto":
        tess = TesseractOCRExtractor()
        if tess.is_available():
            return tess
        vis = GeminiVisionOCRExtractor(api_key=gemini_api_key, model_name=gemini_model)
        if vis.is_available():
            return vis
        return DefaultOCRExtractor("none")
    return DefaultOCRExtractor(normalized)
