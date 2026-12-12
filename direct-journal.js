(() => {
  'use strict';

  const reportMethods = new Set([
    'getJurnalBootstrap', 'getDashboardData', 'getJurnalPage', 'getRecentFollowUps',
    'getJournalPackage', 'getFollowUpHistory', 'setEntryStatus', 'toggleEntryStatus',
  ]);
  const trashMethods = new Set(['getJournalTrash','trashJournalItem','trashJournalReports','restoreJournalTrash']);

  function canRoute(method, args, photoLinks) {
    if (reportMethods.has(method)) return true;
    if (photoLinks && method==='updateReportDetail') return true;
    if (photoLinks && (trashMethods.has(method) || (method==='mutateJournalTrashBatch' && args[0]==='restore'))) return true;
    if (method === 'submitJurnalEntry') {
      return /^[A-Za-z0-9_-]{8,100}$/.test(args[7] || '')
        && Array.isArray(args[5]) && (photoLinks || args[5].length === 0);
    }
    if (method !== 'saveJournalEditor' || !args[0]) return false;
    const edit = args[0];
    return [edit.newPhotoIds ?? [], edit.removedPhotos, edit.removedActions]
      .every(items => Array.isArray(items) && (photoLinks || items.length === 0));
  }

  function photoFileId(photo) {
    const value = String(typeof photo === 'string' ? photo : photo?.fileId || photo?.url || '').trim();
    return (/^[A-Za-z0-9_-]{10,150}$/.test(value) ? value :
      value.match(/[?&]id=([A-Za-z0-9_-]+)/)?.[1] || value.match(/\/d\/([A-Za-z0-9_-]+)/)?.[1] || '');
  }

  window.createReportDirectTransport = (config, callGas, request = fetch) => {
    let credential;
    let exchange;
    let disabledUntil = 0;
    async function grant(session) {
      if (credential?.session === session && credential.expiresAt > Date.now() + 5_000) return credential;
      if (exchange?.session === session) return exchange.promise;
      const promise = Promise.resolve().then(() => callGas('getReportDirectGrant', [], session))
        .then(result => {
          if (!/^[0-9a-f]{64}$/.test(result?.token || '') || !(result.expiresAt > Date.now())) {
            throw new Error('AUTH_EXPIRED: Report access expired.');
          }
          credential = { ...result, session };
          return credential;
        }).finally(() => { if (exchange?.promise === promise) exchange = null; });
      exchange = { session, promise };
      return promise;
    }

    async function direct(method, args, session, access, retry = true) {
      let response;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(),18_000);
      try {
        response = await request(config.endpoint, {
          method: 'POST',
          headers: { apikey: config.publicKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({ p_token: access.token, p_method: method, p_args: args }),
          cache: 'no-store',
          signal: controller.signal,
        });
      } catch (_) {
        const failure = new Error('保存結果を確認できません。もう一度お試しください。 / Request result unconfirmed. Please retry.');
        failure.code = 'REPORT_DIRECT_UNCONFIRMED';
        throw failure;
      } finally { clearTimeout(timer); }
      const result = await response.json().catch(() => null);
      if (response.ok && result !== null) return result;
      if (retry && response.status === 401 && result?.code === 'PT401') {
        if (credential === access) credential = null;
        return direct(method,args,session,await grant(session),false);
      }
      const error = new Error(result?.message || 'Report request failed.');
      error.code = result?.code;
      throw error;
    }

    async function cachedPhotos( access, ids, home) {
      if (!config.thumbnailEndpoint) return null;
      try {
        const response = await request(config.thumbnailEndpoint, {
          method:'POST', headers:{apikey:config.publicKey,'Content-Type':'application/json'},
          body:JSON.stringify({p_token:access.token,p_ids:ids,p_home:home}),
          cache:'no-store',signal:AbortSignal.timeout(4000),
        });
        return response.ok ? await response.json() : null;
      } catch (_) {
        return null;
      }
    }

    return {
      async invoke(method,args,session) {
        const thumbnailBatch = method === 'getPhotoThumbnails' && config?.thumbnailEndpoint &&
          Array.isArray(args[0]) && args[0].length>0 && args[0].length<=4 &&
          args[0].every(id => typeof id==='string' && /^[A-Za-z0-9_-]{10,150}$/.test(id));
        if (!config?.endpoint || !config?.publicKey ||
          (!thumbnailBatch && !canRoute(method,args,config.photoLinks===true)) || Date.now() < disabledUntil) {
          return { handled: false };
        }
        let access;
        try {
          access = await grant(session);
        } catch (error) {
          // The server explicitly says rollout is unavailable. No write has
          // been sent. An auth/permission rejection never falls through.
          if (/REPORT_DIRECT_DISABLED/.test(error.message)) {
            disabledUntil = Date.now()+30_000;
            return { handled: false };
          }
          throw error;
        }
        if (thumbnailBatch) {
          const hits = (await cachedPhotos(access,args[0],false))?.thumbnailPreviews || {};
          const misses = args[0].filter(id => !Object.hasOwn(hits,id));
          const fallback = misses.length ? await callGas(method,[misses],session) : {};
          return {handled:true,result:{...hits,...fallback}};
        }
        let input = method === 'saveJournalEditor'
          ? [{ ...args[0], newPhotoIds: args[0].newPhotoIds || [] }] : args;
        let photoIds = [];
        let reportId;
        if (method==='submitJurnalEntry' && args[5].length) {
          photoIds=args[5].map(photoFileId);
          reportId=args[7];
          input=args.slice();
          input[5]=photoIds;
        } else if (method==='saveJournalEditor') {
          photoIds=input[0].newPhotoIds;
          reportId=input[0].entryId;
        }
        if (photoIds.length) {
          if (photoIds.some(id=>!/^[A-Za-z0-9_-]{10,150}$/.test(id))) throw new Error('Invalid uploaded photo ID.');
          try {
            const prepared=await callGas('prepareReportPhotoLinks',[reportId,photoIds],session);
            if (!prepared?.success) throw new Error(prepared?.message||'Could not validate the uploaded photo.');
          } catch (error) {
            if (/REPORT_PHOTO_DIRECT_DISABLED/.test(error.message)) return {handled:false};
            throw error;
          }
        }
        const bootstrap = method === 'getJurnalBootstrap';
        const splitPhotos = bootstrap ? args[1] === true : method === 'getDashboardData' && args[0] === true;
        const result = direct(method,splitPhotos ? [] : input,session,access);
        if (splitPhotos) {
          // Both requests start together. A slow or failed photo request cannot hold up the reports.
          const photoPanel = cachedPhotos(access,[],true)
            .then(cached => cached?.dashboard ? cached :
              callGas('getReportHomePhotos',[bootstrap && args[0] === true],session))
            .then(value => ({ value }), error => ({ error }));
          return { handled:true, result:{ ...await result, photoPanel } };
        }
        if (method !== 'getJurnalBootstrap' && method !== 'getDashboardData') {
          return { handled: true, result: await result };
        }
        const [journal, photos] = await Promise.all([
          result,
          callGas('getReportHomePhotos',[method === 'getJurnalBootstrap' && args[0] === true],session)
        ]);
        if (method === 'getDashboardData') return {handled:true,result:{...journal,...photos.dashboard}};
        return {handled:true,result:{
          ...journal, dashboard:{...journal.dashboard,...photos.dashboard},thumbnailPreviews:photos.thumbnailPreviews,
        }};
      }
    };
  };
})();
