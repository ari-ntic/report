import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
const { PGlite } = await import(process.env.PGLITE_TEST_MODULE || './package/dist/index.js');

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
  for (const file of [
    '001-direct-journal-foundation.sql','002-direct-save-text.sql','003-direct-read-page.sql',
    '004-staged-journal-api.sql','005-direct-metadata.sql','006-direct-editor-followups.sql','008-direct-dashboard.sql',
    '007-direct-editor-api.sql'
  ]) {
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
  const direct = async (method, methodArgs, credential = token) => (await db.query(
    'select public.ntic_report_direct_journal($1,$2,$3) as payload',
    [credential,method,JSON.stringify(methodArgs)]
  )).rows[0].payload;
  assert.equal((await direct('getJournalPackage',['visible-id'])).report.nationality, '');
  assert.equal((await direct('getFollowUpHistory',['visible-id'])).history[0].note, 'Confirmed');
  assert.equal((await direct('getJournalPackage',['trashed-id'])).success,false);
  const edit = {
    entryId:'visible-id', urgency:'🟡 注意', date:'2026-11-26', category:'書類', note:'Edited report',
    actions:[{id:'follow-id',note:'Edited follow-up'}], added:[{id:'extra-follow',date:'2026-11-27',note:'Added follow-up'}],
    newPhotoIds:[],removedPhotos:[],removedActions:[],
  };
  assert.equal((await direct('saveJournalEditor',[edit])).success,true);
  assert.equal((await direct('saveJournalEditor',[edit])).success,true);
  assert.deepEqual((await direct('getJournalPackage',['visible-id'])).history.map(item=>item.note),['Edited follow-up','Added follow-up']);
  assert.equal((await direct('getJournalPackage',['visible-id'])).report.catatan,'Edited report');
  const action = ['visible-id','未対応','Returned','2026-11-28','status-follow'];
  assert.equal((await direct('setEntryStatus',action)).newStatus,'未対応');
  assert.equal((await direct('setEntryStatus',action)).alreadySaved,true);
  const history = (await direct('getFollowUpHistory',['visible-id'])).history;
  assert.deepEqual(history.map(item=>item.id),['follow-id','extra-follow','status-follow']);
  assert.equal(history[2].authorName,'Writer');
  assert.equal(history[2].actor,undefined);
  const bootstrap = await direct('getJurnalBootstrap',[]);
  assert.ok(bootstrap.dashboard.attentionList.some(item=>item.id==='visible-id'));
  assert.notEqual(bootstrap.dashboard.latestReports[0].id,'trashed-id');
  const recent = await direct('getRecentFollowUps',[]);
  assert.equal(recent.entries[0].followUpId,'follow-id');
  assert.equal(recent.entries[0].followAuthorName,'Writer');
  assert.equal((await direct('getDashboardData',[])).latestReports[0].id,bootstrap.dashboard.latestReports[0].id);
  await assert.rejects(direct('saveJournalEditor',[edit],'b'.repeat(64)),{code:'PT401'});
  await assert.rejects(direct('trashJournalItem',['report','visible-id']),{code:'PT400'});
  await assert.rejects(direct('saveJournalEditor',[{...edit,removedPhotos:['example-id']}]),{code:'PT400'});
  await db.exec(await readFile(new URL('009-enable-browser-rpc.sql', import.meta.url),'utf8'));
  await db.exec('set role anon');
  await assert.rejects(direct('getJournalPackage',['visible-id'],'b'.repeat(64)),{code:'PT401'});
  assert.equal((await direct('getJournalPackage',['visible-id'])).success,true);
  await assert.rejects(db.query('select * from ntic_report_private.journal_store'),{code:'42501'});
  await assert.rejects(db.query("select public.ntic_report_direct_issue_grant('x','x','x','admin',0)"),{code:'42501'});
  await db.exec('reset role');
  await db.query('select public.ntic_report_direct_revoke_grants($1,$2)',[null,'writer@example.invalid']);
  await db.exec('set role anon');
  await assert.rejects(direct('getJournalPackage',['visible-id']),{code:'PT401'});
  await db.exec('reset role');
  for (const file of [
    '010-drive-photo-links.sql','011-save-report-photo-links.sql','012-direct-trash.sql',
    '013-direct-editor-photo-links.sql','014-direct-photo-trash-api.sql'
  ]) {
    try { await db.exec(await readFile(new URL(file,import.meta.url),'utf8')); }
    catch (error) { console.error(file,error.position,error.internalPosition);throw error; }
  }
  await db.query('select public.ntic_report_direct_issue_grant($1,$2,$3,$4,$5)',
    [hash(token),hash('session'),'writer@example.invalid','member',Date.now()+60_000]);
  const adminToken='f'.repeat(64);
  await db.query('select public.ntic_report_direct_issue_grant($1,$2,$3,$4,$5)',
    [hash(adminToken),hash('admin-session'),'admin@example.invalid','admin',Date.now()+60_000]);
  const photoOne='test-photo-1101';
  const photoTwo='test-photo-2202';
  const photoPath=id=>'https://drive.google.com/file/d/'+id+'/view';
  const stagedId='photo-test-report';
  const photoArgs=['🟡 注意','Company','Company','書類','Photo fixture',[photoOne],'2026-11-28',stagedId];
  await assert.rejects(direct('submitJurnalEntry',photoArgs),{code:'PT409'});
  await db.query('select public.ntic_report_prepare_photo_links($1,$2,$3)',[stagedId,'writer@example.invalid',
    JSON.stringify([{fileId:photoOne,url:photoPath(photoOne)}])]);
  await assert.rejects(direct('submitJurnalEntry',photoArgs,adminToken),{code:'PT409'});
  await assert.rejects(direct('submitJurnalEntry',[...photoArgs.slice(0,-1),'wrong-report-id']),{code:'PT409'});
  let saved=await direct('submitJurnalEntry',photoArgs);
  assert.deepEqual(saved.fotoUrls,[photoPath(photoOne)]);
  assert.equal((await direct('submitJurnalEntry',photoArgs)).alreadySaved,true);
  await db.query('select public.ntic_report_prepare_photo_links($1,$2,$3)',[stagedId,'writer@example.invalid',
    JSON.stringify([{fileId:photoTwo,url:photoPath(photoTwo)}])]);
  const withPhotoEdit={...edit,entryId:stagedId,actions:[],added:[],newPhotoIds:[photoTwo]};
  assert.equal((await direct('saveJournalEditor',[withPhotoEdit])).success,true);
  assert.equal((await direct('saveJournalEditor',[withPhotoEdit])).success,true);
  assert.deepEqual((await direct('getJournalPackage',[stagedId])).photos.map(p=>p.id),[photoOne,photoTwo]);
  assert.equal((await direct('updateReportDetail',[stagedId,'Updated text'])).success,true);
  assert.equal((await direct('getJournalPackage',[stagedId])).report.catatan,'Updated text');
  await assert.rejects(direct('trashJournalItem',['report',stagedId,'','test-trash-id']),{code:'PT403'});
  assert.equal((await direct('trashJournalItem',['photo',stagedId,photoOne,'test-photo-trash'],adminToken)).success,true);
  assert.deepEqual((await direct('getJournalPackage',[stagedId])).photos.map(p=>p.id),[photoTwo]);
  assert.equal((await direct('trashJournalReports',[[stagedId],'test-trash-id'],adminToken)).results[0].success,true);
  assert.equal((await direct('getJournalPackage',[stagedId])).success,false);
  const item=(await direct('getJournalTrash',[])).items.find(item=>item.entryId===stagedId&&item.kind==='report');
  assert.ok(item);
  const child=(await direct('getJournalTrash',[])).items.find(item=>item.entryId===stagedId&&item.kind==='photo');
  assert.equal(child.parentInTrash,true);
  const restored=await direct('mutateJournalTrashBatch',['restore',[child.id,item.id]],adminToken);
  assert.equal(restored.results.every(result=>result.success),true);
  assert.deepEqual((await direct('getJournalPackage',[stagedId])).photos.map(p=>p.id),[photoOne,photoTwo]);
  const {rows:locks}=await db.query('select public.ntic_report_protected_photo_links() as ids');
  assert.deepEqual(locks[0].ids.sort(),[photoOne,photoTwo]);
  console.log('Passed: permissions, revocation, duplicate-safe save, authorship, fingerprint, filters, dates, trash, and photo metadata.');
} catch (error) {
  console.error(error.code, error.message, error.detail, error.where);
  process.exitCode = 1;
} finally {
  await db.close();
}
