from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any


@dataclass(slots=True)
class PropertyCore:
    parcel_id: str
    address: str | None
    latitude: float | None
    longitude: float | None
    census_tract: str | None = None


@dataclass(slots=True)
class PropertyCharacteristics:
    parcel_id: str
    year_built: int | None
    square_footage: float | None
    bedrooms: float | None
    bathrooms: float | None
    lot_size: float | None
    zoning: str | None
    land_use: str | None
    building_type: str | None


@dataclass(slots=True)
class PropertyValue:
    parcel_id: str
    tax_year: int
    land_value: float | None
    improvement_value: float | None
    appraised_value: float | None


@dataclass(slots=True)
class EnrichedProperty:
    parcel_id: str
    address: str | None
    year_built: int | None
    square_footage: float | None
    lot_size: float | None
    last_sale_date: str | None
    last_sale_price: float | None
    median_income: float | None
    median_home_value: float | None
    school_district: str | None
    flood_zone: str | None
    crime_rate: float | None
    investment_score: float | None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)
