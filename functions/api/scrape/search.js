import { scrapeSearchResults, acceptDisclaimer } from '../../../scraper/scrape.mjs';
import { stripTrailingLocation, normalizeWhitespace } from './address-utils.js';

function deriveNeighborhoodRangeQueries(address, blocks) {
  const trimmed = normalizeWhitespace(address);
  if (!trimmed) return [];

  // If caller already passed an explicit range, keep it as-is.
  if (trimmed.includes('-')) return [trimmed];

  const match = trimmed.match(/^(\d+)\s+(.+)$/);
  if (!match) return [];

  const houseNumber = parseInt(match[1], 10);
  const streetPart = match[2].trim();
  if (!Number.isFinite(houseNumber) || !streetPart) return [];

  const clampedBlocks = Number.isFinite(blocks) ? Math.max(1, Math.min(20, blocks)) : 3;
  const spreads = [clampedBlocks * 100, clampedBlocks * 150, clampedBlocks * 250];

  const streetVariants = [streetPart];
  const stripped = stripTrailingLocation(streetPart);
  if (stripped && stripped !== streetPart) streetVariants.push(stripped);

  const querySet = new Set();
  for (const spread of spreads) {
    const start = Math.max(0, houseNumber - spread);
    const end = houseNumber + spread;
    for (const variant of streetVariants) {
      querySet.add(`${start}-${end} ${variant}`.trim());
    }
  }

  return Array.from(querySet);
}

function mergeUniqueByPin(existing, incoming) {
  const seenPins = new Set(existing.map(p => p.pin));
  for (const prop of incoming || []) {
    if (!prop?.pin || seenPins.has(prop.pin)) continue;
    existing.push(prop);
    seenPins.add(prop.pin);
  }
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const address = url.searchParams.get('address');
  const mode = (url.searchParams.get('mode') || 'exact').toLowerCase();
  const blocks = parseInt(url.searchParams.get('blocks') || '3', 10);
  
  if (!address) {
    return new Response(JSON.stringify({ error: 'Address is required' }), { 
      status: 400,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  if (!['exact', 'neighborhood'].includes(mode)) {
    return new Response(JSON.stringify({ error: 'Invalid mode. Use exact or neighborhood.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  if (mode === 'exact' && address.includes('-')) {
    return new Response(JSON.stringify({ error: 'Range addresses are not supported.' }), { 
      status: 400,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  const neighborhoodQueries = mode === 'neighborhood' ? deriveNeighborhoodRangeQueries(address, blocks) : [];
  const queryUsed = mode === 'neighborhood' ? (neighborhoodQueries[0] || null) : address;

  if (!queryUsed || (mode === 'neighborhood' && neighborhoodQueries.length === 0)) {
    return new Response(JSON.stringify({
      error: 'Could not parse the anchor address for neighborhood mode. Use a numeric street address like 525 N Main.'
    }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  try {
    await acceptDisclaimer();
    const properties = [];
    const queriesTried = mode === 'neighborhood' ? neighborhoodQueries : [queryUsed];

    for (const query of queriesTried) {
      const found = await scrapeSearchResults(query);
      mergeUniqueByPin(properties, found);

      // Stop early once we clearly have nearby candidates beyond the anchor property.
      if (properties.length >= 3) break;
    }
    
    if (!properties || properties.length === 0) {
      try {
        await env.DB.prepare('INSERT INTO logs (action, query, error) VALUES (?, ?, ?)')
          .bind('Search API - No Results', queriesTried.join(' | '), 'No properties found for this address.')
          .run();
      } catch (logErr) {
        console.error('Failed to write log to D1', logErr);
      }
    }

    return new Response(JSON.stringify({
      properties,
      mode,
      blocks: Number.isFinite(blocks) ? blocks : 3,
      queryUsed,
      queriesTried
    }), {
      headers: { 'Content-Type': 'application/json' }
    });
  } catch (error) {
    try {
      await env.DB.prepare('INSERT INTO logs (action, query, error) VALUES (?, ?, ?)')
        .bind('Search API Failed', queryUsed, error.message || String(error))
        .run();
    } catch (logErr) {
      console.error('Failed to write log to D1', logErr);
    }

    return new Response(JSON.stringify({ error: error.message }), { 
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}
