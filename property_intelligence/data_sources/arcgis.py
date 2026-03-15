from __future__ import annotations

from typing import Any

import geopandas as gpd
import pandas as pd
from shapely.geometry import Point, Polygon, shape

from property_intelligence.data_sources.base import HttpClient


def _esri_geometry_to_geojson(geometry: dict[str, Any] | None) -> dict[str, Any] | None:
    if not geometry:
        return None
    if "x" in geometry and "y" in geometry:
        return {"type": "Point", "coordinates": [geometry["x"], geometry["y"]]}
    if "rings" in geometry:
        return {"type": "Polygon", "coordinates": geometry["rings"]}
    if "paths" in geometry:
        return {"type": "MultiLineString", "coordinates": geometry["paths"]}
    return None


class ArcGISFeatureLayerSource:
    def __init__(self, url: str, page_size: int = 2000, client: HttpClient | None = None) -> None:
        self.url = url.rstrip("/")
        self.page_size = page_size
        self.client = client or HttpClient()

    def fetch_all(self, where: str = "1=1", out_fields: str = "*", max_records: int | None = None) -> gpd.GeoDataFrame:
        endpoint = f"{self.url}/query"
        offset = 0
        rows: list[dict[str, Any]] = []
        geometries: list[Any] = []
        spatial_reference = 4326

        while True:
            remaining = None if max_records is None else max_records - len(rows)
            if remaining is not None and remaining <= 0:
                break

            payload = self.client.get_json(
                endpoint,
                {
                    "where": where,
                    "outFields": out_fields,
                    "returnGeometry": "true",
                    "f": "json",
                    "resultOffset": offset,
                    "resultRecordCount": min(self.page_size, remaining) if remaining is not None else self.page_size,
                    "outSR": 4326,
                },
            )

            features = payload.get("features", [])
            if not features:
                break

            spatial_reference = payload.get("spatialReference", {}).get("wkid", 4326)
            for feature in features:
                rows.append(feature.get("attributes", {}))
                geometry = feature.get("geometry")
                geojson_geometry = _esri_geometry_to_geojson(geometry)
                geometries.append(shape(geojson_geometry) if geojson_geometry else None)
                if max_records is not None and len(rows) >= max_records:
                    break

            if (max_records is not None and len(rows) >= max_records) or len(features) < self.page_size:
                break
            offset += self.page_size

        frame = pd.DataFrame(rows)
        return gpd.GeoDataFrame(frame, geometry=geometries, crs=f"EPSG:{spatial_reference}").to_crs(4326)


def load_geospatial_frame(url_or_path: str) -> gpd.GeoDataFrame:
    if "/FeatureServer/" in url_or_path or "/MapServer/" in url_or_path:
        return ArcGISFeatureLayerSource(url_or_path).fetch_all()

    frame = gpd.read_file(url_or_path)
    if frame.crs is None:
        frame = frame.set_crs(4326)
    return frame.to_crs(4326)
