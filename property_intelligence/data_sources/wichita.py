from __future__ import annotations

import geopandas as gpd

from property_intelligence.data_sources.arcgis import load_geospatial_frame


class WichitaOpenDataSource:
    def __init__(self, url_or_path: str) -> None:
        self.url_or_path = url_or_path

    def load(self) -> gpd.GeoDataFrame:
        return load_geospatial_frame(self.url_or_path)
