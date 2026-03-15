from __future__ import annotations

from pathlib import Path
import sqlite3

import geopandas as gpd
import pandas as pd


class StorageService:
    def __init__(self, sqlite_path: Path) -> None:
        self.sqlite_path = sqlite_path

    def write_frame(self, frame: pd.DataFrame, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(frame, gpd.GeoDataFrame):
            frame.to_parquet(path, index=False)
            return
        frame.to_parquet(path, index=False)

    def publish_tables(self, tables: dict[str, pd.DataFrame]) -> None:
        self.sqlite_path.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(self.sqlite_path)
        try:
            connection.execute("PRAGMA journal_mode=WAL")
            connection.execute("PRAGMA synchronous=NORMAL")
            for table_name, frame in tables.items():
                copy_frame = frame.copy()
                if isinstance(copy_frame, gpd.GeoDataFrame):
                    copy_frame = pd.DataFrame(copy_frame.drop(columns="geometry", errors="ignore"))
                copy_frame.to_sql(table_name, connection, if_exists="replace", index=False, chunksize=1000)
            connection.execute("DROP VIEW IF EXISTS property_lakehouse")
            connection.execute(
                """
                CREATE VIEW property_lakehouse AS
                SELECT
                    core.parcel_id,
                    core.address,
                    core.latitude,
                    core.longitude,
                    core.census_tract,
                    characteristics.year_built,
                    characteristics.square_footage,
                    characteristics.bedrooms,
                    characteristics.bathrooms,
                    characteristics.lot_size,
                    characteristics.zoning,
                    characteristics.land_use,
                    value.appraised_value,
                    context.neighborhood_name,
                    context.school_district,
                    context.flood_zone,
                    context.crime_rate,
                    metrics.neighborhood_median_sale_price,
                    metrics.price_per_sqft_average,
                    metrics.days_on_market_average,
                    metrics.housing_inventory,
                    metrics.investment_score
                FROM property_core AS core
                LEFT JOIN property_characteristics AS characteristics USING (parcel_id)
                LEFT JOIN property_value_current AS value USING (parcel_id)
                LEFT JOIN neighborhood_context AS context USING (parcel_id)
                LEFT JOIN property_market_metrics AS metrics USING (parcel_id)
                """
            )
            connection.commit()
        finally:
            connection.close()
