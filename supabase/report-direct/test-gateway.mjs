import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { createReportDirectHandler } from './edge-handler.mjs';

const source = await readFile(new URL('ReportDirect.gs', import.meta.url), 'utf8');
let calls = [];
let locked = false;
let role = 'member';
const lookup = 'rpt_' + 'a'.repeat(64);
const time = Date.now() + 60_000;
const mock = {
  PropertiesService: { getScriptProperties: () => ({ getProperty: () => '1' }) },
  Utilities: {
    getUuid: () => '12345678-aaaa-4444-9999-abcdef012345',
    DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
    computeDigest: (algorithm, text, encoding) => [...createHash(algorithm).update(text, encoding).digest()],
  },
  LockService: { getScriptLock: () => ({
    waitLock: () => { assert.equal(locked, false); locked = true; },
    releaseLock: () => { assert.equal(locked, true); locked = false; },
  }) },
  reportVerifyAppSession_: token => {
    assert.equal(locked, true);
    if (token !== lookup) throw new Error('AUTH_INVALID');
    return { email: 'Staff@example.invalid', role, sessionExpiresAt: time };
  },
  reportSupabaseRpc_: (method, args) => { calls.push({ method, args }); return time; },
};
const adapter = runInNewContext(source + '\n({reportDirectGrant_,reportDirectRevokeSession_,reportDirectRevokeMember_})', mock);
assert.throws(() => adapter.reportDirectGrant_('bad'), /AUTH_INVALID/);
role = 'pending';
assert.throws(() => adapter.reportDirectGrant_(lookup), /ACCESS_DENIED/);
assert.equal(locked, false);
assert.equal(calls.length, 0);
role = 'member';
const { token, expiresAt } = adapter.reportDirectGrant_(lookup);
assert.match(token, /^[a-f0-9]{64}$/);
assert.equal(expiresAt, time);
assert.equal(calls[0].args.p_token_hash, createHash('sha256').update(token).digest('hex'));
assert.equal(calls[0].args.p_actor_email, 'staff@example.invalid');
assert.equal(Object.values(calls[0].args).includes(lookup), false);
adapter.reportDirectRevokeSession_(lookup);
assert.equal(calls[1].args.p_session_hash, calls[0].args.p_session_hash);
adapter.reportDirectRevokeMember_('Staff@example.invalid');
assert.equal(calls[2].args.p_actor_email, 'staff@example.invalid');

let dbCalls = 0;
let nextStatus = 200;
const origin = 'https://ari-ntic.github.io';
const handler = createReportDirectHandler({
  enabled: true, projectUrl: 'https://example.invalid', serverKey: 'server-key',
  request: async (url, opt) => {
    dbCalls++;
    assert.equal(url.pathname, '/rest/v1/rpc/ntic_report_direct_journal');
    assert.equal(opt.headers.apikey, 'server-key');
    assert.equal(JSON.parse(opt.body).p_token, token);
    return Response.json(nextStatus === 200 ? { entries: [] } : { details: 'private' }, { status: nextStatus });
  }
});
const post = (payload, requestOrigin = origin, auth = token) => new Request(origin + '/report/', {
  method: 'POST',
  headers: { origin: requestOrigin, 'authorization': auth ? 'Bearer ' + auth : '' },
  body: JSON.stringify(payload),
});
assert.equal((await handler(post({ method: 'getJurnalPage', args: [] }, origin, ''))).status, 401);
assert.equal((await handler(post({ method: 'getJurnalPage', args: [] }, 'https://bad.example'))).status, 403);
assert.equal((await handler(post({ method: 'purgeJournalTrash', args: [] }))).status, 400);
assert.equal((await handler(post({ method: 'submitJurnalEntry', args: ['x'.repeat(150_000)] }))).status, 413);
assert.equal(dbCalls, 0);
let res = await handler(post({ method: 'getJurnalPage', args: [{}] }));
assert.deepEqual(await res.json(), { entries: [] });
assert.equal(res.headers.get('cache-control'), 'no-store');
nextStatus = 401;
res = await handler(post({ method: 'getJurnalPage', args: [{}] }));
assert.deepEqual(await res.json(), { code: 'AUTH_EXPIRED' });
nextStatus = 500;
res = await handler(post({ method: 'submitJurnalEntry', args: [] }));
assert.deepEqual(await res.json(), { code: 'REPORT_RESULT_UNCONFIRMED' });
assert.equal(dbCalls, 3);
console.log('Passed: GAS grant permissions, private credentials, session and member revocation, request allowlist, and controlled failure.');
