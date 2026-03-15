import { acceptDisclaimer, fetchComparableSalesReportPdf } from '../../../scraper/scrape.mjs';

export async function onRequest(context) {
  const { request } = context;
  const url = new URL(request.url);
  const pin = url.searchParams.get('pin');

  if (request.method !== 'GET') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  if (!pin) {
    return new Response(JSON.stringify({ error: 'PIN is required' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  try {
    await acceptDisclaimer();
    const report = await fetchComparableSalesReportPdf(pin);
    if (!report) {
      return new Response(JSON.stringify({ error: 'Comparable sales PDF not found for this property.' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    return new Response(report.buffer, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${pin}-comparable-sales.pdf"`,
        'Cache-Control': 'no-store'
      }
    });
  } catch (error) {
    return new Response(JSON.stringify({ error: error.message || String(error) }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}