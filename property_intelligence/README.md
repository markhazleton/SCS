# Sedgwick County Property Intelligence

This package adds a county-scale batch enrichment layer to the existing SCS application. It ingests parcel, appraiser, sales, census, flood, and Wichita open-data sources into local Parquet outputs plus a single SQLite lakehouse database that can feed D1, dashboards, or downstream analytics jobs.

## Package Layout

- `data_sources/`: API clients and dataset loaders for ArcGIS, Census, FEMA, and Wichita datasets.
- `services/`: Geocoding, sales normalization, enrichment, and storage services.
- `models/`: Typed property, demographic, and sales models used for outputs and documentation.
- `pipelines/`: Stage pipelines plus the end-to-end orchestrator.

## Environment Variables

Set the source URLs before running the pipeline:

- `SCS_PARCELS_URL`
- `SCS_APPRAISER_URL`
- `SCS_SALES_URL`
- `SCS_CENSUS_TRACTS_URL`
- `SCS_FEMA_FLOOD_URL`
- `SCS_WICHITA_NEIGHBORHOODS_URL`
- `SCS_WICHITA_ZONING_URL`
- `SCS_WICHITA_CRIME_URL`
- `SCS_SCHOOL_DISTRICTS_URL`
- `CENSUS_API_KEY`

Notes:

- `SCS_PARCELS_URL` is required and can point at the public Sedgwick parcel polygon layer.
- `SCS_APPRAISER_URL` is optional but recommended because the public parcel layer only exposes parcel identifiers and area fields, not situs address, owner, or valuation attributes.

Optional tuning:

- `SCS_CENSUS_YEAR` defaults to `2023`
- `SCS_ARCGIS_PAGE_SIZE` defaults to `2000`
- `SCS_GEOCODE_WORKERS` defaults to `8`

## Run

```bash
python -m property_intelligence.pipelines.run_pipeline
```

To also emit D1 import artifacts from the same run:

```bash
python -m property_intelligence.pipelines.run_pipeline --emit-d1-import --d1-output-dir build/enrichment
```

When D1 export is enabled, the JSON and SQL artifacts are generated from the published SQLite lakehouse so the export matches the authoritative local database state.

Outputs are written under `data/property_intelligence/`:

- `raw/`: source snapshots
- `curated/`: cleaned stage outputs
- `analytics/property_enriched.parquet`: enriched parcel-level dataset
- `sedgwick_property_lakehouse.sqlite`: local SQL analytics database

Optional generated artifacts when `--emit-d1-import` is set:

- `build/enrichment/property_enrichment_rows.json`
- `build/enrichment/property_enrichment_import.sql`

The SQLite database publishes a `property_lakehouse` view that combines core property attributes, demographics, neighborhood context, value data, and market metrics for laptop-scale analytics.
