"""Image preprocessing pipeline for architectural floor plans and OCR."""

from __future__ import annotations

from dataclasses import dataclass
import math

import cv2
import numpy as np


@dataclass(frozen=True)
class PreprocessedFloorPlan:
    """Intermediate and final OpenCV matrices plus preprocessing telemetry."""

    rgb: np.ndarray
    gray: np.ndarray
    denoised: np.ndarray
    deskewed_gray: np.ndarray
    enhanced: np.ndarray
    adaptive_thresh: np.ndarray
    edges: np.ndarray
    skew_angle_deg: float
    steps_applied: list[str]


def estimate_skew_angle_deg(edges: np.ndarray) -> float:
    """Estimate minor drawing tilt within [-12, +12] degrees using Hough line consensus."""
    height, width = edges.shape[:2]
    min_len = max(30, int(min(width, height) * 0.08))
    lines = cv2.HoughLinesP(
        edges,
        rho=1,
        theta=np.pi / 360.0,
        threshold=50,
        minLineLength=min_len,
        maxLineGap=10,
    )
    if lines is None:
        return 0.0

    tilts: list[float] = []
    for raw in np.reshape(lines, (-1, 4)):
        x1, y1, x2, y2 = int(raw[0]), int(raw[1]), int(raw[2]), int(raw[3])
        if math.hypot(x2 - x1, y2 - y1) < min_len:
            continue
        deg = math.degrees(math.atan2(y2 - y1, x2 - x1))
        # Fold onto nearest 90-degree orthogonal axis deviation (-45..+45)
        nearest_ortho = round(deg / 90.0) * 90.0
        diff = deg - nearest_ortho
        if -12.0 <= diff <= 12.0:
            tilts.append(diff)

    if len(tilts) < 3:
        return 0.0

    median_tilt = float(np.median(tilts))
    # Ignore negligible < 0.35 deg jitter to preserve exact orthogonal raster sharpness
    if abs(median_tilt) < 0.35:
        return 0.0
    return round(median_tilt, 2)


def rotate_image_white_bg(image: np.ndarray, angle_deg: float) -> np.ndarray:
    """Rotate image around its center filling exposed borders with architectural white."""
    h, w = image.shape[:2]
    center = (w / 2.0, h / 2.0)
    mat = cv2.getRotationMatrix2D(center, angle_deg, 1.0)
    border_val = (255, 255, 255) if image.ndim == 3 else 255
    return cv2.warpAffine(
        image,
        mat,
        (w, h),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=border_val,
    )


def preprocess_floor_plan(rgb_image: np.ndarray) -> PreprocessedFloorPlan:
    """Apply grayscale, denoising, deskewing, CLAHE contrast boost, and adaptive thresholding."""
    steps = ["grayscale"]
    gray = cv2.cvtColor(rgb_image, cv2.COLOR_RGB2GRAY)

    # Edge-preserving denoising keeps crisp thin architectural glyphs intact
    denoised = cv2.fastNlMeansDenoising(gray, None, h=6, templateWindowSize=7, searchWindowSize=21)
    steps.append("noise_reduction")

    initial_edges = cv2.Canny(denoised, 50, 150, apertureSize=3)
    skew_angle = estimate_skew_angle_deg(initial_edges)

    working_rgb = rgb_image
    working_gray = denoised
    if abs(skew_angle) >= 0.35:
        working_rgb = rotate_image_white_bg(rgb_image, skew_angle)
        working_gray = rotate_image_white_bg(denoised, skew_angle)
        steps.append(f"deskew({skew_angle:+.2f}deg)")

    # CLAHE + gentle unsharp sharpening improves faded blueprint annotations
    clahe = cv2.createCLAHE(clipLimit=2.2, tileGridSize=(8, 8))
    contrasted = clahe.apply(working_gray)
    blurred = cv2.GaussianBlur(contrasted, (3, 3), 0)
    enhanced = cv2.addWeighted(contrasted, 1.25, blurred, -0.25, 0)
    steps.append("contrast_enhancement")

    adaptive_thresh = cv2.adaptiveThreshold(
        enhanced,
        255,
        cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
        cv2.THRESH_BINARY_INV,
        25,
        9,
    )
    steps.append("adaptive_thresholding")

    edges = cv2.Canny(enhanced, 50, 150, apertureSize=3)
    return PreprocessedFloorPlan(
        rgb=working_rgb,
        gray=gray,
        denoised=denoised,
        deskewed_gray=working_gray,
        enhanced=enhanced,
        adaptive_thresh=adaptive_thresh,
        edges=edges,
        skew_angle_deg=skew_angle,
        steps_applied=steps,
    )
