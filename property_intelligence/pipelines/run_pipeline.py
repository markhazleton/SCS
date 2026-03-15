from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import sqlite3

import pandas as pd

from property_intelligence.config import PipelineConfig
from property_intelligence.models.property_models import EnrichedProperty
from property_intelligence.pipelines.census_enrichment import CensusEnrichmentPipeline
from property_intelligence.pipelines.neighborhood_enrichment import NeighborhoodEnrichmentPipeline
from property_intelligence.pipelines.parcel_ingestion import ParcelIngestionPipeline
from property_intelligence.pipelines.sales_enrichment import SalesEnrichmentPipeline
from property_intelligence.services.property_enrichment_service import PropertyEnrichmentService
from property_intelligence.services.storage_service import StorageService


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Run the Sedgwick County property intelligence toolchain")
    parser.add_argument("--workspace-root", default=None, help="Override the workspace root used for data output")
    parser.add_argument("--limit", type=int, default=None, help="Optional maximum number of parcel records to process for a smoke run")
    parser.add_argument("--sample-size", type=int, default=1, help="Number of enriched records to write to the sample output file")
    parser.add_argument(
        "--emit-d1-import",
        action="store_true",
        help="Write D1-compatible enrichment JSON and SQL artifacts after the lakehouse run completes",
    )
    parser.add_argument(
        "--d1-output-dir",
        default="build/enrichment",
        help="Directory for generated D1 import artifacts when --emit-d1-import is set",
    )
    return parser


def main() -> None:
    args = build_parser().parse_args()
    config = PipelineConfig.from_env(args.workspace_root)
    config.ensure_directories()

    enriched, sales = run_lakehouse_pipeline(config, args.sample_size, args.limit)

    if args.emit_d1_import:
        write_d1_import_artifacts(config.sqlite_path, config.workspace_root / args.d1_output_dir)


def run_lakehouse_pipeline(config: PipelineConfig, sample_size: int, limit: int | None = None) -> tuple[pd.DataFrame, pd.DataFrame]:
    parcel_pipeline = ParcelIngestionPipeline(config)
    census_pipeline = CensusEnrichmentPipeline(config)
    sales_pipeline = SalesEnrichmentPipeline(config)
    neighborhood_pipeline = NeighborhoodEnrichmentPipeline(config)

    parcels = parcel_pipeline.run(limit=limit)
    tract_shapes, tract_demographics = census_pipeline.run()
    sales = sales_pipeline.run(pd.DataFrame(parcels.drop(columns="geometry", errors="ignore")))
    layers = neighborhood_pipeline.run()

    demographics = (
        pd.DataFrame(tract_demographics.drop(columns="geometry", errors="ignore"))
        if tract_demographics is not None
        else pd.read_parquet(config.curated_dir / "census_demographics.parquet")
    )
    enrichment_service = PropertyEnrichmentService()
    enriched = enrichment_service.enrich(
        properties=parcels,
        demographics=demographics,
        sales=sales,
        tract_shapes=tract_shapes,
        flood_zones=layers["flood_zones"],
        neighborhoods=layers["neighborhoods"],
        zoning=layers["zoning"],
        crime=layers["crime"],
        school_districts=layers["school_districts"],
    )

    storage = StorageService(config.sqlite_path)
    storage.write_frame(enriched, config.analytics_dir / "property_enriched.parquet")
    tables = enrichment_service.build_relational_tables(enriched, sales)
    storage.publish_tables(tables)
    write_sample_output(enriched, config.workspace_root / "property_intelligence" / "examples" / "enriched_property.generated.json", sample_size)
    return enriched, sales


def write_d1_import_artifacts(sqlite_path: Path, output_dir: Path) -> None:
    rows = build_d1_rows_from_sqlite(sqlite_path)
    output_dir.mkdir(parents=True, exist_ok=True)
    (output_dir / "property_enrichment_rows.json").write_text(json.dumps(rows, indent=2), encoding="utf-8")
    (output_dir / "property_enrichment_import.sql").write_text(build_d1_sql(rows), encoding="utf-8")


def build_d1_rows_from_sqlite(sqlite_path: Path) -> list[dict[str, object]]:
    connection = sqlite3.connect(sqlite_path)
    try:
        enriched = pd.read_sql_query("SELECT * FROM property_enriched", connection)
    finally:
        connection.close()
    return build_d1_rows(enriched)


def build_d1_rows(enriched: pd.DataFrame) -> list[dict[str, object]]:
    generated_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    rows = []
    for row in enriched.drop(columns="geometry", errors="ignore").to_dict(orient="records"):
        pin = _string_or_none(row.get("legacy_pin")) or _string_or_none(row.get("parcel_id"))
        if not pin:
            continue

        lot_size = _float_or_none(row.get("lot_size"))
        acreage = lot_size if lot_size is not None and lot_size <= 100 else None
        lot_square_feet = lot_size if lot_size is not None and lot_size > 100 else None
        last_sale_date = _string_or_none(row.get("last_sale_date"))
        last_sale_year = _year_from_value(last_sale_date)
        flood_zone = _string_or_none(row.get("flood_zone"))
        neighborhood_name = _string_or_none(row.get("neighborhood_name"))
        zoning_district = _string_or_none(row.get("zoning_district")) or _string_or_none(row.get("zoning"))
        crime_rate = _float_or_none(row.get("crime_rate"))

        parcel = {
            "situsAddress": _string_or_none(row.get("address")),
            "ownerName": _string_or_none(row.get("owner_name")),
            "taxUnit": _string_or_none(row.get("tax_unit")),
            "neighborhoodCode": None,
            "acreage": _float_or_none(row.get("acreage")) if "acreage" in row else acreage,
            "lotSquareFeet": _float_or_none(row.get("lot_size")) if "lot_size" in row else lot_square_feet,
            "yearBuilt": _int_or_none(row.get("year_built")),
            "bedrooms": _int_or_none(row.get("bedrooms")),
            "fullBaths": _float_or_none(row.get("bathrooms")),
            "halfBaths": None,
            "totalSquareFeet": _float_or_none(row.get("square_footage")),
            "landValue": _float_or_none(row.get("land_value")),
            "improvementValue": _float_or_none(row.get("improvement_value")),
            "totalValue": _float_or_none(row.get("appraised_value")),
            "lastSaleYear": last_sale_year,
            "sourceUpdatedAt": generated_at,
            "raw": {
                "parcelId": _string_or_none(row.get("parcel_id")),
                "accountNumber": _string_or_none(row.get("account_number")),
                "marketGroup": _string_or_none(row.get("market_group")),
                "buildingType": _string_or_none(row.get("building_type")),
                "propertyClass": _string_or_none(row.get("property_class")),
            },
        }

        demographics = {
            "censusGeoid": _string_or_none(row.get("census_tract")),
            "datasetYear": None,
            "populationTotal": _int_or_none(row.get("population")),
            "householdsTotal": None,
            "medianHouseholdIncome": _float_or_none(row.get("median_income")),
            "ownerOccupiedPct": _percent_from_ratio(row.get("homeownership_rate")),
            "medianHomeValue": _float_or_none(row.get("median_home_value")),
            "medianYearBuilt": None,
            "bachelorDegreePct": _percent_from_ratio(row.get("education_rate")),
            "povertyPct": None,
            "sourceUpdatedAt": generated_at,
            "raw": {
                "educationRate": _float_or_none(row.get("education_rate")),
                "homeownershipRate": _float_or_none(row.get("homeownership_rate")),
            },
        }

        flood = {
            "floodZone": flood_zone,
            "floodZoneSubtype": None,
            "effectiveDate": None,
            "panelId": None,
            "mapNumber": None,
            "inSpecialFloodHazardArea": bool(flood_zone and flood_zone.upper() != "X"),
            "sourceUpdatedAt": generated_at,
            "raw": {"floodZone": flood_zone},
        }

        wichita = {
            "insideWichita": bool(neighborhood_name or zoning_district or crime_rate is not None),
            "zoningCode": zoning_district,
            "zoningLabel": zoning_district,
            "neighborhoodName": neighborhood_name,
            "neighborhoodNumber": None,
            "crimeIncidents90d": None,
            "violentCrime90d": None,
            "propertyCrime90d": None,
            "nearestCrimeDistanceM": None,
            "sourceUpdatedAt": generated_at,
            "raw": {"crimeRate": crime_rate},
        }

        parcel = parcel if _has_meaningful_values(parcel, {"raw", "sourceUpdatedAt"}) else None
        demographics = demographics if _has_meaningful_values(demographics, {"raw", "sourceUpdatedAt", "datasetYear"}) else None
        flood = flood if _has_meaningful_values(flood, {"raw", "sourceUpdatedAt", "inSpecialFloodHazardArea"}) else None
        wichita = wichita if _has_meaningful_values(wichita, {"raw", "sourceUpdatedAt", "insideWichita"}) else None

        status = {
            "generatedAt": generated_at,
            "tool": "property_intelligence",
            "sedgwick-parcel": {"ok": parcel is not None},
            "census-acs": {"ok": demographics is not None},
            "fema-flood": {"ok": flood is not None},
            "wichita-open-data": {"ok": wichita is not None},
        }

        rows.append(
            {
                "pin": pin,
                "parcel": parcel,
                "demographics": demographics,
                "flood": flood,
                "wichita": wichita,
                "status": status,
            }
        )
    return rows


def build_d1_sql(rows: list[dict[str, object]]) -> str:
    if not rows:
        return ""

    statements = ["BEGIN TRANSACTION;"]
    for row in rows:
        pin = row["pin"]
        parcel = row.get("parcel")
        demographics = row.get("demographics")
        flood = row.get("flood")
        wichita = row.get("wichita")
        status = row.get("status", {})
        source_updated_at = status.get("generatedAt")

        if parcel:
            statements.append(
                "INSERT OR REPLACE INTO property_parcel_details "
                "(pin, situs_address, owner_name, tax_unit, neighborhood_code, acreage, lot_square_feet, year_built, bedrooms, full_baths, half_baths, total_sf, land_value, improvement_value, total_value, last_sale_year, source_updated_at, raw_json, updated_at) "
                f"VALUES ({', '.join([_sql_literal(pin), _sql_literal(parcel.get('situsAddress')), _sql_literal(parcel.get('ownerName')), _sql_literal(parcel.get('taxUnit')), _sql_literal(parcel.get('neighborhoodCode')), _sql_literal(parcel.get('acreage')), _sql_literal(parcel.get('lotSquareFeet')), _sql_literal(parcel.get('yearBuilt')), _sql_literal(parcel.get('bedrooms')), _sql_literal(parcel.get('fullBaths')), _sql_literal(parcel.get('halfBaths')), _sql_literal(parcel.get('totalSquareFeet')), _sql_literal(parcel.get('landValue')), _sql_literal(parcel.get('improvementValue')), _sql_literal(parcel.get('totalValue')), _sql_literal(parcel.get('lastSaleYear')), _sql_literal(source_updated_at), _sql_literal(json.dumps(parcel.get('raw'))), 'CURRENT_TIMESTAMP'])});"
            )

        if demographics:
            statements.append(
                "INSERT OR REPLACE INTO property_demographics "
                "(pin, census_geoid, dataset_year, population_total, households_total, median_household_income, owner_occupied_pct, median_home_value, median_year_built, bachelor_degree_pct, poverty_pct, source_updated_at, raw_json, updated_at) "
                f"VALUES ({', '.join([_sql_literal(pin), _sql_literal(demographics.get('censusGeoid')), _sql_literal(demographics.get('datasetYear')), _sql_literal(demographics.get('populationTotal')), _sql_literal(demographics.get('householdsTotal')), _sql_literal(demographics.get('medianHouseholdIncome')), _sql_literal(demographics.get('ownerOccupiedPct')), _sql_literal(demographics.get('medianHomeValue')), _sql_literal(demographics.get('medianYearBuilt')), _sql_literal(demographics.get('bachelorDegreePct')), _sql_literal(demographics.get('povertyPct')), _sql_literal(source_updated_at), _sql_literal(json.dumps(demographics.get('raw'))), 'CURRENT_TIMESTAMP'])});"
            )

        if flood:
            statements.append(
                "INSERT OR REPLACE INTO property_flood_context "
                "(pin, flood_zone, flood_zone_subtype, effective_date, panel_id, map_number, in_special_flood_hazard_area, source_updated_at, raw_json, updated_at) "
                f"VALUES ({', '.join([_sql_literal(pin), _sql_literal(flood.get('floodZone')), _sql_literal(flood.get('floodZoneSubtype')), _sql_literal(flood.get('effectiveDate')), _sql_literal(flood.get('panelId')), _sql_literal(flood.get('mapNumber')), _sql_literal(1 if flood.get('inSpecialFloodHazardArea') else 0), _sql_literal(source_updated_at), _sql_literal(json.dumps(flood.get('raw'))), 'CURRENT_TIMESTAMP'])});"
            )

        if wichita:
            statements.append(
                "INSERT OR REPLACE INTO property_wichita_context "
                "(pin, inside_wichita, zoning_code, zoning_label, neighborhood_name, neighborhood_number, crime_incidents_90d, violent_crime_90d, property_crime_90d, nearest_crime_distance_m, source_updated_at, raw_json, updated_at) "
                f"VALUES ({', '.join([_sql_literal(pin), _sql_literal(1 if wichita.get('insideWichita') else 0), _sql_literal(wichita.get('zoningCode')), _sql_literal(wichita.get('zoningLabel')), _sql_literal(wichita.get('neighborhoodName')), _sql_literal(wichita.get('neighborhoodNumber')), _sql_literal(wichita.get('crimeIncidents90d')), _sql_literal(wichita.get('violentCrime90d')), _sql_literal(wichita.get('propertyCrime90d')), _sql_literal(wichita.get('nearestCrimeDistanceM')), _sql_literal(source_updated_at), _sql_literal(json.dumps(wichita.get('raw'))), 'CURRENT_TIMESTAMP'])});"
            )

        statements.append(
            "INSERT OR REPLACE INTO property_enrichment_status "
            "(pin, enrichment_version, source_status_json, last_enriched_at, updated_at) "
            f"VALUES ({', '.join([_sql_literal(pin), _sql_literal('property_intelligence'), _sql_literal(json.dumps(status)), 'CURRENT_TIMESTAMP', 'CURRENT_TIMESTAMP'])});"
        )

    statements.append("COMMIT;")
    return "\n".join(statements) + "\n"


def write_sample_output(enriched: pd.DataFrame, output_path: Path, sample_size: int) -> None:
    records = []
    trimmed = enriched.drop(columns="geometry", errors="ignore").head(sample_size).to_dict(orient="records")
    for row in trimmed:
        record = EnrichedProperty(
            parcel_id=str(row.get("parcel_id", "")),
            address=_string_or_none(row.get("address")),
            year_built=_int_or_none(row.get("year_built")),
            square_footage=_float_or_none(row.get("square_footage")),
            lot_size=_float_or_none(row.get("lot_size")),
            last_sale_date=_string_or_none(row.get("last_sale_date")),
            last_sale_price=_float_or_none(row.get("last_sale_price")),
            median_income=_float_or_none(row.get("median_income")),
            median_home_value=_float_or_none(row.get("median_home_value")),
            school_district=_string_or_none(row.get("school_district")),
            flood_zone=_string_or_none(row.get("flood_zone")),
            crime_rate=_float_or_none(row.get("crime_rate")),
            investment_score=_float_or_none(row.get("investment_score")),
        )
        records.append(record.to_dict())
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(records, indent=2), encoding="utf-8")


def _string_or_none(value: object) -> str | None:
    if _is_missing(value):
        return None
    return str(value)


def _float_or_none(value: object) -> float | None:
    if _is_missing(value):
        return None
    return float(value)


def _int_or_none(value: object) -> int | None:
    if _is_missing(value):
        return None
    return int(float(value))


def _percent_from_ratio(value: object) -> float | None:
    ratio = _float_or_none(value)
    if ratio is None:
        return None
    return round(ratio * 100, 2)


def _year_from_value(value: object) -> int | None:
    text = _string_or_none(value)
    if not text or len(text) < 4 or not text[:4].isdigit():
        return None
    return int(text[:4])


def _is_missing(value: object) -> bool:
    if value is None:
        return True
    try:
        return bool(pd.isna(value))
    except TypeError:
        return False


def _has_meaningful_values(payload: dict[str, object], ignored_keys: set[str]) -> bool:
    for key, value in payload.items():
        if key in ignored_keys:
            continue
        if value is not None:
            return True
    return False


def _sql_literal(value: object) -> str:
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(value, (int, float)):
        return str(value)
    return "'" + str(value).replace("'", "''") + "'"


if __name__ == "__main__":
    main()
