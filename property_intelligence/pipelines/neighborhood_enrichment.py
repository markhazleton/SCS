from __future__ import annotations

import geopandas as gpd
import pandas as pd

from property_intelligence.config import PipelineConfig
from property_intelligence.data_sources.fema import FEMAFloodSource
from property_intelligence.data_sources.wichita import WichitaOpenDataSource
from property_intelligence.services.storage_service import StorageService


class NeighborhoodEnrichmentPipeline:
    def __init__(self, config: PipelineConfig) -> None:
        self.config = config
        self.storage = StorageService(config.sqlite_path)

    def run(self) -> dict[str, gpd.GeoDataFrame | pd.DataFrame | None]:
        layers: dict[str, gpd.GeoDataFrame | pd.DataFrame | None] = {
            "flood_zones": None,
            "neighborhoods": None,
            "zoning": None,
            "crime": None,
            "school_districts": None,
        }

        if self.config.fema_flood_url:
            layers["flood_zones"] = FEMAFloodSource(self.config.fema_flood_url).load()
            self.storage.write_frame(layers["flood_zones"], self.config.raw_dir / "fema_flood_zones.parquet")
        if self.config.wichita_neighborhoods_url:
            layers["neighborhoods"] = WichitaOpenDataSource(self.config.wichita_neighborhoods_url).load()
            self.storage.write_frame(layers["neighborhoods"], self.config.raw_dir / "wichita_neighborhoods.parquet")
        if self.config.wichita_zoning_url:
            layers["zoning"] = WichitaOpenDataSource(self.config.wichita_zoning_url).load()
            self.storage.write_frame(layers["zoning"], self.config.raw_dir / "wichita_zoning.parquet")
        if self.config.wichita_crime_url:
            crime_layer = WichitaOpenDataSource(self.config.wichita_crime_url).load()
            layers["crime"] = self._summarize_crime(crime_layer)
            self.storage.write_frame(pd.DataFrame(layers["crime"]), self.config.curated_dir / "wichita_crime.parquet")
        if self.config.school_districts_url:
            layers["school_districts"] = WichitaOpenDataSource(self.config.school_districts_url).load()
            self.storage.write_frame(layers["school_districts"], self.config.raw_dir / "school_districts.parquet")

        return layers

    def _summarize_crime(self, crime_layer: gpd.GeoDataFrame) -> pd.DataFrame:
        lower_map = {str(column).lower(): str(column) for column in crime_layer.columns}
        group_key = lower_map.get("neighborhood") or lower_map.get("neighborhood_name") or lower_map.get("name")
        if not group_key:
            return pd.DataFrame(columns=["market_group", "crime_rate"])
        grouped = crime_layer.groupby(group_key).size().reset_index(name="incident_count")
        grouped.rename(columns={group_key: "market_group"}, inplace=True)
        grouped["crime_rate"] = grouped["incident_count"] / grouped["incident_count"].max() * 10
        return grouped[["market_group", "crime_rate"]]
