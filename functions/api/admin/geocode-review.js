export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  if (request.method !== 'GET') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  const limitParam = parseInt(url.searchParams.get('limit') || '200', 10);
  const limit = Number.isFinite(limitParam) ? Math.max(1, Math.min(1000, limitParam)) : 200;

  try {
    const { results } = await env.DB
      .prepare('SELECT pin, address, owner, data, updated_at FROM properties ORDER BY updated_at DESC LIMIT ?')
      .bind(limit)
      .all();

    const queue = [];
    for (const row of results || []) {
      let parsed = null;
      try {
        parsed = JSON.parse(row.data || '{}');
      } catch {
        parsed = {};
      }

      const confidence = typeof parsed.geocode?.confidence === 'number' ? parsed.geocode.confidence : null;
      const status = parsed.geocode?.status || 'unknown';
      const lat = parsed.coordinates?.lat;
      const lng = parsed.coordinates?.lng;
      const hasCoords = Number.isFinite(Number(lat)) && Number.isFinite(Number(lng));

      const needsReview =
        status === 'unresolved' ||
        !hasCoords ||
        (confidence !== null && confidence < 70);

      if (!needsReview) continue;

      queue.push({
        pin: row.pin,
        address: row.address,
        owner: row.owner,
        geocodeStatus: status,
        geocodeConfidence: confidence,
        coordinates: hasCoords ? { lat: Number(lat), lng: Number(lng) } : null,
        updatedAt: row.updated_at
      });
    }

    return new Response(JSON.stringify({
      items: queue,
      total: queue.length,
      limit
    }), {
      headers: { 'Content-Type': 'application/json' }
    });
  } catch (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}
