"""Architectural quantity, cost estimation, and PDF report generator."""

from __future__ import annotations

from datetime import datetime, timezone
from io import BytesIO
import math

from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.schemas import (
    ArchitecturalReportResponse,
    CostEstimateLine,
    MaterialQuantityEstimate,
    ModelCustomizationConfig,
    ModelMetadataResponse,
)

# Transparent conceptual unit rates in USD (early planning assumptions only).
SURFACE_RATE_USD_PER_SQM: dict[str, float] = {
    "paint": 18.0,
    "wood": 78.0,
    "marble": 145.0,
    "concrete": 54.0,
    "ceramic": 64.0,
    "slate": 95.0,
    "terracotta": 82.0,
    "shingles": 48.0,
    "metal": 88.0,
}

FURNITURE_RATE_USD: dict[str, float] = {
    "sofa": 1200.0,
    "bed": 1400.0,
    "dining_table": 950.0,
    "chair": 220.0,
    "wardrobe": 1100.0,
    "kitchen_counter": 2600.0,
}


def generate_architectural_report(
    *,
    metadata: ModelMetadataResponse,
    customization: ModelCustomizationConfig,
) -> ArchitecturalReportResponse:
    """Compute quantities, selections, assumptions, and cost estimates for a 3D model."""
    total_floor_sqm = round(sum(float(r.area_sqm) for r in metadata.rooms), 2)
    total_floor_sqft = round(total_floor_sqm * 10.7639, 2)

    wall_length_m = 0.0
    if metadata.wall_segments_m:
        for w in metadata.wall_segments_m:
            wall_length_m += math.hypot(w.x2_m - w.x1_m, w.z2_m - w.z1_m)
        wall_area_note = "Derived from verified 3D wall segment lengths x 3.0m assumed height (both faces), net of doors/windows."
    else:
        for r in metadata.rooms:
            wall_length_m += r.width_m + r.length_m
        wall_area_note = "Approximated from room perimeter sums x 3.0m height (no wall segment array present)."

    assumed_wall_height_m = 3.0
    opening_deduction_sqm = (metadata.counts.doors * 1.9) + (metadata.counts.windows * 1.4)
    wall_finish_sqm = round(max(0.0, (wall_length_m * assumed_wall_height_m * 2.0) - opening_deduction_sqm), 2)

    floor_finish_sqm = round(total_floor_sqm * 1.10, 2)
    ceiling_finish_sqm = round(total_floor_sqm * 1.05, 2) if metadata.counts.has_ceiling else 0.0
    has_active_roof = metadata.counts.has_roof and customization.roof.style != "none"
    roof_area_sqm = round(total_floor_sqm * 1.20, 2) if has_active_roof else 0.0

    quantities: list[MaterialQuantityEstimate] = [
        MaterialQuantityEstimate(
            category="Flooring",
            material=customization.floor.material,
            quantity=floor_finish_sqm,
            unit="sqm",
            notes="Verified room floor area + 10% cutting/waste allowance.",
        ),
        MaterialQuantityEstimate(
            category="Walls Finish",
            material=customization.walls.material,
            quantity=wall_finish_sqm,
            unit="sqm",
            notes=wall_area_note,
        ),
        MaterialQuantityEstimate(
            category="Ceiling Finish",
            material=customization.ceiling.material,
            quantity=ceiling_finish_sqm,
            unit="sqm",
            notes="Verified footprint x 1.05 allowance when ceiling geometry is enabled.",
        ),
        MaterialQuantityEstimate(
            category="Roofing",
            material=customization.roof.material if has_active_roof else "none",
            quantity=roof_area_sqm,
            unit="sqm",
            notes=f"Roof style '{customization.roof.style}' with 1.20x pitch & overhang factor.",
        ),
        MaterialQuantityEstimate(
            category="Openings (Doors)",
            material="Architectural door assemblies",
            quantity=float(metadata.counts.doors),
            unit="units",
            notes="Exact count from validated 3D opening cutouts.",
        ),
        MaterialQuantityEstimate(
            category="Openings (Windows)",
            material="Double-glazed window units",
            quantity=float(metadata.counts.windows),
            unit="units",
            notes="Exact count from validated 3D opening cutouts.",
        ),
        MaterialQuantityEstimate(
            category="Furniture Inventory",
            material="3D placed items",
            quantity=float(len(customization.furniture)),
            unit="pieces",
            notes="Exact count of placed furniture in current customization.",
        ),
    ]

    floor_rate = SURFACE_RATE_USD_PER_SQM.get(customization.floor.material, 65.0)
    wall_rate = SURFACE_RATE_USD_PER_SQM.get(customization.walls.material, 20.0)
    ceiling_rate = SURFACE_RATE_USD_PER_SQM.get(customization.ceiling.material, 18.0)
    roof_rate = SURFACE_RATE_USD_PER_SQM.get(customization.roof.material, 80.0)

    furniture_cost = sum(
        FURNITURE_RATE_USD.get(item.item_type, 600.0) for item in customization.furniture
    )
    door_rate = 420.0
    window_rate = 580.0

    cost_lines: list[CostEstimateLine] = [
        CostEstimateLine(
            item=f"Flooring Finish ({customization.floor.material})",
            quantity_summary=f"{floor_finish_sqm:.2f} sqm",
            unit_rate_usd=floor_rate,
            estimated_cost_usd=round(floor_finish_sqm * floor_rate, 2),
        ),
        CostEstimateLine(
            item=f"Wall Finish ({customization.walls.material})",
            quantity_summary=f"{wall_finish_sqm:.2f} sqm",
            unit_rate_usd=wall_rate,
            estimated_cost_usd=round(wall_finish_sqm * wall_rate, 2),
        ),
        CostEstimateLine(
            item=f"Ceiling Finish ({customization.ceiling.material})",
            quantity_summary=f"{ceiling_finish_sqm:.2f} sqm",
            unit_rate_usd=ceiling_rate,
            estimated_cost_usd=round(ceiling_finish_sqm * ceiling_rate, 2),
        ),
        CostEstimateLine(
            item=f"Roofing ({customization.roof.style} / {customization.roof.material})",
            quantity_summary=f"{roof_area_sqm:.2f} sqm",
            unit_rate_usd=roof_rate if has_active_roof else 0.0,
            estimated_cost_usd=round(roof_area_sqm * roof_rate, 2) if has_active_roof else 0.0,
        ),
        CostEstimateLine(
            item="Door Assemblies",
            quantity_summary=f"{metadata.counts.doors} units",
            unit_rate_usd=door_rate,
            estimated_cost_usd=round(metadata.counts.doors * door_rate, 2),
        ),
        CostEstimateLine(
            item="Window Units",
            quantity_summary=f"{metadata.counts.windows} units",
            unit_rate_usd=window_rate,
            estimated_cost_usd=round(metadata.counts.windows * window_rate, 2),
        ),
        CostEstimateLine(
            item="Placed 3D Furniture Allowance",
            quantity_summary=f"{len(customization.furniture)} pieces",
            unit_rate_usd=round(furniture_cost / max(1, len(customization.furniture)), 2)
            if customization.furniture
            else 0.0,
            estimated_cost_usd=round(furniture_cost, 2),
        ),
    ]

    total_cost_usd = round(sum(line.estimated_cost_usd for line in cost_lines), 2)

    material_selections = {
        "walls": f"{customization.walls.material} ({customization.walls.color})",
        "floor": f"{customization.floor.material} ({customization.floor.color})",
        "ceiling": f"{customization.ceiling.material} ({customization.ceiling.color})",
        "roof": f"{customization.roof.style} / {customization.roof.material} ({customization.roof.color})",
        "lighting_preset": customization.lighting_preset,
    }

    assumptions = [
        "Flooring includes a +10% cutting and wastage allowance over verified room floor area.",
        "Wall finish calculations assume 3.0 m clear wall height painted/finished on both faces, deducting 1.9 sqm per door and 1.4 sqm per window.",
        "Roof surface area assumes a 1.20x slope and overhang multiplier over ground footprint when roof geometry is enabled.",
        "Unit rates reflect broad conceptual North American material-and-install benchmarks in USD (excluding foundation, structural framing, MEP rough-ins, permits, and site work).",
        "Scope reflects the verified single-story parametric 3D model.",
    ]

    disclaimer = (
        "NON-CERTIFIED CONCEPTUAL ESTIMATE: Preliminary material quantities and cost figures are "
        "algorithmically derived for early design comparison only. Do NOT treat them as certified "
        "quantity takeoffs, engineering specifications, or contractor construction bids."
    )

    return ArchitecturalReportResponse(
        model_id=metadata.model_id,
        project_name=metadata.project_name,
        generated_at=datetime.now(timezone.utc).isoformat(),
        total_floor_area_sqm=total_floor_sqm,
        total_floor_area_sqft=total_floor_sqft,
        room_count=len(metadata.rooms),
        door_count=metadata.counts.doors,
        window_count=metadata.counts.windows,
        wall_count=metadata.counts.walls,
        exterior_wall_count=metadata.counts.exterior_walls,
        interior_wall_count=metadata.counts.interior_walls,
        rooms=metadata.rooms,
        furniture_inventory=customization.furniture,
        material_selections=material_selections,
        estimated_material_quantities=quantities,
        approximate_cost_estimates=cost_lines,
        estimated_total_cost_usd=total_cost_usd,
        assumptions=assumptions,
        disclaimer=disclaimer,
    )


def generate_report_pdf_bytes(report: ArchitecturalReportResponse) -> bytes:
    """Render an ArchitecturalReportResponse as a formatted PDF byte payload."""
    buffer = BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=letter,
        leftMargin=0.6 * inch,
        rightMargin=0.6 * inch,
        topMargin=0.6 * inch,
        bottomMargin=0.6 * inch,
        title=f"HOMEVISION AI Report - {report.project_name}",
    )
    styles = getSampleStyleSheet()
    heading_style = ParagraphStyle(
        "HVSection",
        parent=styles["Heading2"],
        spaceBefore=10,
        spaceAfter=4,
        textColor=colors.HexColor("#0f172a"),
    )
    small_style = ParagraphStyle(
        "HVSmall",
        parent=styles["Normal"],
        fontSize=8.5,
        leading=11,
        textColor=colors.HexColor("#334155"),
    )

    story = [
        Paragraph(f"<b>HOMEVISION AI — Architectural Summary Report</b>", styles["Title"]),
        Spacer(1, 6),
        Paragraph(
            f"<b>Project:</b> {report.project_name} &nbsp;|&nbsp; "
            f"<b>Model ID:</b> {report.model_id} &nbsp;|&nbsp; "
            f"<b>Generated:</b> {report.generated_at[:19]} UTC",
            small_style,
        ),
        Spacer(1, 10),
        Paragraph("1. Verified Spatial Metrics", heading_style),
        Paragraph(
            f"Total Floor Area: <b>{report.total_floor_area_sqm:.2f} m²</b> "
            f"({report.total_floor_area_sqft:.2f} sq ft) &nbsp;|&nbsp; "
            f"Rooms: <b>{report.room_count}</b> &nbsp;|&nbsp; "
            f"Walls: <b>{report.wall_count}</b> (Ext: {report.exterior_wall_count}, Int: {report.interior_wall_count}) &nbsp;|&nbsp; "
            f"Doors: <b>{report.door_count}</b> &nbsp;|&nbsp; "
            f"Windows: <b>{report.window_count}</b>",
            styles["Normal"],
        ),
        Spacer(1, 8),
    ]

    # Room table
    room_rows = [["Room Name", "Type", "Width (m)", "Length (m)", "Area (m²)"]]
    for room in report.rooms:
        room_rows.append(
            [
                room.name,
                room.type,
                f"{room.width_m:.2f}",
                f"{room.length_m:.2f}",
                f"{room.area_sqm:.2f}",
            ]
        )
    room_table = Table(room_rows, hAlign="LEFT", colWidths=[2.2 * inch, 1.3 * inch, 1.1 * inch, 1.1 * inch, 1.1 * inch])
    room_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0f172a")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTSIZE", (0, 0), (-1, -1), 8.5),
                ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#cbd5e1")),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f8fafc")]),
            ]
        )
    )
    story.append(Paragraph("2. Room Schedule", heading_style))
    story.append(room_table)
    story.append(Spacer(1, 10))

    # Material selections & furniture
    story.append(Paragraph("3. Material Selections & Furniture Inventory", heading_style))
    for k, v in report.material_selections.items():
        story.append(Paragraph(f"• <b>{k.replace('_', ' ').title()}:</b> {v}", small_style))
    story.append(
        Paragraph(
            f"• <b>Placed Furniture ({len(report.furniture_inventory)} items):</b> "
            + (
                ", ".join(f"{f.item_type} ({f.x_m:.1f}m, {f.z_m:.1f}m)" for f in report.furniture_inventory)
                if report.furniture_inventory
                else "None placed"
            ),
            small_style,
        )
    )
    story.append(Spacer(1, 10))

    # Material quantities & conceptual cost table
    cost_rows = [["Line Item", "Quantity", "Rate (USD)", "Est. Cost (USD)"]]
    for line in report.approximate_cost_estimates:
        cost_rows.append(
            [
                line.item,
                line.quantity_summary,
                f"${line.unit_rate_usd:,.2f}",
                f"${line.estimated_cost_usd:,.2f}",
            ]
        )
    cost_rows.append(["Preliminary Estimated Finish/Fixture Total", "", "", f"${report.estimated_total_cost_usd:,.2f}"])
    cost_table = Table(cost_rows, hAlign="LEFT", colWidths=[3.0 * inch, 1.3 * inch, 1.2 * inch, 1.3 * inch])
    cost_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1e293b")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("BACKGROUND", (0, -1), (-1, -1), colors.HexColor("#eff6ff")),
                ("FONTNAME", (0, -1), (-1, -1), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 8.5),
                ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#cbd5e1")),
            ]
        )
    )
    story.append(Paragraph("4. Estimated Material Quantities & Conceptual Costs", heading_style))
    story.append(cost_table)
    story.append(Spacer(1, 10))

    story.append(Paragraph("5. Transparent Estimation Assumptions", heading_style))
    for assumption in report.assumptions:
        story.append(Paragraph(f"• {assumption}", small_style))
    story.append(Spacer(1, 8))
    story.append(Paragraph(f"<b>IMPORTANT DISCLAIMER:</b> {report.disclaimer}", small_style))

    doc.build(story)
    return buffer.getvalue()
