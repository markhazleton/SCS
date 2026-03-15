from __future__ import annotations

import pandas as pd

from property_intelligence.config import PipelineConfig
from property_intelligence.data_sources.arcgis import ArcGISFeatureLayerSource
from property_intelligence.services.sales_history_service import SalesHistoryService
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


class SalesEnrichmentPipeline:
    def __init__(self, config: PipelineConfig) -> None:
        self.config = config
        self.storage = StorageService(config.sqlite_path)
        self.service = SalesHistoryService()

    def run(self, parcels: pd.DataFrame) -> pd.DataFrame:
        if not self.config.sedgwick_sales_url:
            return pd.DataFrame(columns=["parcel_id", "sale_date", "sale_price", "buyer", "seller", "deed_type", "price_per_sqft", "appreciation_rate"])

        source = ArcGISFeatureLayerSource(self.config.sedgwick_sales_url, self.config.arcgis_page_size).fetch_all()
        sales = pd.DataFrame(source.drop(columns="geometry", errors="ignore"))
        sales = self._normalize(sales)
        sales = self.service.normalize(sales, parcels)
        self.storage.write_frame(sales, self.config.curated_dir / "property_sales.parquet")
        return sales

    def _normalize(self, frame: pd.DataFrame) -> pd.DataFrame:
        parcel_id = _pick_column(frame, ["parcel_id", "parcelid", "pin", "accountno"])
        sale_date = _pick_column(frame, ["sale_date", "saledate", "recording_date", "transfer_date"])
        sale_price = _pick_column(frame, ["sale_price", "price", "consideration", "saleamount"])
        deed_type = _pick_column(frame, ["deed_type", "deed", "instrument_type"])
        buyer = _pick_column(frame, ["buyer", "grantee", "buyer_name"])
        seller = _pick_column(frame, ["seller", "grantor", "seller_name"])
        normalized = frame.rename(
            columns={
                parcel_id: "parcel_id",
                sale_date: "sale_date",
                sale_price: "sale_price",
                deed_type: "deed_type",
                buyer: "buyer",
                seller: "seller",
            }
        )
        normalized = _ensure_columns(normalized, ["parcel_id", "sale_date", "sale_price", "deed_type", "buyer", "seller"])
        keep = [column for column in ["parcel_id", "sale_date", "sale_price", "deed_type", "buyer", "seller"] if column in normalized.columns]
        return normalized[keep]
