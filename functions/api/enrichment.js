import { enrichPropertyByPin } from '../lib/enrichment-service.js';
import { getPropertyWithEnrichmentByPin } from '../lib/property-response.js';

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  if (request.method !== 'GET') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  const pin = url.searchParams.get('pin');
  const refresh = url.searchParams.get('refresh') === '1';
  if (!pin) {
    return new Response(JSON.stringify({ error: 'PIN is required' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  try {
    const property = refresh
      ? await enrichPropertyByPin(env, pin, { force: true })
      : await getPropertyWithEnrichmentByPin(env, pin);

    if (!property) {
      return new Response(JSON.stringify({ error: 'Property not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    return new Response(JSON.stringify({ property }), {
      headers: { 'Content-Type': 'application/json' }
    });
  } catch (error) {
    return new Response(JSON.stringify({ error: error.message || String(error) }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}