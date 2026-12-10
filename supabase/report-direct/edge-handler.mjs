const productionOrigin = 'https://ari-ntic.github.io';
const permittedMethods = new Set(['getJurnalPage', 'submitJurnalEntry']);
const maximumBodyBytes = 128 * 1024;

export function createReportDirectHandler({ enabled, projectUrl, serverKey, request = fetch }) {
  return async function handle(req) {
    const origin = req.headers.get('origin');
    const headers = {
      'Access-Control-Allow-Origin': productionOrigin,
      'Access-Control-Allow-Headers': 'authorization,content-type',
      'Access-Control-Allow-Methods': 'POST,OPTIONS',
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json',
      'Vary': 'Origin',
    };
    const respond = (status, data) => new Response(JSON.stringify(data), { status, headers });
    if (origin !== productionOrigin) return respond(403, { code: 'ORIGIN_DENIED' });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (req.method !== 'POST') return respond(405, { code: 'METHOD_NOT_ALLOWED' });
    if (!enabled || !projectUrl || !serverKey) return respond(503, { code: 'REPORT_DIRECT_DISABLED' });
    const token = (req.headers.get('authorization') || '').match(/^Bearer ([0-9a-f]{64})$/)?.[1];
    if (!token) return respond(401, { code: 'AUTH_REQUIRED' });

    const reader = req.body?.getReader();
    if (!reader) return respond(400, { code: 'INVALID_REPORT_REQUEST' });
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let body = '';
    let bytes = 0;
    let payload;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > maximumBodyBytes) {
          await reader.cancel();
          return respond(413, { code: 'REPORT_REQUEST_TOO_LARGE' });
        }
        body += decoder.decode(value, { stream: true });
      }
      payload = JSON.parse(body + decoder.decode());
    } catch {
      return respond(400, { code: 'INVALID_REPORT_REQUEST' });
    }
    if (!permittedMethods.has(payload?.method) || !Array.isArray(payload.args)) {
      return respond(400, { code: 'INVALID_REPORT_REQUEST' });
    }

    try {
      const db = await request(new URL('/rest/v1/rpc/ntic_report_direct_journal', projectUrl), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': serverKey,
          'Authorization': 'Bearer ' + serverKey,
        },
        body: JSON.stringify({ p_token: token, p_method: payload.method, p_args: payload.args }),
        signal: AbortSignal.timeout(15_000),
      });
      if (db.ok) return respond(200, await db.json());
      if (db.status === 401) return respond(401, { code: 'AUTH_EXPIRED' });
      if (db.status === 400) return respond(400, { code: 'INVALID_REPORT_REQUEST' });
      return respond(503, { code: 'REPORT_RESULT_UNCONFIRMED' });
    } catch {
      return respond(503, { code: 'REPORT_RESULT_UNCONFIRMED' });
    }
  };
}
