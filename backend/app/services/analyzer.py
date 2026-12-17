"""OpenCV + NumPy + Pillow architectural floor plan analysis service."""

from __future__ import annotations

import base64
from io import BytesIO
import math

import cv2
import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError

from ..schemas import (
    BoundingBox,
    ConfidenceSummary,
    DetectedOpening,
    DetectedRoomRegion,
    DetectedWall,
    FloorPlanAnalysisResponse,
    ImageDimensions,
    Point2D,
)
from .ocr import DefaultOCRExtractor, OCRExtractor


def _angle_deg(x1: int, y1: int, x2: int, y2: int) -> float:
    deg = math.degrees(math.atan2(y2 - y1, x2 - x1))
    if deg < 0:
        deg += 180.0
    return round(deg, 1)


def _classify_orientation(angle_deg: float) -> str:
    if angle_deg <= 12.0 or angle_deg >= 168.0:
        return "horizontal"
    if 78.0 <= angle_deg <= 102.0:
        return "vertical"
    return "angled"


def _deduplicate_walls(walls: list[DetectedWall], min_sep_px: float = 10.0) -> list[DetectedWall]:
    """Suppress near-duplicate parallel wall lines from opposite edges of the same wall."""
    kept: list[DetectedWall] = []
    for candidate in sorted(walls, key=lambda w: w.length_px, reverse=True):
        cand_mid_x = (candidate.x1 + candidate.x2) / 2.0
        cand_mid_y = (candidate.y1 + candidate.y2) / 2.0
        duplicate = False
        for existing in kept:
            angle_diff = abs(candidate.angle_deg - existing.angle_deg)
            angle_diff = min(angle_diff, 180.0 - angle_diff)
            if angle_diff > 8.0:
                continue
            ex_mid_x = (existing.x1 + existing.x2) / 2.0
            ex_mid_y = (existing.y1 + existing.y2) / 2.0
            if math.hypot(cand_mid_x - ex_mid_x, cand_mid_y - ex_mid_y) < min_sep_px:
                duplicate = True
                break
        if not duplicate:
            kept.append(candidate)
        if len(kept) >= 120:
            break
    return kept


def _detect_walls(edges: np.ndarray, width: int, height: int) -> tuple[list[DetectedWall], np.ndarray]:
    """Detect architectural wall line candidates via Probabilistic Hough Transform."""
    short_side = min(width, height)
    min_len = max(24, int(short_side * 0.045))
    max_gap = max(8, int(short_side * 0.015))

    raw_lines = cv2.HoughLinesP(
        edges,
        rho=1,
        theta=np.pi / 180.0,
        threshold=45,
        minLineLength=min_len,
        maxLineGap=max_gap,
    )

    hough_mask = np.zeros((height, width), dtype=np.uint8)
    raw_walls: list[DetectedWall] = []

    if raw_lines is not None:
        for idx, line in enumerate(np.reshape(raw_lines, (-1, 4))):
            x1, y1, x2, y2 = (int(line[0]), int(line[1]), int(line[2]), int(line[3]))
            length = math.hypot(x2 - x1, y2 - y1)
            if length < min_len:
                continue
            angle = _angle_deg(x1, y1, x2, y2)
            orientation = _classify_orientation(angle)
            # Confidence scales gently with relative line length and orthogonal alignment.
            length_score = min(1.0, length / max(1.0, short_side * 0.35))
            ortho_bonus = 0.15 if orientation in ("horizontal", "vertical") else 0.0
            conf = round(min(0.95, 0.45 + 0.35 * length_score + ortho_bonus), 2)

            raw_walls.append(
                DetectedWall(
                    id=f"wall-{idx + 1}",
                    x1=x1,
                    y1=y1,
                    x2=x2,
                    y2=y2,
                    length_px=round(length, 1),
                    angle_deg=angle,
                    orientation=orientation,
                    confidence=conf,
                )
            )
            cv2.line(hough_mask, (x1, y1), (x2, y2), 255, thickness=3)

    deduped = _deduplicate_walls(raw_walls)
    renumbered = [
        wall.model_copy(update={"id": f"wall-{idx + 1}"})
        for idx, wall in enumerate(deduped)
    ]
    return renumbered, hough_mask


def _detect_enclosed_rooms(
    enhanced_gray: np.ndarray,
    hough_mask: np.ndarray,
    width: int,
    height: int,
) -> tuple[list[DetectedRoomRegion], np.ndarray]:
    """Identify enclosed interior regions as candidate rooms without assuming all are rooms."""
    adaptive = cv2.adaptiveThreshold(
        enhanced_gray,
        255,
        cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
        cv2.THRESH_BINARY_INV,
        25,
        10,
    )
    wall_mask = cv2.bitwise_or(adaptive, hough_mask)

    close_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5))
    closed_walls = cv2.morphologyEx(wall_mask, cv2.MORPH_CLOSE, close_kernel, iterations=2)

    # Invert walls to get open spaces, pad with 1px white border, and flood-fill exterior.
    open_space = cv2.bitwise_not(closed_walls)
    padded = cv2.copyMakeBorder(open_space, 1, 1, 1, 1, cv2.BORDER_CONSTANT, value=255)
    ff_mask = np.zeros((height + 4, width + 4), dtype=np.uint8)
    cv2.floodFill(padded, ff_mask, (0, 0), 0)
    enclosed_only = padded[1:-1, 1:-1]

    # Separate touching spaces slightly before contour extraction.
    erode_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (3, 3))
    cleaned_enclosed = cv2.morphologyEx(enclosed_only, cv2.MORPH_OPEN, erode_kernel, iterations=1)

    contours, _ = cv2.findContours(cleaned_enclosed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    image_area = float(width * height)
    min_room_area = image_area * 0.012
    max_room_area = image_area * 0.75

    rooms: list[DetectedRoomRegion] = []
    for contour in sorted(contours, key=cv2.contourArea, reverse=True):
        area = float(cv2.contourArea(contour))
        if area < min_room_area or area > max_room_area:
            continue

        x, y, w, h = cv2.boundingRect(contour)
        if w < 24 or h < 24:
            continue
        aspect = max(w / float(h), h / float(w))
        if aspect > 8.0:
            continue
        extent = area / float(w * h)
        if extent < 0.25:
            continue

        peri = cv2.arcLength(contour, True)
        approx = cv2.approxPolyDP(contour, 0.02 * peri, True)
        polygon = [Point2D(x=int(pt[0][0]), y=int(pt[0][1])) for pt in approx]
        conf = round(min(0.88, 0.40 + 0.35 * extent), 2)

        rooms.append(
            DetectedRoomRegion(
                id=f"room-cand-{len(rooms) + 1}",
                bbox=BoundingBox(x=int(x), y=int(y), width=int(w), height=int(h)),
                polygon=polygon,
                area_px=round(area, 1),
                confidence=conf,
                note="Candidate enclosed region; verify manually before labeling as a room.",
            )
        )
        if len(rooms) >= 30:
            break

    return rooms, closed_walls


def _detect_openings(
    edges: np.ndarray,
    walls: list[DetectedWall],
    width: int,
    height: int,
) -> tuple[list[DetectedOpening], list[DetectedOpening]]:
    """Heuristic detection for possible door swings and parallel-line window symbols."""
    doors: list[DetectedOpening] = []
    windows: list[DetectedOpening] = []
    short_side = min(width, height)

    # 1. Window heuristic: short parallel line pairs separated by 4..20 px.
    short_segments = [w for w in walls if 18.0 <= w.length_px <= short_side * 0.28]
    used_pairs: set[int] = set()
    for i, a in enumerate(short_segments):
        if i in used_pairs:
            continue
        mid_ax, mid_ay = (a.x1 + a.x2) / 2.0, (a.y1 + a.y2) / 2.0
        for j in range(i + 1, len(short_segments)):
            if j in used_pairs:
                continue
            b = short_segments[j]
            angle_diff = abs(a.angle_deg - b.angle_deg)
            angle_diff = min(angle_diff, 180.0 - angle_diff)
            if angle_diff > 6.0:
                continue
            if abs(a.length_px - b.length_px) > max(12.0, 0.35 * a.length_px):
                continue
            mid_bx, mid_by = (b.x1 + b.x2) / 2.0, (b.y1 + b.y2) / 2.0
            dist = math.hypot(mid_ax - mid_bx, mid_ay - mid_by)
            if 4.0 <= dist <= 22.0:
                used_pairs.add(i)
                used_pairs.add(j)
                min_x = min(a.x1, a.x2, b.x1, b.x2)
                min_y = min(a.y1, a.y2, b.y1, b.y2)
                max_x = max(a.x1, a.x2, b.x1, b.x2)
                max_y = max(a.y1, a.y2, b.y1, b.y2)
                bw = max(6, max_x - min_x)
                bh = max(6, max_y - min_y)
                windows.append(
                    DetectedOpening(
                        id=f"win-cand-{len(windows) + 1}",
                        kind="window",
                        bbox=BoundingBox(x=min_x, y=min_y, width=bw, height=bh),
                        center=Point2D(x=int((min_x + max_x) / 2), y=int((min_y + max_y) / 2)),
                        confidence=0.38,
                        uncertain=True,
                        note="Uncertain window candidate (parallel line pair heuristic).",
                    )
                )
                break
        if len(windows) >= 25:
            break

    # 2. Door swing heuristic: hollow curved/quarter-arc edge contours of door-leaf scale.
    contours, _ = cv2.findContours(edges, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    min_door_dim = max(14, int(short_side * 0.025))
    max_door_dim = max(48, int(short_side * 0.14))

    for contour in contours:
        x, y, w, h = cv2.boundingRect(contour)
        if w < min_door_dim or h < min_door_dim or w > max_door_dim or h > max_door_dim:
            continue
        aspect = w / float(h)
        if aspect < 0.65 or aspect > 1.55:
            continue
        arc_len = cv2.arcLength(contour, False)
        area = cv2.contourArea(contour)
        bbox_area = float(w * h)
        # Quarter-circle door swings have large arc perimeter relative to thin enclosed area.
        if arc_len < min_door_dim * 1.4 or area / bbox_area > 0.35:
            continue

        cx, cy = x + w // 2, y + h // 2
        if any(math.hypot(cx - d.center.x, cy - d.center.y) < min_door_dim for d in doors):
            continue

        doors.append(
            DetectedOpening(
                id=f"door-cand-{len(doors) + 1}",
                kind="door",
                bbox=BoundingBox(x=int(x), y=int(y), width=int(w), height=int(h)),
                center=Point2D(x=int(cx), y=int(cy)),
                confidence=0.32,
                uncertain=True,
                note="Uncertain door candidate (arc/contour heuristic).",
            )
        )
        if len(doors) >= 25:
            break

    return doors, windows


def _render_annotated_image(
    rgb_image: np.ndarray,
    walls: list[DetectedWall],
    rooms: list[DetectedRoomRegion],
    doors: list[DetectedOpening],
    windows: list[DetectedOpening],
    labels: list,
) -> str:
    """Render visual debug overlay showing walls, candidate rooms, openings, and labels."""
    overlay = rgb_image.copy()
    canvas = rgb_image.copy()

    # Fill candidate room regions softly on overlay and blend.
    for idx, room in enumerate(rooms):
        pts = np.array([[p.x, p.y] for p in room.polygon], dtype=np.int32)
        if len(pts) >= 3:
            cv2.fillPoly(overlay, [pts], (16, 185, 129))
        cv2.rectangle(
            canvas,
            (room.bbox.x, room.bbox.y),
            (room.bbox.x + room.bbox.width, room.bbox.y + room.bbox.height),
            (5, 150, 105),
            2,
        )
        label_pos = (room.bbox.x + 6, max(18, room.bbox.y + 18))
        cv2.putText(
            canvas,
            f"Region {idx + 1}?",
            label_pos,
            cv2.FONT_HERSHEY_SIMPLEX,
            0.5,
            (5, 120, 85),
            2,
            cv2.LINE_AA,
        )

    cv2.addWeighted(overlay, 0.16, canvas, 0.84, 0, canvas)

    # Draw detected wall lines in architectural blue.
    for idx, wall in enumerate(walls):
        cv2.line(canvas, (wall.x1, wall.y1), (wall.x2, wall.y2), (37, 99, 235), 3, cv2.LINE_AA)
        if idx < 18:
            mx = (wall.x1 + wall.x2) // 2
            my = (wall.y1 + wall.y2) // 2
            cv2.putText(
                canvas,
                f"W{idx + 1}",
                (mx + 3, max(14, my - 4)),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.42,
                (30, 64, 175),
                1,
                cv2.LINE_AA,
            )

    # Draw uncertain doors (amber) and windows (cyan).
    for door in doors:
        b = door.bbox
        cv2.rectangle(canvas, (b.x, b.y), (b.x + b.width, b.y + b.height), (217, 119, 6), 2)
        cv2.putText(
            canvas,
            "Door?",
            (b.x, max(12, b.y - 4)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.4,
            (180, 83, 9),
            1,
            cv2.LINE_AA,
        )

    for win in windows:
        b = win.bbox
        cv2.rectangle(canvas, (b.x, b.y), (b.x + b.width, b.y + b.height), (2, 132, 199), 2)
        cv2.putText(
            canvas,
            "Win?",
            (b.x, max(12, b.y - 4)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.4,
            (3, 105, 161),
            1,
            cv2.LINE_AA,
        )

    # Highlight unreadable text/dimension candidate boxes.
    for item in labels:
        b = item.bbox
        cv2.rectangle(canvas, (b.x, b.y), (b.x + b.width, b.y + b.height), (147, 51, 234), 1)

    pil_out = Image.fromarray(canvas)
    buf = BytesIO()
    pil_out.save(buf, format="PNG")
    encoded = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{encoded}"


def analyze_floor_plan_bytes(
    image_bytes: bytes,
    filename: str,
    ocr_extractor: OCRExtractor | None = None,
) -> FloorPlanAnalysisResponse:
    """Run OpenCV preprocessing, line/region/opening heuristics, and visual annotation."""
    try:
        with Image.open(BytesIO(image_bytes)) as pil_img:
            transposed = ImageOps.exif_transpose(pil_img)
            rgb_image = np.array(transposed.convert("RGB"))
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise ValueError(f"Unable to decode uploaded image '{filename}': {exc}") from exc

    height, width, channels = rgb_image.shape
    gray = cv2.cvtColor(rgb_image, cv2.COLOR_RGB2GRAY)
    denoised = cv2.GaussianBlur(gray, (5, 5), 0)
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    enhanced = clahe.apply(denoised)
    edges = cv2.Canny(enhanced, 50, 150, apertureSize=3)

    walls, hough_mask = _detect_walls(edges, width, height)
    rooms, closed_wall_mask = _detect_enclosed_rooms(enhanced, hough_mask, width, height)
    doors, windows = _detect_openings(edges, walls, width, height)

    extractor = ocr_extractor or DefaultOCRExtractor()
    ocr_result = extractor.extract(gray, closed_wall_mask)

    warnings: list[str] = []
    if not walls:
        warnings.append(
            "No strong architectural wall lines were detected via Hough Line Transform."
        )
    if not rooms:
        warnings.append(
            "No enclosed room-sized regions were detected (walls may have open gaps or low contrast)."
        )
    else:
        warnings.append(
            "Detected regions are geometric enclosed spaces only; verify room boundaries manually."
        )
    if not doors and not windows:
        warnings.append(
            "No door or window symbols met heuristic detection thresholds."
        )
    else:
        warnings.append(
            "Door and window detections are heuristic candidates marked uncertain and require review."
        )
    warnings.extend(ocr_result.warnings)

    wall_conf = round(float(np.mean([w.confidence for w in walls])), 2) if walls else 0.0
    room_conf = round(float(np.mean([r.confidence for r in rooms])), 2) if rooms else 0.0
    opening_scores = [d.confidence for d in doors] + [w.confidence for w in windows]
    opening_conf = round(float(np.mean(opening_scores)), 2) if opening_scores else 0.0
    dim_conf = ocr_result.confidence

    active_scores = [s for s in (wall_conf, room_conf) if s > 0]
    overall_conf = round(float(np.mean(active_scores)), 2) if active_scores else 0.0

    annotated_data_url = _render_annotated_image(
        rgb_image=rgb_image,
        walls=walls,
        rooms=rooms,
        doors=doors,
        windows=windows,
        labels=ocr_result.labels,
    )

    return FloorPlanAnalysisResponse(
        filename=filename,
        image_dimensions=ImageDimensions(width=width, height=height, channels=channels),
        walls=walls,
        rooms=rooms,
        doors=doors,
        windows=windows,
        extracted_labels=ocr_result.labels,
        confidence=ConfidenceSummary(
            overall=overall_conf,
            walls=wall_conf,
            rooms=room_conf,
            openings=opening_conf,
            dimensions=dim_conf,
        ),
        warnings=warnings,
        annotated_image_data_url=annotated_data_url,
    )
