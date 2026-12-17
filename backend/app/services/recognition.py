"""Architectural floor-plan recognition: room classification, wall thickness, opening snapping, dimension & scale calibration."""

from __future__ import annotations

from dataclasses import dataclass
from io import BytesIO
import math
import re

import cv2
import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError

from ..schemas import (
    ConfidenceSummary,
    DetectedOpening,
    DetectedRoomRegion,
    DetectedWall,
    DimensionConflict,
    DimensionLineCandidate,
    ImageDimensions,
    OCRAnnotationItem,
    OCRRecognitionResponse,
    PreprocessingInfo,
    RecognizedRoomCandidate,
    ScaleCandidate,
    SuggestedCalibration,
)
from .analyzer import _detect_enclosed_rooms, _detect_openings, _detect_walls, _render_annotated_image
from .ocr import DefaultOCRExtractor, OCRExtractor, RichOCRItem
from .preprocessing import preprocess_floor_plan

ROOM_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("Bedroom", re.compile(r"\b(bed\s*room|bedroom|bdrm|master|primary\s*bed|guest\s*room|br\s*\d+)\b", re.I)),
    ("Bathroom", re.compile(r"\b(bath\s*room|bathroom|bath|wc|toilet|restroom|ensuite|powder|shower)\b", re.I)),
    ("Kitchen", re.compile(r"\b(kitchen|kitchenette|kit|pantry)\b", re.I)),
    ("Living Room", re.compile(r"\b(living\s*room|living|lounge|family\s*room|great\s*room|sitting\s*room)\b", re.I)),
    ("Dining Room", re.compile(r"\b(dining\s*room|dining|breakfast|dinette)\b", re.I)),
    ("Hallway", re.compile(r"\b(hall\s*way|hallway|hall|corridor|passage|foyer|entry|gallery|landing)\b", re.I)),
    ("Utility Room", re.compile(r"\b(utility|laundry|mud\s*room|mudroom|storage|mechanical|closet|store)\b", re.I)),
]


@dataclass(frozen=True)
class ParsedMeasurement:
    single_m: float | None
    width_m: float | None
    length_m: float | None
    source_unit: str


def classify_room_label(text: str | None) -> str | None:
    """Map noisy OCR room label text into canonical Step 11 residential room types."""
    if not text:
        return None
    for room_type, pattern in ROOM_PATTERNS:
        if pattern.search(text):
            return room_type
    return None


def _parse_single_length_to_metres(raw: str, default_unit: str | None = None) -> tuple[float | None, str | None]:
    """Parse single measurement strings like 12'-6\", 14.5 ft, 4.20 m, 3800 mm, 450 cm."""
    s = (raw or "").strip().lower()
    if not s:
        return None, None

    # Feet & inches e.g. 12'-6" or 12' 6" or 12'
    ft_in = re.match(r"^(\d+(?:\.\d+)?)\s*(?:'|ft|feet)\s*[- ]?\s*(?:(\d+(?:\.\d+)?)\s*(?:\"|in|inches)?)?$", s)
    if ft_in:
        feet = float(ft_in.group(1))
        inches = float(ft_in.group(2)) if ft_in.group(2) else 0.0
        total_m = (feet + inches / 12.0) * 0.3048
        if 0.1 <= total_m <= 200.0:
            return round(total_m, 3), "Feet"
        return None, None

    # Millimetres / Centimetres / Metres
    mm_m = re.match(r"^(\d+(?:\.\d+)?)\s*mm$", s)
    if mm_m:
        val_m = float(mm_m.group(1)) / 1000.0
        return (round(val_m, 3), "Metres") if 0.1 <= val_m <= 200.0 else (None, None)

    cm_m = re.match(r"^(\d+(?:\.\d+)?)\s*cm$", s)
    if cm_m:
        val_m = float(cm_m.group(1)) / 100.0
        return (round(val_m, 3), "Metres") if 0.1 <= val_m <= 200.0 else (None, None)

    m_m = re.match(r"^(\d+(?:\.\d+)?)\s*(?:m|metre|metres|meter|meters)$", s)
    if m_m:
        val_m = float(m_m.group(1))
        return (round(val_m, 3), "Metres") if 0.1 <= val_m <= 200.0 else (None, None)

    in_m = re.match(r"^(\d+(?:\.\d+)?)\s*(?:\"|in|inch|inches)$", s)
    if in_m:
        val_m = float(in_m.group(1)) * 0.0254
        return (round(val_m, 3), "Inches") if 0.1 <= val_m <= 200.0 else (None, None)

    bare = re.match(r"^(\d+(?:\.\d+)?)$", s)
    if bare and default_unit:
        num = float(bare.group(1))
        if default_unit == "Feet":
            val_m = num * 0.3048
        elif default_unit == "Inches":
            val_m = num * 0.0254
        else:
            val_m = num
        return (round(val_m, 3), default_unit) if 0.1 <= val_m <= 200.0 else (None, None)

    return None, None


def parse_dimension_text(text: str | None) -> ParsedMeasurement | None:
    """Parse architectural single or WxL room dimension expressions into metres."""
    if not text:
        return None
    cleaned = text.strip().replace("×", "x").replace("X", "x")

    # Split pair e.g. 12'-0" x 14'-6" or 4.5m x 3.8m
    if "x" in cleaned:
        parts = [p.strip() for p in cleaned.split("x", 1)]
        if len(parts) == 2 and parts[0] and parts[1]:
            # Check trailing unit if only second part has explicit unit
            v2, unit2 = _parse_single_length_to_metres(parts[1])
            v1, unit1 = _parse_single_length_to_metres(parts[0], default_unit=unit2)
            if v1 is not None and v2 is not None:
                return ParsedMeasurement(
                    single_m=None,
                    width_m=v1,
                    length_m=v2,
                    source_unit=unit1 or unit2 or "Metres",
                )

    single_m, unit = _parse_single_length_to_metres(cleaned)
    if single_m is not None and unit is not None:
        return ParsedMeasurement(single_m=single_m, width_m=None, length_m=None, source_unit=unit)
    return None


def parse_scale_annotation(text: str | None) -> tuple[str, str] | None:
    """Extract canonical ratio strings and unit system from drawing scale annotations."""
    if not text:
        return None
    s = text.strip()
    ratio = re.search(r"\b1\s*:\s*(\d{2,4})\b", s)
    if ratio:
        return f"1:{ratio.group(1)}", "Metres"
    imp = re.search(r'(\d+/\d+|\d+(?:\.\d+)?)\s*(?:"|in)\s*=\s*(\d+(?:\.\d+)?)\s*(?:\'|ft)', s, re.I)
    if imp:
        return f'{imp.group(1)}" = {imp.group(2)}\'', "Feet"
    return None


def estimate_wall_thickness_px(wall: DetectedWall, adaptive_mask: np.ndarray) -> float:
    """Estimate pixel thickness perpendicular to wall orientation at its midpoint sample."""
    h, w = adaptive_mask.shape[:2]
    mx = (wall.x1 + wall.x2) / 2.0
    my = (wall.y1 + wall.y2) / 2.0
    dx = wall.x2 - wall.x1
    dy = wall.y2 - wall.y1
    length = math.hypot(dx, dy)
    if length < 1e-3:
        return 6.0

    # Unit normal perpendicular to wall
    nx = -dy / length
    ny = dx / length
    run_count = 0
    for offset in range(-18, 19):
        sx = int(round(mx + nx * offset))
        sy = int(round(my + ny * offset))
        if 0 <= sx < w and 0 <= sy < h and adaptive_mask[sy, sx] > 0:
            run_count += 1
        elif run_count > 0 and abs(offset) <= 10:
            break
    return round(float(max(3, min(32, run_count if run_count >= 2 else 6))), 1)


def _project_point_to_wall(cx: float, cy: float, wall: DetectedWall) -> tuple[float, float]:
    dx = wall.x2 - wall.x1
    dy = wall.y2 - wall.y1
    len_sq = dx * dx + dy * dy
    if len_sq <= 1e-6:
        return math.hypot(cx - wall.x1, cy - wall.y1), 0.5
    raw_t = ((cx - wall.x1) * dx + (cy - wall.y1) * dy) / len_sq
    t = max(0.05, min(0.95, raw_t))
    px = wall.x1 + t * dx
    py = wall.y1 + t * dy
    return math.hypot(cx - px, cy - py), round(t, 3)


def enhance_walls_and_openings(
    walls: list[DetectedWall],
    doors: list[DetectedOpening],
    windows: list[DetectedOpening],
    adaptive_mask: np.ndarray,
    ocr_items: list[RichOCRItem],
) -> tuple[list[DetectedWall], list[DimensionLineCandidate], list[DetectedOpening], list[DetectedOpening]]:
    """Enrich wall thickness, separate thin dimension lines near dimension text, and snap openings to walls."""
    dim_items = [item for item in ocr_items if item.category == "dimension"]
    structural_walls: list[DetectedWall] = []
    dimension_lines: list[DimensionLineCandidate] = []

    for wall in walls:
        thickness_px = estimate_wall_thickness_px(wall, adaptive_mask)
        # Classify thin isolated segments very close to a dimension text as dimension lines
        wmx = (wall.x1 + wall.x2) / 2.0
        wmy = (wall.y1 + wall.y2) / 2.0
        matched_dim_id: str | None = None
        if thickness_px <= 4.5:
            for dim in dim_items:
                dcx = dim.bbox.x + dim.bbox.width / 2.0
                dcy = dim.bbox.y + dim.bbox.height / 2.0
                if math.hypot(wmx - dcx, wmy - dcy) <= 45.0:
                    matched_dim_id = dim.id
                    break

        if matched_dim_id is not None:
            dimension_lines.append(
                DimensionLineCandidate(
                    id=f"dimline-{len(dimension_lines) + 1}",
                    x1=wall.x1,
                    y1=wall.y1,
                    x2=wall.x2,
                    y2=wall.y2,
                    length_px=wall.length_px,
                    associated_annotation_id=matched_dim_id,
                )
            )
        else:
            structural_walls.append(wall.model_copy(update={"estimated_thickness_px": thickness_px}))

    def _snap_openings(items: list[DetectedOpening]) -> list[DetectedOpening]:
        snapped: list[DetectedOpening] = []
        for op in items:
            best_wall: DetectedWall | None = None
            best_dist = 42.0
            best_t = 0.5
            for w in structural_walls:
                if w.length_px < 24.0:
                    continue
                dist, t_val = _project_point_to_wall(op.center.x, op.center.y, w)
                if dist < best_dist:
                    best_dist = dist
                    best_wall = w
                    best_t = t_val
            if best_wall is None:
                continue
            is_horiz = best_wall.orientation == "horizontal"
            raw_w = float(op.bbox.width if is_horiz else op.bbox.height)
            clamped_w = round(min(max(12.0, raw_w), best_wall.length_px * 0.6), 1)
            if clamped_w < 10.0:
                continue
            margin = min(0.42, (clamped_w / (2.0 * max(1.0, best_wall.length_px))) + 0.06)
            safe_t = round(max(margin, min(1.0 - margin, best_t)), 3)
            snapped.append(
                op.model_copy(
                    update={
                        "wall_id": best_wall.id,
                        "t": safe_t,
                        "width_px": clamped_w,
                        "confidence": round(min(0.85, op.confidence + 0.18), 2),
                    }
                )
            )
        return snapped

    return structural_walls, dimension_lines, _snap_openings(doors), _snap_openings(windows)


def _match_label_to_room(bbox, rooms: list[DetectedRoomRegion]) -> str | None:
    """Associate an annotation center inside enclosing room polygons or nearest room within margin."""
    cx = bbox.x + bbox.width / 2.0
    cy = bbox.y + bbox.height / 2.0
    for room in rooms:
        pts = np.array([[p.x, p.y] for p in room.polygon], dtype=np.int32)
        if len(pts) >= 3 and cv2.pointPolygonTest(pts, (cx, cy), False) >= 0:
            return room.id
    for room in rooms:
        b = room.bbox
        if b.x <= cx <= b.x + b.width and b.y <= cy <= b.y + b.height:
            return room.id
    best_id: str | None = None
    best_dist = 48.0
    for room in rooms:
        rcx = room.bbox.x + room.bbox.width / 2.0
        rcy = room.bbox.y + room.bbox.height / 2.0
        d = math.hypot(cx - rcx, cy - rcy)
        if d < best_dist:
            best_dist = d
            best_id = room.id
    return best_id


def recognize_floor_plan_bytes(
    image_bytes: bytes,
    filename: str,
    *,
    ocr_extractor: OCRExtractor | None = None,
) -> OCRRecognitionResponse:
    """Run full preprocessing, modular OCR extraction, room/wall/opening recognition, calibration & conflict checks."""
    try:
        with Image.open(BytesIO(image_bytes)) as pil_img:
            transposed = ImageOps.exif_transpose(pil_img)
            rgb_image = np.array(transposed.convert("RGB"))
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise ValueError(f"Unable to decode uploaded image '{filename}': {exc}") from exc

    height, width, channels = rgb_image.shape
    prep = preprocess_floor_plan(rgb_image)

    walls_raw, hough_mask = _detect_walls(prep.edges, width, height)
    rooms_raw, closed_wall_mask = _detect_enclosed_rooms(prep.enhanced, hough_mask, width, height)
    doors_raw, windows_raw = _detect_openings(prep.edges, walls_raw, width, height)

    extractor = ocr_extractor or DefaultOCRExtractor("none")
    ocr_result = extractor.extract(prep.deskewed_gray, closed_wall_mask, enhanced_image=prep.enhanced)
    rich_items = list(ocr_result.rich_items)

    # Fallback mapping if extractor only populated legacy labels
    if not rich_items and ocr_result.labels:
        for lbl in ocr_result.labels:
            rich_items.append(
                RichOCRItem(
                    id=lbl.id,
                    text=lbl.text,
                    category="unknown",
                    bbox=lbl.bbox,
                    readable=lbl.readable,
                    confidence=lbl.confidence,
                    reason=lbl.reason,
                )
            )

    walls, dimension_lines, doors, windows = enhance_walls_and_openings(
        walls_raw, doors_raw, windows_raw, prep.adaptive_thresh, rich_items
    )

    # Associate OCR items with room taxonomy, parsed dimensions, scales, and room geometry
    annotations: list[OCRAnnotationItem] = []
    scale_candidates: list[ScaleCandidate] = []
    room_label_links: dict[str, list[OCRAnnotationItem]] = {r.id: [] for r in rooms_raw}

    for item in rich_items:
        room_type = classify_room_label(item.text)
        category = item.category
        if room_type and category in {"unknown", "architectural_note"}:
            category = "room_label"

        parsed_dim = parse_dimension_text(item.text) if item.text else None
        if parsed_dim and category in {"unknown", "architectural_note"}:
            category = "dimension"

        parsed_scale = parse_scale_annotation(item.text) if item.text else None
        if parsed_scale:
            category = "scale_note"
            scale_candidates.append(
                ScaleCandidate(
                    annotation_id=item.id,
                    raw_text=item.text or "",
                    scale_ratio=parsed_scale[0],
                    source_unit=parsed_scale[1],  # type: ignore[arg-type]
                    confidence=item.confidence,
                )
            )

        matched_room_id = _match_label_to_room(item.bbox, rooms_raw)
        needs_review = (not item.readable) or (item.confidence < 0.78) or (category == "unknown")

        ann = OCRAnnotationItem(
            id=item.id,
            text=item.text,
            category=category,
            bbox=item.bbox,
            readable=item.readable,
            confidence=item.confidence,
            recognized_room_type=room_type,
            associated_room_id=matched_room_id,
            parsed_width_m=parsed_dim.width_m if parsed_dim else None,
            parsed_length_m=parsed_dim.length_m if parsed_dim else None,
            parsed_value_m=parsed_dim.single_m if parsed_dim else None,
            source_unit=parsed_dim.source_unit if parsed_dim else None,
            needs_review=needs_review,
            reason=item.reason,
        )
        annotations.append(ann)
        if matched_room_id and matched_room_id in room_label_links:
            room_label_links[matched_room_id].append(ann)

    # Build recognized room candidates merging geometric contours + OCR room labels
    recognized_rooms: list[RecognizedRoomCandidate] = []
    for idx, r in enumerate(rooms_raw):
        linked = room_label_links.get(r.id, [])
        label_ann = next((a for a in linked if a.recognized_room_type or a.category == "room_label"), None)
        dim_ann = next((a for a in linked if a.parsed_width_m or a.parsed_value_m), None)

        sug_type = label_ann.recognized_room_type if label_ann and label_ann.recognized_room_type else "Other"
        sug_name = (
            label_ann.text.strip().title()
            if label_ann and label_ann.text
            else (sug_type if sug_type != "Other" else f"Room {idx + 1}")
        )
        room_conf = r.confidence
        if label_ann:
            room_conf = round(min(0.95, (r.confidence + label_ann.confidence) / 2.0 + 0.1), 2)

        recognized_rooms.append(
            RecognizedRoomCandidate(
                id=r.id,
                bbox=r.bbox,
                polygon=r.polygon,
                area_px=r.area_px,
                confidence=room_conf,
                suggested_name=sug_name,
                suggested_type=sug_type,
                associated_label_ids=[a.id for a in linked],
                detected_dimensions_text=dim_ann.text if dim_ann else None,
                needs_review=label_ann is None or room_conf < 0.78,
                note=r.note,
            )
        )

    # Candidate pixel-to-meter calibration estimation & conflict checks
    ppm_samples: list[tuple[str, float, str, str]] = []
    dimension_conflicts: list[DimensionConflict] = []

    rooms_by_id = {r.id: r for r in recognized_rooms}
    for ann in annotations:
        if not ann.readable:
            continue
        # 1. Room W x L measurement pair matched against room bounding box
        if ann.parsed_width_m and ann.parsed_length_m and ann.associated_room_id:
            rm = rooms_by_id.get(ann.associated_room_id)
            if rm:
                ppm_w = rm.bbox.width / ann.parsed_width_m
                ppm_l = rm.bbox.height / ann.parsed_length_m
                rel_diff = abs(ppm_w - ppm_l) / max(ppm_w, ppm_l, 1e-6)
                if rel_diff > 0.22:
                    # Check swapped orientation
                    ppm_w_s = rm.bbox.height / ann.parsed_width_m
                    ppm_l_s = rm.bbox.width / ann.parsed_length_m
                    rel_swap = abs(ppm_w_s - ppm_l_s) / max(ppm_w_s, ppm_l_s, 1e-6)
                    if rel_swap <= 0.22:
                        avg_ppm = (ppm_w_s + ppm_l_s) / 2.0
                        ppm_samples.append((ann.id, avg_ppm, ann.source_unit or "Metres", f"{ann.text} against {rm.suggested_name}"))
                    else:
                        dimension_conflicts.append(
                            DimensionConflict(
                                id=f"conflict-aspect-{ann.id}",
                                severity="conflict",
                                message=(
                                    f"Parsed room dimension '{ann.text}' disagrees with detected pixel aspect ratio of {rm.suggested_name}."
                                ),
                                conflicting_annotation_ids=[ann.id],
                            )
                        )
                else:
                    avg_ppm = (ppm_w + ppm_l) / 2.0
                    ppm_samples.append((ann.id, avg_ppm, ann.source_unit or "Metres", f"{ann.text} against {rm.suggested_name}"))
        # 2. Single length associated with detected dimension line
        elif ann.parsed_value_m:
            dim_line = next((dl for dl in dimension_lines if dl.associated_annotation_id == ann.id), None)
            if dim_line and dim_line.length_px >= 20:
                ppm_samples.append((ann.id, dim_line.length_px / ann.parsed_value_m, ann.source_unit or "Metres", f"{ann.text} along dimension line"))

    if len(ppm_samples) >= 2:
        med_ppm = float(np.median([s[1] for s in ppm_samples]))
        outliers = [s for s in ppm_samples if abs(s[1] - med_ppm) / max(med_ppm, 1e-6) > 0.15]
        if outliers:
            dimension_conflicts.append(
                DimensionConflict(
                    id="conflict-scale-divergence",
                    severity="conflict",
                    message=(
                        f"Detected measurements yield conflicting pixels-per-meter ratios "
                        f"({min(s[1] for s in ppm_samples):.1f} to {max(s[1] for s in ppm_samples):.1f} px/m). Confirm scale manually."
                    ),
                    conflicting_annotation_ids=[s[0] for s in ppm_samples],
                )
            )

    suggested_calibration: SuggestedCalibration | None = None
    if ppm_samples:
        med_ppm = round(float(np.median([s[1] for s in ppm_samples])), 2)
        pref_unit = ppm_samples[0][2]
        if pref_unit == "Feet":
            ppu = round(med_ppm * 0.3048, 2)
        elif pref_unit == "Inches":
            ppu = round(med_ppm * 0.0254, 2)
        else:
            ppu = med_ppm
        suggested_calibration = SuggestedCalibration(
            unit=pref_unit,  # type: ignore[arg-type]
            pixels_per_meter=med_ppm,
            pixels_per_unit=ppu,
            confidence=round(0.45 if dimension_conflicts else 0.72, 2),
            source_description=f"Estimated from {len(ppm_samples)} dimension match(es); requires human approval.",
            requires_confirmation=True,
        )

    warnings: list[str] = list(ocr_result.warnings)
    if dimension_conflicts:
        warnings.append(
            f"Detected {len(dimension_conflicts)} dimension/scale conflict(s). Unvalidated OCR measurements are not applied automatically."
        )
    if any(a.needs_review for a in annotations):
        warnings.append("Low-confidence or unreadable OCR annotations require human verification before applying.")

    wall_conf = round(float(np.mean([w.confidence for w in walls])), 2) if walls else 0.0
    room_conf = round(float(np.mean([r.confidence for r in recognized_rooms])), 2) if recognized_rooms else 0.0
    opening_scores = [d.confidence for d in doors] + [w.confidence for w in windows]
    opening_conf = round(float(np.mean(opening_scores)), 2) if opening_scores else 0.0
    dim_conf = ocr_result.confidence
    active_scores = [s for s in (wall_conf, room_conf, dim_conf) if s > 0]
    overall_conf = round(float(np.mean(active_scores)), 2) if active_scores else 0.0

    annotated_data_url = _render_annotated_image(
        rgb_image=prep.rgb,
        walls=walls,
        rooms=rooms_raw,
        doors=doors,
        windows=windows,
        labels=ocr_result.labels,
    )

    return OCRRecognitionResponse(
        filename=filename,
        ocr_engine_used=ocr_result.engine_used,
        image_dimensions=ImageDimensions(width=width, height=height, channels=channels),
        preprocessing=PreprocessingInfo(
            skew_angle_deg=prep.skew_angle_deg,
            steps_applied=prep.steps_applied,
        ),
        annotations=annotations,
        walls=walls,
        rooms=recognized_rooms,
        doors=doors,
        windows=windows,
        dimension_lines=dimension_lines,
        scale_candidates=scale_candidates,
        suggested_calibration=suggested_calibration,
        dimension_conflicts=dimension_conflicts,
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
