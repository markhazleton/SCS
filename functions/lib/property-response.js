function safeParseJson(value) {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function cloneProperty(property) {
  if (!property) return property;
  return {
    ...property,
    comparableSales: property.comparableSales ? {
      ...property.comparableSales,
      comps: (property.comparableSales.comps || []).map((comp) => ({ ...comp }))
    } : null
  };
}

function readParcel(row) {
  if (!row || !row.parcel_raw_json) return null;
  return {
    situsAddress: row.parcel_situs_address || null,
    ownerName: row.parcel_owner_name || null,
    taxUnit: row.parcel_tax_unit || null,
    neighborhoodCode: row.parcel_neighborhood_code || null,
    acreage: row.parcel_acreage,
    lotSquareFeet: row.parcel_lot_square_feet,
    yearBuilt: row.parcel_year_built,
    bedrooms: row.parcel_bedrooms,
    fullBaths: row.parcel_full_baths,
    halfBaths: row.parcel_half_baths,
    totalSquareFeet: row.parcel_total_sf,
    landValue: row.parcel_land_value,
    improvementValue: row.parcel_improvement_value,
    totalValue: row.parcel_total_value,
    lastSaleYear: row.parcel_last_sale_year,
    sourceUpdatedAt: row.parcel_source_updated_at || null,
    raw: safeParseJson(row.parcel_raw_json)
  };
}

function readDemographics(row) {
  if (!row || !row.demographics_raw_json) return null;
  return {
    censusGeoid: row.demographics_census_geoid || null,
    datasetYear: row.demographics_dataset_year,
    populationTotal: row.demographics_population_total,
    householdsTotal: row.demographics_households_total,
    medianHouseholdIncome: row.demographics_median_household_income,
    ownerOccupiedPct: row.demographics_owner_occupied_pct,
    medianHomeValue: row.demographics_median_home_value,
    medianYearBuilt: row.demographics_median_year_built,
    bachelorDegreePct: row.demographics_bachelor_degree_pct,
    povertyPct: row.demographics_poverty_pct,
    sourceUpdatedAt: row.demographics_source_updated_at || null,
    raw: safeParseJson(row.demographics_raw_json)
  };
}

function readFlood(row) {
  if (!row || !row.flood_raw_json) return null;
  return {
    floodZone: row.flood_zone || null,
    floodZoneSubtype: row.flood_zone_subtype || null,
    effectiveDate: row.flood_effective_date || null,
    panelId: row.flood_panel_id || null,
    mapNumber: row.flood_map_number || null,
    inSpecialFloodHazardArea: Boolean(row.flood_in_special_flood_hazard_area),
    sourceUpdatedAt: row.flood_source_updated_at || null,
    raw: safeParseJson(row.flood_raw_json)
  };
}

function readWichita(row) {
  if (!row || !row.wichita_raw_json) return null;
  return {
    insideWichita: Boolean(row.wichita_inside_wichita),
    zoningCode: row.wichita_zoning_code || null,
    zoningLabel: row.wichita_zoning_label || null,
    neighborhoodName: row.wichita_neighborhood_name || null,
    neighborhoodNumber: row.wichita_neighborhood_number,
    crimeIncidents90d: row.wichita_crime_incidents_90d,
    violentCrime90d: row.wichita_violent_crime_90d,
    propertyCrime90d: row.wichita_property_crime_90d,
    nearestCrimeDistanceM: row.wichita_nearest_crime_distance_m,
    sourceUpdatedAt: row.wichita_source_updated_at || null,
    raw: safeParseJson(row.wichita_raw_json)
  };
}

function readStatus(row) {
  if (!row || !row.enrichment_source_status_json) return null;
  return {
    version: row.enrichment_version || null,
    lastEnrichedAt: row.enrichment_last_enriched_at || null,
    sources: safeParseJson(row.enrichment_source_status_json) || {}
  };
}

export function mergePropertyWithEnrichment(property, row) {
  const cloned = cloneProperty(property);
  return {
    ...cloned,
    enrichment: {
      parcel: readParcel(row),
      demographics: readDemographics(row),
      flood: readFlood(row),
      wichita: readWichita(row),
      status: readStatus(row)
    }
  };
}

const PROPERTY_SELECT = `
  SELECT
    p.data,
    p.pin,
    p.address,
    p.owner,
    pp.situs_address AS parcel_situs_address,
    pp.owner_name AS parcel_owner_name,
    pp.tax_unit AS parcel_tax_unit,
    pp.neighborhood_code AS parcel_neighborhood_code,
    pp.acreage AS parcel_acreage,
    pp.lot_square_feet AS parcel_lot_square_feet,
    pp.year_built AS parcel_year_built,
    pp.bedrooms AS parcel_bedrooms,
    pp.full_baths AS parcel_full_baths,
    pp.half_baths AS parcel_half_baths,
    pp.total_sf AS parcel_total_sf,
    pp.land_value AS parcel_land_value,
    pp.improvement_value AS parcel_improvement_value,
    pp.total_value AS parcel_total_value,
    pp.last_sale_year AS parcel_last_sale_year,
    pp.source_updated_at AS parcel_source_updated_at,
    pp.raw_json AS parcel_raw_json,
    pd.census_geoid AS demographics_census_geoid,
    pd.dataset_year AS demographics_dataset_year,
    pd.population_total AS demographics_population_total,
    pd.households_total AS demographics_households_total,
    pd.median_household_income AS demographics_median_household_income,
    pd.owner_occupied_pct AS demographics_owner_occupied_pct,
    pd.median_home_value AS demographics_median_home_value,
    pd.median_year_built AS demographics_median_year_built,
    pd.bachelor_degree_pct AS demographics_bachelor_degree_pct,
    pd.poverty_pct AS demographics_poverty_pct,
    pd.source_updated_at AS demographics_source_updated_at,
    pd.raw_json AS demographics_raw_json,
    pf.flood_zone AS flood_zone,
    pf.flood_zone_subtype AS flood_zone_subtype,
    pf.effective_date AS flood_effective_date,
    pf.panel_id AS flood_panel_id,
    pf.map_number AS flood_map_number,
    pf.in_special_flood_hazard_area AS flood_in_special_flood_hazard_area,
    pf.source_updated_at AS flood_source_updated_at,
    pf.raw_json AS flood_raw_json,
    pw.inside_wichita AS wichita_inside_wichita,
    pw.zoning_code AS wichita_zoning_code,
    pw.zoning_label AS wichita_zoning_label,
    pw.neighborhood_name AS wichita_neighborhood_name,
    pw.neighborhood_number AS wichita_neighborhood_number,
    pw.crime_incidents_90d AS wichita_crime_incidents_90d,
    pw.violent_crime_90d AS wichita_violent_crime_90d,
    pw.property_crime_90d AS wichita_property_crime_90d,
    pw.nearest_crime_distance_m AS wichita_nearest_crime_distance_m,
    pw.source_updated_at AS wichita_source_updated_at,
    pw.raw_json AS wichita_raw_json,
    ps.enrichment_version AS enrichment_version,
    ps.source_status_json AS enrichment_source_status_json,
    ps.last_enriched_at AS enrichment_last_enriched_at
  FROM properties p
  LEFT JOIN property_parcel_details pp ON pp.pin = p.pin
  LEFT JOIN property_demographics pd ON pd.pin = p.pin
  LEFT JOIN property_flood_context pf ON pf.pin = p.pin
  LEFT JOIN property_wichita_context pw ON pw.pin = p.pin
  LEFT JOIN property_enrichment_status ps ON ps.pin = p.pin
`;

export async function listPropertiesWithEnrichment(env) {
  try {
    const { results } = await env.DB.prepare(PROPERTY_SELECT).all();
    if (!results || results.length === 0) {
      return [];
    }

    return results.map((row) => mergePropertyWithEnrichment(safeParseJson(row.data), row));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/no such table/i.test(message)) {
      throw error;
    }

    const fallback = await env.DB.prepare('SELECT data FROM properties').all();
    return (fallback.results || []).map((row) => mergePropertyWithEnrichment(safeParseJson(row.data), {}));
  }
}

export async function getPropertyWithEnrichmentByPin(env, pin) {
  try {
    const row = await env.DB.prepare(`${PROPERTY_SELECT} WHERE p.pin = ?`).bind(pin).first();
    if (!row) return null;
    return mergePropertyWithEnrichment(safeParseJson(row.data), row);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/no such table/i.test(message)) {
      throw error;
    }

    const row = await env.DB.prepare('SELECT data FROM properties WHERE pin = ?').bind(pin).first();
    if (!row) return null;
    return mergePropertyWithEnrichment(safeParseJson(row.data), {});
  }
}