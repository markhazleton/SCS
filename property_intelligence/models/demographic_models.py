from __future__ import annotations

from dataclasses import dataclass


@dataclass(slots=True)
class CensusDemographics:
    census_tract: str
    population: float | None
    median_income: float | None
    median_home_value: float | None
    education_rate: float | None
    homeownership_rate: float | None


@dataclass(slots=True)
class NeighborhoodContext:
    parcel_id: str
    neighborhood_name: str | None
    school_district: str | None
    flood_zone: str | None
    zoning_district: str | None
    crime_rate: float | None
