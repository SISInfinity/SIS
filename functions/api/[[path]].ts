/**
 * Cloudflare Pages Function: forwards every /api/* request to the SIS Infinity API (on Render),
 * so the app and the API share one address. No CORS set-up is needed, and the API's address can
 * change without rebuilding the app.
 *
 * Set API_ORIGIN in the Pages project (Settings > Variables), e.g. https://sis-infinity-api.onrender.com
 */
interface Env { API_ORIGIN?: string }

// Hop-by-hop headers are not forwarded.
const DROP = ['host', 'connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'cf-connecting-ip', 'cf-ipcountry', 'cf-ray', 'cf-visitor', 'x-forwarded-proto', 'x-real-ip'];

export const onRequest = async ({ request, env }: { request: Request; env: Env }): Promise<Response> => {
  const origin = (env.API_ORIGIN ?? '').replace(/\/+$/, '');
  if (!/^https?:\/\//.test(origin)) {
    return Response.json({ error: 'The API address is not set. Add API_ORIGIN to the Pages project settings.' }, { status: 503 });
  }
  const url = new URL(request.url);
  const target = origin + url.pathname + url.search;

  const headers = new Headers(request.headers);
  for (const h of DROP) headers.delete(h);
  const ip = request.headers.get('cf-connecting-ip');
  if (ip) headers.set('x-forwarded-for', ip);
  headers.set('x-forwarded-host', url.host);

  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  try {
    const res = await fetch(target, { method: request.method, headers, body: hasBody ? request.body : undefined, redirect: 'manual' });
    const out = new Response(res.body, res);
    out.headers.set('cache-control', 'no-store');
    return out;
  } catch {
    // Render's free plan sleeps when idle; the first request can take up to a minute to wake it.
    return Response.json({ error: 'The API could not be reached. If it was asleep, try again in a minute.' }, { status: 502 });
  }
};
