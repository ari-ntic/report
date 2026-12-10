import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from './package/dist/index.js';

const db = new PGlite();
try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema ntic_report_private;
    revoke all on schema ntic_report_private from public, anon, authenticated;
    create table ntic_report_private.journal_store(
      singleton boolean primary key, revision uuid not null,
      sheets jsonb not null, updated_at timestamptz not null default now()
    );
  `);
  const report = (id, day, note, recorded) => [
    '🟡 注意', day, 'Example Company', 'Example Company', '書類', note, '', '未対応',
    'https://drive.google.com/file/d/example-id/view', '', '', '', '', id,
    { dateMillis: Date.parse(recorded) }, ''
  ];
  await db.query(
    'insert into ntic_report_private.journal_store(singleton,revision,sheets) values (true,gen_random_uuid(),$1)',
    [JSON.stringify({
      Jurnal: [
        Array(16).fill(''),
        report('visible-id', '2026-11-25', 'Check the paperwork', '2026-12-01T01:00:00Z'),
        report('older-id', '2026-11-23', 'Other', '2026-12-03T01:00:00Z'),
        report('trashed-id', '2026-11-25', 'Trashed', '2026-12-03T01:00:00Z')
      ],
      TindakLanjut: [Array(8).fill(''),
        ['follow-id', 'visible-id', { dateMillis: Date.parse('2026-12-02T02:00:00Z') },
          '2026-12-02', 'Confirmed', 'writer@example.invalid', '完了', true]],
      Jurnal_Trash: [Array(8).fill(''),
        ['trash-1', 'report', 'trashed-id', '', 'TRASH'],
        ['trash-2', 'photo', 'visible-id', 'example-id', 'TRASH']]
    })]
  );
  for (const file of ['001-direct-journal-foundation.sql', '002-direct-save-text.sql', '003-direct-read-page.sql', '004-staged-journal-api.sql']) {
    await db.exec(await readFile(new URL(file, import.meta.url), 'utf8'));
  }
  const [{ rows }] = (await db.exec(await readFile(new URL('test-direct-journal.sql', import.meta.url), 'utf8'))).slice(-1);
  assert.equal(rows[0].migration_checks_passed, true);

  const token = 'a'.repeat(64);
  const hash = value => createHash('sha256').update(value).digest('hex');
  const validUntil = Date.now() + 60_000;
  await db.query('select public.ntic_report_direct_issue_grant($1,$2,$3,$4,$5)',
    [hash(token), hash('session'), 'writer@example.invalid', 'member', validUntil]);
  await db.query("insert into ntic_report_private.direct_report_authors values ('visible-id','writer@example.invalid')");
  await db.query("insert into ntic_report_private.direct_profiles values ('writer@example.invalid','Writer','W')");
  await assert.rejects(db.query('select ntic_report_private.read_report_page($1,$2)', ['b'.repeat(64), '{}']),
    { code: 'PT401' });

  const page = async filters => (await db.query(
    "select public.ntic_report_direct_journal($1,'getJurnalPage',$2) as payload", [token, JSON.stringify([filters])]
  )).rows[0].payload;
  const list = await page({ category: '書類', company: ' example company ', urgency: '🟡 注意' });
  assert.deepEqual(list.entries.map(entry => entry.id), ['visible-id', 'older-id']);
  assert.deepEqual(list.entries[0].fotoUrls, []);
  assert.equal(list.entries[0].recordedAt, '2026-12-01 10:00:00');
  assert.equal(list.entries[0].authorName, 'Writer');
  assert.equal(list.entries[0].followHistory[0].authorName, 'Writer');
  assert.equal(list.entries[0].followHistory[0].actor, undefined);
  assert.equal((await page({ search: 'paperwork', page: 10 })).currentPage, 1);
  assert.equal((await page({ search: 'paperwork' })).totalEntries, 1);

  const args = ['🟡 注意', '社名', '社名', '書類', '文章\n"確認"', '2026-11-30'];
  await db.query('select ntic_report_private.save_text_report($1,$2,$3,$4,$5,$6,$7,$8)',
    [token, ...args, 'cross-client-fingerprint']);
  const { rows: fingerprints } = await db.query(`
    select row_data->>15 as fingerprint from ntic_report_private.journal_store,
    jsonb_array_elements(sheets->'Jurnal') rows(row_data)
    where row_data->>13 = 'cross-client-fingerprint'
  `);
  const expected = createHash('sha256')
    .update(JSON.stringify([...args.slice(0, 5), [], args[5]])).digest('base64')
    .replaceAll('+', '-').replaceAll('/', '_');
  assert.equal(fingerprints[0].fingerprint, expected);
  const { rows: permissions } = await db.query(`
    select has_function_privilege('anon','public.ntic_report_direct_journal(text,text,jsonb)','execute') as guest,
           has_function_privilege('authenticated','public.ntic_report_direct_journal(text,text,jsonb)','execute') as user,
           has_function_privilege('service_role','public.ntic_report_direct_journal(text,text,jsonb)','execute') as server
  `);
  assert.deepEqual(permissions[0], { guest: false, user: false, server: true });
  await assert.rejects(db.query("select public.ntic_report_direct_journal($1,'submitJurnalEntry',$2)",
    [token, JSON.stringify([...args.slice(0, 5), [{ fileId: 'photo' }], args[5], 'with-photo-rejected'])]), { code: 'PT400' });
  console.log('Passed: permissions, revocation, duplicate-safe save, authorship, fingerprint, filters, dates, trash, and photo metadata.');
} catch (error) {
  console.error(error.code, error.message, error.detail, error.where);
  process.exitCode = 1;
} finally {
  await db.close();
}
