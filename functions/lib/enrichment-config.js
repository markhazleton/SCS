const DEFAULTS = {
  enrichmentVersion: '2026-03-14',
  staleAfterHours: 24 * 7,
  censusAcsYear: 2023,
  crimeRadiusMeters: 804.672,
  geocoderBenchmark: 'Public_AR_Current',
  geocoderVintage: 'Current_Current',
  sedgwickParcelServiceUrl: 'https://services7.arcgis.com/McLat6HlPl45bNBv/arcgis/rest/services/Sedgwick_County_Land_Records/FeatureServer/4',
  wichitaZoningServiceUrl: 'https://gismaps.wichita.gov/ageweb/rest/services/COWGIS/Plan_Zoning/MapServer/7',
  wichitaCrimeServiceUrl: 'https://gismaps.wichita.gov/ageweb/rest/services/OpenData/Crime/MapServer/0',
  wichitaNeighborhoodServiceUrl: 'https://services5.arcgis.com/lOHEurd1BgncOSk1/arcgis/rest/services/Wichita_Neighborhood_Association/FeatureServer/0',
  femaFloodServiceUrl: 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28'
};

function toPositiveNumber(value, fallback) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : fallback;
}

export function getEnrichmentConfig(env = {}) {
  return {
    enrichmentVersion: env.ENRICHMENT_VERSION || DEFAULTS.enrichmentVersion,
    staleAfterHours: toPositiveNumber(env.ENRICHMENT_STALE_AFTER_HOURS, DEFAULTS.staleAfterHours),
    censusAcsYear: Math.trunc(toPositiveNumber(env.CENSUS_ACS_YEAR, DEFAULTS.censusAcsYear)),
    crimeRadiusMeters: toPositiveNumber(env.WICHITA_CRIME_RADIUS_METERS, DEFAULTS.crimeRadiusMeters),
    geocoderBenchmark: env.CENSUS_GEOCODER_BENCHMARK || DEFAULTS.geocoderBenchmark,
    geocoderVintage: env.CENSUS_GEOCODER_VINTAGE || DEFAULTS.geocoderVintage,
    sedgwickParcelServiceUrl: env.SEDGWICK_PARCEL_SERVICE_URL || DEFAULTS.sedgwickParcelServiceUrl,
    wichitaZoningServiceUrl: env.WICHITA_ZONING_SERVICE_URL || DEFAULTS.wichitaZoningServiceUrl,
    wichitaCrimeServiceUrl: env.WICHITA_CRIME_SERVICE_URL || DEFAULTS.wichitaCrimeServiceUrl,
    wichitaNeighborhoodServiceUrl: env.WICHITA_NEIGHBORHOOD_SERVICE_URL || DEFAULTS.wichitaNeighborhoodServiceUrl,
    femaFloodServiceUrl: env.FEMA_NFHL_SERVICE_URL || DEFAULTS.femaFloodServiceUrl
  };
}