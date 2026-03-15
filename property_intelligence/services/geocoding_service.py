from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
import re

import pandas as pd
import requests


def normalize_address(address: str) -> str:
    cleaned = re.sub(r"\s+", " ", (address or "").upper()).strip()
    return cleaned.removesuffix(", KS")


class GeocodingService:
    def __init__(self, cache_path: Path, workers: int = 8) -> None:
        self.cache_path = cache_path
        self.workers = workers
        self.cache = self._load_cache()

    def _load_cache(self) -> pd.DataFrame:
        if self.cache_path.exists():
            return pd.read_parquet(self.cache_path)
        return pd.DataFrame(columns=["query_normalized", "latitude", "longitude", "matched_address", "source"])

    def _save_cache(self) -> None:
        self.cache_path.parent.mkdir(parents=True, exist_ok=True)
        self.cache.drop_duplicates(subset=["query_normalized"], keep="last").to_parquet(self.cache_path, index=False)

    def _fetch_geocode(self, address: str) -> dict[str, object]:
        response = requests.get(
            "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress",
            params={
                "address": f"{address}, KS",
                "benchmark": "Public_AR_Current",
                "format": "json",
            },
            timeout=30,
        )
        response.raise_for_status()
        matches = response.json().get("result", {}).get("addressMatches", [])
        if not matches:
            return {"query_normalized": normalize_address(address), "latitude": None, "longitude": None, "matched_address": None, "source": "census"}
        candidate = matches[0]
        coordinates = candidate.get("coordinates", {})
        return {
            "query_normalized": normalize_address(address),
            "latitude": coordinates.get("y"),
            "longitude": coordinates.get("x"),
            "matched_address": candidate.get("matchedAddress"),
            "source": "census",
        }

    def geocode_frame(self, frame: pd.DataFrame, address_column: str = "address") -> pd.DataFrame:
        if address_column not in frame.columns:
            return frame

        unique_addresses = pd.Series(frame[address_column].dropna().unique(), name="address")
        cached = set(self.cache["query_normalized"].astype(str))
        pending = [value for value in unique_addresses.tolist() if normalize_address(value) not in cached]

        if pending:
            results: list[dict[str, object]] = []
            with ThreadPoolExecutor(max_workers=self.workers) as executor:
                futures = {executor.submit(self._fetch_geocode, address): address for address in pending}
                for future in as_completed(futures):
                    results.append(future.result())
            if results:
                self.cache = pd.concat([self.cache, pd.DataFrame(results)], ignore_index=True)
                self._save_cache()

        lookup = self.cache.drop_duplicates(subset=["query_normalized"], keep="last")
        enriched = frame.copy()
        enriched["query_normalized"] = enriched[address_column].map(normalize_address)
        enriched = enriched.merge(lookup, on="query_normalized", how="left")
        if "latitude" not in enriched.columns and "lat" in enriched.columns:
            enriched.rename(columns={"lat": "latitude"}, inplace=True)
        if "longitude" not in enriched.columns and "lon" in enriched.columns:
            enriched.rename(columns={"lon": "longitude"}, inplace=True)
        return enriched
