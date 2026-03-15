from __future__ import annotations

import geopandas as gpd

from property_intelligence.config import PipelineConfig
from property_intelligence.data_sources.arcgis import load_geospatial_frame
from property_intelligence.data_sources.census import CensusACSClient
from property_intelligence.services.storage_service import StorageService


class CensusEnrichmentPipeline:
    def __init__(self, config: PipelineConfig) -> None:
        self.config = config
        self.storage = StorageService(config.sqlite_path)

    def run(self) -> tuple[gpd.GeoDataFrame | None, gpd.GeoDataFrame | None]:
        tract_shapes = None
        if self.config.census_tracts_url:
            tract_shapes = load_geospatial_frame(self.config.census_tracts_url)
            tract_key = self._pick_column(tract_shapes.columns, ["census_tract", "geoid", "geoid10", "tractce"])
            if tract_key:
                tract_shapes = tract_shapes.rename(columns={tract_key: "census_tract"})
            self.storage.write_frame(tract_shapes, self.config.raw_dir / "census_tracts.parquet")

        client = CensusACSClient(self.config.census_api_key)
        demographics = client.fetch_sedgwick_tract_demographics(self.config.state_fips, self.config.county_fips, self.config.census_year)
        self.storage.write_frame(demographics, self.config.curated_dir / "census_demographics.parquet")

        if tract_shapes is None:
            return None, gpd.GeoDataFrame(demographics)

        tract_demographics = tract_shapes.merge(demographics, on="census_tract", how="left")
        self.storage.write_frame(tract_demographics, self.config.curated_dir / "census_tract_demographics.parquet")
        return tract_shapes, tract_demographics

    def _pick_column(self, columns: object, candidates: list[str]) -> str | None:
        lower_map = {str(column).lower(): str(column) for column in columns}
        for candidate in candidates:
            if candidate.lower() in lower_map:
                return lower_map[candidate.lower()]
        return None
