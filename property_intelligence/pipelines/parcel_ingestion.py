from __future__ import annotations

import geopandas as gpd
import pandas as pd
from shapely.geometry import Point

from property_intelligence.config import PipelineConfig
from property_intelligence.data_sources.arcgis import ArcGISFeatureLayerSource
from property_intelligence.services.geocoding_service import GeocodingService
from property_intelligence.services.storage_service import StorageService


def _pick_column(frame: pd.DataFrame, candidates: list[str]) -> str | None:
    lower_map = {str(column).lower(): str(column) for column in frame.columns}
    for candidate in candidates:
        if candidate.lower() in lower_map:
            return lower_map[candidate.lower()]
    return None


def _ensure_columns(frame: pd.DataFrame, columns: list[str]) -> pd.DataFrame:
    for column in columns:
        if column not in frame.columns:
            frame[column] = pd.NA
    return frame


def _clean_text_value(value: object) -> object:
    if value is None or pd.isna(value):
        return pd.NA
    text = str(value).strip()
    return text if text else pd.NA


def _coalesce_columns(frame: pd.DataFrame, target: str, fallback: str) -> pd.DataFrame:
    if fallback not in frame.columns:
        return frame
    if target not in frame.columns:
        frame[target] = frame[fallback]
    else:
        frame[target] = frame[target].fillna(frame[fallback])
    return frame.drop(columns=[fallback])


def _dedupe_by_parcel_id(frame: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    if "parcel_id" not in frame.columns:
        return frame

    scored = frame.copy()
    payload_columns = [column for column in scored.columns if column not in {"geometry", "parcel_id"}]
    scored["_non_null_score"] = scored[payload_columns].notna().sum(axis=1)
    if "lot_size" in scored.columns:
        scored["_lot_size_sort"] = pd.to_numeric(scored["lot_size"], errors="coerce")
    else:
        scored["_lot_size_sort"] = pd.NA

    scored = scored.sort_values(["parcel_id", "_non_null_score", "_lot_size_sort"], ascending=[True, False, False], na_position="last")
    scored = scored.drop_duplicates(subset=["parcel_id"], keep="first")
    return scored.drop(columns=["_non_null_score", "_lot_size_sort"], errors="ignore")


class ParcelIngestionPipeline:
    def __init__(self, config: PipelineConfig) -> None:
        self.config = config
        self.storage = StorageService(config.sqlite_path)
        self.geocoder = GeocodingService(config.geocode_cache_path, workers=config.geocode_workers)

    def run(self, limit: int | None = None) -> gpd.GeoDataFrame:
        if not self.config.sedgwick_parcels_url:
            raise ValueError("SCS_PARCELS_URL is required")

        parcels = ArcGISFeatureLayerSource(self.config.sedgwick_parcels_url, self.config.arcgis_page_size).fetch_all(max_records=limit)
        self.storage.write_frame(parcels, self.config.raw_dir / "sedgwick_parcels.parquet")

        appraiser = pd.DataFrame()
        if self.config.sedgwick_appraiser_url:
            appraiser = pd.DataFrame(
                ArcGISFeatureLayerSource(self.config.sedgwick_appraiser_url, self.config.arcgis_page_size)
                .fetch_all()
                .drop(columns="geometry", errors="ignore")
            )
            self.storage.write_frame(appraiser, self.config.raw_dir / "sedgwick_appraiser.parquet")

        normalized = self._normalize_parcels(parcels, appraiser)
        normalized = self._fill_coordinates(normalized)
        self.storage.write_frame(normalized, self.config.curated_dir / "property_core_geocoded.parquet")
        return normalized

    def _normalize_parcels(self, parcels: gpd.GeoDataFrame, appraiser: pd.DataFrame) -> gpd.GeoDataFrame:
        frame = parcels.copy()
        parcel_id = _pick_column(frame, ["parcel_id", "parcelid", "pin", "tax_unit", "accountno"])
        address = _pick_column(frame, ["address", "site_address", "property_address", "situsaddr"])
        land_use = _pick_column(frame, ["land_use", "landuse", "use_code"])
        zoning = _pick_column(frame, ["zoning", "zone", "zoning_code"])
        lot_size = _pick_column(frame, ["lot_size", "lot_sqft", "parcsqftc", "shape_area", "acreage"])
        acreage = _pick_column(frame, ["acreage", "parcacresc"])
        tax_unit = _pick_column(frame, ["tax_unit", "taxunit", "geocode"])
        account_number = _pick_column(frame, ["account_number", "accountno", "ain"])
        year_built = _pick_column(frame, ["year_built", "yr_built", "yearbuilt"])
        sqft = _pick_column(frame, ["building_sqft", "sqft", "living_area", "bldg_sq_ft"])
        building_type = _pick_column(frame, ["building_type", "property_class", "class_desc"])

        renamed = frame.rename(
            columns={
                parcel_id: "parcel_id",
                address: "address",
                land_use: "land_use",
                zoning: "zoning",
                lot_size: "lot_size",
                acreage: "acreage",
                tax_unit: "tax_unit",
                account_number: "account_number",
                year_built: "year_built",
                sqft: "square_footage",
                building_type: "building_type",
            }
        )
        renamed = _ensure_columns(
            renamed,
            [
                "parcel_id",
                "address",
                "land_use",
                "zoning",
                "lot_size",
                "acreage",
                "tax_unit",
                "account_number",
                "year_built",
                "square_footage",
                "building_type",
                "owner_name",
            ],
        )

        if renamed["parcel_id"].isna().all():
            raise ValueError("Parcel dataset must expose a parcel identifier field")

        for column in ["parcel_id", "address", "land_use", "zoning", "tax_unit", "account_number", "building_type", "owner_name"]:
            renamed[column] = renamed[column].map(_clean_text_value)

        if not appraiser.empty:
            appraiser_normalized = self._normalize_appraiser(appraiser)
            renamed = renamed.merge(appraiser_normalized, on="parcel_id", how="left", suffixes=("", "_appraiser"))
            for column in [
                "address",
                "owner_name",
                "year_built",
                "square_footage",
                "building_type",
                "land_value",
                "improvement_value",
                "appraised_value",
                "property_class",
                "bedrooms",
                "bathrooms",
            ]:
                renamed = _coalesce_columns(renamed, column, f"{column}_appraiser")

        projected = renamed.to_crs(renamed.estimate_utm_crs()) if renamed.crs and renamed.crs.is_geographic else renamed
        centroid = projected.geometry.centroid
        centroid_wgs84 = gpd.GeoSeries(centroid, crs=projected.crs).to_crs(4326)
        renamed["longitude"] = centroid_wgs84.x
        renamed["latitude"] = centroid_wgs84.y
        return _dedupe_by_parcel_id(renamed)

    def _normalize_appraiser(self, frame: pd.DataFrame) -> pd.DataFrame:
        parcel_id = _pick_column(frame, ["parcel_id", "parcelid", "pin", "tax_unit", "accountno"])
        address = _pick_column(frame, ["address", "site_address", "property_address", "situsaddr"])
        owner_name = _pick_column(frame, ["owner_name", "owner", "owner_nm"])
        land_value = _pick_column(frame, ["appraised_land_value", "land_value", "landval"])
        improvement_value = _pick_column(frame, ["appraised_improvement_value", "improvement_value", "imprval"])
        appraised_value = _pick_column(frame, ["market_value", "appraised_value", "total_value", "marketval"])
        property_class = _pick_column(frame, ["property_class", "class_desc", "class"])
        year_built = _pick_column(frame, ["year_built", "yr_built", "yearbuilt"])
        square_footage = _pick_column(frame, ["building_sqft", "sqft", "living_area", "bldg_sq_ft"])
        bedrooms = _pick_column(frame, ["bedrooms", "beds"])
        bathrooms = _pick_column(frame, ["bathrooms", "baths", "full_baths"])

        normalized = frame.rename(
            columns={
                parcel_id: "parcel_id",
                address: "address",
                owner_name: "owner_name",
                land_value: "land_value",
                improvement_value: "improvement_value",
                appraised_value: "appraised_value",
                property_class: "property_class",
                year_built: "year_built",
                square_footage: "square_footage",
                bedrooms: "bedrooms",
                bathrooms: "bathrooms",
            }
        )
        normalized = _ensure_columns(
            normalized,
            [
                "parcel_id",
                "address",
                "owner_name",
                "land_value",
                "improvement_value",
                "appraised_value",
                "property_class",
                "year_built",
                "square_footage",
                "bedrooms",
                "bathrooms",
            ],
        )
        for column in ["parcel_id", "address", "owner_name", "property_class"]:
            normalized[column] = normalized[column].map(_clean_text_value)
        keep = [column for column in ["parcel_id", "address", "owner_name", "land_value", "improvement_value", "appraised_value", "property_class", "year_built", "square_footage", "bedrooms", "bathrooms"] if column in normalized.columns]
        return normalized[keep].drop_duplicates(subset=["parcel_id"])

    def _fill_coordinates(self, parcels: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
        if parcels["latitude"].notna().all() and parcels["longitude"].notna().all():
            return parcels
        geocoded = self.geocoder.geocode_frame(pd.DataFrame(parcels.drop(columns="geometry", errors="ignore")))
        geocoded["latitude"] = geocoded["latitude_x"].fillna(geocoded["latitude_y"]) if "latitude_x" in geocoded.columns else geocoded["latitude"]
        geocoded["longitude"] = geocoded["longitude_x"].fillna(geocoded["longitude_y"]) if "longitude_x" in geocoded.columns else geocoded["longitude"]
        geometry = [Point(lon, lat) if pd.notna(lat) and pd.notna(lon) else None for lat, lon in zip(geocoded["latitude"], geocoded["longitude"])]
        keep = [column for column in geocoded.columns if not column.endswith("_x") and not column.endswith("_y")]
        return gpd.GeoDataFrame(geocoded[keep], geometry=geometry, crs=4326)
