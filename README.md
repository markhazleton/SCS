# Sedgwick County Tax Scraper (SCS)

A web scraping and visualization tool for Sedgwick County property intelligence. The app now combines the existing county tax scrape with public GIS parcel data, Census ACS demographics, FEMA flood zones, and Wichita open data context.

## Features

- **Data Scraper:** An efficient Node.js script utilizing `cheerio` and `node-fetch` to extract property details and historical appraisal/assessment data from the county website.
- **Property Enrichment:** On-demand and async enrichment layers for Sedgwick parcel characteristics, Census tract demographics, FEMA flood risk context, Wichita zoning, neighborhood associations, and nearby crime summaries.
- **Interactive Dashboard:** A fast, vanilla HTML/CSS/JS frontend bundled with Vite. It features summary statistics, trend charts (Chart.js), and a searchable, sortable data table.
- **Serverless Backend:** Powered by Cloudflare Pages Functions and Cloudflare D1.
- **Live Ad-hoc Search:** Real-time live-search capabilities implemented using Server-Sent Events (SSE) to look up specific properties on demand.
- **Secure:** Project is configured for Cloudflare Zero Trust authentication.

## Tech Stack

- **Frontend:** Vanilla JavaScript, HTML, CSS, Chart.js, Vite
- **Backend:** Cloudflare Pages Functions, Cloudflare D1
- **Scraper:** Node.js, `cheerio`, `node-fetch`
- **Bulk ETL:** Optional local Python utility for large enrichment refreshes

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) (v20+ recommended, as specified in `.node-version`)
- npm

### Installation

1. Clone the repository:
   ```bash
   git clone https://github.com/tylermiranda/SCS.git
   cd SCS
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

### Development

To start the local development environment (runs both the Vite server and Cloudflare Wrangler concurrently):
```bash
npm run dev
```

Initialize the local D1 schema before hitting the API:

```bash
npx wrangler d1 execute scs-db --local --file=schema.sql
```

To run the local scraper manually:
```bash
npm run scrape
```

### D1 Shadow Copy Backup

To keep a shadow copy of the database at `C:/websites/SCS`:

```bash
npm run shadow:copy
```

This command exports D1 to a timestamped SQL file and also updates a rolling latest file:

- `C:/websites/SCS/scs-db-shadow-YYYYMMDD-HHMMSS.sql`
- `C:/websites/SCS/scs-db-shadow-latest.sql`

Optional environment variables:

- `SCS_SHADOW_DIR` (default: `C:/websites/SCS`)
- `SCS_D1_DB_NAME` (default: `scs-db`)
- `SCS_D1_EXPORT_TARGET` (`remote` by default, use `local` for local D1)

For local D1 shadow copy:

```bash
npm run shadow:copy:local
```

## Enrichment Architecture

The application keeps the original `properties.data` JSON payload for frontend compatibility and stores enrichment in separate D1 tables keyed by `pin`:

- `property_parcel_details`: Sedgwick parcel and appraiser-style characteristics.
- `property_demographics`: Census tract ACS rollups.
- `property_flood_context`: FEMA NFHL flood zone context.
- `property_wichita_context`: Wichita zoning, neighborhood, and nearby crime summary.
- `property_enrichment_status`: per-property source refresh status.
- `source_refresh_state`: coarse source-level refresh metadata.

`/api/data` and `/api/admin/data` now merge those tables back into each property as `property.enrichment`.

## Source Defaults

The runtime defaults are public ArcGIS/Census endpoints and can be overridden with environment variables:

- `SEDGWICK_PARCEL_SERVICE_URL`
- `WICHITA_ZONING_SERVICE_URL`
- `WICHITA_NEIGHBORHOOD_SERVICE_URL`
- `WICHITA_CRIME_SERVICE_URL`
- `FEMA_NFHL_SERVICE_URL`
- `CENSUS_ACS_YEAR`
- `ENRICHMENT_STALE_AFTER_HOURS`

## APIs

- `GET /api/data`: returns all stored properties with merged enrichment.
- `GET /api/admin/data?pin=...`: returns a single stored property with merged enrichment.
- `GET /api/enrichment?pin=...`: returns cached enrichment for one property.
- `GET /api/enrichment?pin=...&refresh=1`: refreshes enrichment from source systems, stores it in D1, then returns the merged record.

The scrape stream endpoint now triggers async enrichment after a property is saved, so new ad-hoc lookups backfill enrichment without blocking the SSE response.

### Build & Deploy

The project is configured for automatic Git-based deployments via Cloudflare Pages.

To build the project locally:
```bash
npm run build
```
This command compiles the frontend assets into the `dist/` directory.

## Repository Structure

- `scraper/`: Standalone Node.js scripts for fetching and parsing property data.
- `dashboard/`: Frontend source files, including `index.html`, styles, and client-side logic.
- `functions/`: Cloudflare Pages API routes, including data retrieval and live scraping (SSE).
- `dist/`: Generated output directory containing the production build.

## Property Intelligence Lakehouse

The repository now includes a Python batch-enrichment package at `property_intelligence/` for building a county-scale Sedgwick County property intelligence dataset. It is designed to sit alongside the current Cloudflare app and produce normalized tables, Parquet outputs, and a single SQLite analytics database for roughly 220,000 parcels.

Install the Python dependencies with:

```bash
python -m pip install -r requirements-property-intelligence.txt
```

Set the source URLs and Census API key in your environment, then run:

```bash
python -m property_intelligence.pipelines.run_pipeline
```

This is now the single Python enrichment tool. It builds the lakehouse outputs and can also emit D1 import artifacts from the same run:

```bash
python -m property_intelligence.pipelines.run_pipeline --emit-d1-import --d1-output-dir build/enrichment
```

Those D1 artifacts are generated from the published SQLite lakehouse so they stay aligned with the single local database.

The batch pipeline writes source snapshots under `data/property_intelligence/raw/`, curated outputs under `data/property_intelligence/curated/`, a parcel-level enriched dataset under `data/property_intelligence/analytics/property_enriched.parquet`, and a queryable SQLite database at `data/property_intelligence/sedgwick_property_lakehouse.sqlite`.

When `--emit-d1-import` is set, it also writes:

- `build/enrichment/property_enrichment_rows.json`
- `build/enrichment/property_enrichment_import.sql`

You can import the generated SQL with Wrangler:

```bash
npx wrangler d1 execute scs-db --local --file=build/enrichment/property_enrichment_import.sql
```

The existing `schema.sql` now also includes normalized relational tables and a `property_enriched_latest` view so the D1 database can mirror the same architecture when you want to surface enriched records inside the existing admin/dashboard flows.

## Data Sources

- Sedgwick County tax/public property records
- Sedgwick County Land Records ArcGIS parcels layer
- U.S. Census ACS 5-year tract demographics
- FEMA National Flood Hazard Layer
- City of Wichita zoning, neighborhood associations, and crime open data

Additional public enrichment layers are expected from Census ACS, FEMA flood zones, and Wichita open data.

