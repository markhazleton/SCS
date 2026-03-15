from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
import os


@dataclass(slots=True)
class PipelineConfig:
    workspace_root: Path
    data_root: Path
    raw_dir: Path
    curated_dir: Path
    analytics_dir: Path
    sqlite_path: Path
    geocode_cache_path: Path
    census_api_key: str | None
    census_year: int
    state_fips: str
    county_fips: str
    arcgis_page_size: int
    geocode_workers: int
    sedgwick_parcels_url: str | None
    sedgwick_appraiser_url: str | None
    sedgwick_sales_url: str | None
    census_tracts_url: str | None
    fema_flood_url: str | None
    wichita_neighborhoods_url: str | None
    wichita_zoning_url: str | None
    wichita_crime_url: str | None
    school_districts_url: str | None

    @classmethod
    def from_env(cls, workspace_root: str | Path | None = None) -> "PipelineConfig":
        root = Path(workspace_root or Path(__file__).resolve().parents[1]).resolve()
        data_root = root / "data" / "property_intelligence"
        raw_dir = data_root / "raw"
        curated_dir = data_root / "curated"
        analytics_dir = data_root / "analytics"

        return cls(
            workspace_root=root,
            data_root=data_root,
            raw_dir=raw_dir,
            curated_dir=curated_dir,
            analytics_dir=analytics_dir,
            sqlite_path=data_root / "sedgwick_property_lakehouse.sqlite",
            geocode_cache_path=data_root / "geocode_cache.parquet",
            census_api_key=os.getenv("CENSUS_API_KEY"),
            census_year=int(os.getenv("SCS_CENSUS_YEAR", "2023")),
            state_fips=os.getenv("SCS_STATE_FIPS", "20"),
            county_fips=os.getenv("SCS_COUNTY_FIPS", "173"),
            arcgis_page_size=int(os.getenv("SCS_ARCGIS_PAGE_SIZE", "2000")),
            geocode_workers=int(os.getenv("SCS_GEOCODE_WORKERS", "8")),
            sedgwick_parcels_url=os.getenv("SCS_PARCELS_URL"),
            sedgwick_appraiser_url=os.getenv("SCS_APPRAISER_URL"),
            sedgwick_sales_url=os.getenv("SCS_SALES_URL"),
            census_tracts_url=os.getenv("SCS_CENSUS_TRACTS_URL"),
            fema_flood_url=os.getenv("SCS_FEMA_FLOOD_URL"),
            wichita_neighborhoods_url=os.getenv("SCS_WICHITA_NEIGHBORHOODS_URL"),
            wichita_zoning_url=os.getenv("SCS_WICHITA_ZONING_URL"),
            wichita_crime_url=os.getenv("SCS_WICHITA_CRIME_URL"),
            school_districts_url=os.getenv("SCS_SCHOOL_DISTRICTS_URL"),
        )

    def ensure_directories(self) -> None:
        for path in (self.data_root, self.raw_dir, self.curated_dir, self.analytics_dir):
            path.mkdir(parents=True, exist_ok=True)
