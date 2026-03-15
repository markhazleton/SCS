import { escapeArcGisSqlString, queryArcGisLayer, queryArcGisPointIntersect } from './arcgis.js';
import { getEnrichmentConfig } from './enrichment-config.js';
import { fetchJsonWithRetry } from './http.js';
import { getPropertyWithEnrichmentByPin } from './property-response.js';

function toNumber(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function toInteger(value) {
  const numeric = Number.parseInt(value, 10);
  return Number.isFinite(numeric) ? numeric : null;
}

function pickValue(source, keys) {
  for (const key of keys) {
    if (source[key] !== undefined && source[key] !== null && source[key] !== '') {
      return source[key];
    }
  }
  return null;
}

function asIsoNow() {
  return new Date().toISOString();
}

function isStale(lastEnrichedAt, staleAfterHours) {
  if (!lastEnrichedAt) return true;
  const timestamp = Date.parse(lastEnrichedAt);
  if (!Number.isFinite(timestamp)) return true;
  return Date.now() - timestamp > staleAfterHours * 60 * 60 * 1000;
}

function haversineDistanceMeters(lat1, lng1, lat2, lng2) {
  const toRadians = (value) => value * Math.PI / 180;
  const earthRadius = 6371000;
  const deltaLat = toRadians(lat2 - lat1);
  const deltaLng = toRadians(lng2 - lng1);
  const a = Math.sin(deltaLat / 2) ** 2 + Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(deltaLng / 2) ** 2;
  return 2 * earthRadius * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function classifyCrime(attributes) {
  const text = [attributes.CATEGORY, attributes.CLASS_TYPE, attributes.OFFENSE_CO, attributes.OFFENSE_DE]
    .filter(Boolean)
    .join(' ')
    .toUpperCase();

  if (/(ASSAULT|BATTERY|ROBBERY|HOMICIDE|RAPE|VIOLENT)/.test(text)) {
    return 'violent';
  }

  if (/(BURGLARY|LARCENY|THEFT|PROPERTY|MOTOR VEHICLE|ARSON|VANDAL)/.test(text)) {
    return 'property';
  }

  return 'other';
}

async function fetchSedgwickParcel(pin, config) {
  const features = await queryArcGisLayer(config.sedgwickParcelServiceUrl, {
    where: `PIN = '${escapeArcGisSqlString(pin)}'`,
    outFields: '*',
    resultRecordCount: 1
  });

  const feature = features[0];
  if (!feature) {
    return null;
  }

  const attributes = feature.attributes || {};
  return {
    situsAddress: pickValue(attributes, ['Prop_Addr', 'PROP_ADDR', 'SITE_ADDR', 'ADDRESS']),
    ownerName: pickValue(attributes, ['Owner', 'OWNER', 'OwnerName']),
    taxUnit: pickValue(attributes, ['TaxUnit', 'TAXUNIT']),
    neighborhoodCode: pickValue(attributes, ['Nbrhd', 'NBRHD', 'Neighborhood']),
    acreage: toNumber(pickValue(attributes, ['ParcAcresC', 'ACRES'])),
    lotSquareFeet: toNumber(pickValue(attributes, ['ParcSqFTC', 'LOT_SQ_FT', 'Shape__Area'])),
    yearBuilt: toInteger(pickValue(attributes, ['YRBuilt', 'YRBUILT', 'YearBuilt'])),
    bedrooms: toInteger(pickValue(attributes, ['BedRooms', 'BEDROOMS'])),
    fullBaths: toNumber(pickValue(attributes, ['FullBath', 'FULLBATH'])),
    halfBaths: toNumber(pickValue(attributes, ['HalfBath', 'HALFBATH'])),
    totalSquareFeet: toNumber(pickValue(attributes, ['TotalSF', 'TOTALSF', 'SFLA'])),
    landValue: toNumber(pickValue(attributes, ['LandVal', 'LandAsmtAM', 'LAND_VALUE'])),
    improvementValue: toNumber(pickValue(attributes, ['ImprVal', 'ImprAsmtAM', 'IMPR_VALUE'])),
    totalValue: toNumber(pickValue(attributes, ['TotVal', 'TOTALVALUE'])),
    lastSaleYear: toInteger(pickValue(attributes, ['SaleYR', 'SALE_YEAR'])),
    sourceUpdatedAt: asIsoNow(),
    raw: {
      serviceUrl: config.sedgwickParcelServiceUrl,
      attributes
    }
  };
}

async function fetchCensusTract(lat, lng, config) {
  const url = `https://geocoding.geo.census.gov/geocoder/geographies/coordinates?x=${encodeURIComponent(lng)}&y=${encodeURIComponent(lat)}&benchmark=${encodeURIComponent(config.geocoderBenchmark)}&vintage=${encodeURIComponent(config.geocoderVintage)}&layers=Census%20Tracts&format=json`;
  const data = await fetchJsonWithRetry(url, {}, { retries: 2, baseDelayMs: 250 });
  const tract = data?.result?.geographies?.['Census Tracts']?.[0];
  if (!tract) {
    return null;
  }
  return tract;
}

async function fetchCensusDemographics(lat, lng, config) {
  const tract = await fetchCensusTract(lat, lng, config);
  if (!tract) {
    return null;
  }

  const state = tract.STATE;
  const county = tract.COUNTY;
  const tractCode = tract.TRACT;
  const variables = [
    'B01003_001E',
    'B11001_001E',
    'B19013_001E',
    'B25003_001E',
    'B25003_002E',
    'B25077_001E',
    'B25035_001E',
    'B15003_001E',
    'B15003_022E',
    'B15003_023E',
    'B15003_024E',
    'B15003_025E',
    'B17001_001E',
    'B17001_002E'
  ];
  const acsUrl = `https://api.census.gov/data/${config.censusAcsYear}/acs/acs5?get=${variables.join(',')}&for=tract:${tractCode}&in=state:${state}%20county:${county}`;
  const rows = await fetchJsonWithRetry(acsUrl, {}, { retries: 2, baseDelayMs: 250 });
  if (!Array.isArray(rows) || rows.length < 2) {
    return null;
  }

  const headers = rows[0];
  const values = rows[1];
  const lookup = Object.fromEntries(headers.map((header, index) => [header, values[index]]));
  const ownerOccupiedTotal = toNumber(lookup.B25003_002E);
  const occupiedTotal = toNumber(lookup.B25003_001E);
  const educationTotal = toNumber(lookup.B15003_001E);
  const bachelorPlus = ['B15003_022E', 'B15003_023E', 'B15003_024E', 'B15003_025E']
    .map((key) => toNumber(lookup[key]) || 0)
    .reduce((sum, value) => sum + value, 0);
  const povertyUniverse = toNumber(lookup.B17001_001E);
  const povertyCount = toNumber(lookup.B17001_002E);

  return {
    censusGeoid: `${state}${county}${tractCode}`,
    datasetYear: config.censusAcsYear,
    populationTotal: toInteger(lookup.B01003_001E),
    householdsTotal: toInteger(lookup.B11001_001E),
    medianHouseholdIncome: toNumber(lookup.B19013_001E),
    ownerOccupiedPct: occupiedTotal ? Number(((ownerOccupiedTotal || 0) / occupiedTotal * 100).toFixed(2)) : null,
    medianHomeValue: toNumber(lookup.B25077_001E),
    medianYearBuilt: toNumber(lookup.B25035_001E),
    bachelorDegreePct: educationTotal ? Number((bachelorPlus / educationTotal * 100).toFixed(2)) : null,
    povertyPct: povertyUniverse ? Number(((povertyCount || 0) / povertyUniverse * 100).toFixed(2)) : null,
    sourceUpdatedAt: asIsoNow(),
    raw: {
      tract,
      acsYear: config.censusAcsYear,
      variables: lookup
    }
  };
}

function summarizeFloodFeature(feature) {
  const attributes = feature?.attributes || {};
  return {
    floodZone: pickValue(attributes, ['FLD_ZONE']),
    floodZoneSubtype: pickValue(attributes, ['ZONE_SUBTY']),
    effectiveDate: null,
    panelId: pickValue(attributes, ['DFIRM_ID']),
    mapNumber: pickValue(attributes, ['FLD_AR_ID']),
    inSpecialFloodHazardArea: pickValue(attributes, ['SFHA_TF']) === 'T',
    sourceUpdatedAt: asIsoNow(),
    raw: {
      serviceUrl: 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28',
      attributes
    }
  };
}

function chooseBestFloodFeature(features) {
  const sorted = [...features].sort((left, right) => {
    const leftScore = left?.attributes?.SFHA_TF === 'T' ? 10 : 0;
    const rightScore = right?.attributes?.SFHA_TF === 'T' ? 10 : 0;
    return rightScore - leftScore;
  });
  return sorted[0] || null;
}

async function fetchFloodContext(lat, lng, config) {
  const features = await queryArcGisPointIntersect(config.femaFloodServiceUrl, { lat, lng }, {
    outFields: 'DFIRM_ID,FLD_AR_ID,FLD_ZONE,ZONE_SUBTY,SFHA_TF,STATIC_BFE,DEPTH,VELOCITY,AR_REVERT,SOURCE_CIT',
    resultRecordCount: 5
  });

  if (!features.length) {
    return {
      floodZone: 'X',
      floodZoneSubtype: 'AREA OF MINIMAL FLOOD HAZARD',
      effectiveDate: null,
      panelId: null,
      mapNumber: null,
      inSpecialFloodHazardArea: false,
      sourceUpdatedAt: asIsoNow(),
      raw: {
        serviceUrl: config.femaFloodServiceUrl,
        matched: false
      }
    };
  }

  return summarizeFloodFeature(chooseBestFloodFeature(features));
}

async function fetchWichitaContext(lat, lng, config) {
  const [zoningFeatures, neighborhoodFeatures, crimeFeatures] = await Promise.all([
    queryArcGisPointIntersect(config.wichitaZoningServiceUrl, { lat, lng }, {
      outFields: '*',
      resultRecordCount: 1
    }),
    queryArcGisPointIntersect(config.wichitaNeighborhoodServiceUrl, { lat, lng }, {
      outFields: 'NAME,NUM,COLOR,WINMEM',
      resultRecordCount: 1
    }),
    queryArcGisPointIntersect(config.wichitaCrimeServiceUrl, { lat, lng }, {
      outFields: 'PBADDRESS,STARTDATETIME,BEAT,OFFENSE_CO,OFFENSE_DE,CLASS_TYPE,CATEGORY,LATITUDE,LONGITUDE',
      resultRecordCount: 200,
      distance: config.crimeRadiusMeters,
      units: 'esriSRUnit_Meter'
    })
  ]);

  const zoningAttributes = zoningFeatures[0]?.attributes || null;
  const neighborhoodAttributes = neighborhoodFeatures[0]?.attributes || null;
  let violentCrime90d = 0;
  let propertyCrime90d = 0;
  let nearestCrimeDistanceM = null;

  for (const feature of crimeFeatures) {
    const attributes = feature.attributes || {};
    const category = classifyCrime(attributes);
    if (category === 'violent') violentCrime90d += 1;
    if (category === 'property') propertyCrime90d += 1;

    const crimeLat = toNumber(attributes.LATITUDE);
    const crimeLng = toNumber(attributes.LONGITUDE);
    if (crimeLat !== null && crimeLng !== null) {
      const distance = haversineDistanceMeters(lat, lng, crimeLat, crimeLng);
      if (nearestCrimeDistanceM === null || distance < nearestCrimeDistanceM) {
        nearestCrimeDistanceM = Number(distance.toFixed(2));
      }
    }
  }

  return {
    insideWichita: Boolean(zoningAttributes || neighborhoodAttributes),
    zoningCode: pickValue(zoningAttributes || {}, ['ZONING', 'ZONE', 'BASEZONE']),
    zoningLabel: pickValue(zoningAttributes || {}, ['LABEL', 'LONG_LABEL', 'DESCRIPTION']) || pickValue(zoningAttributes || {}, ['ZONING']),
    neighborhoodName: pickValue(neighborhoodAttributes || {}, ['NAME']),
    neighborhoodNumber: toInteger(pickValue(neighborhoodAttributes || {}, ['NUM'])),
    crimeIncidents90d: crimeFeatures.length,
    violentCrime90d,
    propertyCrime90d,
    nearestCrimeDistanceM,
    sourceUpdatedAt: asIsoNow(),
    raw: {
      zoning: zoningAttributes,
      neighborhood: neighborhoodAttributes,
      crimes: crimeFeatures.map((feature) => feature.attributes || {})
    }
  };
}

function resultFromSuccess(sourceKey, data) {
  return {
    sourceKey,
    ok: true,
    refreshedAt: asIsoNow(),
    data
  };
}

function resultFromError(sourceKey, error) {
  return {
    sourceKey,
    ok: false,
    refreshedAt: asIsoNow(),
    error: error instanceof Error ? error.message : String(error)
  };
}

async function writeParcel(env, pin, parcel) {
  await env.DB.prepare(`
    INSERT INTO property_parcel_details (
      pin, situs_address, owner_name, tax_unit, neighborhood_code, acreage, lot_square_feet,
      year_built, bedrooms, full_baths, half_baths, total_sf, land_value, improvement_value,
      total_value, last_sale_year, source_updated_at, raw_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(pin) DO UPDATE SET
      situs_address = excluded.situs_address,
      owner_name = excluded.owner_name,
      tax_unit = excluded.tax_unit,
      neighborhood_code = excluded.neighborhood_code,
      acreage = excluded.acreage,
      lot_square_feet = excluded.lot_square_feet,
      year_built = excluded.year_built,
      bedrooms = excluded.bedrooms,
      full_baths = excluded.full_baths,
      half_baths = excluded.half_baths,
      total_sf = excluded.total_sf,
      land_value = excluded.land_value,
      improvement_value = excluded.improvement_value,
      total_value = excluded.total_value,
      last_sale_year = excluded.last_sale_year,
      source_updated_at = excluded.source_updated_at,
      raw_json = excluded.raw_json,
      updated_at = CURRENT_TIMESTAMP
  `).bind(
    pin,
    parcel.situsAddress,
    parcel.ownerName,
    parcel.taxUnit,
    parcel.neighborhoodCode,
    parcel.acreage,
    parcel.lotSquareFeet,
    parcel.yearBuilt,
    parcel.bedrooms,
    parcel.fullBaths,
    parcel.halfBaths,
    parcel.totalSquareFeet,
    parcel.landValue,
    parcel.improvementValue,
    parcel.totalValue,
    parcel.lastSaleYear,
    parcel.sourceUpdatedAt,
    JSON.stringify(parcel.raw)
  ).run();
}

async function writeDemographics(env, pin, demographics) {
  await env.DB.prepare(`
    INSERT INTO property_demographics (
      pin, census_geoid, dataset_year, population_total, households_total, median_household_income,
      owner_occupied_pct, median_home_value, median_year_built, bachelor_degree_pct, poverty_pct,
      source_updated_at, raw_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(pin) DO UPDATE SET
      census_geoid = excluded.census_geoid,
      dataset_year = excluded.dataset_year,
      population_total = excluded.population_total,
      households_total = excluded.households_total,
      median_household_income = excluded.median_household_income,
      owner_occupied_pct = excluded.owner_occupied_pct,
      median_home_value = excluded.median_home_value,
      median_year_built = excluded.median_year_built,
      bachelor_degree_pct = excluded.bachelor_degree_pct,
      poverty_pct = excluded.poverty_pct,
      source_updated_at = excluded.source_updated_at,
      raw_json = excluded.raw_json,
      updated_at = CURRENT_TIMESTAMP
  `).bind(
    pin,
    demographics.censusGeoid,
    demographics.datasetYear,
    demographics.populationTotal,
    demographics.householdsTotal,
    demographics.medianHouseholdIncome,
    demographics.ownerOccupiedPct,
    demographics.medianHomeValue,
    demographics.medianYearBuilt,
    demographics.bachelorDegreePct,
    demographics.povertyPct,
    demographics.sourceUpdatedAt,
    JSON.stringify(demographics.raw)
  ).run();
}

async function writeFlood(env, pin, flood) {
  await env.DB.prepare(`
    INSERT INTO property_flood_context (
      pin, flood_zone, flood_zone_subtype, effective_date, panel_id, map_number,
      in_special_flood_hazard_area, source_updated_at, raw_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(pin) DO UPDATE SET
      flood_zone = excluded.flood_zone,
      flood_zone_subtype = excluded.flood_zone_subtype,
      effective_date = excluded.effective_date,
      panel_id = excluded.panel_id,
      map_number = excluded.map_number,
      in_special_flood_hazard_area = excluded.in_special_flood_hazard_area,
      source_updated_at = excluded.source_updated_at,
      raw_json = excluded.raw_json,
      updated_at = CURRENT_TIMESTAMP
  `).bind(
    pin,
    flood.floodZone,
    flood.floodZoneSubtype,
    flood.effectiveDate,
    flood.panelId,
    flood.mapNumber,
    flood.inSpecialFloodHazardArea ? 1 : 0,
    flood.sourceUpdatedAt,
    JSON.stringify(flood.raw)
  ).run();
}

async function writeWichita(env, pin, wichita) {
  await env.DB.prepare(`
    INSERT INTO property_wichita_context (
      pin, inside_wichita, zoning_code, zoning_label, neighborhood_name, neighborhood_number,
      crime_incidents_90d, violent_crime_90d, property_crime_90d, nearest_crime_distance_m,
      source_updated_at, raw_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(pin) DO UPDATE SET
      inside_wichita = excluded.inside_wichita,
      zoning_code = excluded.zoning_code,
      zoning_label = excluded.zoning_label,
      neighborhood_name = excluded.neighborhood_name,
      neighborhood_number = excluded.neighborhood_number,
      crime_incidents_90d = excluded.crime_incidents_90d,
      violent_crime_90d = excluded.violent_crime_90d,
      property_crime_90d = excluded.property_crime_90d,
      nearest_crime_distance_m = excluded.nearest_crime_distance_m,
      source_updated_at = excluded.source_updated_at,
      raw_json = excluded.raw_json,
      updated_at = CURRENT_TIMESTAMP
  `).bind(
    pin,
    wichita.insideWichita ? 1 : 0,
    wichita.zoningCode,
    wichita.zoningLabel,
    wichita.neighborhoodName,
    wichita.neighborhoodNumber,
    wichita.crimeIncidents90d,
    wichita.violentCrime90d,
    wichita.propertyCrime90d,
    wichita.nearestCrimeDistanceM,
    wichita.sourceUpdatedAt,
    JSON.stringify(wichita.raw)
  ).run();
}

async function writeStatus(env, pin, config, sourceStatuses) {
  await env.DB.prepare(`
    INSERT INTO property_enrichment_status (
      pin, enrichment_version, source_status_json, last_enriched_at, updated_at
    ) VALUES (?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    ON CONFLICT(pin) DO UPDATE SET
      enrichment_version = excluded.enrichment_version,
      source_status_json = excluded.source_status_json,
      last_enriched_at = CURRENT_TIMESTAMP,
      updated_at = CURRENT_TIMESTAMP
  `).bind(pin, config.enrichmentVersion, JSON.stringify(sourceStatuses)).run();
}

async function upsertSourceRefreshState(env, sourceKey, status) {
  await env.DB.prepare(`
    INSERT INTO source_refresh_state (source_key, last_refreshed_at, source_version, metadata)
    VALUES (?, CURRENT_TIMESTAMP, ?, ?)
    ON CONFLICT(source_key) DO UPDATE SET
      last_refreshed_at = CURRENT_TIMESTAMP,
      source_version = excluded.source_version,
      metadata = excluded.metadata
  `).bind(sourceKey, status.refreshedAt, JSON.stringify(status)).run();
}

async function getExistingStatus(env, pin) {
  return env.DB.prepare('SELECT last_enriched_at FROM property_enrichment_status WHERE pin = ?').bind(pin).first();
}

function normalizeCoordinates(property) {
  const lat = toNumber(property?.coordinates?.lat);
  const lng = toNumber(property?.coordinates?.lng);
  if (lat === null || lng === null) return null;
  return { lat, lng };
}

export async function enrichPropertyRecord(env, property, options = {}) {
  if (!property?.pin) {
    throw new Error('Property PIN is required for enrichment');
  }

  const config = getEnrichmentConfig(env);
  const existingStatus = await getExistingStatus(env, property.pin);
  if (!options.force && existingStatus && !isStale(existingStatus.last_enriched_at, config.staleAfterHours)) {
    return getPropertyWithEnrichmentByPin(env, property.pin);
  }

  const coords = normalizeCoordinates(property);
  const tasks = [
    fetchSedgwickParcel(property.pin, config)
      .then((data) => resultFromSuccess('sedgwick-parcel', data))
      .catch((error) => resultFromError('sedgwick-parcel', error))
  ];

  if (coords) {
    tasks.push(
      fetchCensusDemographics(coords.lat, coords.lng, config)
        .then((data) => resultFromSuccess('census-acs', data))
        .catch((error) => resultFromError('census-acs', error)),
      fetchFloodContext(coords.lat, coords.lng, config)
        .then((data) => resultFromSuccess('fema-flood', data))
        .catch((error) => resultFromError('fema-flood', error)),
      fetchWichitaContext(coords.lat, coords.lng, config)
        .then((data) => resultFromSuccess('wichita-open-data', data))
        .catch((error) => resultFromError('wichita-open-data', error))
    );
  }

  const results = await Promise.all(tasks);
  const statuses = Object.fromEntries(results.map((result) => [result.sourceKey, result.ok ? {
    ok: true,
    refreshedAt: result.refreshedAt
  } : {
    ok: false,
    refreshedAt: result.refreshedAt,
    error: result.error
  }]));

  for (const result of results) {
    await upsertSourceRefreshState(env, result.sourceKey, statuses[result.sourceKey]);
    if (!result.ok || !result.data) continue;

    if (result.sourceKey === 'sedgwick-parcel') {
      await writeParcel(env, property.pin, result.data);
    }
    if (result.sourceKey === 'census-acs') {
      await writeDemographics(env, property.pin, result.data);
    }
    if (result.sourceKey === 'fema-flood') {
      await writeFlood(env, property.pin, result.data);
    }
    if (result.sourceKey === 'wichita-open-data') {
      await writeWichita(env, property.pin, result.data);
    }
  }

  await writeStatus(env, property.pin, config, statuses);
  return getPropertyWithEnrichmentByPin(env, property.pin);
}

export async function enrichPropertyByPin(env, pin, options = {}) {
  const row = await env.DB.prepare('SELECT data FROM properties WHERE pin = ?').bind(pin).first();
  if (!row?.data) {
    return null;
  }
  const property = JSON.parse(row.data);
  return enrichPropertyRecord(env, property, options);
}