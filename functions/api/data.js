import { getPropertyWithEnrichmentByPin, listPropertiesWithEnrichment } from '../lib/property-response.js';

export async function onRequest(context) {
  const { env, request } = context;
  const url = new URL(request.url);

  try {
    const pin = url.searchParams.get('pin');
    if (pin) {
      const property = await getPropertyWithEnrichmentByPin(env, pin);
      if (!property) {
        return new Response(JSON.stringify({ error: 'Property not found', property: null }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      return new Response(JSON.stringify({ property }), {
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const properties = await listPropertiesWithEnrichment(env);

    if (!properties || properties.length === 0) {
      return new Response(JSON.stringify({ properties: [], totalProperties: 0 }), { 
        headers: { 'Content-Type': 'application/json' } 
      });
    }

    const data = {
      properties,
      totalProperties: properties.length
    };

    return new Response(JSON.stringify(data), { 
      headers: { 'Content-Type': 'application/json' } 
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message, properties: [], totalProperties: 0 }), { 
      status: 500,
      headers: { 'Content-Type': 'application/json' } 
    });
  }
}
