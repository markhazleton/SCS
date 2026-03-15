import { listPropertiesWithEnrichment } from '../lib/property-response.js';

export async function onRequest(context) {
  const { env } = context;

  try {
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
