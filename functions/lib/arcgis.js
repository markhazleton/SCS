import { fetchJsonWithRetry } from './http.js';

function toQueryString(params) {
  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    searchParams.set(key, String(value));
  }
  return searchParams.toString();
}

export function escapeArcGisSqlString(value) {
  return String(value || '').replace(/'/g, "''");
}

export async function queryArcGisLayer(serviceUrl, params = {}) {
  const query = {
    f: 'json',
    where: params.where || '1=1',
    outFields: params.outFields || '*',
    returnGeometry: params.returnGeometry ? 'true' : 'false',
    resultRecordCount: params.resultRecordCount || 1,
    orderByFields: params.orderByFields || undefined,
    geometry: params.geometry,
    geometryType: params.geometryType,
    inSR: params.inSR,
    outSR: params.outSR,
    spatialRel: params.spatialRel,
    distance: params.distance,
    units: params.units
  };

  const url = `${serviceUrl.replace(/\/$/, '')}/query?${toQueryString(query)}`;
  const data = await fetchJsonWithRetry(url, {}, { retries: 2, baseDelayMs: 300 });
  if (data.error) {
    throw new Error(data.error.message || 'ArcGIS query failed');
  }
  return data.features || [];
}

export async function queryArcGisPointIntersect(serviceUrl, { lat, lng }, params = {}) {
  return queryArcGisLayer(serviceUrl, {
    ...params,
    geometry: `${lng},${lat}`,
    geometryType: 'esriGeometryPoint',
    inSR: 4326,
    spatialRel: 'esriSpatialRelIntersects'
  });
}