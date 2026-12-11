/*
 * Preserve the existing google.script.run call sites on GitHub Pages.
 * Google executes server functions in its own HTML Service frame. Messages are
 * bound to one random channel, one approved origin, and one pinned frame source.
 * No automatic write retries: existing submission/operation IDs remain in charge.
 */
(() => {
  'use strict';
  const config = window.REPORT_CONFIG;
  const allowed = new Set(config?.methods || []);
  function createReportTransport() {
    const pending = new Map();
    function createChannel() {
      const bytes = new Uint8Array(24);
      crypto.getRandomValues(bytes);
      return Array.from(bytes, value => ('0' + value.toString(16)).slice(-2)).join('');
    }
    let channel;
    let frame, peer, peerOrigin, connectTimer, connectionPromise, resolveConnection, rejectConnection;
    let nextId = 0;

    function notice(message) {
      if (!document.body) return;
      let box = document.getElementById('reportConnectionNotice');
      if (!box) {
        box = document.createElement('div');
        box.id = 'reportConnectionNotice';
        box.setAttribute('role', 'alert');
        box.style.cssText = 'position:fixed;bottom:12px;left:12px;right:12px;z-index:20000;padding:12px 16px;border:1px solid #f59e0b;border-radius:10px;background:#fffbeb;color:#78350f;font:14px/1.5 system-ui;box-shadow:0 2px 12px #0002';
        document.body.append(box);
      }
      box.replaceChildren(document.createTextNode(message+' '));
      const reload = document.createElement('button');
      reload.type = 'button'; reload.textContent = '再読み込み / Reload';
      reload.style.cssText = 'margin-left:8px;min-height:40px;padding:6px 12px';
      reload.onclick = () => location.reload();
      const old = document.createElement('a');
      old.href = config.endpoint; old.textContent = '元のアプリ / Original app';
      old.target = '_blank'; old.rel = 'noopener'; old.style.marginLeft = '12px';
      box.append(reload, old);
    }
    function resetBridge(error, showNotice=false) {
      clearTimeout(connectTimer); connectTimer=0;
      const reject=rejectConnection; resolveConnection=null; rejectConnection=null;
      frame?.remove(); frame=null; peer=null; peerOrigin=''; connectionPromise=null;
      if(showNotice&&error)notice(error.message);
      if(reject)reject(error);
    }
    function connect() {
      if(peer)return Promise.resolve();
      if(connectionPromise)return connectionPromise;
      channel = createChannel();
      let resolve,reject;
      const attempt=new Promise((res,rej)=>{resolve=res;reject=rej;});
      connectionPromise=attempt; resolveConnection=resolve; rejectConnection=reject;
      try {
        const url = new URL(config.endpoint);
        if (url.origin !== 'https://script.google.com' || !url.pathname.endsWith('/exec')) throw Error('Invalid report endpoint');
        url.searchParams.set('page', 'github-bridge');
        url.searchParams.set('channel', channel);
        url.searchParams.set('origin', location.origin);
        frame = document.createElement('iframe');
        frame.title = 'Google Sheets and Drive connection';
        frame.setAttribute('aria-hidden', 'true'); frame.tabIndex = -1;
        /* Keep bridge inside the viewport so mobile Safari does not defer an off-screen iframe. */
        frame.style.cssText = 'position:fixed;width:2px;height:2px;right:0;bottom:0;border:0;opacity:.01;pointer-events:none';
        frame.src = url.href;
        document.body.append(frame);
        const timeoutMs=Math.min(Number(config.connectTimeoutMs)||20000,20000);
        connectTimer=setTimeout(()=>resetBridge(Object.assign(Error('Google 接続を確認できません。時間をおいて再試行してください。 / Could not connect to Google. Please retry.'), {code:'REPORT_CONNECT_TIMEOUT'}),true),timeoutMs);
      } catch(error) { resetBridge(error,true); }
      attempt.catch(()=>{});
      return attempt;
    }
    window.addEventListener('message', event => {
      const msg = event.data;
      if (!msg || msg.channel !== channel || msg.protocol !== 'ntic-report-v1') return;
      if (msg.type === 'ready') {
        let bridgeOrigin; try { bridgeOrigin=new URL(event.origin); } catch (_) { return; }
        if (peer || !event.source || bridgeOrigin.protocol !== 'https:' || !/^[a-z0-9-]+-script\.googleusercontent\.com$/.test(bridgeOrigin.hostname)) return;
        if (msg.version !== config.version) { resetBridge(Error('Report connection version mismatch'),true); return; }
        peer = event.source; peerOrigin = event.origin; clearTimeout(connectTimer); connectTimer=0;
        document.getElementById('reportConnectionNotice')?.remove();
        const resolve=resolveConnection; resolveConnection=null; rejectConnection=null; if(resolve)resolve(); return;
      }
      if (event.source !== peer || event.origin !== peerOrigin || msg.type !== 'result') return;
      const job = pending.get(msg.id); if (!job) return;
      clearTimeout(job.timer); pending.delete(msg.id);
      if (msg.ok) job.resolve(msg.result);
      else job.reject(Object.assign(Error(msg.error?.message || 'Report request failed'), {code:msg.error?.code}));
    });
    async function transport(method, args, token, onSent, timeoutLimit) {
      if (!allowed.has(method)) throw Error('Unsupported report function: '+method);
      if (document.readyState === 'loading') await new Promise(resolve=>document.addEventListener('DOMContentLoaded',resolve,{once:true}));
      await connect();
      return new Promise((resolve, reject) => {
        const id = channel+'_'+(++nextId);
        const authCall=['getReportSession','requestReportAccess','loginReportUser','requestReportPasswordReset','resetReportPassword','enrollReportUsername','changeReportPassword'].includes(method);
        const configuredTimeout=authCall?(Number(config.authRequestTimeoutMs)||30000):Number(config.requestTimeoutMs)||180000;
        const timer = setTimeout(() => {
          pending.delete(id);
          if (!pending.size) resetBridge();
          reject(Object.assign(Error('結果を確認できませんでした。接続を確認して再試行してください。 / The server did not respond. Check the connection and retry.'), {code:'REPORT_RPC_TIMEOUT'}));
        }, Math.min(configuredTimeout, timeoutLimit || (authCall ? 30000 : 180000)));
        pending.set(id, {resolve,reject,timer});
        try {
          peer.postMessage({protocol:'ntic-report-v1',type:'call',channel,id,method,args,token},peerOrigin);
          if (typeof onSent === 'function') onSent();
        } catch (error) { clearTimeout(timer);pending.delete(id);reject(error); }
      });
    }
    function close() {
      for (const job of pending.values()) {
        clearTimeout(job.timer);
        job.reject(Error('Page closed; result unconfirmed'));
      }
      pending.clear();
      resetBridge(Error('Page closed; connection reset'));
    }
    return {send: transport, close};
  }

  const reads = createReportTransport();
  const photoWrites = createReportTransport();
  const reportSaves = createReportTransport();
  const photoMethods = new Set(['uploadSinglePhoto', 'removePendingPhoto', 'checkDraftPhotos']);
  const directJournal = window.createReportDirectTransport?.(config.directJournal,
    (method, args, token) => reads.send(method, args, token));

  window.ReportAuth.setValidator((token,onSent)=>reads.send('getReportSession',[],token,onSent));
  window.ReportAuth.setAccessTransport?.((method,args,token,onSent)=>reads.send(method,args,token,onSent));
  async function invoke(method,args){
    const token=await window.ReportAuth.token();
    try {
      const direct = await directJournal?.invoke(method,args,token);
      if (direct?.handled) return direct.result;
    } catch (error) {
      if (/AUTH_(?:INVALID|EXPIRED|REQUIRED)/.test(error.message) ||
          (error.code !== 'PT403' && /ACCESS_DENIED/.test(error.message))) window.ReportAuth.invalidate();
      throw error;
    }
    const durableSubmission = method === 'submitJurnalEntry' && /^[A-Za-z0-9_-]{8,100}$/.test(args[7] || '');
    const durableUpload = method === 'uploadSinglePhoto';
    if (durableUpload) {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      const uploadId = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
      args = [args[0], args[1] || '', uploadId];
    }
    const canRetry = durableSubmission || durableUpload;
    const connection = durableSubmission || method === 'saveJournalEditor'
      ? reportSaves : photoMethods.has(method) ? photoWrites : reads;
    try {
      try {
        return await connection.send(method, args, token, undefined, canRetry ? 25000 : undefined);
      } catch (error) {
        if (!canRetry || !['REPORT_RPC_TIMEOUT', 'REPORT_CONNECT_TIMEOUT'].includes(error.code)) throw error;
        return await connection.send(method, args, token, undefined, 40000);
      }
    } catch (error) {
      if (/AUTH_(?:INVALID|EXPIRED|REQUIRED)/.test(error.message)) window.ReportAuth.invalidate();
      throw error;
    }
  }
  function runner(success, failure, userObject) {
    return new Proxy(Object.create(null), {get(_target, method) {
      if (method === 'withSuccessHandler') return fn => runner(fn,failure,userObject);
      if (method === 'withFailureHandler') return fn => runner(success,fn,userObject);
      if (method === 'withUserObject') return value => runner(success,failure,value);
      if (typeof method !== 'string' || method === 'then') return undefined;
      return (...args) => {
        invoke(method,args).then(result => { if(typeof success === 'function')success(result,userObject); }, error => {
          if(typeof failure === 'function')failure(error,userObject);else console.error(error);
        });
      };
    }});
  }
  window.google = window.google || {};
  window.google.script = window.google.script || {};
  window.google.script.run = runner();
  window.addEventListener('pagehide', () => {
    reads.close();
    photoWrites.close();
    reportSaves.close();
  });
  // Do not even load the Google backend iframe before a login credential exists.
  // This also prevents an older unmodified deployment from loading data invisibly.
})();
