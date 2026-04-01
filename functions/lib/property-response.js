import { getAddressKey, getHouseNumber, getStreetKey, normalizeWhitespace, stripTrailingLocation } from '../api/scrape/address-utils.js';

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

function titleCaseStreet(value) {
  return String(value || '')
    .split(' ')
    .filter(Boolean)
    .map((token) => {
      if (/^[NSEW]$/i.test(token)) return token.toUpperCase();
      if (/^\d/.test(token)) return token.toUpperCase();
      return token.charAt(0).toUpperCase() + token.slice(1).toLowerCase();
    })
    .join(' ');
}

function getStreetLabel(address) {
  const stripped = stripTrailingLocation(address || '');
  const withoutHouseNumber = normalizeWhitespace(stripped).replace(/^\d+[A-Z]?\s+/, '').trim();
  return titleCaseStreet(withoutHouseNumber);
}

function getSortedAppraisals(property) {
  return [...(property?.appraisals || [])]
    .map((row) => ({
      ...row,
      year: Number(row?.year),
      total: Number(row?.total),
    }))
    .filter((row) => Number.isFinite(row.year) && Number.isFinite(row.total) && row.total > 0)
    .sort((left, right) => right.year - left.year);
}

function getPeriodAppreciation(property, periodYears) {
  const appraisals = getSortedAppraisals(property);
  if (appraisals.length === 0) return null;

  const latest = appraisals[0];
  const baselineYear = latest.year - periodYears;
  const baseline = appraisals.find((row) => row.year === baselineYear);
  if (!baseline || baseline.total <= 0) {
    return {
      latestYear: latest.year,
      latestAppraisalTotal: latest.total,
      baselineYear,
      baselineAppraisalTotal: null,
      percentIncrease: null,
    };
  }

  return {
    latestYear: latest.year,
    latestAppraisalTotal: latest.total,
    baselineYear,
    baselineAppraisalTotal: baseline.total,
    percentIncrease: ((latest.total - baseline.total) / baseline.total) * 100,
  };
}

function getAllAvailableAppreciation(property) {
  const appraisals = getSortedAppraisals(property);
  if (appraisals.length === 0) return null;

  const latest = appraisals[0];
  const baseline = appraisals[appraisals.length - 1];
  if (!baseline || baseline.total <= 0 || baseline.year === latest.year) {
    return {
      latestYear: latest.year,
      latestAppraisalTotal: latest.total,
      baselineYear: baseline?.year ?? null,
      baselineAppraisalTotal: baseline?.total ?? null,
      percentIncrease: null,
    };
  }

  return {
    latestYear: latest.year,
    latestAppraisalTotal: latest.total,
    baselineYear: baseline.year,
    baselineAppraisalTotal: baseline.total,
    percentIncrease: ((latest.total - baseline.total) / baseline.total) * 100,
  };
}

function calculateAverage(values) {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function calculateMedian(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const midpoint = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[midpoint - 1] + sorted[midpoint]) / 2;
  }
  return sorted[midpoint];
}

function sortStreetHomes(left, right) {
  if (left.isSubject !== right.isSubject) return left.isSubject ? -1 : 1;
  const leftHouse = Number.isFinite(left.houseNumber) ? left.houseNumber : Number.MAX_SAFE_INTEGER;
  const rightHouse = Number.isFinite(right.houseNumber) ? right.houseNumber : Number.MAX_SAFE_INTEGER;
  if (leftHouse !== rightHouse) return leftHouse - rightHouse;
  return String(left.address || '').localeCompare(String(right.address || ''));
}

function sortStreetHomesByPercentDesc(left, right) {
  const leftPercent = Number(left.percentIncrease);
  const rightPercent = Number(right.percentIncrease);
  const leftHasPercent = Number.isFinite(leftPercent);
  const rightHasPercent = Number.isFinite(rightPercent);

  if (leftHasPercent && rightHasPercent && leftPercent !== rightPercent) {
    return rightPercent - leftPercent;
  }
  if (leftHasPercent !== rightHasPercent) {
    return leftHasPercent ? -1 : 1;
  }

  return sortStreetHomes(left, right);
}

function summarizeStreetSource(key, label, latestColumnLabel, baselineColumnLabel, periodLabel, homes) {
  const validPercentages = homes
    .map((home) => home.percentIncrease)
    .filter((value) => Number.isFinite(value));

  return {
    key,
    label,
    latestColumnLabel,
    baselineColumnLabel,
    periodLabel,
    propertyCount: homes.length,
    homesWithHistory: validPercentages.length,
    homesWithFiveYearHistory: validPercentages.length,
    averagePercentIncrease: calculateAverage(validPercentages),
    medianPercentIncrease: calculateMedian(validPercentages),
    homes,
  };
}

function getParcelFacts(candidate) {
  const parcel = candidate?.enrichment?.parcel || {};
  const totalSquareFeet = Number(parcel.totalSquareFeet);
  const bedrooms = Number(parcel.bedrooms);
  const fullBaths = Number(parcel.fullBaths);
  const halfBaths = Number(parcel.halfBaths);

  return {
    totalSquareFeet: Number.isFinite(totalSquareFeet) ? totalSquareFeet : null,
    bedrooms: Number.isFinite(bedrooms) ? bedrooms : null,
    fullBaths: Number.isFinite(fullBaths) ? fullBaths : null,
    halfBaths: Number.isFinite(halfBaths) ? halfBaths : null,
  };
}

function buildStreetAppraisalSource(property, rows, streetKey, periodYears = 5) {
  const homes = rows
    .map((row) => {
      const parsed = safeParseJson(row.data) || {};
      return {
        ...parsed,
        pin: parsed.pin || row.pin,
        address: parsed.address || row.address,
      };
    })
    .filter((candidate) => getStreetKey(candidate.address) === streetKey)
    .map((candidate) => {
      const appreciation = getPeriodAppreciation(candidate, periodYears);
      return {
        pin: candidate.pin || null,
        address: candidate.address || null,
        addressKey: getAddressKey(candidate.address),
        houseNumber: getHouseNumber(candidate.address),
        isSubject: candidate.pin === property.pin,
        ...getParcelFacts(candidate),
        latestPeriodLabel: appreciation?.latestYear ? String(appreciation.latestYear) : null,
        latestValue: appreciation?.latestAppraisalTotal ?? null,
        baselinePeriodLabel: appreciation?.baselineYear ? String(appreciation.baselineYear) : null,
        baselineValue: appreciation?.baselineAppraisalTotal ?? null,
        percentIncrease: appreciation?.percentIncrease ?? null,
      };
    })
    .sort(sortStreetHomesByPercentDesc);

  return summarizeStreetSource(
    `appraisal-${periodYears}`,
    'Appraisal',
    'Latest Appraisal',
    `${periodYears} Years Earlier`,
    'Assessment Year',
    homes
  );
}

function buildStreetAllAvailableAppraisalSource(property, rows, streetKey) {
  const homes = rows
    .map((row) => {
      const parsed = safeParseJson(row.data) || {};
      return {
        ...parsed,
        pin: parsed.pin || row.pin,
        address: parsed.address || row.address,
      };
    })
    .filter((candidate) => getStreetKey(candidate.address) === streetKey)
    .map((candidate) => {
      const appreciation = getAllAvailableAppreciation(candidate);
      return {
        pin: candidate.pin || null,
        address: candidate.address || null,
        addressKey: getAddressKey(candidate.address),
        houseNumber: getHouseNumber(candidate.address),
        isSubject: candidate.pin === property.pin,
        ...getParcelFacts(candidate),
        latestPeriodLabel: appreciation?.latestYear ? String(appreciation.latestYear) : null,
        latestValue: appreciation?.latestAppraisalTotal ?? null,
        baselinePeriodLabel: appreciation?.baselineYear ? String(appreciation.baselineYear) : null,
        baselineValue: appreciation?.baselineAppraisalTotal ?? null,
        percentIncrease: appreciation?.percentIncrease ?? null,
      };
    })
    .sort(sortStreetHomesByPercentDesc);

  return summarizeStreetSource(
    'appraisal-all',
    'Appraisal',
    'Latest Appraisal',
    'Earliest Appraisal',
    'Assessment Year',
    homes
  );
}

function parseSaleDate(value) {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

function formatSaleDateLabel(value) {
  if (!value) return null;
  return String(value).slice(0, 10);
}

function getFiveYearSaleChange(sales) {
  const normalized = sales
    .map((sale) => ({
      ...sale,
      salePrice: Number(sale.salePrice),
      saleDate: formatSaleDateLabel(sale.saleDate),
      saleDateObject: parseSaleDate(sale.saleDate),
    }))
    .filter((sale) => sale.saleDateObject && Number.isFinite(sale.salePrice) && sale.salePrice > 0)
    .sort((left, right) => right.saleDateObject.getTime() - left.saleDateObject.getTime());

  if (normalized.length === 0) return null;

  const latest = normalized[0];
  const cutoff = new Date(latest.saleDateObject);
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 5);
  const baseline = normalized.find((sale) => sale.saleDateObject.getTime() <= cutoff.getTime());

  if (!baseline || baseline.salePrice <= 0) {
    return {
      latestPeriodLabel: latest.saleDate,
      latestValue: latest.salePrice,
      baselinePeriodLabel: null,
      baselineValue: null,
      percentIncrease: null,
    };
  }

  return {
    latestPeriodLabel: latest.saleDate,
    latestValue: latest.salePrice,
    baselinePeriodLabel: baseline.saleDate,
    baselineValue: baseline.salePrice,
    percentIncrease: ((latest.salePrice - baseline.salePrice) / baseline.salePrice) * 100,
  };
}

async function buildStreetSaleSource(env, property, appraisalSource, streetKey) {
  try {
    const result = await env.DB.prepare(`
      SELECT
        core.parcel_id,
        core.legacy_pin,
        core.address,
        sales.sale_date,
        sales.sale_price
      FROM property_core AS core
      LEFT JOIN property_sales AS sales ON sales.parcel_id = core.parcel_id
      WHERE core.address IS NOT NULL AND TRIM(core.address) != ''
      ORDER BY core.parcel_id, sales.sale_date DESC
    `).all();

    const grouped = new Map();
    for (const row of result?.results || []) {
      if (getStreetKey(row.address) !== streetKey) continue;
      const groupKey = row.legacy_pin || row.parcel_id || row.address;
      if (!grouped.has(groupKey)) {
        grouped.set(groupKey, {
          pin: row.legacy_pin || null,
          address: row.address || null,
          addressKey: getAddressKey(row.address),
          sales: [],
        });
      }

      if (row.sale_date && row.sale_price !== null && row.sale_price !== undefined) {
        grouped.get(groupKey).sales.push({
          saleDate: row.sale_date,
          salePrice: row.sale_price,
        });
      }
    }

    if (grouped.size === 0) return null;

    const saleByPin = new Map();
    const saleByAddressKey = new Map();
    for (const saleGroup of grouped.values()) {
      const summary = getFiveYearSaleChange(saleGroup.sales);
      const normalized = {
        pin: saleGroup.pin,
        address: saleGroup.address,
        addressKey: saleGroup.addressKey,
        latestPeriodLabel: summary?.latestPeriodLabel ?? null,
        latestValue: summary?.latestValue ?? null,
        baselinePeriodLabel: summary?.baselinePeriodLabel ?? null,
        baselineValue: summary?.baselineValue ?? null,
        percentIncrease: summary?.percentIncrease ?? null,
      };

      if (saleGroup.pin) saleByPin.set(saleGroup.pin, normalized);
      if (saleGroup.addressKey) saleByAddressKey.set(saleGroup.addressKey, normalized);
    }

    const homes = appraisalSource.homes
      .map((home) => {
        const saleSummary = saleByPin.get(home.pin) || saleByAddressKey.get(home.addressKey) || null;
        return {
          pin: home.pin,
          address: home.address,
          addressKey: home.addressKey,
          houseNumber: home.houseNumber,
          isSubject: home.isSubject,
          latestPeriodLabel: saleSummary?.latestPeriodLabel ?? null,
          latestValue: saleSummary?.latestValue ?? null,
          baselinePeriodLabel: saleSummary?.baselinePeriodLabel ?? null,
          baselineValue: saleSummary?.baselineValue ?? null,
          percentIncrease: saleSummary?.percentIncrease ?? null,
        };
      })
      .sort(sortStreetHomes);

    return summarizeStreetSource(
      'sale',
      'Sale Price',
      'Latest Sale',
      '5+ Years Earlier',
      'Sale Date',
      homes
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/no such table/i.test(message)) {
      return null;
    }
    throw error;
  }
}

async function buildStreetAppreciation(env, property) {
  const subjectAddress = property?.address || property?.enrichment?.parcel?.situsAddress || '';
  const streetKey = getStreetKey(subjectAddress);
  if (!streetKey) return null;

  const result = await env.DB.prepare('SELECT pin, address, data FROM properties WHERE address IS NOT NULL AND TRIM(address) != ""').all();
  const rows = result?.results || [];
  const appraisal5YearSource = buildStreetAppraisalSource(property, rows, streetKey, 5);
  const appraisalAllAvailableSource = buildStreetAllAvailableAppraisalSource(property, rows, streetKey);
  const saleSource = await buildStreetSaleSource(env, property, appraisal5YearSource, streetKey);
  const availableSources = [appraisal5YearSource, saleSource]
    .filter((source) => source && source.homesWithHistory > 0)
    .map((source) => source.key === 'appraisal-5' ? 'appraisal' : source.key);

  return {
    streetKey,
    streetLabel: getStreetLabel(subjectAddress) || titleCaseStreet(streetKey),
    subjectPin: property.pin,
    defaultSource: availableSources.includes('appraisal') ? 'appraisal' : availableSources[0] || 'appraisal',
    availableSources,
    appraisalPeriods: {
      '5': appraisal5YearSource,
      all: appraisalAllAvailableSource,
    },
    sources: {
      appraisal: appraisal5YearSource,
      sale: saleSource,
    },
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
    const property = mergePropertyWithEnrichment(safeParseJson(row.data), row);
    return {
      ...property,
      streetAppreciation: await buildStreetAppreciation(env, property),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/no such table/i.test(message)) {
      throw error;
    }

    const row = await env.DB.prepare('SELECT data FROM properties WHERE pin = ?').bind(pin).first();
    if (!row) return null;
    const property = mergePropertyWithEnrichment(safeParseJson(row.data), {});
    return {
      ...property,
      streetAppreciation: await buildStreetAppreciation(env, property),
    };
  }
}