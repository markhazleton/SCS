from __future__ import annotations

from typing import Any

import geopandas as gpd
import pandas as pd

from property_intelligence.services.sales_history_service import SalesHistoryService


def _prepare_join_layer(frame: gpd.GeoDataFrame, columns: list[str]) -> gpd.GeoDataFrame:
    available = [column for column in columns if column in frame.columns]
    available.append("geometry")
    return frame[available].to_crs(4326)


def _build_centroid_frame(frame: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    if frame.crs and frame.crs.is_geographic:
        projected = frame.to_crs(frame.estimate_utm_crs())
        centroids = gpd.GeoSeries(projected.geometry.centroid, crs=projected.crs).to_crs(4326)
    else:
        centroids = frame.geometry.centroid
    centroid_frame = frame.drop(columns="geometry", errors="ignore").copy()
    return gpd.GeoDataFrame(centroid_frame, geometry=centroids, crs=4326)


def _join_on_centroids(
    parcels: gpd.GeoDataFrame,
    join_layer: gpd.GeoDataFrame,
    rename_map: dict[str, str],
) -> gpd.GeoDataFrame:
    centroids = _build_centroid_frame(parcels)
    joined = gpd.sjoin(centroids, join_layer.rename(columns=rename_map), how="left", predicate="intersects").drop(columns=["index_right"], errors="ignore")
    if "parcel_id" not in joined.columns:
        return parcels

    joined = joined.drop_duplicates(subset=["parcel_id"])
    payload_columns = ["parcel_id", *rename_map.values()]
    payload = joined[[column for column in payload_columns if column in joined.columns]]
    base = parcels.drop(columns=list(rename_map.values()), errors="ignore")
    return base.merge(payload, on="parcel_id", how="left")


class PropertyEnrichmentService:
    def __init__(self) -> None:
        self.sales_service = SalesHistoryService()

    def enrich(
        self,
        properties: gpd.GeoDataFrame,
        demographics: pd.DataFrame,
        sales: pd.DataFrame,
        tract_shapes: gpd.GeoDataFrame | None = None,
        flood_zones: gpd.GeoDataFrame | None = None,
        neighborhoods: gpd.GeoDataFrame | None = None,
        zoning: gpd.GeoDataFrame | None = None,
        crime: gpd.GeoDataFrame | pd.DataFrame | None = None,
        school_districts: gpd.GeoDataFrame | None = None,
    ) -> gpd.GeoDataFrame:
        enriched = properties.to_crs(4326).copy()

        if tract_shapes is not None and "census_tract" not in enriched.columns:
            tract_key = self._pick_column(tract_shapes.columns, ["census_tract", "geoid", "geoidfQ", "geoid10", "tractce"])
            if tract_key:
                tract_layer = _prepare_join_layer(tract_shapes, [tract_key])
                enriched = _join_on_centroids(enriched, tract_layer, {tract_key: "census_tract"})

        enriched = enriched.merge(demographics, on="census_tract", how="left")

        if flood_zones is not None:
            flood_key = self._pick_column(flood_zones.columns, ["flood_zone", "fld_zone", "zone_subty", "zone"])
            if flood_key:
                flood_layer = _prepare_join_layer(flood_zones, [flood_key]).rename(columns={flood_key: "flood_zone"})
                enriched = gpd.sjoin(enriched, flood_layer, how="left", predicate="intersects").drop(columns=["index_right"], errors="ignore")

        if neighborhoods is not None:
            neighborhood_key = self._pick_column(neighborhoods.columns, ["neighborhood", "name", "neighborhoo", "area_name"])
            if neighborhood_key:
                neighborhood_layer = _prepare_join_layer(neighborhoods, [neighborhood_key])
                enriched = _join_on_centroids(enriched, neighborhood_layer, {neighborhood_key: "neighborhood_name"})

        if zoning is not None:
            zoning_key = self._pick_column(zoning.columns, ["zoning_district", "zone_code", "zoning", "district"])
            if zoning_key:
                zoning_layer = _prepare_join_layer(zoning, [zoning_key])
                enriched = _join_on_centroids(enriched, zoning_layer, {zoning_key: "zoning_district"})

        if school_districts is not None:
            district_key = self._pick_column(school_districts.columns, ["school_district", "district", "name", "usdistno", "usmemdistno"])
            if district_key:
                district_layer = _prepare_join_layer(school_districts, [district_key])
                enriched = _join_on_centroids(enriched, district_layer, {district_key: "school_district"})

        if crime is not None and not crime.empty:
            if isinstance(crime, gpd.GeoDataFrame):
                crime_key = self._pick_column(crime.columns, ["crime_rate", "rate", "score"])
                crime_group_key = self._pick_column(crime.columns, ["neighborhood_name", "neighborhood", "name", "census_tract"])
                if crime_key and crime_group_key:
                    crime_lookup = crime[[crime_group_key, crime_key]].drop_duplicates().rename(columns={crime_group_key: "market_group", crime_key: "crime_rate"})
                    enriched["market_group"] = self._coalesce_columns(enriched, "neighborhood_name", "census_tract")
                    enriched = enriched.merge(crime_lookup, on="market_group", how="left")
            else:
                crime_key = self._pick_column(crime.columns, ["crime_rate", "rate", "score"])
                crime_group_key = self._pick_column(crime.columns, ["neighborhood_name", "neighborhood", "name", "census_tract"])
                if crime_key and crime_group_key:
                    crime_lookup = crime[[crime_group_key, crime_key]].drop_duplicates().rename(columns={crime_group_key: "market_group", crime_key: "crime_rate"})
                    enriched["market_group"] = self._coalesce_columns(enriched, "neighborhood_name", "census_tract")
                    enriched = enriched.merge(crime_lookup, on="market_group", how="left")

        if "market_group" not in enriched.columns:
            enriched["market_group"] = self._coalesce_columns(enriched, "neighborhood_name", "census_tract")

        sales_with_groups = sales.merge(enriched[["parcel_id", "market_group"]].drop_duplicates(), on="parcel_id", how="left")
        latest_sales = self.sales_service.latest_sales(sales_with_groups)
        market_metrics = self.sales_service.calculate_market_metrics(sales_with_groups, "market_group")

        enriched = enriched.merge(latest_sales, on="parcel_id", how="left")
        enriched = enriched.merge(market_metrics, on="market_group", how="left")
        enriched["investment_score"] = self._investment_score(enriched)
        return enriched

    def build_relational_tables(self, enriched: gpd.GeoDataFrame, sales: pd.DataFrame) -> dict[str, pd.DataFrame]:
        core_columns = [
            "parcel_id",
            "address",
            "latitude",
            "longitude",
            "census_tract",
            "neighborhood_name",
            "market_group",
        ]
        characteristic_columns = [
            "parcel_id",
            "year_built",
            "square_footage",
            "bedrooms",
            "bathrooms",
            "lot_size",
            "zoning",
            "land_use",
            "building_type",
        ]
        value_columns = [
            "parcel_id",
            "land_value",
            "improvement_value",
            "appraised_value",
            "property_class",
        ]
        context_columns = [
            "parcel_id",
            "flood_zone",
            "school_district",
            "crime_rate",
            "neighborhood_name",
            "zoning_district",
        ]
        metric_columns = [
            "parcel_id",
            "market_group",
            "neighborhood_median_sale_price",
            "price_per_sqft_average",
            "days_on_market_average",
            "housing_inventory",
            "investment_score",
        ]
        demographic_columns = [
            "census_tract",
            "population",
            "median_income",
            "median_home_value",
            "education_rate",
            "homeownership_rate",
        ]

        return {
            "property_core": self._select_columns(enriched, core_columns),
            "property_characteristics": self._select_columns(enriched, characteristic_columns),
            "property_value_current": self._select_columns(enriched, value_columns),
            "property_sales": sales.copy(),
            "census_demographics": self._dedupe_demographics(self._select_columns(enriched, demographic_columns)),
            "neighborhood_context": self._select_columns(enriched, context_columns),
            "property_market_metrics": self._select_columns(enriched, metric_columns),
            "property_enriched": pd.DataFrame(enriched.drop(columns="geometry", errors="ignore")),
        }

    def _select_columns(self, frame: pd.DataFrame, columns: list[str]) -> pd.DataFrame:
        selected = frame.copy()
        for column in columns:
            if column not in selected.columns:
                selected[column] = pd.NA
        return selected[columns].drop_duplicates()

    def _pick_column(self, columns: Any, candidates: list[str]) -> str | None:
        lower_map = {str(column).lower(): str(column) for column in columns}
        for candidate in candidates:
            if candidate.lower() in lower_map:
                return lower_map[candidate.lower()]
        return None

    def _coalesce_columns(self, frame: pd.DataFrame, primary: str, secondary: str) -> pd.Series:
        primary_series = frame[primary] if primary in frame.columns else pd.Series(pd.NA, index=frame.index)
        secondary_series = frame[secondary] if secondary in frame.columns else pd.Series(pd.NA, index=frame.index)
        return primary_series.fillna(secondary_series)

    def _dedupe_demographics(self, frame: pd.DataFrame) -> pd.DataFrame:
        if "census_tract" not in frame.columns:
            return frame
        return frame.drop_duplicates(subset=["census_tract"])

    def _investment_score(self, frame: pd.DataFrame) -> pd.Series:
        last_sale_price = frame["last_sale_price"] if "last_sale_price" in frame.columns else pd.Series(pd.NA, index=frame.index)
        appraised_value = frame["appraised_value"] if "appraised_value" in frame.columns else pd.Series(pd.NA, index=frame.index)
        median_income = frame["median_income"] if "median_income" in frame.columns else pd.Series(pd.NA, index=frame.index)
        median_home_value = frame["median_home_value"] if "median_home_value" in frame.columns else pd.Series(pd.NA, index=frame.index)
        appreciation = frame["last_appreciation_rate"] if "last_appreciation_rate" in frame.columns else pd.Series(0, index=frame.index)
        crime_rate = frame["crime_rate"] if "crime_rate" in frame.columns else pd.Series(0, index=frame.index)

        price_gap = 1 - (last_sale_price / appraised_value.replace({0: pd.NA}))
        income_support = median_income / median_home_value.replace({0: pd.NA})
        crime_penalty = 1 - crime_rate.fillna(0).clip(lower=0) / 10
        score = ((price_gap.fillna(0) * 35) + (income_support.fillna(0) * 30) + (appreciation * 20) + (crime_penalty * 15))
        return score.clip(lower=0, upper=100)
