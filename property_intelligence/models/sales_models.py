from __future__ import annotations

from dataclasses import dataclass


@dataclass(slots=True)
class PropertySale:
    parcel_id: str
    sale_date: str
    sale_price: float | None
    buyer: str | None
    seller: str | None
    deed_type: str | None
    price_per_sqft: float | None = None
    appreciation_rate: float | None = None


@dataclass(slots=True)
class MarketMetrics:
    market_group: str
    neighborhood_median_sale_price: float | None
    price_per_sqft_average: float | None
    days_on_market_average: float | None
    housing_inventory: float | None
