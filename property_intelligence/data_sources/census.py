from __future__ import annotations

import pandas as pd
from census import ALL, Census


ACS_FIELD_MAP = {
    "B01003_001E": "population",
    "B19013_001E": "median_income",
    "B25077_001E": "median_home_value",
    "B25003_002E": "owner_occupied_units",
    "B25003_003E": "renter_occupied_units",
    "B15003_022E": "bachelors",
    "B15003_023E": "masters",
    "B15003_024E": "professional",
    "B15003_025E": "doctorate",
    "B15003_001E": "education_population",
}


def _as_number(value: object) -> float | None:
    if value in (None, "", "null"):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


class CensusACSClient:
    def __init__(self, api_key: str | None) -> None:
        self.client = Census(api_key) if api_key else Census("")

    def fetch_sedgwick_tract_demographics(self, state_fips: str, county_fips: str, year: int) -> pd.DataFrame:
        rows = self.client.acs5.state_county_tract(
            list(ACS_FIELD_MAP),
            state_fips,
            county_fips,
            ALL,
            year=year,
        )
        frame = pd.DataFrame(rows).rename(columns=ACS_FIELD_MAP)
        for column in ACS_FIELD_MAP.values():
            if column in frame.columns:
                frame[column] = frame[column].map(_as_number)

        frame["census_tract"] = (
            frame["state"].astype(str).str.zfill(2)
            + frame["county"].astype(str).str.zfill(3)
            + frame["tract"].astype(str).str.zfill(6)
        )
        owner = frame.get("owner_occupied_units", pd.Series(dtype=float)).fillna(0)
        renter = frame.get("renter_occupied_units", pd.Series(dtype=float)).fillna(0)
        total_housing = owner + renter
        advanced = (
            frame.get("bachelors", pd.Series(dtype=float)).fillna(0)
            + frame.get("masters", pd.Series(dtype=float)).fillna(0)
            + frame.get("professional", pd.Series(dtype=float)).fillna(0)
            + frame.get("doctorate", pd.Series(dtype=float)).fillna(0)
        )
        frame["education_rate"] = advanced.div(frame["education_population"].replace({0: pd.NA}))
        frame["homeownership_rate"] = owner.div(total_housing.replace({0: pd.NA}))

        columns = [
            "census_tract",
            "population",
            "median_income",
            "median_home_value",
            "education_rate",
            "homeownership_rate",
        ]
        return frame[columns]
