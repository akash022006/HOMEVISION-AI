"""Pydantic response schemas for floor plan analysis."""

from __future__ import annotations

from pydantic import BaseModel, Field


class ImageDimensions(BaseModel):
    width: int
    height: int
    channels: int


class DetectedWall(BaseModel):
    id: str
    x1: int
    y1: int
    x2: int
    y2: int
    length_px: float
    angle_deg: float
    orientation: str
    confidence: float = Field(ge=0.0, le=1.0)
    estimated_thickness_px: float | None = None


class BoundingBox(BaseModel):
    x: int
    y: int
    width: int
    height: int


class Point2D(BaseModel):
    x: int
    y: int


class DetectedRoomRegion(BaseModel):
    id: str
    bbox: BoundingBox
    polygon: list[Point2D]
    area_px: float
    confidence: float = Field(ge=0.0, le=1.0)
    note: str


class DetectedOpening(BaseModel):
    id: str
    kind: str
    bbox: BoundingBox
    center: Point2D
    confidence: float = Field(ge=0.0, le=1.0)
    uncertain: bool = True
    note: str
    wall_id: str | None = None
    t: float | None = None
    width_px: float | None = None


class ExtractedLabel(BaseModel):
    id: str
    text: str | None = None
    bbox: BoundingBox
    readable: bool
    confidence: float = Field(ge=0.0, le=1.0)
    reason: str | None = None


class ConfidenceSummary(BaseModel):
    overall: float = Field(ge=0.0, le=1.0)
    walls: float = Field(ge=0.0, le=1.0)
    rooms: float = Field(ge=0.0, le=1.0)
    openings: float = Field(ge=0.0, le=1.0)
    dimensions: float = Field(ge=0.0, le=1.0)


class FloorPlanAnalysisResponse(BaseModel):
    filename: str
    image_dimensions: ImageDimensions
    walls: list[DetectedWall]
    rooms: list[DetectedRoomRegion]
    doors: list[DetectedOpening]
    windows: list[DetectedOpening]
    extracted_labels: list[ExtractedLabel]
    confidence: ConfidenceSummary
    warnings: list[str]
    annotated_image_data_url: str


from typing import Literal
from pydantic import AliasChoices, ConfigDict


class CalibrationInput(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    unit: Literal["Feet", "Inches", "Metres"] = "Feet"
    pixels_per_unit: float | None = Field(
        default=None,
        validation_alias=AliasChoices("pixels_per_unit", "pixelsPerUnit"),
    )


class WallInput(BaseModel):
    id: str
    x1: float
    y1: float
    x2: float
    y2: float
    thickness: float | None = None


class PolygonPointInput(BaseModel):
    x: float
    y: float


class RoomInput(BaseModel):
    id: str
    name: str
    type: str = "Other"
    x: float | None = None
    y: float | None = None
    width: float | None = None
    height: float | None = None
    polygon: list[PolygonPointInput] | None = None


class OpeningInput(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    id: str
    type: Literal["door", "window"]
    wall_id: str | None = Field(
        default=None,
        validation_alias=AliasChoices("wall_id", "wallId"),
    )
    t: float | None = None
    width_px: float | None = Field(
        default=None,
        validation_alias=AliasChoices("width_px", "widthPx"),
    )
    width_m: float | None = None
    x: float | None = None
    y: float | None = None


class GenerationOptions(BaseModel):
    wall_height_m: float = 3.0
    floor_thickness_m: float = 0.2
    include_ceiling: bool = True
    include_roof: bool = True
    roof_style: Literal["flat", "gable", "hip"] = "gable"
    roof_height_m: float = 1.2
    door_height_m: float = 2.1
    window_sill_m: float = 0.9
    window_height_m: float = 1.2
    require_connected_walls: bool = False


class ModelGenerateRequest(BaseModel):
    project_id: str | None = None
    project_name: str = "HOMEVISION Project"
    calibration: CalibrationInput
    walls: list[WallInput] = Field(default_factory=list)
    rooms: list[RoomInput] = Field(default_factory=list)
    openings: list[OpeningInput] = Field(default_factory=list)
    options: GenerationOptions = Field(default_factory=GenerationOptions)


class RoomMetadata3D(BaseModel):
    id: str
    name: str
    type: str
    width_m: float
    length_m: float
    area_sqm: float
    width_unit: float
    length_unit: float
    area_unit: float
    unit: str
    center_x_m: float | None = None
    center_z_m: float | None = None
    min_x_m: float | None = None
    min_z_m: float | None = None
    max_x_m: float | None = None
    max_z_m: float | None = None


class WallSegment3D(BaseModel):
    id: str
    x1_m: float
    z1_m: float
    x2_m: float
    z2_m: float
    thickness_m: float
    classification: str


class SurfaceMaterialConfig(BaseModel):
    material: Literal[
        "wood",
        "marble",
        "concrete",
        "ceramic",
        "paint",
        "slate",
        "terracotta",
        "shingles",
        "metal",
    ] = "paint"
    color: str = Field(default="#f1f5f9", pattern=r"^#[0-9a-fA-F]{6}$")


class RoomCustomizationOverride(BaseModel):
    floor_material: Literal["wood", "marble", "concrete", "ceramic", "paint"] | None = None
    floor_color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")
    accent_color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")


class RoofCustomizationConfig(BaseModel):
    style: Literal["gable", "flat", "hip", "none"] = "gable"
    material: Literal["slate", "terracotta", "shingles", "metal", "concrete"] = "slate"
    color: str = Field(default="#334155", pattern=r"^#[0-9a-fA-F]{6}$")


class FurnitureItemConfig(BaseModel):
    id: str
    item_type: Literal[
        "sofa",
        "bed",
        "dining_table",
        "chair",
        "wardrobe",
        "kitchen_counter",
    ]
    x_m: float
    z_m: float
    rotation_deg: float = 0.0
    room_id: str | None = None
    color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")


class ModelCustomizationConfig(BaseModel):
    walls: SurfaceMaterialConfig = Field(
        default_factory=lambda: SurfaceMaterialConfig(material="paint", color="#f1f5f9")
    )
    floor: SurfaceMaterialConfig = Field(
        default_factory=lambda: SurfaceMaterialConfig(material="wood", color="#d6cfc7")
    )
    ceiling: SurfaceMaterialConfig = Field(
        default_factory=lambda: SurfaceMaterialConfig(material="paint", color="#f8fafc")
    )
    roof: RoofCustomizationConfig = Field(default_factory=RoofCustomizationConfig)
    room_overrides: dict[str, RoomCustomizationOverride] = Field(default_factory=dict)
    lighting_preset: Literal["daylight", "evening", "night"] = "daylight"
    furniture: list[FurnitureItemConfig] = Field(default_factory=list)
    updated_at: str | None = None


class ExportCustomizedModelResponse(BaseModel):
    model_id: str
    download_url: str
    glb_path: str
    file_size_bytes: int
    material_names: list[str]
    furniture_count: int
    customization: ModelCustomizationConfig


class ModelDimensions3D(BaseModel):
    width_m: float
    height_m: float
    depth_m: float


class ModelCounts3D(BaseModel):
    floors: int
    walls: int
    exterior_walls: int
    interior_walls: int
    doors: int
    windows: int
    has_ceiling: bool
    has_roof: bool


class ModelValidationReport(BaseModel):
    valid: bool
    disconnected_components: int
    deduplicated_walls: int
    warnings: list[str]


class ModelMetadataResponse(BaseModel):
    model_id: str
    project_name: str
    status: str
    created_at: str
    glb_path: str
    download_url: str
    file_size_bytes: int
    unit_system: str
    dimensions_m: ModelDimensions3D
    counts: ModelCounts3D
    rooms: list[RoomMetadata3D]
    wall_segments_m: list[WallSegment3D] = Field(default_factory=list)
    validation: ModelValidationReport
    customization: ModelCustomizationConfig | None = None


# --- Step 9: AI Architectural Intelligence, Reports & Persistence Schemas ---

InteriorTheme = Literal[
    "Modern",
    "Minimalist",
    "Contemporary",
    "Industrial",
    "Scandinavian",
    "Traditional",
    "Luxury",
]


class AIProviderMeta(BaseModel):
    provider: str
    model: str
    disclaimer: str


class VerifiedRoomMetric(BaseModel):
    id: str
    name: str
    type: str
    width_m: float
    length_m: float
    area_sqm: float
    aspect_ratio: float


class VerifiedGeometryMetrics(BaseModel):
    total_floor_area_sqm: float
    room_count: int
    wall_count: int
    exterior_wall_count: int
    interior_wall_count: int
    door_count: int
    window_count: int
    rooms: list[VerifiedRoomMetric]


class LayoutFinding(BaseModel):
    id: str
    category: str
    severity: Literal["info", "advisory", "warning"] = "advisory"
    room_id: str | None = None
    verified_measurement: str
    suggestion: str
    explanation: str


class CirculationNote(BaseModel):
    id: str
    issue: str
    recommendation: str
    verified_context: str


class BeforeAfterSuggestion(BaseModel):
    id: str
    target: str
    before_state: str
    after_suggestion: str
    rationale: str


class ArchitecturalAnalysisRequest(BaseModel):
    focus: str | None = None
    selected_room_id: str | None = None


class ArchitecturalInsightsResponse(BaseModel):
    model_id: str
    project_name: str
    verified_metrics: VerifiedGeometryMetrics
    efficiency_findings: list[LayoutFinding]
    circulation_and_accessibility: list[CirculationNote]
    before_after_suggestions: list[BeforeAfterSuggestion]
    summary: str
    provider_info: AIProviderMeta


class InteriorDesignRequest(BaseModel):
    theme: InteriorTheme = "Modern"
    room_id: str | None = None
    notes: str | None = None


class ColorSwatchItem(BaseModel):
    name: str
    hex: str
    surface: str


class RoomDesignRecommendation(BaseModel):
    room_id: str
    room_name: str
    recommended_floor_material: Literal["wood", "marble", "concrete", "ceramic", "paint"]
    recommended_floor_color: str
    suggested_furniture: list[str]
    layout_notes: str


class InteriorDesignResponse(BaseModel):
    model_id: str
    theme: InteriorTheme
    summary: str
    palette: list[ColorSwatchItem]
    room_recommendations: list[RoomDesignRecommendation]
    proposed_customization: ModelCustomizationConfig
    warnings: list[str] = Field(default_factory=list)
    provider_info: AIProviderMeta


class VisualizationRequest(BaseModel):
    preferred_mood: str | None = None
    generate_concept_image: bool = False


class VisualizationResponse(BaseModel):
    model_id: str
    exterior_style: str
    roof_recommendation: str
    lighting_recommendation: str
    exterior_finishes: str
    visualization_prompt: str
    proposed_customization_patch: ModelCustomizationConfig
    concept_image_data_url: str | None = None
    image_generation_note: str
    provider_info: AIProviderMeta


class ChatMessageRecord(BaseModel):
    id: str
    role: Literal["user", "assistant"]
    content: str
    selected_room_id: str | None = None
    proposed_changes: ModelCustomizationConfig | None = None
    referenced_rooms: list[str] = Field(default_factory=list)
    created_at: str


class AIChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    selected_room_id: str | None = None


class AIChatResponse(BaseModel):
    model_id: str
    assistant_message: ChatMessageRecord
    history: list[ChatMessageRecord]
    provider_info: AIProviderMeta


class MaterialQuantityEstimate(BaseModel):
    category: str
    material: str
    quantity: float
    unit: str
    notes: str


class CostEstimateLine(BaseModel):
    item: str
    quantity_summary: str
    unit_rate_usd: float
    estimated_cost_usd: float


class ArchitecturalReportResponse(BaseModel):
    model_id: str
    project_name: str
    generated_at: str
    total_floor_area_sqm: float
    total_floor_area_sqft: float
    room_count: int
    door_count: int
    window_count: int
    wall_count: int
    exterior_wall_count: int
    interior_wall_count: int
    rooms: list[RoomMetadata3D]
    furniture_inventory: list[FurnitureItemConfig]
    material_selections: dict[str, str]
    estimated_material_quantities: list[MaterialQuantityEstimate]
    approximate_cost_estimates: list[CostEstimateLine]
    estimated_total_cost_usd: float
    assumptions: list[str]
    disclaimer: str


class MigrationStatusResponse(BaseModel):
    db_path: str
    migrated_models: int
    total_db_models: int
    total_db_conversations: int
    total_db_reports: int


# --- Step 10: Authentication, Project Ownership & Cloud Storage Schemas ---


class RegisterRequest(BaseModel):
    email: str = Field(min_length=5, max_length=254)
    password: str = Field(min_length=8, max_length=128)
    display_name: str = Field(min_length=2, max_length=80)


class LoginRequest(BaseModel):
    email: str = Field(min_length=5, max_length=254)
    password: str = Field(min_length=1, max_length=128)


class RefreshRequest(BaseModel):
    refresh_token: str | None = None


class UserProfileResponse(BaseModel):
    id: str
    email: str
    display_name: str
    role: str
    created_at: str


class AuthTokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in_seconds: int
    user: UserProfileResponse


class LogoutResponse(BaseModel):
    logged_out: bool


class ProjectCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    house_type: str = Field(default="Independent House", min_length=1, max_length=60)
    floors: int = Field(default=1, ge=1, le=5)
    summary: str = Field(default="", max_length=500)


class ProjectUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    house_type: str | None = Field(default=None, min_length=1, max_length=60)
    floors: int | None = Field(default=None, ge=1, le=5)
    summary: str | None = Field(default=None, max_length=500)
    status: Literal["draft", "processing", "completed", "archived"] | None = None


class ProjectResponse(BaseModel):
    id: str
    user_id: str
    name: str
    house_type: str
    floors: int
    status: str
    is_archived: bool
    summary: str
    model_id: str | None = None
    model_download_url: str | None = None
    room_count: int = 0
    total_area_sqm: float = 0.0
    created_at: str
    updated_at: str


class StoredObjectResponse(BaseModel):
    object_key: str
    project_id: str | None = None
    category: str
    original_filename: str
    content_type: str
    size_bytes: int
    sha256: str
    storage_backend: str
    download_url: str
    created_at: str


class ProjectStorageListResponse(BaseModel):
    project_id: str
    objects: list[StoredObjectResponse]


class CleanupOrphansResponse(BaseModel):
    removed_files: int
    removed_keys: list[str]


class LegacyMigrationRequest(BaseModel):
    dry_run: bool = True
    target_owner_email: str | None = None


class LegacyMigrationReportResponse(BaseModel):
    dry_run: bool
    db_path: str
    backup_path: str | None = None
    target_owner_user_id: str
    target_owner_email: str | None = None
    models_scanned: int
    models_migrated: int
    integrity_verified: int
    integrity_failures: list[str]
    logs: list[str]
    rollback_instructions: str


# --- Step 11: OCR & Advanced Architectural Floor Plan Recognition Schemas ---


class PreprocessingInfo(BaseModel):
    skew_angle_deg: float = 0.0
    steps_applied: list[str] = Field(default_factory=list)


class OCRAnnotationItem(BaseModel):
    id: str
    text: str | None = None
    category: Literal[
        "room_label",
        "dimension",
        "door_label",
        "window_label",
        "scale_note",
        "title",
        "architectural_note",
        "unknown",
    ] = "unknown"
    bbox: BoundingBox
    readable: bool = False
    confidence: float = Field(ge=0.0, le=1.0)
    recognized_room_type: str | None = None
    associated_room_id: str | None = None
    parsed_width_m: float | None = None
    parsed_length_m: float | None = None
    parsed_value_m: float | None = None
    source_unit: str | None = None
    needs_review: bool = True
    reason: str | None = None


class DimensionLineCandidate(BaseModel):
    id: str
    x1: int
    y1: int
    x2: int
    y2: int
    length_px: float
    associated_annotation_id: str | None = None


class ScaleCandidate(BaseModel):
    annotation_id: str
    raw_text: str
    scale_ratio: str
    source_unit: Literal["Feet", "Inches", "Metres"] = "Metres"
    confidence: float = Field(ge=0.0, le=1.0)


class DimensionConflict(BaseModel):
    id: str
    severity: Literal["warning", "conflict"] = "conflict"
    message: str
    conflicting_annotation_ids: list[str] = Field(default_factory=list)


class SuggestedCalibration(BaseModel):
    unit: Literal["Feet", "Inches", "Metres"] = "Metres"
    pixels_per_meter: float | None = None
    pixels_per_unit: float | None = None
    confidence: float = Field(default=0.0, ge=0.0, le=1.0)
    source_description: str = ""
    requires_confirmation: bool = True


class RecognizedRoomCandidate(BaseModel):
    id: str
    bbox: BoundingBox
    polygon: list[Point2D]
    area_px: float
    confidence: float = Field(ge=0.0, le=1.0)
    suggested_name: str
    suggested_type: str = "Other"
    associated_label_ids: list[str] = Field(default_factory=list)
    detected_dimensions_text: str | None = None
    needs_review: bool = True
    note: str


class OCRRecognitionResponse(BaseModel):
    filename: str
    ocr_engine_used: str
    image_dimensions: ImageDimensions
    preprocessing: PreprocessingInfo
    annotations: list[OCRAnnotationItem]
    walls: list[DetectedWall]
    rooms: list[RecognizedRoomCandidate]
    doors: list[DetectedOpening]
    windows: list[DetectedOpening]
    dimension_lines: list[DimensionLineCandidate]
    scale_candidates: list[ScaleCandidate]
    suggested_calibration: SuggestedCalibration | None = None
    dimension_conflicts: list[DimensionConflict]
    confidence: ConfidenceSummary
    warnings: list[str]
    annotated_image_data_url: str
