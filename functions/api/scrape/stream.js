import { acceptDisclaimer, scrapePropertyValues, scrapeComparableSales, scrapeTaxBill } from '../../../scraper/scrape.mjs';
import { enrichPropertyRecord } from '../../lib/enrichment-service.js';
import {
  deriveAddressSearchQueries,
  getAddressKey,
  isLikelySedgwickCoord,
  normalizeWhitespace,
  scoreGeocodeCandidate
} from './address-utils.js';

const GEOCODE_CONFIDENCE_THRESHOLD = 70;

function toNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function pickBestGeocodeCandidate(candidates) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  const sorted = [...candidates].sort((a, b) => (b.confidence || 0) - (a.confidence || 0));
  return sorted[0] || null;
}

async function readCachedGeocode(env, normalizedQuery) {
  if (!normalizedQuery) return null;
  try {
    const row = await env.DB
      .prepare('SELECT lat, lng, source, confidence, candidate_address FROM geocode_cache WHERE query_normalized = ?')
      .bind(normalizedQuery)
      .first();
    if (!row) return null;

    const lat = toNumber(row.lat);
    const lng = toNumber(row.lng);
    const confidence = toNumber(row.confidence) || 0;

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

    return {
      lat,
      lng,
      source: row.source || 'cache',
      confidence,
      candidateAddress: row.candidate_address || null
    };
  } catch (_error) {
    // Table might not exist yet in older deployments.
    return null;
  }
}

async function writeCachedGeocode(env, normalizedQuery, candidate) {
  if (!normalizedQuery || !candidate) return;
  try {
    await env.DB
      .prepare('INSERT INTO geocode_cache (query_normalized, lat, lng, source, confidence, candidate_address, updated_at) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP) ON CONFLICT(query_normalized) DO UPDATE SET lat = excluded.lat, lng = excluded.lng, source = excluded.source, confidence = excluded.confidence, candidate_address = excluded.candidate_address, updated_at = CURRENT_TIMESTAMP')
      .bind(
        normalizedQuery,
        candidate.lat,
        candidate.lng,
        candidate.source || 'unknown',
        candidate.confidence || 0,
        candidate.candidateAddress || null
      )
      .run();
  } catch (_error) {
    // Non-fatal if cache table is missing.
  }
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const pin = url.searchParams.get('pin');
  const address = url.searchParams.get('address');
  const owner = url.searchParams.get('owner');

  if (!pin) {
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error: 'PIN is required' })}

`));
        controller.close();
      }
    });
    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      }
    });
  }

  let { readable, writable } = new TransformStream();
  let writer = writable.getWriter();
  const encoder = new TextEncoder();

  // Process the request asynchronously while returning the stream
  context.waitUntil((async () => {
    try {
      await writer.write(encoder.encode(`data: ${JSON.stringify({ status: 'Accepting disclaimer...' })}

`));
      await acceptDisclaimer();
      
      await writer.write(encoder.encode(`data: ${JSON.stringify({ status: `Fetching details for ${address}...` })}

`));
      const values = await scrapePropertyValues(pin);

      await writer.write(encoder.encode(`data: ${JSON.stringify({ status: `Fetching comparable sales for ${address}...` })}

`));
      const comparableSales = await scrapeComparableSales(pin);

      await writer.write(encoder.encode(`data: ${JSON.stringify({ status: `Fetching tax records for ${address}...` })}\n\n`));
      const taxBill = await scrapeTaxBill(pin);

      await writer.write(encoder.encode(`data: ${JSON.stringify({ status: `Geocoding address...` })}\n\n`));
      
      // Check if we already have coordinates in DB so we don't overwrite manual/fallback ones
      let existingCoords = null;
      let geocode = null;
      try {
        const existing = await env.DB.prepare('SELECT data FROM properties WHERE pin = ?').bind(pin).first();
        if (existing && existing.data) {
          const parsed = JSON.parse(existing.data);
          if (
            parsed.coordinates &&
            isLikelySedgwickCoord(parsed.coordinates.lat, parsed.coordinates.lng) &&
            ((typeof parsed.geocode?.confidence === 'number' && parsed.geocode.confidence >= GEOCODE_CONFIDENCE_THRESHOLD) ||
              typeof parsed.geocode?.confidence !== 'number')
          ) {
            existingCoords = parsed.coordinates;
            geocode = {
              status: 'reused-existing',
              source: parsed.geocode?.source || 'existing',
              confidence: typeof parsed.geocode?.confidence === 'number' ? parsed.geocode.confidence : GEOCODE_CONFIDENCE_THRESHOLD,
              normalizedQuery: getAddressKey(address),
              candidateAddress: parsed.geocode?.candidateAddress || normalizeWhitespace(address),
              evaluatedAt: new Date().toISOString()
            };
          }
        }
      } catch (e) {
        console.warn('Failed to check existing coords', e);
      }

      let coordinates = existingCoords;
      const normalizedQuery = getAddressKey(address);

      // Cache lookup first for deterministic geocoding when possible.
      if (!coordinates) {
        const cached = await readCachedGeocode(env, normalizedQuery);
        if (
          cached &&
          cached.confidence >= GEOCODE_CONFIDENCE_THRESHOLD &&
          isLikelySedgwickCoord(cached.lat, cached.lng)
        ) {
          coordinates = { lat: cached.lat, lng: cached.lng };
          geocode = {
            status: 'resolved',
            source: `cache:${cached.source}`,
            confidence: cached.confidence,
            normalizedQuery,
            candidateAddress: cached.candidateAddress || normalizeWhitespace(address),
            evaluatedAt: new Date().toISOString()
          };
        }
      }

      if (!coordinates) {
        try {
          const geoUrl = `https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?address=${encodeURIComponent(address + ', KS')}&benchmark=2020&format=json`;
          const geoRes = await fetch(geoUrl);
          if (geoRes.ok) {
            const geoData = await geoRes.json();
            if (geoData.result && geoData.result.addressMatches && geoData.result.addressMatches.length > 0) {
              const censusCandidates = geoData.result.addressMatches
                .map((match) => {
                  const lat = toNumber(match?.coordinates?.y);
                  const lng = toNumber(match?.coordinates?.x);
                  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
                  const candidateAddress = normalizeWhitespace(match?.matchedAddress || '');
                  const confidence = scoreGeocodeCandidate(
                    address,
                    candidateAddress || address,
                    lat,
                    lng,
                    'census',
                    {
                      county: match?.addressComponents?.county || '',
                      state: match?.addressComponents?.state || ''
                    }
                  );
                  return {
                    source: 'census',
                    lat,
                    lng,
                    candidateAddress,
                    confidence
                  };
                })
                .filter(Boolean);

              const bestCensus = pickBestGeocodeCandidate(censusCandidates);
              if (
                bestCensus &&
                bestCensus.confidence >= GEOCODE_CONFIDENCE_THRESHOLD &&
                isLikelySedgwickCoord(bestCensus.lat, bestCensus.lng)
              ) {
                coordinates = { lat: bestCensus.lat, lng: bestCensus.lng };
                geocode = {
                  status: 'resolved',
                  source: bestCensus.source,
                  confidence: bestCensus.confidence,
                  normalizedQuery,
                  candidateAddress: bestCensus.candidateAddress,
                  evaluatedAt: new Date().toISOString()
                };
                await writeCachedGeocode(env, normalizedQuery, bestCensus);
              }
            }
          }
        } catch (e) {
          console.warn('US Census Geocoding failed for', address, e);
        }
      }

      // Fallback to OpenStreetMap if Census fails
      if (!coordinates) {
        try {
          const osmCandidates = [];
          const searchQueries = deriveAddressSearchQueries(address);
          for (const query of searchQueries) {
            const osmUrl = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=8&q=${encodeURIComponent(`${query}, Sedgwick County, KS`)}`;
            const osmRes = await fetch(osmUrl, {
              headers: { 'User-Agent': 'SedgwickCountyTaxScraper/1.0' }
            });
            if (!osmRes.ok) continue;

            const rawData = await osmRes.json();
            for (const row of rawData || []) {
              const lat = toNumber(row?.lat);
              const lng = toNumber(row?.lon);
              if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

              const candidateAddress = normalizeWhitespace(row?.display_name || '');
              const confidence = scoreGeocodeCandidate(
                address,
                candidateAddress || query,
                lat,
                lng,
                'osm',
                {
                  county: row?.address?.county || '',
                  state: row?.address?.state || ''
                }
              );

              osmCandidates.push({
                source: 'osm',
                lat,
                lng,
                candidateAddress,
                confidence
              });
            }
          }

          const bestOsm = pickBestGeocodeCandidate(osmCandidates);
          if (
            bestOsm &&
            bestOsm.confidence >= GEOCODE_CONFIDENCE_THRESHOLD &&
            isLikelySedgwickCoord(bestOsm.lat, bestOsm.lng)
          ) {
            coordinates = { lat: bestOsm.lat, lng: bestOsm.lng };
            geocode = {
              status: 'resolved',
              source: bestOsm.source,
              confidence: bestOsm.confidence,
              normalizedQuery,
              candidateAddress: bestOsm.candidateAddress,
              evaluatedAt: new Date().toISOString()
            };
            await writeCachedGeocode(env, normalizedQuery, bestOsm);
          }
        } catch (e) {
          console.warn('OSM Geocoding fallback failed for', address, e);
        }
      }

      if (!coordinates) {
        geocode = {
          status: 'unresolved',
          source: 'none',
          confidence: 0,
          normalizedQuery,
          candidateAddress: null,
          evaluatedAt: new Date().toISOString()
        };
      }

      const property = {
        pin,
        address,
        owner,
        appraisals: values.appraisals,
        assessments: values.assessments,
        taxBill,
        comparableSales,
        coordinates,
        geocode
      };
      
      // Save to D1
      try {
        await env.DB.prepare('INSERT OR REPLACE INTO properties (pin, address, owner, data, updated_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)')
          .bind(property.pin, property.address, property.owner, JSON.stringify(property))
          .run();
        context.waitUntil(enrichPropertyRecord(env, property, { force: true }).catch((error) => {
          console.warn(`Async enrichment failed for ${property.pin}:`, error);
        }));
      } catch (saveError) {
        console.error('Error saving to D1:', saveError);
      }

      await writer.write(encoder.encode(`data: ${JSON.stringify({ complete: true, property })}

`));
    } catch (error) {
      try {
        await env.DB.prepare('INSERT INTO logs (action, query, error) VALUES (?, ?, ?)')
          .bind('Stream API Failed', `PIN: ${pin}, Address: ${address}`, error.message || String(error))
          .run();
      } catch (logErr) {
        console.error('Failed to write log to D1', logErr);
      }

      await writer.write(encoder.encode(`data: ${JSON.stringify({ error: error.message })}\n\n`));
    } finally {
      await writer.close();
    }
  })());

  return new Response(readable, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    }
  });
}
