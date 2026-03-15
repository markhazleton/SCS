CREATE TABLE IF NOT EXISTS properties (
    pin TEXT PRIMARY KEY,
    address TEXT,
    owner TEXT,
    data TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_properties_address ON properties(address);
CREATE INDEX IF NOT EXISTS idx_properties_owner ON properties(owner);

CREATE TABLE IF NOT EXISTS geocode_cache (
    query_normalized TEXT PRIMARY KEY,
    lat REAL NOT NULL,
    lng REAL NOT NULL,
    source TEXT,
    confidence INTEGER DEFAULT 0,
    candidate_address TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_geocode_cache_updated_at ON geocode_cache(updated_at);

CREATE TABLE IF NOT EXISTS logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    action TEXT,
    query TEXT,
    error TEXT
);

CREATE TABLE IF NOT EXISTS property_core (
    parcel_id TEXT PRIMARY KEY,
    legacy_pin TEXT,
    address TEXT NOT NULL,
    latitude REAL,
    longitude REAL,
    census_tract TEXT,
    neighborhood_name TEXT,
    market_group TEXT,
    geometry_wkt TEXT,
    source_updated_at DATETIME,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_property_core_address ON property_core(address);
CREATE INDEX IF NOT EXISTS idx_property_core_census_tract ON property_core(census_tract);
CREATE INDEX IF NOT EXISTS idx_property_core_market_group ON property_core(market_group);

CREATE TABLE IF NOT EXISTS property_characteristics (
    parcel_id TEXT PRIMARY KEY,
    year_built INTEGER,
    square_footage REAL,
    bedrooms REAL,
    bathrooms REAL,
    lot_size REAL,
    zoning TEXT,
    land_use TEXT,
    building_type TEXT,
    property_class TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (parcel_id) REFERENCES property_core(parcel_id)
);

CREATE TABLE IF NOT EXISTS property_value_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parcel_id TEXT NOT NULL,
    tax_year INTEGER NOT NULL,
    land_value REAL,
    improvement_value REAL,
    appraised_value REAL,
    source TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (parcel_id) REFERENCES property_core(parcel_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_property_value_snapshots_unique ON property_value_snapshots(parcel_id, tax_year);

CREATE TABLE IF NOT EXISTS property_sales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parcel_id TEXT NOT NULL,
    sale_date DATE,
    sale_price REAL,
    deed_type TEXT,
    buyer TEXT,
    seller TEXT,
    price_per_sqft REAL,
    appreciation_rate REAL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (parcel_id) REFERENCES property_core(parcel_id)
);

CREATE INDEX IF NOT EXISTS idx_property_sales_parcel_date ON property_sales(parcel_id, sale_date DESC);

CREATE TABLE IF NOT EXISTS census_demographics (
    census_tract TEXT PRIMARY KEY,
    population REAL,
    median_income REAL,
    median_home_value REAL,
    education_rate REAL,
    homeownership_rate REAL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS neighborhood_context (
    parcel_id TEXT PRIMARY KEY,
    flood_zone TEXT,
    flood_risk TEXT,
    school_district TEXT,
    crime_rate REAL,
    neighborhood_boundary TEXT,
    zoning_district TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (parcel_id) REFERENCES property_core(parcel_id)
);

CREATE TABLE IF NOT EXISTS property_market_metrics (
    parcel_id TEXT PRIMARY KEY,
    market_group TEXT,
    neighborhood_median_sale_price REAL,
    price_per_sqft_average REAL,
    days_on_market_average REAL,
    housing_inventory REAL,
    investment_score REAL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (parcel_id) REFERENCES property_core(parcel_id)
);

CREATE TABLE IF NOT EXISTS enrichment_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    completed_at DATETIME,
    status TEXT NOT NULL,
    records_processed INTEGER DEFAULT 0,
    stage TEXT,
    message TEXT
);

CREATE VIEW IF NOT EXISTS property_enriched_latest AS
SELECT
    core.parcel_id,
    core.legacy_pin,
    core.address,
    core.latitude,
    core.longitude,
    core.census_tract,
    core.neighborhood_name,
    characteristics.year_built,
    characteristics.square_footage,
    characteristics.bedrooms,
    characteristics.bathrooms,
    characteristics.lot_size,
    characteristics.zoning,
    characteristics.land_use,
    characteristics.building_type,
    value_current.land_value,
    value_current.improvement_value,
    value_current.appraised_value,
    sales_last.sale_date AS last_sale_date,
    sales_last.sale_price AS last_sale_price,
    sales_last.price_per_sqft,
    sales_last.appreciation_rate,
    demographics.population,
    demographics.median_income,
    demographics.median_home_value,
    demographics.education_rate,
    demographics.homeownership_rate,
    context.school_district,
    context.flood_zone,
    context.crime_rate,
    context.neighborhood_boundary,
    context.zoning_district,
    metrics.neighborhood_median_sale_price,
    metrics.price_per_sqft_average,
    metrics.days_on_market_average,
    metrics.housing_inventory,
    metrics.investment_score
FROM property_core AS core
LEFT JOIN property_characteristics AS characteristics USING (parcel_id)
LEFT JOIN (
    SELECT value_outer.*
    FROM property_value_snapshots AS value_outer
    INNER JOIN (
        SELECT parcel_id, MAX(tax_year) AS tax_year
        FROM property_value_snapshots
        GROUP BY parcel_id
    ) AS latest_value
        ON latest_value.parcel_id = value_outer.parcel_id
       AND latest_value.tax_year = value_outer.tax_year
) AS value_current USING (parcel_id)
LEFT JOIN (
    SELECT sales_outer.*
    FROM property_sales AS sales_outer
    INNER JOIN (
        SELECT parcel_id, MAX(sale_date) AS sale_date
        FROM property_sales
        GROUP BY parcel_id
    ) AS latest_sale
        ON latest_sale.parcel_id = sales_outer.parcel_id
       AND latest_sale.sale_date = sales_outer.sale_date
) AS sales_last USING (parcel_id)
LEFT JOIN census_demographics AS demographics ON demographics.census_tract = core.census_tract
LEFT JOIN neighborhood_context AS context USING (parcel_id)
LEFT JOIN property_market_metrics AS metrics USING (parcel_id);

CREATE TABLE IF NOT EXISTS source_refresh_state (
    source_key TEXT PRIMARY KEY,
    last_refreshed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    source_version TEXT,
    etag TEXT,
    last_modified TEXT,
    metadata TEXT
);

CREATE TABLE IF NOT EXISTS property_parcel_details (
    pin TEXT PRIMARY KEY,
    situs_address TEXT,
    owner_name TEXT,
    tax_unit TEXT,
    neighborhood_code TEXT,
    acreage REAL,
    lot_square_feet REAL,
    year_built INTEGER,
    bedrooms INTEGER,
    full_baths REAL,
    half_baths REAL,
    total_sf REAL,
    land_value REAL,
    improvement_value REAL,
    total_value REAL,
    last_sale_year INTEGER,
    source_updated_at TEXT,
    raw_json TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (pin) REFERENCES properties(pin) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_property_parcel_details_owner_name ON property_parcel_details(owner_name);
CREATE INDEX IF NOT EXISTS idx_property_parcel_details_neighborhood_code ON property_parcel_details(neighborhood_code);

CREATE TABLE IF NOT EXISTS property_demographics (
    pin TEXT PRIMARY KEY,
    census_geoid TEXT,
    dataset_year INTEGER,
    population_total INTEGER,
    households_total INTEGER,
    median_household_income REAL,
    owner_occupied_pct REAL,
    median_home_value REAL,
    median_year_built REAL,
    bachelor_degree_pct REAL,
    poverty_pct REAL,
    source_updated_at TEXT,
    raw_json TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (pin) REFERENCES properties(pin) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_property_demographics_census_geoid ON property_demographics(census_geoid);

CREATE TABLE IF NOT EXISTS property_flood_context (
    pin TEXT PRIMARY KEY,
    flood_zone TEXT,
    flood_zone_subtype TEXT,
    effective_date TEXT,
    panel_id TEXT,
    map_number TEXT,
    in_special_flood_hazard_area INTEGER DEFAULT 0,
    source_updated_at TEXT,
    raw_json TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (pin) REFERENCES properties(pin) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_property_flood_context_flood_zone ON property_flood_context(flood_zone);

CREATE TABLE IF NOT EXISTS property_wichita_context (
    pin TEXT PRIMARY KEY,
    inside_wichita INTEGER DEFAULT 0,
    zoning_code TEXT,
    zoning_label TEXT,
    neighborhood_name TEXT,
    neighborhood_number INTEGER,
    crime_incidents_90d INTEGER DEFAULT 0,
    violent_crime_90d INTEGER DEFAULT 0,
    property_crime_90d INTEGER DEFAULT 0,
    nearest_crime_distance_m REAL,
    source_updated_at TEXT,
    raw_json TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (pin) REFERENCES properties(pin) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_property_wichita_context_neighborhood_name ON property_wichita_context(neighborhood_name);
CREATE INDEX IF NOT EXISTS idx_property_wichita_context_zoning_code ON property_wichita_context(zoning_code);

CREATE TABLE IF NOT EXISTS property_enrichment_status (
    pin TEXT PRIMARY KEY,
    enrichment_version TEXT,
    source_status_json TEXT,
    last_enriched_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (pin) REFERENCES properties(pin) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_property_enrichment_status_last_enriched_at ON property_enrichment_status(last_enriched_at);
