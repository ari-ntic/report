import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
const script = await readFile(new URL('direct-journal.js', import.meta.url),'utf8');
const window = {};
runInNewContext(script,{window,AbortController,Date,setTimeout,clearTimeout,Promise});
const session = 'existing-authenticated-session';
const calls = [];
let tokenCalls = 0;
let deny = '';
let resultStatus = 200;
async function gas(method,args,currentSession) {
  assert.equal(currentSession,session);
  if (method === 'getReportDirectGrant') {
    tokenCalls++;
    if (deny) throw new Error(deny);
    return {token:'a'.repeat(64),expiresAt:Date.now()+60_000};
  }
  assert.equal(method,'getReportHomePhotos');
  assert.deepEqual(Array.from(args),[true]);
  return {dashboard:{latestPhotos:[{id:'photo'}],totalPhotos:1},thumbnailPreviews:{cached:'yes'}};
}
const factory = () => window.createReportDirectTransport({endpoint:'https://example.invalid/rpc',publicKey:'public-key'},gas,async(url,options)=>{
  assert.equal(url,'https://example.invalid/rpc');
  assert.equal(options.headers.apikey,'public-key');
  const data = JSON.parse(options.body);
  assert.equal(data.p_token,'a'.repeat(64));
  assert.equal(options.body.includes(session),false);
  calls.push(data);
  if(resultStatus===401) {
    resultStatus=200;
    return Response.json({code:'PT401',message:'AUTH_EXPIRED'},{status:401});
  }
  if(resultStatus===503) throw new Error('network failed');
  if(data.p_method==='getJurnalBootstrap') return Response.json({dashboard:{latestReports:[{id:'report'}]},jurnalPage:{entries:[]}});
  return Response.json({success:true});
});
const transport=factory();
assert.equal((await transport.invoke('uploadSinglePhoto',['blob'],session)).handled,false);
assert.equal((await transport.invoke('submitJurnalEntry',['u','n','c','k','t',[{fileId:'x'}],'date','request-1'],session)).handled,false);
assert.equal((await transport.invoke('saveJournalEditor',[{newPhotoIds:['photo'],removedPhotos:[],removedActions:[]}],session)).handled,false);
assert.equal(tokenCalls,0);
const [home,editor] = await Promise.all([
  transport.invoke('getJurnalBootstrap',[true],session),
  transport.invoke('saveJournalEditor',[{entryId:'report',removedPhotos:[],removedActions:[]}],session)
]);
assert.equal(tokenCalls,1);
assert.equal(home.result.dashboard.latestReports[0].id,'report');
assert.equal(home.result.dashboard.latestPhotos[0].id,'photo');
assert.equal(editor.result.success,true);
assert.deepEqual(calls.find(c=>c.p_method==='saveJournalEditor').p_args[0].newPhotoIds,[]);
resultStatus=401;
await transport.invoke('getFollowUpHistory',['report'],session);
assert.equal(tokenCalls,2);
resultStatus=503;
await assert.rejects(transport.invoke('submitJurnalEntry',['u','n','c','k','t',[],'date','request-1'],session),
  {code:'REPORT_DIRECT_UNCONFIRMED'});
assert.equal(calls.filter(c=>c.p_method==='submitJurnalEntry').length,1);
deny='ACCESS_DENIED';
await assert.rejects(factory().invoke('getJurnalPage',[{}],session),/ACCESS_DENIED/);
deny='REPORT_DIRECT_DISABLED';
assert.equal((await factory().invoke('getJurnalPage',[{}],session)).handled,false);
console.log('Passed: no data before grant, protected fallback, photo routing, dashboard merge, editor normalization, and safe retry.');
