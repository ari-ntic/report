
  const desktopPanelMode = document.documentElement.dataset.desktopPanel || '';
  if (desktopPanelMode) document.title = desktopPanelMode === 'tasks' ? 'NTIC Desktop Tasks' : 'NTIC Desktop Quick Report';

  let currentLang = 'ja';
  let dbPersons = [];
  let categoryMap = {};
  let dbCompanies = [];
  let reportCompanySubjects = [];
  let availableCategories = [];
  let selectedPersonMulti = null;
  let selectedPersonSingle = null;
  let singleMatches = [];
  let singleQueryTokenCount = 0;
  let candidateFocus = 0;
  // Only real coordinate changes can take selection away from the keyboard.
  let candidatePointerPosition = null;
  document.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
    const previous = candidatePointerPosition;
    candidatePointerPosition = { x: event.clientX, y: event.clientY };
    const moved = previous
      ? previous.x !== event.clientX || previous.y !== event.clientY
      : event.movementX !== 0 || event.movementY !== 0;
    if (!moved) return;
    const item = event.target.closest?.('#candidatesContainer .candidate-item');
    if (item) updateCandidateSelection(Number(item.dataset.candidateIndex));
  });
  let currentFocus = -1;
  let selectedUrgencyValue = "🟢 通常";
  let selectedCategoryValue = "日常・近況";
  let statusTimeoutId = null;
  let currentUrgencyFilter = 'ALL';
  let currentSearchTerm = '';
  let singlePreviewDebounceTimer = null;
  let confirmedNameSpan = null;

  let isProcessingPhotoFiles = false;
  let isFormSubmissionLocked = false;

  let selectedCompressedPhotos = [];
  const MAX_PHOTOS_PER_ENTRY = 5;
  const MAX_AUTO_RETRIES = 3;

  let currentPage = 1;
  let lastJurnalPageResult = null;
  let dashboardDataReady=false,recentFollowUpsLoaded=false,lastDashboardData={ attentionList: [], latestActivity: [], latestPhotos: [] };
  let latestTop5Summary = [];

  let currentFollowUpEntry = null;
  let isSubmittingFollowUp = false;
  let isSavingDetailNote = false;

  let galleryCurrentPage = 1;
  let galleryTotalPages = 1;
  let galleryPageCache = {};
  const GALLERY_PAGE_SIZE = 24;

  let todoItems = [];
  let todoModalFilter = 'ALL';

  function isTaskCompleted(item) {
    if (!item) return false;
    return item.completed === true || String(item.completed).toLowerCase() === 'true';
  }

  function loadTodoList() {
    const container = document.getElementById('todoListItems');
    const modalContainer = document.getElementById('todoModalListItems');
    
    if (container) {
      container.innerHTML = '<div style="text-align:center; color:#94a3b8; font-size:12px; padding:12px 0;">読み込み中...</div>';
    }
    if (modalContainer) {
      modalContainer.innerHTML = '<div style="text-align:center; color:#94a3b8; font-size:12px; padding:20px;">読み込み中...</div>';
    }

    google.script.run
      .withSuccessHandler(function(items) {
        todoItems = items || [];
        markMainLoadReady("todo");
        renderTodoList();
        renderTodoModalList();
      })
      .withFailureHandler(function(err) {
        console.error('getTodoListFromSheet error:', err);
        markMainLoadReady('todo');
        if (modalContainer) {
          modalContainer.innerHTML = '<div style="text-align:center; color:#dc2626; font-size:12px; padding:20px;">データの読み込みに失敗しました。</div>';
        }
        if (container) {
          container.innerHTML = '<div style="text-align:center; color:#dc2626; font-size:12px; padding:12px 0;">エラーが発生しました。</div>';
        }
      })
      .getTodoListFromSheet();
    syncPendingLoadingMessages();
  }

  function renderTodoList() {
    const container = document.getElementById('todoListItems');
    if (!container) return;
    
    // DASHBOARD: Hanya menampilkan task yang BELUM SELESAI (diurutkan terbaru di atas)
    const activeItems = todoItems.filter(item => !isTaskCompleted(item)).reverse();

    if (activeItems.length === 0) {
      container.innerHTML = `<div style="text-align:center; color:#94a3b8; font-size:12px; padding:12px 0;">${escapeHtml(i18n[currentLang].noOpenTasks)}</div>`;
      return;
    }
    container.innerHTML = activeItems.map((item) => `
      <div class="todo-item ${isTaskCompleted(item) ? 'completed' : ''}">
        <input type="checkbox" ${isTaskCompleted(item) ? 'checked' : ''} onchange="toggleTodoItem('${escapeHtml(String(item.id))}')">
        <span>${escapeHtml(item.text)}</span>
        <button type="button" class="todo-del-btn" onclick="deleteTodoItem('${escapeHtml(String(item.id))}')">✕</button>
      </div>
    `).join('');
  }

  function renderTodoModalList() {
    const container = document.getElementById('todoModalListItems');
    const badge = document.getElementById('todoModalCountBadge');
    if (!container) return;

    let filtered = todoItems;
    if (todoModalFilter === 'ACTIVE') {
      filtered = todoItems.filter(t => !isTaskCompleted(t));
    } else if (todoModalFilter === 'COMPLETED') {
      filtered = todoItems.filter(t => isTaskCompleted(t));
    }

    const activeCount = todoItems.filter(t => !isTaskCompleted(t)).length;
    if (badge) {
      badge.innerText = ` ${i18n[currentLang].openCount}: ${activeCount} / ${i18n[currentLang].totalCount}: ${todoItems.length}`;
    }

    if (!filtered || filtered.length === 0) {
      container.innerHTML = `<div style="text-align:center; color:#94a3b8; font-size:12px; padding:20px;">${escapeHtml(i18n[currentLang].noTasks)}</div>`;
      return;
    }

    // PENGURUTAN: Belum selesai di atas, Selesai di paling bawah.
    // Masing-masing kelompok diurutkan dari yang terbaru di atas.
    const activeGroup = filtered.filter(t => !isTaskCompleted(t)).reverse();
    const completedGroup = filtered.filter(t => isTaskCompleted(t)).reverse();
    const sortedItems = [...activeGroup, ...completedGroup];

    container.innerHTML = sortedItems.map((item) => `
      <div class="todo-item ${isTaskCompleted(item) ? 'completed' : ''}">
        <input type="checkbox" ${isTaskCompleted(item) ? 'checked' : ''} onchange="toggleTodoItem('${escapeHtml(String(item.id))}')">
        <span style="${isTaskCompleted(item) ? 'text-decoration:line-through; color:#94a3b8;' : 'color:#0f172a;'}">${escapeHtml(item.text)}</span>
        <button type="button" class="todo-del-btn" onclick="deleteTodoItem('${escapeHtml(String(item.id))}')">✕</button>
      </div>
    `).join('');
  }

  function openTodoModal() {
    changeMenuIntent();
    const modal = document.getElementById('todoModalOverlay');
    if (modal) {
      modal.classList.add('is-open');
      setTodoModalFilter('ALL');
      if (!mainLoadState.todo || Date.now()-todoPreparedAt>60000) loadTodoList();
    }
  }

  function closeTodoModal() {
    if (desktopPanelMode === 'tasks') {
      window.close();
      return;
    }
    changeMenuIntent();
    warmMainMenus();
    const modal = document.getElementById('todoModalOverlay');
    if (modal) modal.classList.remove('is-open');
  }

  function handleTodoModalBackdrop(event) {
    if (event.target.id === 'todoModalOverlay') closeTodoModal();
  }

  function setTodoModalFilter(filter) {
    todoModalFilter = filter;
    document.querySelectorAll('#pillTodoFilterAll, #pillTodoFilterActive, #pillTodoFilterCompleted').forEach(el => el.classList.remove('active'));
    if (filter === 'ALL') document.getElementById('pillTodoFilterAll').classList.add('active');
    else if (filter === 'ACTIVE') document.getElementById('pillTodoFilterActive').classList.add('active');
    else if (filter === 'COMPLETED') document.getElementById('pillTodoFilterCompleted').classList.add('active');
    renderTodoModalList();
  }

  function addTodoItem() {
    const input = document.getElementById('todoInput');
    const text = input.value.trim();
    if (!text) return;

    const btn = document.getElementById('btnAddTodo');
    if (btn) btn.disabled = true;

    google.script.run
      .withSuccessHandler(function(res) {
        if (btn) btn.disabled = false;
        if (res && res.success) {
          todoItems.push(res.item);
          input.value = '';
          renderTodoList();
          renderTodoModalList();
        }
      })
      .withFailureHandler(function(err) {
        if (btn) btn.disabled = false;
        console.error('addTodoItemToSheet error:', err);
      })
      .addTodoItemToSheet(text);
  }

  function addTodoItemFromModal() {
    const input = document.getElementById('todoModalInput');
    const text = input.value.trim();
    if (!text) return;

    const btn = document.getElementById('btnAddTodoModal');
    if (btn) btn.disabled = true;

    google.script.run
      .withSuccessHandler(function(res) {
        if (btn) btn.disabled = false;
        if (res && res.success) {
          todoItems.push(res.item);
          input.value = '';
          renderTodoList();
          renderTodoModalList();
        }
      })
      .withFailureHandler(function(err) {
        if (btn) btn.disabled = false;
        console.error('addTodoItemToSheet error:', err);
      })
      .addTodoItemToSheet(text);
  }

  function toggleTodoItem(id) {
    const target = todoItems.find(t => String(t.id) === String(id));
    if (target) {
      target.completed = !isTaskCompleted(target);
      renderTodoList();
      renderTodoModalList();
    }

    google.script.run
      .withFailureHandler(function(err) {
        console.error('toggleTodoItemInSheet error:', err);
      })
      .toggleTodoItemInSheet(id);
  }

  function deleteTodoItem(id) {
    todoItems = todoItems.filter(t => String(t.id) !== String(id));
    renderTodoList();
    renderTodoModalList();

    google.script.run
      .withFailureHandler(function(err) {
        console.error('deleteTodoItemFromSheet error:', err);
      })
      .deleteTodoItemFromSheet(id);
  }

  function toThumbnailUrl(url, size = 'w240') {
    if (!url) return '';
    if (typeof url === 'string' && url.includes('drive.google.com/thumbnail')) {
      if (url.includes('&sz=')) {
        return url.replace(/&sz=w\d+/, `&sz=${size}`);
      }
      return `${url}&sz=${size}`;
    }
    return url;
  }



  const reportThumbnailRequests = new Map();
  const reportThumbnailWidth = 240;
  const pendingReportThumbnails = new Map();
  let reportThumbnailObserver;
  let reportThumbnailBatchAvailable = false;

  function reportThumbnailSource(result) {
    if (!result || !result.mimeType.startsWith('image/') || !result.base64) {
      throw new Error('Thumbnail unavailable');
    }
    return 'data:' + result.mimeType + ';base64,' + result.base64;
  }

  function flushReportThumbnails() {
    const jobs = [...pendingReportThumbnails];
    pendingReportThumbnails.clear();
    for (let i = 0; i < jobs.length; i += 4) {
      sendReportThumbnailBatch(jobs.slice(i, i + 4));
    }
  }

  async function sendReportThumbnailBatch(jobs) {
    try {
      const results = await menuRpc('getPhotoThumbnails', jobs.map(([id]) => id));
      for (const [id, {resolve, reject}] of jobs) {
        if (Object.hasOwn(results || {}, id)) resolve(results[id]);
        else menuRpc('getPhotoThumbnail', id, reportThumbnailWidth).then(resolve, reject);
      }
    } catch (error) {
      jobs.forEach(([, job]) => job.reject(error));
    }
  }

  function readReportThumbnail(id) {
    if (!reportThumbnailBatchAvailable) return menuRpc('getPhotoThumbnail', id, reportThumbnailWidth);
    return new Promise((resolve, reject) => {
      pendingReportThumbnails.set(id, {resolve, reject});
      if (pendingReportThumbnails.size === 1) queueMicrotask(flushReportThumbnails);
    });
  }

  function primeReportThumbnails(result) {
    reportThumbnailBatchAvailable = Object.hasOwn(result, 'thumbnailPreviews');
    rememberReportThumbnails(result.thumbnailPreviews);
  }

  function trimReportThumbnailCache() {
    if (reportThumbnailRequests.size <= 48) return;
    for (const [id, entry] of reportThumbnailRequests) {
      if (reportThumbnailRequests.size <= 48) break;
      if (entry.settled) reportThumbnailRequests.delete(id);
    }
  }

  function rememberReportThumbnails(previews) {
    for (const [id, preview] of Object.entries(previews || {})) {
      if (reportThumbnailRequests.has(id) || !preview?.mimeType?.startsWith('image/') || !preview.base64) continue;
      reportThumbnailRequests.set(id, {promise: Promise.resolve(reportThumbnailSource(preview)), settled: true});
    }
    trimReportThumbnailCache();
  }

  function reportThumbnailFileId(url) {
    if (typeof url !== 'string' ||
        !/^https:\/\/(?:drive\.google\.com|drive\.usercontent\.google\.com|lh3\.googleusercontent\.com)\//i.test(url)) return null;
    return viewerPhotoFileId(url);
  }

  function reportThumbnailAttributes(url) {
    const id = reportThumbnailFileId(url);
    return id ? `data-report-photo="${escapeHtml(id)}"` : `src="${escapeHtml(url || '')}"`;
  }

  function requestReportThumbnail(id) {
    const existing = reportThumbnailRequests.get(id);
    if (existing) return existing.promise;

    const promise = enqueueMenuLoad('report-thumbnail:' + id, 100, async () =>
      reportThumbnailSource(await readReportThumbnail(id))
    );

    const entry = { promise, settled: false };
    reportThumbnailRequests.set(id, entry);
    const discard = () => {
      if (reportThumbnailRequests.get(id) === entry) reportThumbnailRequests.delete(id);
    };
    promise.then(source => {
      if (!source) { discard(); return; }
      entry.settled = true;
      trimReportThumbnailCache();
    }, discard);
    return promise;
  }

  function showUnavailableReportThumbnail(image) {
    image.removeAttribute('src');
    image.alt = '';
    image.title = currentLang === 'ja' ? '写真を読み込めませんでした' : 'Thumbnail unavailable';
  }

  function loadReportThumbnail(image) {
    requestReportThumbnail(image.dataset.reportPhoto).then(source => {
      if (!image.isConnected || !source) return;
      image.addEventListener('error', () => showUnavailableReportThumbnail(image), { once: true });
      image.src = source;
    }).catch(() => showUnavailableReportThumbnail(image));
  }

  function observeReportThumbnail(image) {
    if (!('IntersectionObserver' in window)) {
      loadReportThumbnail(image);
      return;
    }
    reportThumbnailObserver ||= new IntersectionObserver(entries => {
      entries.forEach(({target, isIntersecting}) => {
        if (!isIntersecting) return;
        reportThumbnailObserver.unobserve(target);
        if (target.isConnected) loadReportThumbnail(target);
      });
    }, {rootMargin: '120px'});
    reportThumbnailObserver.observe(image);
  }

  function observeReportThumbnails(container) {
    container.querySelectorAll('img[data-report-photo]').forEach(observeReportThumbnail);
  }

  function setReportPhotoThumbnail(image, url) {
    const id = reportThumbnailFileId(url);
    if (id) {
      image.dataset.reportPhoto = id;
      observeReportThumbnail(image);
    } else if (url) {
      image.src = url;
    }
  }

  const i18n = {
  "ja": {
    "title": "📓 技能実習生・特定技能 報告記録",
    "subTitle": "日々の出来事と対応の記録 · Designed by Ari",
    "tabSingleMain": "1行入力",
    "tabSingleSub": "(Single Line)",
    "tabMultiMain": "項目別入力",
    "tabMultiSub": "(Separate Fields)",
    "lblSingleInput": "氏名または会社名・カテゴリ・報告内容を1行で入力:",
    "phSingleInput": "例: ムハマド　仕事　忙しくて毎日残業があります",
    "lblPrevUrgency": "🚨 緊急度:",
    "lblPrevName": "👤 氏名／会社名:",
    "lblPrevCategory": "🏷️ カテゴリ:",
    "lblPrevNote": "💬 報告内容:",
    "lblCandidates": "（クリックまたは矢印キーで選択）",
    "btnSubmitSingle": "報告を保存",
    "lblMultiUrgency": "1. 🚨 緊急度",
    "lblMultiName": "2. 👤 氏名／会社名",
    "phMultiName": "氏名または会社名を入力（例: イマム / トヨタ）…",
    "lblMultiCategory": "3. 🏷️ カテゴリ",
    "lblMultiNote": "4. 💬 報告内容",
    "phMultiNote": "状況や出来事を入力してください…",
    "btnSubmitMulti": "報告を保存",
    "lblRecentTitle": "📋 報告一覧",
    "lblSummaryTitle": "📋 最新の報告",
    "btnSeeAll": "🖼️ すべてを見る",
    "lblFilterCompany": "🏢 所属企業:",
    "optAllCompanies": "-- すべての企業 --",
    "lblFilterCategory": "🏷️ カテゴリ:",
    "optAllCategories": "-- すべてのカテゴリ --",
    "lblFilterReset": "フィルター解除",
    "lblFilterUrgency": "🚨 緊急度:",
    "lblFilterSearch": "🔍 検索 (名前 / 内容):",
    "phFilterSearch": "キーワードを入力...",
    "pillAll": "すべて",
    "pillUrgent": "🔴 緊急のみ",
    "pillWarning": "🟡 注意のみ",
    "pillNormal": "🟢 通常のみ",
    "thUrgency": "緊急度・発生日",
    "thNameComp": "氏名・所属企業",
    "thCategory": "カテゴリ",
    "thDetail": "報告内容",
    "msgNotDetected": "(未検出)",
    "msgUploadingPhoto": "写真アップロード中...",
    "msgSmartAwaitTemplate": "写真 {uploaded} / {total} をアップロード中...",
    "msgSaving": "報告を保存中…",
    "msgSaved": "報告を保存しました。",
    "msgNoData": "該当する報告はありません。",
    "errIncomplete": "⚠ 氏名または会社名と報告内容を入力してください。",
    "errNameNotValid": "⚠ 候補から氏名または会社名を選択してください。",
    "errServer": "❌ サーバーエラーが発生しました。時間を置いて再度お試しください。",
    "errPhotoUploadFailed": "⚠ 写真をアップロードできませんでした。再試行するか、添付を外してください。報告はまだ保存されていません。",
    "defaultUrgency": "🟢 通常 (Normal)",
    "jpExampleTitle": "💡 入力例:",
    "jpExampleBody": "<div class=\"report-example-row\"><b>通常</b><span>🟢</span><span>:</span><span>ムハマド　仕事　今週は仕事が忙しく、毎日残業しています</span></div><div class=\"report-example-row\"><b>注意</b><span>🟡</span><span>:</span><span>?　イマム　体調　熱が38度あり、今日は仕事を休みました</span></div><div class=\"report-example-row\"><b>緊急</b><span>🔴</span><span>:</span><span>!　ファレル　事故　自転車で転倒し、けがをして病院へ行きました</span></div>",
    "attentionTitle": "🔔 要対応一覧",
    "attentionEmpty": "対応が必要な報告はありません。",
    "btnResolveQuick": "✓ 完了にする",
    "btnFollowUpTrigger": "📝 対応を記録",
    "btnReopen": "↩ 要対応に戻す",
    "lblFollowUpModalTitle": "📝 対応記録",
    "lblFollowUpInput": "💬 対応内容",
    "phFollowUpNote": "例: 本人に電話。病院受診を確認、次回様子見...",
    "fuBtnSaveText": "✓ 対応記録を追加",
    "btnCancel": "キャンセル",
    "msgFollowUpSaved": "対応記録を保存しました。",
    "msgStatusReopened": "ステータスを要対応に戻しました。",
    "activityTitle": "📝 最近の対応",
    "activityEmpty": "対応記録はまだありません。",
    "photoGalleryTitle": "📷 最新の写真",
    "photoEmpty": "写真はまだありません。",
    "lblPhotoUpload": "📷 写真を添付 (任意・最大5枚):",
    "photoDropText": "クリックまたはドラッグ＆ドロップで写真を選択",
    "photoCountTemplate": "{count} / 5 枚選択中",
    "errPhotoMax": "⚠️ 写真は1件のレポートにつき最大5枚までです。",
    "warnPhotoOver": "⚠ 最大5枚を超えるため、最初の{n}枚のみ追加されました。",
    "btnRemovePhotoLabel": "すべて\n外す",
    "lblRetryAction": "再試行",
    "pagePrev": "‹ 前へ",
    "pageNext": "次へ ›",
    "countBadgeTemplate": "{total}件中 {shown}件表示 ({page}/{totalPages}ページ)",
    "viewerCounterTemplate": "写真 {i} / {n}",
    "todoTitle": "☑️ タスク一覧",
    "allTasks": "☑️ 全タスク一覧",
    "taskPlaceholder": "新しいタスクを追加…",
    "add": "追加",
    "all": "すべて",
    "openTasks": "未完了のみ",
    "completedTasks": "完了済みのみ",
    "noOpenTasks": "未完了のタスクはありません。",
    "noTasks": "該当するタスクはありません。",
    "loading": "読み込み中…",
    "loadError": "データを読み込めませんでした。",
    "filter": "🔍 フィルター:",
    "close": "閉じる",
    "galleryTitle": "🖼️ 写真一覧",
    "galleryShort": "🖼️ ギャラリー",
    "followSummary": "対応記録:",
    "removePhoto": "添付を外す",
    "removeAllPhotos": "すべての添付を外す",
    "editDetails": "報告内容を編集",
    "cancelEdit": "キャンセル（ESC）",
    "editHint": "Enter: 変更を保存（Shift+Enter: 改行）",
    "openCount": "未完了",
    "totalCount": "全",
    "saveHint": "Enter: 報告を保存"
  },
  "en": {
    "title": "📓 Trainee & SSW Reports",
    "subTitle": "Daily updates and follow-up records · Designed by Ari",
    "tabSingleMain": "1-Line Quick Entry",
    "tabSingleSub": "(Single Line)",
    "tabMultiMain": "Form Entry",
    "tabMultiSub": "(Separate Fields)",
    "lblSingleInput": "Type a person or company, category, and details on one line:",
    "phSingleInput": "e.g. ムハマド　仕事　忙しくて毎日残業があります",
    "lblPrevUrgency": "🚨 Urgency:",
    "lblPrevName": "👤 Person / company:",
    "lblPrevCategory": "🏷️ Category:",
    "lblPrevNote": "💬 Report details:",
    "lblCandidates": "(Click or use arrow keys to select)",
    "btnSubmitSingle": "Save report",
    "lblMultiUrgency": "1. 🚨 Urgency",
    "lblMultiName": "2. 👤 Person / company",
    "phMultiName": "Type a person or company (e.g. イマム / トヨタ)…",
    "lblMultiCategory": "3. 🏷️ Category",
    "lblMultiNote": "4. 💬 Report details",
    "phMultiNote": "Describe the situation or event…",
    "btnSubmitMulti": "Save report",
    "lblRecentTitle": "📋 All reports",
    "lblSummaryTitle": "📋 Recent reports",
    "btnSeeAll": "🖼️ See all",
    "lblFilterCompany": "🏢 Company:",
    "optAllCompanies": "-- All Companies --",
    "lblFilterCategory": "🏷️ Category:",
    "optAllCategories": "-- All Categories --",
    "lblFilterReset": "Reset Filters",
    "lblFilterUrgency": "🚨 Urgency:",
    "lblFilterSearch": "🔍 Search (Name / Detail):",
    "phFilterSearch": "Type keyword to filter...",
    "pillAll": "All",
    "pillUrgent": "🔴 Urgent Only",
    "pillWarning": "🟡 Attention Only",
    "pillNormal": "🟢 Normal Only",
    "thUrgency": "Urgency · Date",
    "thNameComp": "Name · Company",
    "thCategory": "Category",
    "thDetail": "Report details",
    "msgNotDetected": "(Not Detected)",
    "msgUploadingPhoto": "Uploading photo...",
    "msgSmartAwaitTemplate": "Uploading photo {uploaded} of {total}...",
    "msgSaving": "Saving report…",
    "msgSaved": "Report saved.",
    "msgNoData": "No matching reports.",
    "errIncomplete": "⚠ Enter a person or company and the report details.",
    "errNameNotValid": "⚠ Select a person or company from the suggestions.",
    "errServer": "❌ A server error occurred. Please wait a moment and try again.",
    "errPhotoUploadFailed": "⚠ Could not upload the photo. Retry or remove the attachment. The report has not been saved.",
    "defaultUrgency": "🟢 Normal",
    "jpExampleTitle": "💡 Examples:",
    "jpExampleBody": "<div class=\"report-example-row\"><b>Normal</b><span>🟢</span><span>:</span><span>ムハマド　仕事　今週は仕事が忙しく、毎日残業しています</span></div><div class=\"report-example-row\"><b>Attention</b><span>🟡</span><span>:</span><span>?　イマム　体調　熱が38度あり、今日は仕事を休みました</span></div><div class=\"report-example-row\"><b>Urgent</b><span>🔴</span><span>:</span><span>!　ファレル　事故　自転車で転倒し、けがをして病院へ行きました</span></div>",
    "attentionTitle": "🔔 Needs follow-up",
    "attentionEmpty": "No reports need follow-up.",
    "btnResolveQuick": "✓ Mark complete",
    "btnFollowUpTrigger": "📝 Add follow-up",
    "btnReopen": "↩ Reopen",
    "lblFollowUpModalTitle": "📝 Follow-up records",
    "lblFollowUpInput": "💬 Follow-up details",
    "phFollowUpNote": "e.g., Called trainee. Checked hospital visit...",
    "fuBtnSaveText": "✓ Add follow-up",
    "btnCancel": "Cancel",
    "msgFollowUpSaved": "Follow-up saved.",
    "msgStatusReopened": "Status returned to Needs Follow-up.",
    "activityTitle": "📝 Recent follow-ups",
    "activityEmpty": "No follow-ups yet.",
    "photoGalleryTitle": "📷 Latest Photos",
    "photoEmpty": "No photos yet.",
    "lblPhotoUpload": "📷 Attach Photos (optional, max 5):",
    "photoDropText": "Click or drag & drop photos",
    "photoCountTemplate": "{count} / 5 photos selected",
    "errPhotoMax": "⚠️ You can attach at most 5 photos per report.",
    "warnPhotoOver": "⚠️ Only the first {n} photo(s) were added (max 5 limit).",
    "btnRemovePhotoLabel": "Remove\nall",
    "lblRetryAction": "Retry",
    "pagePrev": "‹ Previous",
    "pageNext": "Next ›",
    "countBadgeTemplate": "{shown} of {total} shown (page {page}/{totalPages})",
    "viewerCounterTemplate": "Photo {i} of {n}",
    "todoTitle": "☑️ To-Do List",
    "allTasks": "☑️ All tasks",
    "taskPlaceholder": "Add a new task…",
    "add": "Add",
    "all": "All",
    "openTasks": "Open tasks",
    "completedTasks": "Completed",
    "noOpenTasks": "No open tasks.",
    "noTasks": "No matching tasks.",
    "loading": "Loading…",
    "loadError": "Could not load data.",
    "filter": "🔍 Filter:",
    "close": "Close",
    "galleryTitle": "🖼️ Photo gallery",
    "galleryShort": "🖼️ Gallery",
    "followSummary": "Follow-up:",
    "removePhoto": "Remove attachment",
    "removeAllPhotos": "Remove all attachments",
    "editDetails": "Edit report details",
    "cancelEdit": "Cancel (ESC)",
    "editHint": "Enter: Save changes (Shift+Enter: New line)",
    "openCount": "Open",
    "totalCount": "Total",
    "saveHint": "Enter: Save report"
  }
};

  // The browser may prepare controls while signed out. Requests start only
  // after the server confirms that the account has access to reports.
  document.addEventListener('DOMContentLoaded', function() {
    setupRevisionControls();
    setupPhotoUpload();
    setupViewerZoomPan();
    setupMobileScrollChaining();
    setupUnloadCleanup();
  }, { once: true });

  window.addEventListener('report-login', function() {
    mainLoadState.master = mainLoadState.todo = mainLoadState.journal = mainLoadState.followups = mainLoadState.photos = false;
    if (desktopPanelMode === 'tasks') {
      openTodoModal();
      document.getElementById('todoModalInput').focus({preventScroll:true});
      return;
    }
    if (!desktopPanelMode) {
      loadJurnalBootstrap();
      loadRecentFollowUps();
    }
    google.script.run
      .withSuccessHandler(function(data) {
        dbPersons = (data.persons || []).map(p => ({
          ...p,
          fullName: normalizeSpaces(p.fullName),
          kana: normalizeSpaces(p.kana || "")
        }));

        categoryMap = data.categoryMap;
        dbCompanies = data.companies || [];
        reportCompanySubjects = buildReportCompanySubjects(dbCompanies);
        dbPersons = dbPersons.map(person => ({ ...person, company: canonicalReportCompany(person.company) }));
        availableCategories = data.availableCategories || ["日常・近況", "仕事", "病院", "銀行", "トラブル"];

        populateCompanyDropdown(dbCompanies);
        populateCategoryDropdown(availableCategories);
        renderCategoryPills(availableCategories);
        initializeClientRevisions(data);
        markMainLoadReady("master");
        document.getElementById('singleInput').focus();
        // Journal loading runs independently of master data.
      })
      .withFailureHandler(function(err) {
        const t = i18n[currentLang];
        showAutoFadeStatus('statusSingle', t.errServer, true);
        console.error('getInitialData failed:', err);
        markMainLoadReady('master');
      })
      .getInitialData();

    if (!desktopPanelMode) loadTodoList();
  });

  function setupUnloadCleanup() {
    window.addEventListener('beforeunload', function() { saveDraftNow(); });
  }

  function setupMobileScrollChaining() {
    if (window.innerWidth > 768) return;
    const scrollContainers = document.querySelectorAll('#attentionList, #activityList');
    scrollContainers.forEach(el => {
      let startY = 0;
      el.addEventListener('touchstart', function(e) {
        if (e.touches && e.touches.length > 0) {
          startY = e.touches[0].clientY;
        }
      }, { passive: true });

      el.addEventListener('touchmove', function(e) {
        if (!e.touches || e.touches.length === 0) return;
        const currentY = e.touches[0].clientY;
        const deltaY = startY - currentY;
        const scrollTop = el.scrollTop;
        const scrollHeight = el.scrollHeight;
        const clientHeight = el.clientHeight;

        const isAtTop = scrollTop <= 0;
        const isAtBottom = Math.ceil(scrollTop + clientHeight) >= scrollHeight;

        if ((isAtTop && deltaY < 0) || (isAtBottom && deltaY > 0)) {
          return;
        }
      }, { passive: true });
    });
  }

  function toggleLanguage() {
    const next = currentLang === 'ja' ? 'en' : 'ja';
    changeLanguage(next);
  }

  function syncPendingLoadingMessages() {
  const t = i18n[currentLang];
  const ja = currentLang === 'ja';
  const replacements = new Map([
    ['読み込み中...', t.loading], ['読み込み中…', t.loading], ['Loading…', t.loading],
    ['写真データを読み込み中…', ja ? '写真データを読み込み中…' : 'Loading photos…'],
    ['Loading photos…', ja ? '写真データを読み込み中…' : 'Loading photos…'],
    ['写真を読み込み中…', ja ? '写真を読み込み中…' : 'Loading photo…'],
    ['Loading photo…', ja ? '写真を読み込み中…' : 'Loading photo…'],
    [revisionText.ja.historyLoading, revisionT().historyLoading],
    [revisionText.en.historyLoading, revisionT().historyLoading]
  ]);
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const current = node.nodeValue.trim();
    if (replacements.has(current)) node.nodeValue = replacements.get(current);
  }
}

function changeLanguage(lang) {
    currentLang = lang;
    const t = i18n[lang];

    document.getElementById('langToggleLabel').innerText = lang === 'ja' ? '日本語' : 'English';
    const accountLabel = document.getElementById('reportAccountMenuLabel');
    if (accountLabel) accountLabel.textContent = lang === 'ja' ? 'メニュー' : 'Menu';
    const accountButton = document.getElementById('reportAccountMenuButton');
    if (accountButton) accountButton.setAttribute('aria-label', lang === 'ja' ? 'メニュー' : 'Menu');
    window.dispatchEvent(new Event('report-language-change'));
    document.getElementById('jpExampleTitle').innerText = t.jpExampleTitle;
    document.getElementById('jpExampleBody').innerHTML = t.jpExampleBody;

    document.getElementById('uiTitle').innerText = t.title;
    document.getElementById('uiSubTitle').innerText = t.subTitle;

    const elSingleMain = document.getElementById('tabSingleMain');
    const elSingleSub = document.getElementById('tabSingleSub');
    const elMultiMain = document.getElementById('tabMultiMain');
    const elMultiSub = document.getElementById('tabMultiSub');
    if (elSingleMain) elSingleMain.innerText = t.tabSingleMain;
    if (elSingleSub) elSingleSub.innerText = t.tabSingleSub;
    if (elMultiMain) elMultiMain.innerText = t.tabMultiMain;
    if (elMultiSub) elMultiSub.innerText = t.tabMultiSub;

    document.getElementById('lblSingleInput').innerText = t.lblSingleInput;
    document.getElementById('singleInput').placeholder = t.phSingleInput;
    document.getElementById('lblPrevUrgency').innerText = t.lblPrevUrgency;
    document.getElementById('lblPrevName').innerText = t.lblPrevName;
    document.getElementById('lblPrevCategory').innerText = t.lblPrevCategory;
    document.getElementById('lblPrevNote').innerText = t.lblPrevNote;
    document.getElementById('lblCandidates').innerText = t.lblCandidates;
    document.getElementById('btnTextSingle').innerText = t.btnSubmitSingle;
    document.getElementById('lblMultiUrgency').innerText = t.lblMultiUrgency;
    document.getElementById('lblMultiName').innerText = t.lblMultiName;
    document.getElementById('nameInput').placeholder = t.phMultiName;
    document.getElementById('lblMultiCategory').innerText = t.lblMultiCategory;
    document.getElementById('lblMultiNote').innerText = t.lblMultiNote;
    document.getElementById('noteInput').placeholder = t.phMultiNote;
    document.getElementById('btnTextMulti').innerText = t.btnSubmitMulti;
    updateReportsFeedTitle();
    document.getElementById('lblSummaryTitle').innerText = t.lblSummaryTitle;

    document.querySelectorAll('.btn-label-see-all span').forEach(span => {
      span.innerText = t.btnSeeAll.replace('🖼️ ', '');
    });

    document.getElementById('lblFilterCompany').innerText = t.lblFilterCompany;
    document.getElementById('lblFilterCategory').innerText = t.lblFilterCategory;
    document.getElementById('lblFilterReset').innerText = t.lblFilterReset;
    document.getElementById('lblFilterUrgency').innerText = t.lblFilterUrgency;
    document.getElementById('lblFilterSearch').innerText = t.lblFilterSearch;
    document.getElementById('filterSearch').placeholder = t.phFilterSearch;
    document.getElementById('pillAll').innerText = t.pillAll;
    document.getElementById('pillUrgent').innerText = t.pillUrgent;
    document.getElementById('pillWarning').innerText = t.pillWarning;
    document.getElementById('pillNormal').innerText = t.pillNormal;
    document.getElementById('thUrgency').innerText = t.thUrgency;
    document.getElementById('thNameComp').innerText = t.thNameComp;
    document.getElementById('thCategory').innerText = t.thCategory;
    document.getElementById('thDetail').innerText = t.thDetail;

    document.getElementById('lblAttentionTitle').innerText = t.attentionTitle;
    document.getElementById('lblActivityTitle').innerText = t.activityTitle;
    document.getElementById('lblPhotoGalleryTitle').innerText = t.photoGalleryTitle;
    document.getElementById('lblPhotoUpload').innerText = t.lblPhotoUpload;

    document.getElementById('lblFollowUpModalTitle').innerText = t.lblFollowUpModalTitle;
    document.getElementById('lblFollowUpInput').innerText = t.lblFollowUpInput;
    document.getElementById('fuNoteInput').placeholder = t.phFollowUpNote;
    document.getElementById('fuBtnSaveText').innerText = t.fuBtnSaveText;
    document.getElementById('fuBtnCancel').innerText = t.btnCancel;

    renderPhotoThumbnails();
    document.getElementById('btnPrevPage').innerText = t.pagePrev;
    document.getElementById('btnNextPage').innerText = t.pageNext;

    populateCompanyDropdown(dbCompanies);
    populateCategoryDropdown(availableCategories);
    parseAndPreviewSingle(document.getElementById('singleInput').value);
    updateRevisionLabels();
    syncPendingLoadingMessages();

    if(dashboardDataReady)renderAttentionList(lastDashboardData.attentionList);
    if(recentFollowUpsLoaded)renderRecentFollowUps();
    if(dashboardDataReady && mainLoadState.photos)renderPhotoGallery(lastDashboardData.latestPhotos);
    if (mainLoadState.journal) warmMainMenus(); ['attentionEmptyMsg','activityEmptyMsg','photoEmptyMsg'].forEach(id=>{const e=document.getElementById(id);if(e&&['読み込み中…','Loading…','読み込み中… / Loading…'].includes(e.textContent.trim()))e.textContent=t.loading;});

    if (lastJurnalPageResult) {
      renderEntriesTable(lastJurnalPageResult.entries);
      renderSummaryTable((Array.isArray(lastDashboardData.latestReports) || latestTop5Summary.length > 0) ? latestTop5Summary : lastJurnalPageResult.entries);
      renderPagination(lastJurnalPageResult.currentPage, lastJurnalPageResult.totalPages);
      updateCountBadge(lastJurnalPageResult);
    }
  }

  function escapeHtml(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function authorText(name, photo) {
    if (!name) return '';
    return String(name);
  }
  function nationalityFlagHtml(item) {
    const raw = item && (item.nationality || item.kewarganegaraan || item['国籍'] || item.negara);
    if (!raw) return '';
    const s = String(raw).normalize('NFKC').toLowerCase();
    const flags = [
      [/indonesia|インドネシア/, 'id', '<path fill="#e31b23" d="M0 0h30v10H0z"/><path fill="#fff" d="M0 10h30v10H0z"/>'],
      [/philipp|pilipin|フィリピン/, 'ph', '<path fill="#0038a8" d="M0 0h30v10H0z"/><path fill="#ce1126" d="M0 10h30v10H0z"/><path fill="#fff" d="M0 0 13 10 0 20z"/><circle fill="#fcd116" cx="4" cy="10" r="1.4"/><circle fill="#fcd116" cx="8.2" cy="10" r="1"/>'],
      [/thailand|thai|タイ/, 'th', '<path fill="#ed1c24" d="M0 0h30v3H0zM0 17h30v3H0z"/><path fill="#fff" d="M0 3h30v3H0zM0 14h30v3H0z"/><path fill="#241d4f" d="M0 6h30v8H0z"/>'],
      [/vietnam|ベトナム|越南/, 'vn', '<path fill="#da251d" d="M0 0h30v20H0z"/><path fill="#ff0" d="m15 3 1.7 5.1h5.4l-4.4 3.2 1.7 5.1-4.4-3.2-4.4 3.2 1.7-5.1-4.4-3.2h5.4z"/>'],
      [/myanmar|ミャンマー|ビルマ/, 'mm', '<path fill="#fecb00" d="M0 0h30v6.67H0z"/><path fill="#34b233" d="M0 6.67h30v6.66H0z"/><path fill="#ea2839" d="M0 13.33h30V20H0z"/><path fill="#fff" d="m15 3 2.1 5.2 5.6.3-4.3 3.5 1.5 5.3-4.9-3-4.9 3 1.5-5.3-4.3-3.5 5.6-.3z"/>'],
      [/cambodia|カンボジア|クメール/, 'kh', '<path fill="#032ea1" d="M0 0h30v5H0zM0 15h30v5H0z"/><path fill="#e00025" d="M0 5h30v10H0z"/><path fill="#fff" d="M8 12h14v1H8zm2-2h10v2H10zm2-2h6v2h-6zm-1 6h8v1h-8z"/>'],
      [/nepal|ネパール/, 'np', '<path fill="#dc143c" d="M2 1h19L6 11h12L4 22z" stroke="#003893" stroke-width="1.5"/><circle fill="#fff" cx="7" cy="8" r="1.5"/><path fill="#fff" d="m8 14 1 2 2 .3-1.5 1.4.4 2-1.9-1-1.8 1 .4-2-1.5-1.4 2-.3z"/>'],
      [/laos|ラオス/, 'la', '<path fill="#ce1126" d="M0 0h30v5H0zM0 15h30v5H0z"/><path fill="#002868" d="M0 5h30v10H0z"/><circle fill="#fff" cx="15" cy="10" r="3.5"/>'],
      [/china|中国/, 'cn', '<path fill="#de2910" d="M0 0h30v20H0z"/><path fill="#ffde00" d="m5 2 1 2.7 2.8.1-2.2 1.7.8 2.7L5 7.6l-2.4 1.6.8-2.7-2.2-1.7 2.8-.1z"/>'],
      [/mongolia|モンゴル/, 'mn', '<path fill="#c4272f" d="M0 0h10v20H0zM20 0h10v20H20z"/><path fill="#015197" d="M10 0h10v20H10z"/><path fill="#f9cf02" d="M4 4h2v10H4zm-1 2h4v1H3zm1 2h2v2H4z"/>'],
      [/bangladesh|バングラデシュ/, 'bd', '<path fill="#006a4e" d="M0 0h30v20H0z"/><circle fill="#f42a41" cx="13" cy="10" r="5"/>'],
      [/sri lanka|スリランカ/, 'lk', '<path fill="#ffb700" d="M0 0h30v20H0z"/><path fill="#00534e" d="M1 1h4v18H1z"/><path fill="#eb7400" d="M5 1h4v18H5z"/><path fill="#8d153a" d="M10 1h19v18H10z"/><path fill="#ffb700" d="M13 4h1v12h-1zm3 0h1v12h-1z"/>']
    ];
    const hit = flags.find(entry => entry[0].test(s));
    if (!hit) return '';
    return '<span class="nationality-flag" title="' + escapeHtml(raw) + '"><svg class="nationality-flag-icon" style="display:inline-block;width:1.15em;height:.77em;vertical-align:-.08em;border:1px solid #ffffff55;border-radius:2px" viewBox="0 0 30 20" role="img" aria-label="' + hit[1].toUpperCase() + ' flag" xmlns="http://www.w3.org/2000/svg">' + hit[2] + '</svg></span>';
  }
  function authorLabel(name, photo) {
    if (!name) return '';
    return '<span class="content-author' + (photo ? ' photo-author' : '') + '">' + escapeHtml(authorText(name, photo)) + '</span>';
  }

  function debounce(fn, delay) {
    let timer = null;
    return function(...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), delay);
    };
  }

  function showAutoFadeStatus(elementId, message, isError = false) {
    const el = document.getElementById(elementId);
    if (!el) return;
    if (statusTimeoutId) clearTimeout(statusTimeoutId);

    el.innerText = message;
    el.className = isError ? "status-msg error-msg" : "status-msg";
    el.style.opacity = "1";

    if (isError) return;

    statusTimeoutId = setTimeout(() => {
      el.style.opacity = "0";
      setTimeout(() => {
        el.innerText = "";
        el.className = "status-msg";
        el.style.opacity = "1";
      }, 500);
    }, 3500);
  }

  function setButtonState(btnId, textSpanId, isDisabled, textHtml) {
    const btn = document.getElementById(btnId);
    const span = document.getElementById(textSpanId);
    if (!btn || !span) return;
    btn.disabled = isDisabled;
    span.innerHTML = textHtml;
  }

  function setFormInteractionLocked(locked) {
    isFormSubmissionLocked = locked;
    if (typeof renderEventDate === "function") renderEventDate();

    const singleInp = document.getElementById('singleInput');
    const nameInp = document.getElementById('nameInput');
    const noteInp = document.getElementById('noteInput');
    const photoFileInput = document.getElementById('photoFileInput');
    const photoDropZone = document.getElementById('photoDropZone');
    const tabContainer = document.querySelector('.tab-container');
    const urgencyPills = document.getElementById('urgencyPills');
    const categoryPills = document.getElementById('categoryPills');
    const photoGrid = document.getElementById('photoThumbGrid');

    if (singleInp) singleInp.disabled = locked;
    if (nameInp) nameInp.disabled = locked;
    if (noteInp) noteInp.disabled = locked;
    if (photoFileInput) photoFileInput.disabled = locked;

    const pointerStyle = locked ? 'none' : '';
    const opacityStyle = locked ? '0.65' : '';

    if (tabContainer) {
      tabContainer.style.pointerEvents = pointerStyle;
      tabContainer.style.opacity = opacityStyle;
    }
    if (urgencyPills) {
      urgencyPills.style.pointerEvents = pointerStyle;
      urgencyPills.style.opacity = opacityStyle;
    }
    if (categoryPills) {
      categoryPills.style.pointerEvents = pointerStyle;
      categoryPills.style.opacity = opacityStyle;
    }
    if (photoDropZone) {
      photoDropZone.style.pointerEvents = pointerStyle;
      photoDropZone.style.opacity = opacityStyle;
    }
    if (photoGrid) {
      photoGrid.style.pointerEvents = pointerStyle;
      photoGrid.style.opacity = opacityStyle;
    }
  }

  function renderCategoryPills(categories) {
    const container = document.getElementById('categoryPills');
    container.innerHTML = '';
    if (!categories.includes("日常・近況")) categories.unshift("日常・近況");
    selectedCategoryValue = "日常・近況";

    categories.forEach((cat, idx) => {
      const pill = document.createElement('div');
      pill.className = 'form-pill' + (idx === 0 ? ' active-category' : '');
      pill.setAttribute('data-val', cat);
      pill.setAttribute('role', 'button');
      pill.setAttribute('tabindex', '0');
      pill.innerText = cat;
      pill.onclick = function() {
        if (isFormSubmissionLocked) return;
        document.querySelectorAll('#categoryPills .form-pill').forEach(p => p.classList.remove('active-category'));
        pill.classList.add('active-category');
        selectedCategoryValue = cat;
        handleFieldNavigationAfterCategory();
      };
      pill.onkeydown = function(e) {
        if (isFormSubmissionLocked) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          pill.click();
        }
      };
      container.appendChild(pill);
    });
  }

  function selectUrgencyPill(el) {
    if (isFormSubmissionLocked) return;
    document.querySelectorAll('#urgencyPills .form-pill').forEach(p => p.className = 'form-pill');
    const val = el.getAttribute('data-val');
    selectedUrgencyValue = val;
    if (val.includes('通常')) el.classList.add('active-normal');
    else if (val.includes('注意')) el.classList.add('active-warning');
    else if (val.includes('緊急')) el.classList.add('active-urgent');

    handleFieldNavigationAfterUrgency();
  }

  function handleFieldNavigationAfterUrgency() {
    const nameVal = normalizeSpaces(document.getElementById('nameInput').value);
    document.getElementById(nameVal ? 'noteInput' : 'nameInput').focus();
  }

  function handleFieldNavigationAfterCategory() {
    const nameVal = normalizeSpaces(document.getElementById('nameInput').value);
    const noteVal = normalizeSpaces(document.getElementById('noteInput').value);
    if (noteVal && !nameVal) {
      document.getElementById('nameInput').focus();
      return;
    }
    document.getElementById('noteInput').focus();
  }

  function normalizeSpaces(str) {
    if (!str) return "";
    return str.replace(/[\s\u3000]+/g, ' ').trim();
  }

  function getFilteredCandidates(keyword) {
    const cleanKeyword = normalizeSpaces(keyword);
    if (!cleanKeyword) return [];

    const kw = cleanKeyword.toLowerCase();
    const ranked = [];

    dbPersons.forEach((p, originalIndex) => {
      const cleanFullName = normalizeSpaces(p.fullName);
      const cleanKana = normalizeSpaces(p.kana || "");

      const fullNameLower = cleanFullName.toLowerCase();
      const kanaLower = cleanKana.toLowerCase();

      if (fullNameLower === kw || kanaLower === kw) {
        ranked.push({ person: p, rank: 0, position: 0, originalIndex: originalIndex });
        return;
      }

      const words = fullNameLower.split(' ');
      const kanaWords = kanaLower.split(' ');

      if (fullNameLower.startsWith(kw) || kanaLower.startsWith(kw)) {
        ranked.push({ person: p, rank: 1, position: 0, originalIndex: originalIndex });
        return;
      }

      const wordPositions = [];

      words.forEach((word, index) => {
        if (index > 0 && word.startsWith(kw)) wordPositions.push(index);
      });
      kanaWords.forEach((word, index) => {
        if (index > 0 && word.startsWith(kw)) wordPositions.push(index);
      });

      if (wordPositions.length > 0) {
        ranked.push({ person: p, rank: 2, position: Math.min(...wordPositions), originalIndex: originalIndex });
      }
    });

    ranked.sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      if (a.position !== b.position) return a.position - b.position;
      return a.originalIndex - b.originalIndex;
    });

    return ranked.map(item => item.person);
  }

  function reportCompanyFilterLabel(value) {
    return normalizeSpaces(String(value || '').normalize('NFKC').replace(/株式会社|\(株\)/g, ''));
  }

  function reportCompanyKey(value) {
    const normalized = normalizeSpaces(String(value || '').normalize('NFKC'));
    return (reportCompanyFilterLabel(normalized) || normalized).replace(/\s+/g, '').toLowerCase();
  }

  function buildReportCompanySubjects(companies) {
    const subjects = new Map();
    for (const value of companies) {
      const fullName = normalizeSpaces(String(value || '').normalize('NFKC'));
      const key = reportCompanyKey(fullName);
      if (key && !subjects.has(key)) {
        subjects.set(key, { fullName, company: fullName, companyOnly: true, key });
      }
    }
    return [...subjects.values()];
  }

  function getReportCompanyCandidates(query) {
    const key = reportCompanyKey(query);
    if (!key) return [];
    return reportCompanySubjects
      .map(subject => ({ subject, position: subject.key.indexOf(key) }))
      .filter(match => match.position >= 0)
      .sort((a, b) => Number(b.subject.key === key) - Number(a.subject.key === key)
        || Number(b.position === 0) - Number(a.position === 0) || a.position - b.position)
      .map(match => match.subject);
  }

  function reportSubjectSuggestion(subject) {
    const detail = subject.companyOnly ? (currentLang === 'ja' ? '会社' : 'Company') : subject.company;
    return `<b>${escapeHtml(subject.fullName)}</b> <small class="company-tag">(${escapeHtml(detail)})</small>`;
  }

  function canonicalReportCompany(value) {
    const key = reportCompanyKey(value);
    return reportCompanySubjects.find(subject => subject.key === key)?.company
      || normalizeSpaces(String(value || '').normalize('NFKC'));
  }

  function setReportCompanyFilter(company) {
    const select = document.getElementById('filterCompany');
    const key = reportCompanyKey(company);
    if (!key || company === 'ALL') {
      select.value = 'ALL';
      return;
    }
    let option = [...select.options].find(item => item.value !== 'ALL' && reportCompanyKey(item.value) === key);
    if (!option) {
      const label = canonicalReportCompany(company);
      option = new Option(reportCompanyFilterLabel(label) || label, label);
      select.add(option);
    }
    select.value = option.value;
  }

  function populateCompanyDropdown(companies) {
    const select = document.getElementById('filterCompany');
    if (!select) return;
    const t = i18n[currentLang];
    const currentVal = select.value || 'ALL';
    select.innerHTML = `<option value="ALL">${escapeHtml(t.optAllCompanies)}</option>`;
    const options = buildReportCompanySubjects(companies).map(({ company }) => ({
      company, label: reportCompanyFilterLabel(company) || company
    }));
    options.sort((a, b) => a.label.localeCompare(b.label, 'ja', { numeric: true }));
    options.forEach(({ company, label }) => select.add(new Option(label, company)));
    setReportCompanyFilter(currentVal);
  }

  function populateCategoryDropdown(categories) {
    const select = document.getElementById('filterCategory');
    if (!select) return;
    const t = i18n[currentLang];
    const currentVal = select.value || 'ALL';
    select.innerHTML = `<option value="ALL">${escapeHtml(t.optAllCategories || "-- 全カテゴリ --")}</option>`;
    
    const uniqueCats = Array.from(new Set(categories || [])).filter(Boolean).sort();
    uniqueCats.forEach(cat => {
      const opt = document.createElement('option');
      opt.value = cat;
      opt.textContent = cat;
      select.appendChild(opt);
    });
    select.value = currentVal;
  }

  function filterByUrgency(urgency) {
    if (reportsFeed === 'followups') return;
    openReportsModal(false);
    resetAllFilters(false);
    let clean = 'ALL';
    if (urgency.indexOf('緊急') !== -1) clean = '緊急';
    else if (urgency.indexOf('注意') !== -1) clean = '注意';
    else if (urgency.indexOf('通常') !== -1) clean = '通常';
    setQuickPill(clean);
  }

  function filterByTrainee(name) {
    if (reportsFeed === 'followups') return;
    openReportsModal(false);
    resetAllFilters(false);
    const searchInp = document.getElementById('filterSearch');
    if (searchInp) {
      searchInp.value = name;
      currentSearchTerm = name;
    }
    onFilterChanged();
  }

  function filterByCompany(company) {
    if (reportsFeed === 'followups') return;
    openReportsModal(false);
    resetAllFilters(false);
    setReportCompanyFilter(company);
    onFilterChanged();
  }

  function filterByCategory(category) {
    if (reportsFeed === 'followups') return;
    openReportsModal(false);
    resetAllFilters(false);
    const catSelect = document.getElementById('filterCategory');
    if (catSelect) {
      let optExists = Array.from(catSelect.options).some(o => o.value.toLowerCase() === category.toLowerCase());
      if (!optExists && category) {
        const newOpt = document.createElement('option');
        newOpt.value = category;
        newOpt.textContent = category;
        catSelect.appendChild(newOpt);
      }
      catSelect.value = category;
    }
    onFilterChanged();
  }

  function resetAllFilters(shouldReload = true) {
    const compSelect = document.getElementById('filterCompany');
    if (compSelect) compSelect.value = 'ALL';
    const catSelect = document.getElementById('filterCategory');
    if (catSelect) catSelect.value = 'ALL';
    const searchInp = document.getElementById('filterSearch');
    if (searchInp) searchInp.value = '';
    currentSearchTerm = '';
    currentUrgencyFilter = 'ALL';

    document.querySelectorAll('.filter-pill').forEach(el => el.classList.remove('active'));
    const pillAll = document.getElementById('pillAll');
    if (pillAll) pillAll.classList.add('active');

    if (shouldReload) {
      currentPage = 1;
      loadJurnalPage();
    }
  }

  function switchMode(mode) {
    if (isFormSubmissionLocked) return;
    document.getElementById("lblEventDate").textContent=revisionT().eventDate;

    const btnSingle = document.getElementById('tabSingle');
    const btnMulti = document.getElementById('tabMulti');
    const sectionSingle = document.getElementById('modeSingle');
    const sectionMulti = document.getElementById('modeMulti');
    const submitSingle = document.getElementById('btnSubmitSingle');
    const submitMulti = document.getElementById('btnSubmitMulti');
    const statusSingle = document.getElementById('statusSingle');
    const statusMulti = document.getElementById('statusMulti');

    if (mode === 'single') {
      btnSingle.classList.add('active');
      btnMulti.classList.remove('active');
      sectionSingle.style.display = 'block';
      sectionMulti.style.display = 'none';
      submitSingle.style.display = 'flex';
      submitMulti.style.display = 'none';
      statusSingle.style.display = 'block';
      statusMulti.style.display = 'none';
      document.getElementById('singleInput').focus();
    } else {
      btnMulti.classList.add('active');
      btnSingle.classList.remove('active');
      sectionMulti.style.display = 'block';
      sectionSingle.style.display = 'none';
      submitMulti.style.display = 'flex';
      submitSingle.style.display = 'none';
      statusMulti.style.display = 'block';
      statusSingle.style.display = 'none';
      document.getElementById('nameInput').focus();
    }
  }

  const singleInput = document.getElementById('singleInput');

  singleInput.addEventListener('input', function() {
    clearTimeout(singlePreviewDebounceTimer);
    singlePreviewDebounceTimer = setTimeout(() => {
      singlePreviewDebounceTimer = null;
      parseAndPreviewSingle(this.value);
    }, 120);
  });

  singleInput.addEventListener('keydown', function(e) {
    if (isFormSubmissionLocked) {
      e.preventDefault();
      return;
    }

    if (e.isComposing || e.keyCode === 229) return;
    if (e.keyCode === 8) {
      if (tryWordDeleteBackspace(e)) return;
    }
    if (singlePreviewDebounceTimer && [13, 38, 40].includes(e.keyCode)) {
      clearTimeout(singlePreviewDebounceTimer);
      singlePreviewDebounceTimer = null;
      parseAndPreviewSingle(this.value);
    }

    const candidatesBox = document.getElementById('candidatesBox');
    const isCandidatesVisible = candidatesBox.style.display !== 'none' && singleMatches.length > 0;

    if (e.keyCode === 40) {
      if (isCandidatesVisible) {
        e.preventDefault();
        e.stopPropagation();
        updateCandidateSelection(candidateFocus + 1);
      }
    } else if (e.keyCode === 38) {
      if (isCandidatesVisible) {
        e.preventDefault();
        e.stopPropagation();
        updateCandidateSelection(candidateFocus - 1);
      }
    } else if (e.keyCode === 13) {
      if (e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      e.stopPropagation();

      const candidatesBoxNow = document.getElementById('candidatesBox');
      const isCandNow = candidatesBoxNow.style.display !== 'none' && singleMatches.length > 0;

      if (isCandNow && singleMatches[candidateFocus]) {
        const candidate = singleMatches[candidateFocus];
        const needsConfirmation = candidate.companyOnly && singleMatches.length > 1;
        applySelectedCandidate(candidate);
        const noteText = document.getElementById('prevCatatan').innerText;
        if (!needsConfirmation && noteText && noteText !== '-') {
          submitSingleLine();
        }
      } else {
        clearTimeout(singlePreviewDebounceTimer);
        parseAndPreviewSingle(this.value);
        submitSingleLine();
      }
    }
  }, true);

  // On phones, freeze page scrolling only during a long-press caret drag in quick entry.
  (function(){
    if (!singleInput || singleInput.dataset.caretScrollGuard) return;
    singleInput.dataset.caretScrollGuard = '1';
    var timer=0, armed=false, locked=false, startX=0, startY=0, saved=[];
    function restore(){
      clearTimeout(timer); timer=0; armed=false;
      if(!locked)return;
      saved.forEach(function(item){
        if(item.value)item.el.style.setProperty('overflow-y',item.value,item.priority);
        else item.el.style.removeProperty('overflow-y');
      });
      saved=[]; locked=false;
    }
    singleInput.addEventListener('touchstart',function(event){
      restore();
      if(!event.touches||event.touches.length!==1||singleInput.selectionStart==null)return;
      var touch=event.touches[0]; startX=touch.clientX; startY=touch.clientY; armed=true;
      timer=setTimeout(function(){
        if(!armed)return;
        [document.documentElement,document.body].forEach(function(el){
          saved.push({el:el,value:el.style.getPropertyValue('overflow-y'),priority:el.style.getPropertyPriority('overflow-y')});
          el.style.setProperty('overflow-y','hidden','important');
        });
        locked=true; armed=false; timer=0;
      },450);
    },{capture:true,passive:true});
    document.addEventListener('touchmove',function(event){
      if(!armed||!event.touches||!event.touches.length)return;
      var touch=event.touches[0];
      if(Math.abs(touch.clientX-startX)>12||Math.abs(touch.clientY-startY)>12)restore();
    },{capture:true,passive:true});
    ['touchend','touchcancel'].forEach(function(name){document.addEventListener(name,restore,{capture:true,passive:true});});
    singleInput.addEventListener('blur',restore); window.addEventListener('pagehide',restore);
  })();

  function updateCandidateSelection(idx) {
    const items = document.querySelectorAll('#candidatesContainer .candidate-item');
    if (!items || items.length === 0) return;
    if (idx < 0) idx = items.length - 1;
    if (idx >= items.length) idx = 0;
    candidateFocus = idx;

    items.forEach((el, i) => {
      if (i === candidateFocus) {
        el.classList.add('selected');
        const box = document.getElementById('candidatesBox');
        if (box.style.display !== 'none' && box.clientHeight) {
          const rowRect = el.getBoundingClientRect();
          const boxRect = box.getBoundingClientRect();
          const top = boxRect.top + box.clientTop;
          const bottom = top + box.clientHeight;
          if (rowRect.top < top) box.scrollTop -= top - rowRect.top;
          else if (rowRect.bottom > bottom) box.scrollTop += rowRect.bottom - bottom;
        }
      } else {
        el.classList.remove('selected');
      }
    });

    if (singleMatches[candidateFocus]) {
      document.getElementById('prevNama').innerText = `⚠️ 候補から選択してください (${singleMatches.length}件)`;
      document.getElementById('prevNama').style.color = '#d97706';
    }
  }

  function applySelectedCandidate(person) {
    selectedPersonSingle = person;

    const cleanVal = normalizeSpaces(singleInput.value);
    const parts = cleanVal ? cleanVal.split(' ') : [];

    let prefix = "";
    let nameIndex = 0;
    const leadingMarker = parts[0] ? parts[0].match(/^([!！?？])(.*)$/) : null;

    if (leadingMarker) {
      prefix = leadingMarker[1] + " ";
      if (leadingMarker[2]) parts[0] = leadingMarker[2];
      else nameIndex = 1;
    } else if (parts[0] && (parts[0].toLowerCase() === "red" || parts[0].toLowerCase() === "yellow")) {
      prefix = parts[0] + " ";
      nameIndex = 1;
    }

    const tokensToReplace = person.queryTokenCount || singleQueryTokenCount || 1;
    const remainderParts = parts.slice(nameIndex + tokensToReplace);

    const newInputValue =
      prefix +
      person.fullName +
      " " +
      (remainderParts.length > 0 ? remainderParts.join(" ") : "");

    singleInput.value = newInputValue;
    document.getElementById('candidatesBox').style.display = 'none';
    singleMatches = [];

    parseAndPreviewSingle(newInputValue);
    singleInput.focus();
    singleInput.setSelectionRange(singleInput.value.length, singleInput.value.length);
  }

  function tryWordDeleteBackspace(e) {
    if (!confirmedNameSpan) return false;
    if (singleInput.selectionStart !== singleInput.selectionEnd) return false;

    const cursor = singleInput.selectionStart;
    const { start, end } = confirmedNameSpan;
    if (cursor <= start || cursor > end) return false;

    const val = singleInput.value;
    const spaceIdx = val.lastIndexOf(' ', cursor - 1);

    let deleteFrom, newSpanEnd;
    if (spaceIdx >= start) {
      deleteFrom = spaceIdx + 1;
      newSpanEnd = spaceIdx;
    } else {
      deleteFrom = start;
      newSpanEnd = start;
    }

    e.preventDefault();
    const newVal = val.slice(0, deleteFrom) + val.slice(cursor);
    singleInput.value = newVal;
    singleInput.setSelectionRange(deleteFrom, deleteFrom);

    confirmedNameSpan = (newSpanEnd <= start) ? null : { start: start, end: newSpanEnd };

    clearTimeout(singlePreviewDebounceTimer);
    parseAndPreviewSingle(newVal);
    return true;
  }

  function parseAndPreviewSingle(val) {
    let text = normalizeSpaces(val);
    const t = i18n[currentLang];

    if (!text) {
      resetSinglePreview();
      return;
    }

    let urgensi = "🟢 通常";
    let startIndex = 0;
    let nameTextOffset = 0;
    const leadingMarker = text.match(/^([!！?？])\s*/);

    if (leadingMarker) {
      urgensi = leadingMarker[1] === "!" || leadingMarker[1] === "！" ? "🔴 緊急" : "🟡 注意";
      nameTextOffset = leadingMarker[0].length;
      text = text.slice(nameTextOffset);
    }

    const parts = text ? text.split(' ') : [];
    if (!leadingMarker && parts[0] && parts[0].toLowerCase() === "red") {
      urgensi = "🔴 緊急";
      startIndex = 1;
    } else if (!leadingMarker && parts[0] && parts[0].toLowerCase() === "yellow") {
      urgensi = "🟡 注意";
      startIndex = 1;
    }

    const candidatesBox = document.getElementById('candidatesBox');
    const candidatesContainer = document.getElementById('candidatesContainer');

    let matchedPerson = null;
    let matchedWordCount = 1;
    let matchedTokenIndex = -1;

    for (let len = Math.min(10, parts.length - startIndex); len >= 1; len--) {
      let subName = parts.slice(startIndex, startIndex + len).join(" ");
      let exact = dbPersons.find(p => p.fullName.toLowerCase() === subName.toLowerCase());
      if (exact) {
        matchedPerson = exact;
        matchedWordCount = len;
        matchedTokenIndex = startIndex;
        break;
      }
    }

    const companyKeys = new Map(reportCompanySubjects.map(subject => [subject.key, subject]));
    const chosenCompany = selectedPersonSingle?.companyOnly ? selectedPersonSingle : null;
    for (let len = Math.min(10, parts.length - startIndex); len >= 1; len--) {
      const key = reportCompanyKey(parts.slice(startIndex, startIndex + len).join(' '));
      const company = companyKeys.get(key);
      if (company && (!matchedPerson || chosenCompany?.key === key)) {
        matchedPerson = company;
        matchedWordCount = len;
        matchedTokenIndex = startIndex;
        break;
      }
    }

    if (!matchedPerson) {
      for (let i = startIndex; i < parts.length; i++) {
        for (let len = Math.min(10, parts.length - i); len >= 1; len--) {
          let subName = parts.slice(i, i + len).join(" ");
          let exact = dbPersons.find(p => p.fullName.toLowerCase() === subName.toLowerCase());
          if (exact) {
            matchedPerson = exact;
            matchedWordCount = len;
            matchedTokenIndex = i;
            break;
          }
        }
        if (matchedPerson) break;
      }
    }

    document.getElementById('prevUrgensi').innerText = urgensi;

    if (matchedPerson) {
      selectedPersonSingle = matchedPerson;
      candidatesBox.style.display = 'none';
      singleMatches = [];

      const nameSpanStart = nameTextOffset + parts.slice(0, matchedTokenIndex).join(' ').length + (matchedTokenIndex > 0 ? 1 : 0);
      const nameSpanEnd = nameSpanStart + parts.slice(matchedTokenIndex, matchedTokenIndex + matchedWordCount).join(' ').length;
      confirmedNameSpan = { start: nameSpanStart, end: nameSpanEnd };

      document.getElementById('prevNama').innerHTML = `<b>${escapeHtml(matchedPerson.fullName)}</b> <small>(${escapeHtml(matchedPerson.company)})</small>`;
      document.getElementById('prevNama').style.color = '#16a34a';

      const remainingParts = parts.filter((_, idx) => idx < matchedTokenIndex || idx >= matchedTokenIndex + matchedWordCount);
      if (urgensi !== "🟢 通常" && remainingParts.length > 0 && (remainingParts[0] === "!" || remainingParts[0] === "！" || remainingParts[0] === "?" || remainingParts[0] === "？" || remainingParts[0].toLowerCase() === "red" || remainingParts[0].toLowerCase() === "yellow")) {
        remainingParts.shift();
      }

      const rawKat = remainingParts[0] ? remainingParts[0].toLowerCase() : "";
      const note = remainingParts.slice(1).join(" ");

      if (rawKat) {
        const kat = categoryMap[rawKat] || rawKat;
        document.getElementById('prevKategori').innerText = kat;
        document.getElementById('prevKategori').style.color = '#0f172a';
      } else {
        document.getElementById('prevKategori').innerText = t.msgNotDetected;
        document.getElementById('prevKategori').style.color = '#64748b';
      }

      document.getElementById('prevCatatan').innerText = note || '-';
      document.getElementById('prevCatatan').style.color = note ? '#0f172a' : '#64748b';
      return;
    }

    const candidateWindowLen = Math.min(10, parts.length - startIndex);
    const candidateWindow = parts.slice(startIndex, startIndex + candidateWindowLen).join(" ");
    singleMatches = getFilteredCandidates(candidateWindow);
    singleQueryTokenCount = candidateWindowLen;

    if (singleMatches.length === 0 && parts.length > startIndex) {
      singleMatches = getFilteredCandidates(parts[startIndex]);
      singleQueryTokenCount = 1;
    }

    for (let len = candidateWindowLen; len >= 1; len--) {
      const prefix = parts.slice(startIndex, startIndex + len).join(' ');
      const companies = getReportCompanyCandidates(prefix);
      if (companies.length) {
        singleMatches = singleMatches.concat(companies.map(company => ({ ...company, queryTokenCount: len })));
        break;
      }
    }

    let queryKw = parts.slice(startIndex).join(" ");

    if (singleMatches.length >= 1) {
      candidatesContainer.innerHTML = '';
      singleMatches.forEach((p, idx) => {
        const item = document.createElement('div');
        item.className = 'candidate-item' + (idx === 0 ? ' selected' : '');
        item.setAttribute('role', 'button');
        item.setAttribute('tabindex', '0');
        item.innerHTML = reportSubjectSuggestion(p);

        item.dataset.candidateIndex = String(idx);
        item.addEventListener('click', () => {
          updateCandidateSelection(idx);
          applySelectedCandidate(p);
        });
        item.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            updateCandidateSelection(idx);
            applySelectedCandidate(p);
          }
        });

        candidatesContainer.appendChild(item);
      });

      selectedPersonSingle = null;
      candidateFocus = 0;
      updateCandidateSelection(0);
      candidatesBox.style.display = 'block';
      candidatesBox.scrollTop = 0;

      document.getElementById('prevNama').innerText = `⚠ 候補から選択してください (${singleMatches.length}件)`;
      document.getElementById('prevNama').style.color = '#d97706';
      document.getElementById('prevKategori').innerText = t.msgNotDetected;
      document.getElementById('prevKategori').style.color = '#64748b';
      document.getElementById('prevCatatan').innerText = '-';
      document.getElementById('prevCatatan').style.color = '#64748b';
    } else {
      selectedPersonSingle = null;
      document.getElementById('prevNama').innerText = queryKw ? `❌ '${queryKw}' ${t.msgNotDetected}` : t.msgNotDetected;
      document.getElementById('prevNama').style.color = queryKw ? '#dc2626' : '#64748b';
      candidatesBox.style.display = 'none';
      document.getElementById('prevKategori').innerText = t.msgNotDetected;
      document.getElementById('prevKategori').style.color = '#64748b';
      document.getElementById('prevCatatan').innerText = '-';
      document.getElementById('prevCatatan').style.color = '#64748b';
    }
  }

  function resetSinglePreview() {
    const t = i18n[currentLang];
    selectedPersonSingle = null;
    singleMatches = [];
    candidateFocus = 0;
    confirmedNameSpan = null;
    document.getElementById('prevUrgensi').innerText = t.defaultUrgency;
    document.getElementById('prevNama').innerText = t.msgNotDetected;
    document.getElementById('prevNama').style.color = '#64748b';
    document.getElementById('prevKategori').innerText = t.msgNotDetected;
    document.getElementById('prevKategori').style.color = '#64748b';
    document.getElementById('prevCatatan').innerText = '-';
    document.getElementById('prevCatatan').style.color = '#64748b';
    document.getElementById('candidatesBox').style.display = 'none';
  }

  function compressImageFile(file) {
    return new Promise(function(resolve, reject) {
      if (!file || !file.type.startsWith('image/')) {
        return reject(new Error("File bukan gambar valid"));
      }

      const reader = new FileReader();
      reader.onerror = function() { reject(new Error("Gagal membaca file foto")); };
      reader.onload = function(evt) {
        const img = new Image();
        img.onerror = function() { reject(new Error("Gagal memproses gambar")); };
        img.onload = function() {
          const maxDim = 1920;
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;

          if (w > maxDim || h > maxDim) {
            if (w >= h) {
              h = Math.round(h * (maxDim / w));
              w = maxDim;
            } else {
              w = Math.round(w * (maxDim / h));
              h = maxDim;
            }
          }

          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);

          const dataUrl = canvas.toDataURL('image/jpeg', 0.80);
          const base64 = dataUrl.split(',')[1];
          resolve({
            base64: base64,
            mimeType: 'image/jpeg',
            previewUrl: dataUrl
          });
        };
        img.src = evt.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function processPhotosAndSubmit(mode, urgensi, fullName, company, kategori, note) {
  if (packageBusy || revisionSubmitRunning || draftRestoring || !draftInitialized || draftConflict) return;
  if (draftOffer) { document.getElementById('draftOfferText').textContent = revisionT().draftFound; return; }
  const t = i18n[currentLang];
  if (pendingSubmission) mode = pendingSubmission.mode;
  const isSingle = mode === 'single';
  const btn = document.getElementById(isSingle ? 'btnSubmitSingle' : 'btnSubmitMulti');
  const span = document.getElementById(isSingle ? 'btnTextSingle' : 'btnTextMulti');
  const statusId = isSingle ? 'statusSingle' : 'statusMulti';
  revisionSubmitRunning = true; setFormInteractionLocked(true); btn.disabled = true;
  closeEventCalendar();
  showPendingSubmission(!!pendingSubmission);
  try {
    if (!pendingSubmission) {
      while (isProcessingPhotoFiles) await new Promise(resolve => setTimeout(resolve, 80));
      span.innerHTML = '<span class="spinner"></span> ' + escapeHtml(t.msgUploadingPhoto);
      while (selectedCompressedPhotos.some(photo => photo.status === 'uploading')) await new Promise(resolve => setTimeout(resolve, 200));
      await ensureDraftPhotosAvailable();
      if (selectedCompressedPhotos.some(photo => photo.status === 'error')) {
        revisionSubmitRunning = false; setFormInteractionLocked(false); btn.disabled = false;
        span.textContent = isSingle ? t.btnSubmitSingle : t.btnSubmitMulti;
        showAutoFadeStatus(statusId, t.errPhotoUploadFailed, true); return;
      }
      pendingSubmission = {
        requestId: ensureActiveDraftId(), mode: mode, urgensi: urgensi, fullName: fullName, company: company,
        kategori: kategori, note: note, eventDate: eventDateValue || serverToday,
        photos: selectedCompressedPhotos.filter(photo => photo.status === 'ready').map(photo => ({ url: photo.url, fileId: photo.fileId }))
      };
      await saveDraftNow();
    }
    if (!(await saveDraftNow())) throw new Error('Could not preserve pending submission. Please retry when browser storage is available.');
    span.innerHTML = '<span class="spinner"></span> ' + escapeHtml(t.msgSaving);
    const payload = pendingSubmission;
    google.script.run
      .withSuccessHandler(function(result) {
        revisionSubmitRunning = false; btn.disabled = false;
        span.textContent = isSingle ? i18n[currentLang].btnSubmitSingle : i18n[currentLang].btnSubmitMulti;
        if (result && result.success) {
          pendingSubmission = null; showPendingSubmission(false); setFormInteractionLocked(false);
          if (isSingle) { singleInput.value = ''; resetSinglePreview(); singleInput.focus(); }
          else { document.getElementById('nameInput').value = ''; document.getElementById('noteInput').value = ''; selectedPersonMulti = null; document.getElementById('nameInput').focus(); }
          selectedCompressedPhotos = []; document.getElementById('photoFileInput').value = ''; renderPhotoThumbnails(); setPhotoWarning('');
          eventDateValue = serverToday; closeEventCalendar(); renderEventDate();
          clearSavedDraft(); scheduleDraftSave();
          showAutoFadeStatus(statusId, i18n[currentLang].msgSaved, false);
          if (!desktopPanelMode) { loadDashboard(); currentPage = 1; loadJurnalPage(); }
        } else {
          // A server rejection confirms this request was not appended.
          if (result && result.code === 'SUBMISSION_CONFLICT') {
            setFormInteractionLocked(true); showPendingSubmission(true); saveDraftNow();
          } else {
            pendingSubmission = null; showPendingSubmission(false); setFormInteractionLocked(false); saveDraftNow();
          }
          showAutoFadeStatus(statusId, result ? result.message : i18n[currentLang].errServer, true);
        }
      })
      .withFailureHandler(function(err) {
        revisionSubmitRunning = false; btn.disabled = false;
        span.textContent = isSingle ? i18n[currentLang].btnSubmitSingle : i18n[currentLang].btnSubmitMulti;
        setFormInteractionLocked(true); showPendingSubmission(true); saveDraftNow();
        showAutoFadeStatus(statusId, revisionT().unresolved, true);
        console.error('Submission confirmation failed:', err);
      })
      .submitJurnalEntry(payload.urgensi, payload.fullName, payload.company, payload.kategori, payload.note,
        payload.photos, payload.eventDate, payload.requestId);
  } catch (err) {
    revisionSubmitRunning = false; btn.disabled = false;
    span.textContent = isSingle ? t.btnSubmitSingle : t.btnSubmitMulti;
    setFormInteractionLocked(!!pendingSubmission); showPendingSubmission(!!pendingSubmission); saveDraftNow();
    showAutoFadeStatus(statusId, pendingSubmission ? revisionT().unresolved : t.errServer, true);
  }
}

  function submitSingleLine() {
    if (pendingSubmission) { retryPendingSubmission(); return; }
    if (isFormSubmissionLocked) return;

    const t = i18n[currentLang];
    const inputVal = normalizeSpaces(singleInput.value);

    if (!inputVal) {
      showAutoFadeStatus('statusSingle', t.errIncomplete, true);
      return;
    }

    if (!selectedPersonSingle || singlePreviewDebounceTimer) {
      clearTimeout(singlePreviewDebounceTimer);
      singlePreviewDebounceTimer = null;
      parseAndPreviewSingle(inputVal);
      if (!selectedPersonSingle && singleMatches.length > 0) {
        const candidate = singleMatches[candidateFocus || 0];
        const needsConfirmation = candidate.companyOnly && singleMatches.length > 1;
        applySelectedCandidate(candidate);
        if (needsConfirmation) return;
      }
    }

    if (!selectedPersonSingle || !selectedPersonSingle.fullName) {
      showAutoFadeStatus('statusSingle', t.errNameNotValid, true);
      return;
    }

    const urgensi = document.getElementById('prevUrgensi').innerText || "🟢 通常";
    const prevKat = document.getElementById('prevKategori').innerText;
    const kategori = (prevKat && prevKat !== t.msgNotDetected) ? prevKat : "日常・近況";
    const prevCat = document.getElementById('prevCatatan').innerText;
    const note = (prevCat && prevCat !== '-') ? prevCat : "";

    if (!note || note.trim() === "") {
      showAutoFadeStatus('statusSingle', t.errIncomplete, true);
      return;
    }

    processPhotosAndSubmit('single', urgensi, selectedPersonSingle.fullName, selectedPersonSingle.company, kategori, note);
  }

  const nameInput = document.getElementById('nameInput');
  const nameList = document.getElementById('nameList');

  nameInput.addEventListener('input', function() {
    const rawVal = this.value;
    const cleanVal = rawVal.replace(/[\s\u3000]{2,}/g, ' ');
    if (rawVal !== cleanVal) {
      this.value = cleanVal;
    }
    const val = cleanVal.trim();

    if (!selectedPersonMulti || selectedPersonMulti.fullName !== val) {
      selectedPersonMulti = null;
    }

    nameList.innerHTML = '';
    currentFocus = -1;

    if (!val) {
      nameList.style.display = 'none';
      return;
    }

    const matches = getFilteredCandidates(val).concat(getReportCompanyCandidates(val));
    if (matches.length === 0) {
      nameList.style.display = 'none';
      return;
    }

    matches.forEach((p) => {
      const item = document.createElement('div');
      item.className = 'autocomplete-item';
      item.innerHTML = reportSubjectSuggestion(p);
      item.addEventListener('click', () => selectPersonMulti(p));
      nameList.appendChild(item);
    });

    nameList.style.display = 'block';
  });

  nameInput.addEventListener('keydown', function(e) {
    if (isFormSubmissionLocked) {
      e.preventDefault();
      return;
    }
    if (e.isComposing || e.keyCode === 229) return;

    if (e.keyCode === 8) {
      if (this.selectionStart === this.selectionEnd) {
        const cursor = this.selectionStart;
        const val = this.value;

        if (cursor > 0) {
          if (val[cursor - 1] === ' ' || val[cursor - 1] === '\u3000') {
            e.preventDefault();
            const newVal = val.slice(0, cursor - 1) + val.slice(cursor);
            this.value = newVal;
            this.setSelectionRange(cursor - 1, cursor - 1);
            this.dispatchEvent(new Event('input'));
            return;
          }

          e.preventDefault();
          let target = cursor - 1;
          while (target > 0 && val[target - 1] !== ' ' && val[target - 1] !== '\u3000') {
            target--;
          }
          const newVal = val.slice(0, target) + val.slice(cursor);
          this.value = newVal;
          this.setSelectionRange(target, target);
          this.dispatchEvent(new Event('input'));
          return;
        }
      }
    }

    let items = nameList.getElementsByClassName('autocomplete-item');
    if (e.keyCode === 40) {
      currentFocus++;
      addActive(items);
    } else if (e.keyCode === 38) {
      currentFocus--;
      addActive(items);
    } else if (e.keyCode === 13) {
      e.preventDefault();
      if (currentFocus > -1 && items[currentFocus]) {
        items[currentFocus].click();
      } else if (items.length > 0) {
        items[0].click();
      }
      document.getElementById('noteInput').focus();
    }
  });

  function addActive(items) {
    if (!items || items.length === 0) return;
    for (let i = 0; i < items.length; i++) items[i].classList.remove('active-item');
    if (currentFocus >= items.length) currentFocus = 0;
    if (currentFocus < 0) currentFocus = items.length - 1;
    items[currentFocus].classList.add('active-item');
    items[currentFocus].scrollIntoView({ block: 'nearest' });
  }

  function selectPersonMulti(p) {
    selectedPersonMulti = p;
    nameInput.value = p.fullName;
    nameList.style.display = 'none';
  }

  document.getElementById('noteInput').addEventListener('keydown', function(e) {
    if (isFormSubmissionLocked) {
      e.preventDefault();
      return;
    }
    if (e.keyCode === 13) submitMultiField();
  });

  function submitMultiField() {
    if (pendingSubmission) { retryPendingSubmission(); return; }
    if (isFormSubmissionLocked) return;

    const t = i18n[currentLang];
    const urgensi = selectedUrgencyValue;
    const kategori = selectedCategoryValue;
    const note = normalizeSpaces(document.getElementById('noteInput').value);

    if (!selectedPersonMulti && nameInput.value) {
      const cleanNameInput = normalizeSpaces(nameInput.value).toLowerCase();
      const found = dbPersons.find(p => p.fullName.toLowerCase() === cleanNameInput);
      selectedPersonMulti = found || reportCompanySubjects.find(subject =>
        subject.key === reportCompanyKey(nameInput.value)
      ) || null;
    }

    if (!selectedPersonMulti) {
      showAutoFadeStatus('statusMulti', t.errNameNotValid, true);
      return;
    }

    if (!note || note === "") {
      showAutoFadeStatus('statusMulti', t.errIncomplete, true);
      return;
    }

    processPhotosAndSubmit('multi', urgensi, selectedPersonMulti.fullName, selectedPersonMulti.company, kategori, note);
  }

  function handleDropZoneClick() {
    if (isFormSubmissionLocked) return;
    if (selectedCompressedPhotos.length >= MAX_PHOTOS_PER_ENTRY) return;
    document.getElementById('photoFileInput').click();
  }

  function setupPhotoUpload() {
    const photoDropZone = document.getElementById('photoDropZone');
    const photoFileInput = document.getElementById('photoFileInput');

    photoDropZone.addEventListener('dragover', function(e) {
      e.preventDefault();
      if (isFormSubmissionLocked) return;
      if (selectedCompressedPhotos.length >= MAX_PHOTOS_PER_ENTRY) return;
      photoDropZone.classList.add('drag-over');
    });
    photoDropZone.addEventListener('dragleave', function() {
      photoDropZone.classList.remove('drag-over');
    });
    photoDropZone.addEventListener('drop', function(e) {
      e.preventDefault();
      if (isFormSubmissionLocked) return;
      photoDropZone.classList.remove('drag-over');
      if (selectedCompressedPhotos.length >= MAX_PHOTOS_PER_ENTRY) return;
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        handlePhotoFiles(e.dataTransfer.files);
      }
    });
    photoFileInput.addEventListener('change', function() {
      if (isFormSubmissionLocked) return;
      if (this.files && this.files.length > 0) handlePhotoFiles(this.files);
      this.value = '';
    });

    renderPhotoThumbnails();
  }

  async function handlePhotoFiles(fileList) {
    const t = i18n[currentLang];
    const files = Array.from(fileList).filter(f => f && f.type && f.type.startsWith('image/'));
    setPhotoWarning('');
    if (files.length === 0) return;

    isProcessingPhotoFiles = true;

    try {
      const remainingSlots = MAX_PHOTOS_PER_ENTRY - selectedCompressedPhotos.length;

      if (remainingSlots <= 0) {
        setPhotoWarning("errPhotoMax");
        return;
      }

      if (files.length > remainingSlots) {
        setPhotoWarning('warnPhotoOver', remainingSlots);
      }

      const filesToCompress = files.slice(0, remainingSlots);

      const singleInp = document.getElementById('singleInput');
      const noteInp = document.getElementById('noteInput');
      if (document.getElementById('modeSingle').style.display !== 'none' && singleInp) {
        singleInp.focus();
      } else if (noteInp) {
        noteInp.focus();
      }

      for (const file of filesToCompress) {
        try {
          const compressed = await compressImageFile(file);
          const uid = 'photo_' + Date.now() + '_' + Math.random().toString(36).substring(2, 9);
          const photoItem = {
            uid: uid,
            base64: compressed.base64,
            previewUrl: compressed.previewUrl,
            mimeType: compressed.mimeType,
            fileId: null,
            url: null,
            status: 'uploading',
            retryCount: 0
          };

          selectedCompressedPhotos.push(photoItem);
          renderPhotoThumbnails();
          performUploadWithAutoRetry(photoItem);
        } catch (err) {
          console.error("Gagal kompres foto:", err);
        }
      }
    } finally {
      isProcessingPhotoFiles = false;
      scheduleDraftSave();
    }
  }

  function performUploadWithAutoRetry(photoItem) {
    const currentFullName = (selectedPersonSingle ? selectedPersonSingle.fullName : (selectedPersonMulti ? selectedPersonMulti.fullName : "Pemagang"));

    google.script.run
      .withSuccessHandler(function(res) {
        const target = selectedCompressedPhotos.find(p => p.uid === photoItem.uid);
        if (!target) { if (res && res.success && res.fileId) google.script.run.removePendingPhoto(res.fileId); return; }

        if (res && res.success) {
          target.status = 'ready';
          target.uploadedAt = Date.now();
          target.url = res.url;
          target.fileId = res.fileId;
          renderPhotoThumbnails();
          syncPhotoUploadWarning();
        } else {
          handleUploadFailure(target, res && res.message);
        }
      })
      .withFailureHandler(function(err) {
        const target = selectedCompressedPhotos.find(p => p.uid === photoItem.uid);
        if (target) handleUploadFailure(target, err && err.message);
      })
      .uploadSinglePhoto({ base64: photoItem.base64, mimeType: photoItem.mimeType }, currentFullName);
  }

  function syncPhotoUploadWarning() {
    const warning = document.getElementById('photoWarningAboveSubmit');
    if (!warning) return;
    const failed = selectedCompressedPhotos.filter(p => p.status === 'error');
    if (!failed.length) {
      warning.hidden = true;
      warning.textContent = '';
      return;
    }
    const heading = currentLang === 'en' ? 'Photo upload failed:' : '写真をアップロードできませんでした：';
    const details = failed.map((p, index) => (index + 1) + '. ' + String(p.lastUploadError || 'Unknown upload error'));
    warning.textContent = heading + '\n' + details.join('\n');
    warning.hidden = false;
  }

  function handleUploadFailure(photoItem, reason) {
    if (reason) photoItem.lastUploadError = String(reason);
    if (photoItem.retryCount < MAX_AUTO_RETRIES) {
      photoItem.retryCount++;
      const backoffMs = Math.pow(2, photoItem.retryCount - 1) * 1000;

      const spinnerEl = document.getElementById('spinner_' + photoItem.uid);
      if (spinnerEl) spinnerEl.style.opacity = '0';

      setTimeout(() => {
        const currentTarget = selectedCompressedPhotos.find(p => p.uid === photoItem.uid);
        if (!currentTarget) return;

        const currentSpinner = document.getElementById('spinner_' + photoItem.uid);
        if (currentSpinner) currentSpinner.style.opacity = '1';

        performUploadWithAutoRetry(currentTarget);
      }, Math.max(backoffMs, 300));
    } else {
      photoItem.status = 'error';
      renderPhotoThumbnails();
      syncPhotoUploadWarning();
    }
  }


  function retryPhotoUploadByUid(uid) {
    if (isFormSubmissionLocked) return;
    const photoItem = selectedCompressedPhotos.find(p => p.uid === uid);
    if (!photoItem || photoItem.status !== 'error') return;

    photoItem.status = 'uploading';
    photoItem.retryCount = 0;
    renderPhotoThumbnails();
    performUploadWithAutoRetry(photoItem);
  }

  function getActiveStatusId() {
    return document.getElementById('modeSingle').style.display !== 'none' ? 'statusSingle' : 'statusMulti';
  }

  function removePhotoAt(idx) {
    if (isFormSubmissionLocked) return;
    const item = selectedCompressedPhotos[idx];
    if(item)draftExpectedPhotoIds=draftExpectedPhotoIds.filter(id=>id!==item.uid);
    if (item && item.fileId) {
      google.script.run.removePendingPhoto(item.fileId);
    }
    selectedCompressedPhotos.splice(idx, 1);
    renderPhotoThumbnails();
  }

  function clearAllPhotos() {
    if (isFormSubmissionLocked) return;
    draftExpectedPhotoIds=[]; draftMissingPhotos=0;
    selectedCompressedPhotos.forEach(item => {
      if (item && item.fileId) {
        google.script.run.removePendingPhoto(item.fileId);
      }
    });
    selectedCompressedPhotos = [];
    setPhotoWarning('');
    document.getElementById('photoFileInput').value = '';
    renderPhotoThumbnails();
  }

  function renderPhotoThumbnails() {
    scheduleDraftSave();
    const t = i18n[currentLang];
    const grid = document.getElementById('photoThumbGrid');
    const countLabel = document.getElementById('photoCountLabel');
    const dropZone = document.getElementById('photoDropZone');
    const fileInput = document.getElementById('photoFileInput');

    if (selectedCompressedPhotos.length === 0) {
      grid.innerHTML = '';
      countLabel.style.display = 'none';
      dropZone.style.display = 'block';
      fileInput.disabled = false;
      return;
    }

    let html = selectedCompressedPhotos.map(function(p, idx) {
      let overlayContentHtml = '';
      let wrapperClass = 'photo-thumb-wrapper';

      if (p.status === 'uploading') {
        wrapperClass += ' is-uploading';
        overlayContentHtml = `
          <div class="photo-upload-spinner-overlay" id="spinner_${p.uid}">
            <div class="photo-spinner-icon"></div>
          </div>`;
      } else if (p.status === 'ready') {
        wrapperClass += ' is-ready';
        overlayContentHtml = `<div class="photo-status-badge-ready" title="Uploaded ✓">✓</div>`;
      } else if (p.status === 'error') {
        wrapperClass += ' is-error';
        overlayContentHtml = `
          <div class="photo-retry-touch-overlay" onclick="retryPhotoUploadByUid('${p.uid}')" title="クリックして再試行 / Tap to retry">
            <svg class="photo-retry-svg-icon" viewBox="0 0 24 24">
              <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"/>
            </svg>
            <span class="photo-retry-label">${escapeHtml(t.lblRetryAction || '再試行')}</span>
          </div>`;
      }

      return `
        <div class="${wrapperClass}" id="card_${p.uid}">
          <img src="${p.previewUrl}" alt="photo ${idx + 1}">
          ${overlayContentHtml}
          <button type="button" class="photo-thumb-remove" title="${escapeHtml(t.removePhoto)}" onclick="removePhotoAt(${idx})">✕</button>
        </div>`;
    }).join('');

    const clearBtnText = (t.btnRemovePhotoLabel || 'すべて\n削除').replace('\n', '<br>');
    html += `
      <div class="photo-clear-card-btn" role="button" tabindex="0" title="${escapeHtml(t.removeAllPhotos)}" onclick="clearAllPhotos()" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();clearAllPhotos();}">
        <span class="photo-clear-icon">🗑️</span>
        <span class="photo-clear-label">${clearBtnText}</span>
      </div>
    `;

    grid.innerHTML = html;

    const isFull = selectedCompressedPhotos.length >= MAX_PHOTOS_PER_ENTRY;
    dropZone.style.display = isFull ? 'none' : 'block';
    fileInput.disabled = isFull;

    countLabel.style.display = 'block';
    countLabel.innerText = t.photoCountTemplate.replace('{count}', selectedCompressedPhotos.length);
  }


  function applyDashboardData(data, followUpsAlreadyRequested = false, photosPending = false) {
    const previousPhotos = lastDashboardData.latestPhotos;
    const previousPhotoCount = lastDashboardData.totalPhotos;
    dashboardDataReady=true;lastDashboardData = data || { attentionList: [], latestActivity: [], latestPhotos: [] };
    if (photosPending) lastDashboardData = {...lastDashboardData,latestPhotos:previousPhotos,totalPhotos:previousPhotoCount};
    if (!followUpsAlreadyRequested) loadRecentFollowUps();
    renderAttentionList(lastDashboardData.attentionList);
    
    if (!photosPending) {
      renderPhotoGallery(lastDashboardData.latestPhotos);
      markMainLoadReady('photos');
    }
    if (Array.isArray(lastDashboardData.latestReports)) {
      latestTop5Summary = lastDashboardData.latestReports;
      renderSummaryTable(latestTop5Summary);
    }
  }

  let jurnalRequestSequence = 0;
  let dashboardRequestSequence = 0;

  function showDashboardPhotoError() {
    const error = escapeHtml(i18n[currentLang].loadError || i18n[currentLang].errServer);
    document.getElementById('photoGallery').innerHTML =
      '<div class="photo-empty" style="grid-column:1 / -1;">'+error+'</div>';
  }

  function finishDashboardPhotos(photoPanel, sequence, preloadThumbnails = false) {
    void photoPanel.then(({value}) => {
      if (sequence !== dashboardRequestSequence) return;
      if (value?.dashboard) {
        if (preloadThumbnails) primeReportThumbnails(value);
        Object.assign(lastDashboardData,value.dashboard);
        renderPhotoGallery(lastDashboardData.latestPhotos);
      } else if (!lastDashboardData.latestPhotos?.length) {
        showDashboardPhotoError();
      }
      markMainLoadReady('photos');
    });
  }
  function applyJurnalPageData(result, isFilterActive) {
    lastJurnalPageResult = result;
    currentPage = result.currentPage;
    if (!Array.isArray(lastDashboardData.latestReports) && !isFilterActive && result.entries && result.entries.length > 0) {
      latestTop5Summary = result.entries.slice(0, 5);
    }
    renderEntriesTable(result.entries);
    renderSummaryTable((Array.isArray(lastDashboardData.latestReports) || latestTop5Summary.length > 0) ? latestTop5Summary : result.entries);
    renderPagination(result.currentPage, result.totalPages);
    updateCountBadge(result);
  }

  function loadJurnalBootstrap() {
    const requestSequence = ++jurnalRequestSequence;
    const dashboardSequence = ++dashboardRequestSequence;
    google.script.run
      .withSuccessHandler(function(result) {
        if (result.today) {
          serverToday = result.today;
          if (!eventDateValue) eventDateValue = serverToday;
          renderEventDate();
        }
        if (dashboardSequence === dashboardRequestSequence) {
          if (result.photoPanel) {
            applyDashboardData(result.dashboard,true,true);
            finishDashboardPhotos(result.photoPanel,dashboardSequence,true);
          } else {
            primeReportThumbnails(result);
            applyDashboardData(result.dashboard,true);
          }
        }
        if (requestSequence !== jurnalRequestSequence) return;
        applyJurnalPageData(result.jurnalPage, false);
        primeReportPage(result.jurnalPage);
        markMainLoadReady("journal");
      })
      .withFailureHandler(function(err) {
        console.error('getJurnalBootstrap failed:', err);
        if (dashboardSequence === dashboardRequestSequence) loadDashboard(true);
        if (requestSequence === jurnalRequestSequence) loadJurnalPage();
      })
      .getJurnalBootstrap(true, true);
  }

  function loadDashboard(followUpsAlreadyRequested = false) {
    invalidateMenuData();
    galleryPageCache = {};
    const sequence = ++dashboardRequestSequence;
    google.script.run
      .withSuccessHandler(function(data) {
        if (sequence !== dashboardRequestSequence) return;
        const {photoPanel,...dashboard} = data || {};
        applyDashboardData(dashboard,followUpsAlreadyRequested,!!photoPanel);
        if (photoPanel) finishDashboardPhotos(photoPanel,sequence);
      })
      .withFailureHandler(function(err) {
        if (sequence !== dashboardRequestSequence) return;
        console.error('getDashboardData failed:', err);
        const failed = escapeHtml(i18n[currentLang].loadError || i18n[currentLang].errServer);
        document.getElementById('attentionList').innerHTML = '<div class="attention-empty">'+failed+'</div>';
        showDashboardPhotoError();
        markMainLoadReady('photos');
      })
      .getDashboardData(true);
  }

  function renderAttentionList(list) {
    const t = i18n[currentLang];
    const el = document.getElementById('attentionList');
    list = (list || []).slice(0, reportPanelDesktop.matches ? 10 : 5);
    if (!list || list.length === 0) {
      el.innerHTML = `<div class="attention-empty">${escapeHtml(t.attentionEmpty)}</div>`;
      return;
    }

    el.innerHTML = '';
    list.forEach(function(item) {
      const isUrgent = item.urgensi.indexOf('緊急') !== -1;
      const card = document.createElement('div');
      card.className = `attention-item ${isUrgent ? 'is-urgent' : ''}`;

      const existingFollowUpHtml = (item.catatanFollowUp && item.catatanFollowUp.trim() !== '')
        ? `<div class="attention-item-followup">↳ <b>${escapeHtml(i18n[currentLang].followSummary)}</b> ${escapeHtml(item.catatanFollowUp)}</div>`
        : '';

      card.innerHTML = `
        <div class="attention-item-top">
          <div style="display:inline-flex; align-items:center; gap:6px; flex-wrap:wrap;">
            <span class="attention-item-name filter-trigger-badge" title="${escapeHtml(item.urgensi)}で絞り込む" onclick="filterByUrgency('${escapeHtml(item.urgensi)}')">${escapeHtml(item.urgensi)}</span>
            <span class="attention-item-name filter-trigger-text" title="${escapeHtml(item.nama)}の全報告を絞り込む" onclick="filterByTrainee('${escapeHtml(item.nama)}')">${escapeHtml(item.nama)}${nationalityFlagHtml(item)}</span>
          </div>
          <span class="attention-item-date"><span class="attention-date">${escapeHtml(item.tanggal)}</span>${item.authorName ? '<span class="attention-author">' + escapeHtml(authorText(item.authorName, false)) + '</span>' : ''}</span>
        </div>
        <div class="attention-item-note">${escapeHtml(item.catatan)}</div>
        
        ${existingFollowUpHtml}
        <div class="attention-actions-row">
          <button type="button" class="btn-resolve-fast" data-id="${escapeHtml(item.id)}">
            <span class="btn-text">${escapeHtml(t.btnResolveQuick)}</span>
            <span class="beam-track"><span class="beam-light"></span></span>
          </button>
          <button type="button" class="btn-followup-trigger" onclick="openFollowUpModalById('${escapeHtml(item.id)}')">
            ${escapeHtml(t.btnFollowUpTrigger)}
          </button>
        </div>
      `;

      const btnResolve = card.querySelector('.btn-resolve-fast');
      attachResolveButtonHandlers(btnResolve, item.id);

      appendCardHistory(card,item);
      el.appendChild(card);
    });
  }

  function attachResolveButtonHandlers(btn, entryId) {
    let pressTimer = null;
    let isLongPressTriggered = false;
    let startX = 0;
    let startY = 0;

    function onPointerDown(e) {
      if (e.button !== undefined && e.button !== 0) return;
      isLongPressTriggered = false;
      startX = e.clientX;
      startY = e.clientY;

      btn.classList.add('is-pressing');

      pressTimer = setTimeout(function() {
        isLongPressTriggered = true;
        btn.classList.remove('is-pressing');
        if (navigator.vibrate) {
          try { navigator.vibrate(40); } catch(err) {}
        }
        openFollowUpModalById(entryId);
      }, 600);
    }

    function onPointerCancel() {
      if (pressTimer) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }
      btn.classList.remove('is-pressing');
    }

    function onPointerUp(e) {
      if (pressTimer) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }
      btn.classList.remove('is-pressing');

      if (isLongPressTriggered) {
        e.preventDefault();
        e.stopPropagation();
        isLongPressTriggered = false;
        return;
      }

      if (e.clientX !== undefined && (Math.abs(e.clientX - startX) > 10 || Math.abs(e.clientY - startY) > 10)) {
        return;
      }

      quickResolveEntry(entryId, btn);
    }

    btn.addEventListener('pointerdown', onPointerDown);
    btn.addEventListener('pointerup', onPointerUp);
    btn.addEventListener('pointerleave', onPointerCancel);
    btn.addEventListener('pointercancel', onPointerCancel);
  }

  function quickResolveEntry(id, btnEl) {
    const t = i18n[currentLang];
    if (btnEl) {
      btnEl.disabled = true;
      const textSpan = btnEl.querySelector('.btn-text');
      if (textSpan) textSpan.innerHTML = '<span class="spinner" style="width:12px;height:12px;"></span>';
    }

    google.script.run
      .withSuccessHandler(function(res) {
        if (res && res.success) {
          loadDashboard();
          loadJurnalPage();
        } else {
          if (btnEl) {
            btnEl.disabled = false;
            const textSpan = btnEl.querySelector('.btn-text');
            if (textSpan) textSpan.innerText = t.btnResolveQuick;
          }
          showAutoFadeStatus('statusSingle', res ? res.message : t.errServer, true);
        }
      })
      .withFailureHandler(function(err) {
        if (btnEl) {
          btnEl.disabled = false;
          const textSpan = btnEl.querySelector('.btn-text');
          if (textSpan) textSpan.innerText = t.btnResolveQuick;
        }
        console.error('setEntryStatus failed:', err);
      })
      .setEntryStatus(id, "完了");
  }

  function openFollowUpModalById(id) {
    changeMenuIntent();
    const list = ((lastDashboardData && lastDashboardData.attentionList) || [])
      .concat(recentFollowUpEntries, (lastDashboardData && lastDashboardData.latestActivity) || [], latestTop5Summary || []);
    let item = list.find(e => e.id === id);

    if (!item && lastJurnalPageResult && lastJurnalPageResult.entries) {
      item = lastJurnalPageResult.entries.find(e => e.id === id);
    }

    if (!item) {
      item = { id: id, nama: '', urgensi: '', tanggal: '', kategori: '', catatan: '', catatanFollowUp: '' };
    }

    currentFollowUpEntry = item;
    updatePackageLabels();

    document.getElementById('fuTraineeName').innerText = `${item.nama || ''} (${item.perusahaan || ''})`;
    const urgencyEl = document.getElementById('fuUrgencyBadge');
    urgencyEl.innerText = item.urgensi || '通常';
    urgencyEl.className = 'badge ' + (item.urgensi.includes('緊急') ? 'badge-urgent' : item.urgensi.includes('注意') ? 'badge-warning' : 'badge-normal');

    document.getElementById('fuMeta').innerText =             (item.tanggal || '') + ' · ' + (item.kategori || '') + (item.recordedAt ? ' · ' + revisionT().recorded + ': ' + item.recordedAt : '');
    
    const origNoteEl = document.getElementById('fuOriginalNote');
    origNoteEl.innerText = item.catatan || '-';
    origNoteEl.style.display = 'block';
    document.getElementById('fuOriginalEditContainer').style.display = 'none';

    const fuNoteInput = document.getElementById('fuNoteInput');
    fuNoteInput.value = '';
    pendingFollowUp = null;
    ['fuNoteInput','fuEventDate','fuTargetStatus'].forEach(id => document.getElementById(id).disabled = false);
    document.getElementById('fuEventDate').value = serverToday || localDateInJapan();
    document.getElementById('fuEventDate').max = serverToday || localDateInJapan();
    document.getElementById('fuTargetStatus').value = item.status === '完了' ? '完了' : '未対応';
    document.getElementById('fuSaveStatus').textContent = '';
    updateRevisionLabels();
    loadFollowUpHistory(item);
    updateFollowSaveButton();

    const fuModal = document.getElementById('followUpModalOverlay');
    fuModal.classList.add('is-open');
    
    requestAnimationFrame(() => {
      fuNoteInput.focus();
      const len = fuNoteInput.value.length;
      fuNoteInput.setSelectionRange(len, len);
    });
  }

  function closeFollowUpModal() {
    if(packageBusy || isSavingDetailNote)return;
    if (isSubmittingFollowUp || pendingFollowUp) {
      document.getElementById("fuSaveStatus").textContent = revisionT().followRetry;
      return;
    }
    followUpHistorySequence++;
    const fuModal = document.getElementById('followUpModalOverlay');
    fuModal.classList.remove('is-open');
    changeMenuIntent();
    if (!document.getElementById('reportsModalOverlay').classList.contains('is-open')) warmMainMenus();
    cancelEditingDetailNote();
    currentFollowUpEntry = null;
    isSubmittingFollowUp = false;
  }

  function handleFollowUpBackdrop(event) {
    if (event.target.id === 'followUpModalOverlay') closeFollowUpModal();
  }

  function startEditingDetailNote(event) {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    const origNoteEl = document.getElementById('fuOriginalNote');
    const editContainer = document.getElementById('fuOriginalEditContainer');
    const editInput = document.getElementById('fuOriginalNoteInput');

    origNoteEl.style.display = 'none';
    editContainer.style.display = 'block';
    document.getElementById('fuOriginalEditHint').textContent = i18n[currentLang].editHint;

    const currentText = (currentFollowUpEntry && currentFollowUpEntry.catatan) ? currentFollowUpEntry.catatan : (origNoteEl.innerText !== '-' ? origNoteEl.innerText : '');
    editInput.value = currentText;
    editInput.focus();
    const len = editInput.value.length;
    editInput.setSelectionRange(len, len);
  }

  function cancelEditingDetailNote() {
    const origNoteEl = document.getElementById('fuOriginalNote');
    const editContainer = document.getElementById('fuOriginalEditContainer');
    if (!origNoteEl || !editContainer) return;
    origNoteEl.style.display = 'block';
    editContainer.style.display = 'none';

    const fuInput = document.getElementById('fuNoteInput');
    if (fuInput) fuInput.focus();
  }

  function saveEditedDetailNote() {
    if (packageBusy || isSavingDetailNote || !currentFollowUpEntry) return;

    const editInput = document.getElementById('fuOriginalNoteInput');
    const newText = normalizeSpaces(editInput.value);

    isSavingDetailNote = true;
    const origNoteEl = document.getElementById('fuOriginalNote');
    const editContainer = document.getElementById('fuOriginalEditContainer');

    google.script.run
      .withSuccessHandler(function(res) {
        isSavingDetailNote = false;
        if (res && res.success) {
          galleryPageCache = {};
          currentFollowUpEntry.catatan = res.catatan;
          origNoteEl.innerText = res.catatan || '-';
          origNoteEl.style.display = 'block';
          editContainer.style.display = 'none';

          if (lastDashboardData && lastDashboardData.attentionList) {
            const found = lastDashboardData.attentionList.find(e => e.id === currentFollowUpEntry.id);
            if (found) found.catatan = res.catatan;
          }

          const fuInput = document.getElementById('fuNoteInput');
          if (fuInput) fuInput.focus();
        } else {
          origNoteEl.style.display = 'block';
          editContainer.style.display = 'none';
          showAutoFadeStatus('statusSingle', res ? res.message : 'Gagal menyimpan detail', true);
        }
      })
      .withFailureHandler(function(err) {
        isSavingDetailNote = false;
        origNoteEl.style.display = 'block';
        editContainer.style.display = 'none';
        console.error('updateReportDetail error:', err);
      })
      .updateReportDetail(currentFollowUpEntry.id, newText);
  }

  document.getElementById('fuOriginalNoteInput').addEventListener('keydown', function(e) {
    if (e.isComposing) return;
    if (e.key === 'Enter') {
      if (e.shiftKey) return;
      e.preventDefault();
      e.stopPropagation();
      saveEditedDetailNote();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancelEditingDetailNote();
    }
  });

  document.getElementById('fuNoteInput').addEventListener('keydown', function(e) {
    if (e.isComposing) return;
    if (e.key === 'Enter') {
      if (e.shiftKey) return;
      e.preventDefault();
      e.stopPropagation();
      submitFollowUpNote();
    }
  });

  function submitFollowUpNote() {
  if (packageBusy || !currentFollowUpEntry || isSubmittingFollowUp) return;
  const note = normalizeSpaces(document.getElementById('fuNoteInput').value);
  if (!note && !pendingFollowUp && document.getElementById('fuTargetStatus').value === currentFollowUpEntry.status) { document.getElementById('fuSaveStatus').textContent = i18n[currentLang].errIncomplete; return; }
  if (!pendingFollowUp) pendingFollowUp = {
    entryId: currentFollowUpEntry.id, id: newSubmissionId(), note: note,
    date: document.getElementById('fuEventDate').value, status: document.getElementById('fuTargetStatus').value
  };
  const payload = pendingFollowUp;
  isSubmittingFollowUp = true;
  document.getElementById('fuBtnSave').disabled = true;
  ['fuNoteInput','fuEventDate','fuTargetStatus'].forEach(id => document.getElementById(id).disabled = true);
  document.getElementById('fuSaveStatus').textContent = '';
  document.getElementById('fuBtnSaveText').textContent = i18n[currentLang].msgSaving;
  google.script.run.withSuccessHandler(result => {
    isSubmittingFollowUp = false; document.getElementById('fuBtnSave').disabled = false;
    if (result && result.success) {
      pendingFollowUp = null; closeFollowUpModal(); loadDashboard(); loadJurnalPage();
      showAutoFadeStatus(getActiveStatusId(), revisionT().followSaved, false);
    } else {
      pendingFollowUp = null;
      ['fuNoteInput','fuEventDate','fuTargetStatus'].forEach(id => document.getElementById(id).disabled = false);
      document.getElementById('fuSaveStatus').textContent = result ? result.message : i18n[currentLang].errServer;
    }
    document.getElementById('fuBtnSaveText').textContent = revisionT().addFollow;
  }).withFailureHandler(() => {
    isSubmittingFollowUp = false; document.getElementById('fuBtnSave').disabled = false;
    document.getElementById('fuBtnSaveText').textContent = revisionT().retry;
    document.getElementById('fuSaveStatus').textContent = revisionT().followRetry;
  }).setEntryStatus(payload.entryId, payload.status, payload.note, payload.date, payload.id);
}

  function renderActivityFeed(list) {
    const t = i18n[currentLang];
    const el = document.getElementById('activityList');
    if (!list || list.length === 0) {
      el.innerHTML = `<div class="activity-empty">${escapeHtml(t.activityEmpty)}</div>`;
      return;
    }

    el.innerHTML = list.map(function(item) {
      const count = (item.fotoUrls && item.fotoUrls.length > 0) ? item.fotoUrls.length : (item.fotoUrl ? 1 : 0);
      const photoBadge = (count > 0)
        ? `<span class="photo-link-icon" role="button" tabindex="0" title="📷 ${count}" onclick="openPhotoViewerForActivityItem('${escapeHtml(item.id)}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();openPhotoViewerForActivityItem('${escapeHtml(item.id)}');}"><span class="photo-icon-emoji">📷</span><span class="photo-sep-x">x</span><span class="photo-count-num">${count}</span></span>`
        : '';
      const safeNote = escapeHtml(item.catatan || '');
      const followupHtml = (item.catatanFollowUp && item.catatanFollowUp.trim() !== '')
        ? `<div class="activity-item-followup-clean">↳ <b>${escapeHtml(i18n[currentLang].followSummary)}</b> ${escapeHtml(item.catatanFollowUp)}</div>`
        : '';

      return `
        <div class="activity-item">
          <div class="activity-item-top">
            <div class="activity-item-header">
              <span class="activity-item-name filter-trigger-badge" title="${escapeHtml(item.urgensi)}で絞り込む" onclick="filterByUrgency('${escapeHtml(item.urgensi)}')">${escapeHtml(item.urgensi)}</span>
              <span class="activity-item-name filter-trigger-text" title="${escapeHtml(item.nama)}の全報告を絞り込む" onclick="filterByTrainee('${escapeHtml(item.nama)}')">${escapeHtml(item.nama)}</span>
              <span class="activity-item-company filter-trigger-text" title="${escapeHtml(item.perusahaan)}の全報告を絞り込む" onclick="filterByCompany('${escapeHtml(item.perusahaan)}')">🏢 ${escapeHtml(item.perusahaan)}</span>
              ${photoBadge}
              <span class="activity-item-category filter-trigger-badge" title="カテゴリ [${escapeHtml(item.kategori)}] で絞り込む" onclick="filterByCategory('${escapeHtml(item.kategori)}')">🏷️ ${escapeHtml(item.kategori)}</span>
            </div>
            <span class="activity-item-date">${escapeHtml(item.tanggal)}${item.authorName ? ' ' + escapeHtml(authorText(item.authorName, false)) : ''}</span>
          </div>
          <div class="activity-item-note-clean">${safeNote}</div>
          
          ${followupHtml}
          <div class="activity-bottom-bar">
            <button type="button" class="btn-reopen-attention" onclick="reopenAttentionEntry('${escapeHtml(item.id)}', this)">
              ${escapeHtml(t.btnReopen)}
            </button>
          </div>
        </div>`;
    }).join('');
  }

  function reopenAttentionEntry(id, btnEl) {
    const t = i18n[currentLang];
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.innerHTML = `<span class="spinner" style="width:11px;height:11px;border-width:2px;border-color:#475569;border-bottom-color:transparent;"></span> 変更中...`;
    }

    google.script.run
      .withSuccessHandler(function(res) {
        if (res && res.success) {
          showAutoFadeStatus('statusSingle', t.msgStatusReopened, false);
          loadDashboard();
          loadJurnalPage();
        } else {
          if (btnEl) {
            btnEl.disabled = false;
            btnEl.innerText = t.btnReopen;
          }
          showAutoFadeStatus('statusSingle', res ? res.message : t.errServer, true);
        }
      })
      .withFailureHandler(function(err) {
        if (btnEl) {
          btnEl.disabled = false;
          btnEl.innerText = t.btnReopen;
        }
        console.error('reopenAttentionEntry failed:', err);
      })
      .setEntryStatus(id, "未対応");
  }

  function renderPhotoGallery(list) {
    const t = i18n[currentLang];
    const el = document.getElementById('photoGallery');
    if (!list || list.length === 0) {
      el.innerHTML = `<div class="photo-empty" style="grid-column: 1 / -1;">${escapeHtml(t.photoEmpty)}</div>`;
      return;
    }

    const containerWidth = el.clientWidth || 400;
    const isCompactLayout = window.matchMedia("(max-width: 1000px)").matches;
    const itemWidth = isCompactLayout ? 76 : 58;
    const gridGap = 6;
    const measuredColumns = Math.max(1, Math.floor((containerWidth + gridGap) / (itemWidth + gridGap)));
    const columnsCount = isCompactLayout ? measuredColumns : Math.min(12, measuredColumns);
    if (!isCompactLayout) el.style.setProperty('--photo-grid-columns', String(columnsCount));
    
    const targetCount = columnsCount * 3;
    const displayList = list.slice(0, targetCount);

    el.innerHTML = displayList.map(function(item, idx) {
      return `
        <div class="photo-thumb" role="button" tabindex="0" title="${escapeHtml(item.nama)} - ${escapeHtml(item.tanggal)}"
             onclick="openPhotoViewerForGallery(${idx})"
             onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();openPhotoViewerForGallery(${idx});}">
          <img ${reportThumbnailAttributes(item.fotoUrl)} loading="lazy" alt="${escapeHtml(item.nama)}">
          <span class="photo-thumb-caption">${escapeHtml(item.nama)}</span>
          ${authorLabel(item.uploaderName || item.authorName, true)}
        </div>`;
    }).join('');
    observeReportThumbnails(el);
  }

  window.addEventListener('resize', debounce(function() {
    if (dashboardDataReady && lastDashboardData.latestPhotos) {
      renderPhotoGallery(lastDashboardData.latestPhotos);
    }
  }, 250));

  let viewerPhotos = [];
  let viewerIndex = 0;
  let zoomLevel = 1;
  let panX = 0;
  let panY = 0;
  let isDraggingPhoto = false;
  let wasDraggingPhoto = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragIgnoreTimer = null;

  window.addEventListener('click', function(e) {
    if (wasDraggingPhoto) {
      e.stopImmediatePropagation();
      e.stopPropagation();
      e.preventDefault();
      wasDraggingPhoto = false;
    }
  }, true);

  function openPhotoViewer(photos, startIndex) {
    if (!photos || photos.length === 0) return;
    viewerPhotos = photos;
    viewerIndex = Math.max(0, Math.min(startIndex || 0, photos.length - 1));
    resetZoom();
    document.getElementById('photoViewerOverlay').classList.add('is-open');
    renderPhotoViewer();
  }

  function closePhotoViewer() {
    changeMenuIntent();
    setTimeout(() => {
      if (document.getElementById("galleryModalOverlay").classList.contains("is-open")) {
        const result=galleryPageCache[galleryCurrentPage];if(result)warmGallerySteps(result);
      } else if (!document.getElementById("reportsModalOverlay").classList.contains("is-open")) warmMainMenus();
    },0);
    originalViewerRequest++; viewerPrefetchSequence++; 
    document.getElementById('photoViewerOverlay').classList.remove('is-open');
    document.getElementById('photoViewerImg').src = '';
    resetZoom();
    viewerPhotos = [];
    viewerIndex = 0;
  }

  function viewerGoTo(idx) {
    if (idx < 0 || idx >= viewerPhotos.length) return;
    viewerIndex = idx;
    resetZoom();
    renderPhotoViewer();
  }

  function resetZoom() {
    zoomLevel = 1;
    panX = 0;
    panY = 0;
    applyZoomTransform();
  }

  function applyZoomTransform() {
    const img = document.getElementById('photoViewerImg');
    if (!img) return;
    if (zoomLevel <= 1) {
      zoomLevel = 1;
      panX = 0;
      panY = 0;
      img.style.transform = '';
      img.classList.remove('is-zoomed', 'is-dragging');
    } else {
      img.style.transform = `translate(${panX}px, ${panY}px) scale(${zoomLevel})`;
      img.classList.add('is-zoomed');
    }
    const imageBox = document.getElementById('photoImgBox');
    if (imageBox) imageBox.classList.toggle('is-zoom-viewport', zoomLevel > 1);
    if (zoomLevel > 1) img.draggable = false;
    updateViewerZoomHint();
    syncViewerInfoWidth();
  }

  window.addEventListener('resize', syncViewerInfoWidth);

  function setupViewerZoomPan() {
    const box = document.getElementById('photoImgBox');
    const img = document.getElementById('photoViewerImg');
    if (!box || !img) return;
    let photoMouseInput = true;
    img.draggable = zoomLevel <= 1;
    img.addEventListener('pointerdown', event => {
      photoMouseInput = event.pointerType === 'mouse';
      img.draggable = photoMouseInput && zoomLevel <= 1;
    }, true);
    img.addEventListener('dragstart', event => {
      if (!photoMouseInput || zoomLevel > 1) { event.preventDefault(); return; }
      attachViewerDragPayload(event,img);
      wasDraggingPhoto = true;
      if (dragIgnoreTimer) clearTimeout(dragIgnoreTimer);
    });
    img.addEventListener('dragend', () => {
      dragIgnoreTimer = setTimeout(() => { wasDraggingPhoto = false; }, 400);
    });

    box.addEventListener('dblclick', function(e) {
      e.preventDefault();
      e.stopPropagation();
      if (performance.now() - lastTouchAt < 800) return;
      if (zoomLevel > 1) {
        resetZoom();
      } else {
        zoomLevel = 2.5;
        panX = 0;
        panY = 0;
        applyZoomTransform();
      }
    });

    box.addEventListener('wheel', function(e) {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.25 : -0.25;
      const prevZoom = zoomLevel;
      zoomLevel = Math.max(1, Math.min(5, zoomLevel + delta));
      if (zoomLevel === 1) {
        panX = 0;
        panY = 0;
      } else if (prevZoom !== zoomLevel) {
        panX = panX * (zoomLevel / prevZoom);
        panY = panY * (zoomLevel / prevZoom);
      }
      applyZoomTransform();
    }, { passive: false });

    let capturedPointer = null;
    function finishPhotoDrag() {
      isDraggingPhoto = false;
      img.classList.remove('is-dragging');
      const pointer = capturedPointer;
      capturedPointer = null;
      if (pointer !== null && img.hasPointerCapture(pointer)) img.releasePointerCapture(pointer);
      if (wasDraggingPhoto) {
        if (dragIgnoreTimer) clearTimeout(dragIgnoreTimer);
        dragIgnoreTimer = setTimeout(() => { wasDraggingPhoto = false; }, 400);
      }
    }
    img.addEventListener('pointerdown', function(e) {
      if (zoomLevel <= 1 || e.button !== 0) return;
      capturedPointer = e.pointerId;
      img.setPointerCapture(e.pointerId);
      isDraggingPhoto = true;
      wasDraggingPhoto = false;
      dragStartX = e.clientX - panX;
      dragStartY = e.clientY - panY;
      img.classList.add('is-dragging');
    });
    img.addEventListener('pointermove', function(e) {
      if (!isDraggingPhoto || e.pointerId !== capturedPointer) return;
      if (e.pointerType === 'mouse' && !(e.buttons & 1)) { finishPhotoDrag(); return; }
      if (zoomLevel <= 1) { finishPhotoDrag(); return; }
      const newPanX = e.clientX - dragStartX;
      const newPanY = e.clientY - dragStartY;
      if (Math.abs(newPanX - panX) > 3 || Math.abs(newPanY - panY) > 3) wasDraggingPhoto = true;
      panX = newPanX;
      panY = newPanY;
      applyZoomTransform();
    });
    ['pointerup','pointercancel','lostpointercapture'].forEach(type => img.addEventListener(type, finishPhotoDrag));
    window.addEventListener('blur', finishPhotoDrag);
    document.addEventListener('visibilitychange', () => { if (document.hidden) finishPhotoDrag(); });

    let tapStart = null, lastTap = null, lastTouchAt = -Infinity;
    box.addEventListener('touchstart', e => {
      lastTouchAt = performance.now();
      if (e.touches.length !== 1) {tapStart=null;lastTap=null;return;}
      const touch=e.touches[0];
      tapStart={x:touch.clientX,y:touch.clientY,time:lastTouchAt};
    }, {passive:true,capture:true});
    box.addEventListener('touchend', e => {
      lastTouchAt=performance.now();
      if (!tapStart || e.touches.length || !e.changedTouches.length) return;
      const touch=e.changedTouches[0];
      const now=lastTouchAt;
      const moved=Math.hypot(touch.clientX-tapStart.x,touch.clientY-tapStart.y);
      if (moved<12 && now-tapStart.time<350) {
        if (lastTap && now-lastTap.time<400 && Math.hypot(touch.clientX-lastTap.x,touch.clientY-lastTap.y)<30) {
          e.preventDefault();
          lastTap=null; wasDraggingPhoto=false;
          if (zoomLevel>1) resetZoom();
          else {zoomLevel=2.5;panX=0;panY=0;applyZoomTransform();}
        } else lastTap={time:now,x:touch.clientX,y:touch.clientY};
      } else lastTap=null;
      tapStart=null;
    }, {passive:false,capture:true});
    box.addEventListener('touchcancel', () => {tapStart=null;lastTap=null;}, {passive:true,capture:true});
    const thumbsDeck = document.getElementById('photoViewerThumbs');
    if (thumbsDeck) {
      let thumbDrag=null, suppressThumbClickUntil=0;
      thumbsDeck.addEventListener('dragstart', e => e.preventDefault());
      thumbsDeck.addEventListener('pointerdown', e => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        thumbDrag={id:e.pointerId,x:e.clientX,y:e.clientY,stepped:false};
      });
      thumbsDeck.addEventListener('pointermove', e => {
        if (!thumbDrag || e.pointerId !== thumbDrag.id) return;
        if (e.pointerType==='mouse' && !(e.buttons&1)) {thumbDrag=null;return;}
        const dx=e.clientX-thumbDrag.x;
        if (Math.abs(dx)<8) return;
        e.preventDefault();
        if (!thumbsDeck.hasPointerCapture(e.pointerId)) thumbsDeck.setPointerCapture(e.pointerId);
        suppressThumbClickUntil=performance.now()+500;
        if (Math.abs(dx)<28) return;
        thumbDrag.stepped=true;
        suppressThumbClickUntil=performance.now()+500;
        viewerGoTo(viewerIndex+(dx<0?1:-1));
        thumbDrag.x=e.clientX;
      });
      const endThumbDrag=() => {
        if (!thumbDrag) return;
        const id=thumbDrag.id;
        if (thumbDrag.stepped) suppressThumbClickUntil=performance.now()+500;
        thumbDrag=null;
        if (thumbsDeck.hasPointerCapture(id)) thumbsDeck.releasePointerCapture(id);
      };
      ['pointerup','pointercancel','lostpointercapture'].forEach(type=>thumbsDeck.addEventListener(type,endThumbDrag));
      window.addEventListener('blur',endThumbDrag);
      thumbsDeck.addEventListener('click', e => {
        if (performance.now()<suppressThumbClickUntil) {e.preventDefault();e.stopImmediatePropagation();}
      },true);
      let wheelAmount = 0, wheelDirection = 0, lastWheelAt = 0, lastStepAt = -Infinity;
      thumbsDeck.addEventListener('wheel', function(e) {
        e.preventDefault();
        e.stopPropagation();
        const raw = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        if (!raw) return;
        const now = performance.now();
        const direction = Math.sign(raw);
        if (now - lastWheelAt > 250 || direction !== wheelDirection) wheelAmount = 0;
        lastWheelAt = now;
        wheelDirection = direction;
        if (now - lastStepAt < 50) { wheelAmount = 0; return; }
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? thumbsDeck.clientWidth : 1;
        wheelAmount += Math.min(10, Math.abs(raw * unit));
        if (wheelAmount >= 10) {
          viewerGoTo(viewerIndex + direction);
          wheelAmount = 0;
          lastStepAt = now;
        }
      }, { passive: false });
    }
  }

  function handleViewerGlobalClick(event) {
    if (isViewerExitPoint(event)) closePhotoViewer();
  }
  function handleViewerBackdropClick(event) {
    if (event.target.id === 'photoViewerOverlay' && isViewerExitPoint(event)) closePhotoViewer();
  }

  function prefetchAdjacentViewerPhotos() { prepareViewerNeighbors(); }

  function renderPhotoViewer() {
    const t = i18n[currentLang];
    const total = viewerPhotos.length;
    const item = viewerPhotos[viewerIndex];
    if (!item) return;

    document.getElementById('photoViewerCounter').innerText = t.viewerCounterTemplate
      .replace('{i}', viewerIndex + 1)
      .replace('{n}', total);

    const imgEl = document.getElementById('photoViewerImg');
    loadOriginalViewerPhoto(item.url);
    imgEl.alt = item.nama || '';

    const prevBtn = document.getElementById('photoViewerPrevBtn');
    const nextBtn = document.getElementById('photoViewerNextBtn');

    if (total <= 1) {
      prevBtn.classList.add('is-hidden');
      nextBtn.classList.add('is-hidden');
    } else {
      prevBtn.classList.toggle('is-hidden', viewerIndex <= 0);
      nextBtn.classList.toggle('is-hidden', viewerIndex >= total - 1);
    }

    document.getElementById('photoViewerName').innerHTML = escapeHtml(item.nama || '') + nationalityFlagHtml(item);

    const metaParts = [];
    if (item.tanggal) metaParts.push(item.tanggal);
    if (item.uploaderName || item.authorName) metaParts.push(authorText(item.uploaderName || item.authorName, true));
    if (item.kategori) metaParts.push(item.kategori);
    document.getElementById('photoViewerMeta').innerText = metaParts.join(' · ');

    const noteEl = document.getElementById('photoViewerNote');
    if (item.catatan && item.catatan.trim() !== '') {
      noteEl.innerText = item.catatan;
      noteEl.style.display = 'block';
    } else {
      noteEl.style.display = 'none';
    }

    renderStackedThumbDeck(total);
    syncViewerInfoWidth();
    prefetchAdjacentViewerPhotos();
  }

  function onViewerImageLoaded(img) {
    syncViewerInfoWidth();
  }

  function syncViewerInfoWidth() {
    requestAnimationFrame(() => {
      const img = document.getElementById('photoViewerImg');
      const prevBtn = document.getElementById('photoViewerPrevBtn');
      const nextBtn = document.getElementById('photoViewerNextBtn');
      const infoBox = document.getElementById('photoViewerInfo');
      const middleRow = document.getElementById('photoStageMiddleRow');
      if (!img) return;

      const renderedW = img.clientWidth || img.offsetWidth;
      const renderedH = img.clientHeight || img.offsetHeight;
      const screenW = window.innerWidth || document.documentElement.clientWidth;
      const frame = document.querySelector('.photo-viewer-frame');
      if (frame) {
        const frameRect = frame.getBoundingClientRect();
        const imageRect = img.getBoundingClientRect();
        if (prevBtn) prevBtn.style.width = screenW <= 1000 ? '50px' : (imageRect.left - frameRect.left > 145 ? 140 : 70) + 'px';
        if (nextBtn) nextBtn.style.width = screenW <= 1000 ? '50px' : (frameRect.right - imageRect.right > 145 ? 140 : 70) + 'px';
      }

      if (middleRow) {
        const needsOverlay = (screenW - renderedW) < 176;
        middleRow.classList.toggle('is-overlay-nav', needsOverlay);
      }

      if (renderedH > 30) {
        if (prevBtn) prevBtn.style.height = renderedH + 'px';
        if (nextBtn) nextBtn.style.height = renderedH + 'px';
      }

      if (infoBox && renderedW > 50) {
        infoBox.style.width = renderedW + 'px';
      }
    });
  }

  function renderStackedThumbDeck(total) {
    const thumbsContainer = document.getElementById('photoViewerThumbs');
    if (total <= 1) {
      thumbsContainer.innerHTML = '';
      thumbsContainer.style.display = 'none';
      return;
    }
    thumbsContainer.style.display = 'flex';

    const isMobile = (window.innerWidth || document.documentElement.clientWidth) < 600;
    const radius = isMobile ? 180 : 230;
    const angleStepDeg = isMobile ? 15.5 : 14;

    let html = '';
    for (let i = 0; i < total; i++) {
      const p = viewerPhotos[i];
      const dist = i - viewerIndex;
      const absDist = Math.abs(dist);

      let opacity = 1;
      let scale = 1;
      let rotateY = 0;
      let translateZ = 0;
      let translateX = 0;
      let zIndex = 50 - absDist;

      if (dist === 0) {
        scale = 1.18;
        rotateY = 0;
        translateX = 0;
        translateZ = 0;
        opacity = 1;
        zIndex = 50;
      } else {
        const thetaDeg = dist * angleStepDeg;
        const thetaRad = (thetaDeg * Math.PI) / 180;

        translateX = Math.round(radius * Math.sin(thetaRad));
        translateZ = Math.round(radius * (Math.cos(thetaRad) - 1));
        rotateY = thetaDeg;
        scale = Math.max(0.68, 1 - absDist * 0.07);

        if (absDist <= 4) {
          opacity = Math.max(0.45, 0.95 - absDist * 0.12);
        } else if (absDist <= 6) {
          opacity = Math.max(0.12, 0.45 - (absDist - 4) * 0.15);
        } else {
          opacity = 0;
        }
      }

      const pointerEvents = (absDist > 5 || opacity <= 0.08) ? 'none' : 'auto';
      const transform = `translate(-50%, -50%) translateX(${translateX}px) translateZ(${translateZ}px) rotateY(${rotateY}deg) scale(${scale})`;

      html += `
        <button type="button"
          class="photo-viewer-thumb-item${dist === 0 ? ' is-active' : ''}"
          style="transform: ${transform}; opacity: ${opacity}; z-index: ${zIndex}; pointer-events: ${pointerEvents};"
          onclick="viewerGoTo(${i})"
          aria-label="Photo ${i + 1}">
          <img ${reportThumbnailAttributes(p.url)} alt="">
        </button>`;
    }
    thumbsContainer.innerHTML = html;
    observeReportThumbnails(thumbsContainer);
  }

  document.addEventListener('keydown', function(e) {
    const overlay = document.getElementById('photoViewerOverlay');
    if (overlay && overlay.classList.contains('is-open')) {
      if (e.key === 'Escape') {
        closePhotoViewer();
      } else if (e.key === 'ArrowLeft' || e.key === 'Backspace') {
        e.preventDefault();
        viewerGoTo(viewerIndex - 1);
      } else if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        viewerGoTo(viewerIndex + 1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        viewerGoTo(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        viewerGoTo(viewerPhotos.length - 1);
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        zoomLevel = Math.min(5, zoomLevel + 0.5);
        applyZoomTransform();
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        zoomLevel = Math.max(1, zoomLevel - 0.5);
        if (zoomLevel === 1) { panX = 0; panY = 0; }
        applyZoomTransform();
      } else if (e.key === '0') {
        e.preventDefault();
        resetZoom();
      }
      return;
    }

    const todoOverlay = document.getElementById('todoModalOverlay');
    if (todoOverlay && todoOverlay.classList.contains('is-open')) {
      if (e.key === 'Escape') closeTodoModal();
      return;
    }

    const fuOverlay = document.getElementById('followUpModalOverlay');
    if (fuOverlay && fuOverlay.classList.contains('is-open')) {
      if (e.key === 'Escape') closeFollowUpModal();
      return;
    }

    const galleryOverlay = document.getElementById('galleryModalOverlay');
    if (galleryOverlay && galleryOverlay.classList.contains('is-open')) {
      if (e.key === 'Escape') closeGalleryModal();
      return;
    }

    const reportsOverlay = document.getElementById('reportsModalOverlay');
    if (reportsOverlay && reportsOverlay.classList.contains('is-open')) {
      if (e.key === 'Escape') closeReportsModal();
      return;
    }
  });

  function openPhotoViewerForEntry(id) {
    const entries = (lastJurnalPageResult && lastJurnalPageResult.entries) || [];
    const entry = entries.find(function(e) { return e.id === id; });
    if (!entry) return;
    const urls = (entry.fotoUrls && entry.fotoUrls.length > 0) ? entry.fotoUrls : (entry.fotoUrl ? [entry.fotoUrl] : []);
    if (urls.length === 0) return;
    const photos = urls.map(function(u) {
      return { url: u, nama: entry.nama, tanggal: entry.tanggal, kategori: entry.kategori, catatan: entry.catatan };
    });
    openPhotoViewer(photos, 0);
  }

  function openPhotoViewerForActivityItem(id) {
    const list = (lastDashboardData && lastDashboardData.latestActivity) || [];
    const entry = list.find(function(e) { return e.id === id; });
    if (!entry) return;
    const urls = (entry.fotoUrls && entry.fotoUrls.length > 0) ? entry.fotoUrls : (entry.fotoUrl ? [entry.fotoUrl] : []);
    if (urls.length === 0) return;
    const photos = urls.map(function(u) {
      return { url: u, nama: entry.nama, tanggal: entry.tanggal, kategori: entry.kategori, catatan: entry.catatan };
    });
    openPhotoViewer(photos, 0);
  }

  function openPhotoViewerForGallery(idx) {
    const list = (lastDashboardData && lastDashboardData.latestPhotos) || [];
    if (!list[idx]) return;
    const photos = list.map(function(item) {
      return { url: item.fotoUrl, nama: item.nama, nationality: item.nationality, authorName: item.authorName, tanggal: item.tanggal, kategori: item.kategori, catatan: item.catatan };
    });
    openPhotoViewer(photos, idx);
  }

  let currentGalleryPhotos = [];

  function openGalleryModal() {
    changeMenuIntent();
    const gModal = document.getElementById('galleryModalOverlay');
    gModal.classList.add('is-open');
    galleryCurrentPage = 1;
    loadGalleryPage(1);
  }

  function closeGalleryModal() {
    changeMenuIntent();
    warmMainMenus();
    const gModal = document.getElementById('galleryModalOverlay');
    gModal.classList.remove('is-open');
  }

  function handleGalleryModalBackdrop(event) {
    if (event.target.id === 'galleryModalOverlay') closeGalleryModal();
  }

  function changeGalleryPage(delta) {
    const target = galleryCurrentPage + delta;
    if (target < 1 || target > galleryTotalPages) return;
    loadGalleryPage(target);
  }

  function prefetchNextGalleryPage() { /* Sequenced by warmGallerySteps. */ }

  function applyGalleryPageData(result) {
    const grid = document.getElementById('galleryModalGrid');
    galleryCurrentPage = result.currentPage;
    galleryTotalPages = result.totalPages;
    currentGalleryPhotos = result.photos || [];

    const pageNumEl = document.getElementById('galleryPageNum');
    const pageCountEl = document.getElementById('galleryPageCount');
    if (pageNumEl && pageCountEl) {
      pageNumEl.innerText = `${galleryCurrentPage} / ${galleryTotalPages}`;
      pageCountEl.innerText = ` (${result.totalPhotos} 枚)`;
    } else {
      document.getElementById('galleryPageIndicator').innerText = `${galleryCurrentPage} / ${galleryTotalPages} (${result.totalPhotos} 枚)`;
    }

    document.getElementById('btnGalleryPrev').disabled = (galleryCurrentPage <= 1);
    document.getElementById('btnGalleryNext').disabled = (galleryCurrentPage >= galleryTotalPages);

    if (currentGalleryPhotos.length === 0) {
      grid.innerHTML = '<div style="grid-column: 1 / -1; text-align:center; padding: 40px; color:#94a3b8;">写真はまだありません。</div>';
      return;
    }

    grid.innerHTML = currentGalleryPhotos.map(function(item, idx) {
      return `
        <div class="gallery-photo-thumb" role="button" tabindex="0" title="${escapeHtml(item.nama)} - ${escapeHtml(item.tanggal)}"
             onclick="openViewerFromGalleryModal(${idx})"
             onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();openViewerFromGalleryModal(${idx});}">
          <div class="gallery-photo-img-wrap">
            <img class="gallery-main-img" ${reportThumbnailAttributes(item.fotoUrl)} loading="lazy" alt="${escapeHtml(item.nama)}">
          </div>
          <span class="gallery-photo-caption">${escapeHtml(item.nama)}</span>
        </div>`;
    }).join('');

    observeReportThumbnails(grid);
    warmGallerySteps(result);
  }

  function loadGalleryPage(page) {
    const intent=changeMenuIntent(),epoch=menuDataEpoch;
    const grid=document.getElementById('galleryModalGrid');
    if(galleryPageCache[page]&&Date.now()-(galleryPreparedAt.get(page)||0)<60000) {applyGalleryPageData(galleryPageCache[page]);return;}
    grid.textContent=currentLang==='ja'?'写真データを読み込み中…':'Loading photos…';
    getPreparedGalleryPage(page).then(result=>{
      if(intent!==menuIntent||epoch!==menuDataEpoch||!result)return;
      applyGalleryPageData(result);
    }).catch(()=>{if(intent===menuIntent)grid.textContent=currentLang==='ja'?'写真を読み込めませんでした。':'Could not load photos.';});
  }

  function openViewerFromGalleryModal(idx) {
    if (!currentGalleryPhotos[idx]) return;
    const photos = currentGalleryPhotos.map(function(item) {
      return { url: item.fotoUrl, nama: item.nama, nationality: item.nationality, authorName: item.authorName, tanggal: item.tanggal, kategori: item.kategori, catatan: item.catatan };
    });
    openPhotoViewer(photos, idx);
  }

  let reportsFeed = '';
  const reportPanelDesktop = window.matchMedia('(min-width: 1001px)');

  function setReportsFeed(feed) {
    reportsFeed = feed === 'attention' || feed === 'followups' ? feed : '';
    const overlay = document.getElementById('reportsModalOverlay');
    overlay.dataset.feed = reportsFeed;
    document.getElementById('reportsModalControls').hidden = Boolean(reportsFeed);
    document.getElementById('reportsFiltersDetails').hidden = reportsFeed === 'followups';
    updateReportsFeedTitle();
  }

  function updateReportsFeedTitle() {
    const language = i18n[currentLang];
    document.getElementById('lblRecentTitle').textContent = reportsFeed === 'attention'
      ? language.attentionTitle : reportsFeed === 'followups' ? language.activityTitle : language.lblRecentTitle;
  }

  function openReportPanelFeed(feed) {
    openReportsModal(true, feed);
  }

function openReportsModal(resetFilters = true, feed) {
    changeMenuIntent();
    const rModal = document.getElementById('reportsModalOverlay');
    setReportsFeed(feed === undefined && !resetFilters && rModal.classList.contains('is-open') ? reportsFeed : feed);
    if (resetFilters) resetAllFilters();
    rModal.classList.add('is-open');
    prepareReportsModal();
  }

  function closeReportsModal() {
    if(packageBusy)return;
    reportsSelecting=false;resetReportSelection();closeReportMenus();
    changeMenuIntent();
    warmMainMenus();
    const rModal = document.getElementById('reportsModalOverlay');
    rModal.classList.remove('is-open');
    setReportsFeed('');
    syncReportsScrollLock();if(reportsPreviousFocus&&reportsPreviousFocus.isConnected)reportsPreviousFocus.focus({preventScroll:true});
  }

  function handleReportsModalBackdrop(event) {
    if (event.target.id === 'reportsModalOverlay') closeReportsModal();
  }

  function renderSummaryTable(entries) {
    summaryMenuEntries=entries||[];
    const tbody = document.getElementById('summaryTableBody');
    if (!tbody) return;

    if (!entries || entries.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding:16px; color:#94a3b8;">データがありません</td></tr>';
      return;
    }

    const top5 = entries.slice(0, 5);
    let html = '';
    top5.forEach(item => {
      let badgeClass = 'badge-normal';
      if (item.urgensi.includes('注意')) badgeClass = 'badge-warning';
      if (item.urgensi.includes('緊急')) badgeClass = 'badge-urgent';

      const urls = (item.fotoUrls && item.fotoUrls.length > 0) ? item.fotoUrls : (item.fotoUrl ? [item.fotoUrl] : []);
      const count = urls.length;
      const photoIcon = count > 0
        ? `<span class="photo-link-icon" role="button" tabindex="0" title="📷 ${count}" onclick="openPhotoViewerForEntry('${escapeHtml(item.id)}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();openPhotoViewerForEntry('${escapeHtml(item.id)}');}"><span class="photo-icon-emoji">📷</span><span class="photo-sep-x">x</span><span class="photo-count-num">${count}</span></span>`
        : '';

      const followupText = reportActionsHtml(item);

      html += `<tr class="summary-row">
        <td class="summary-td-urgency" style="padding:10px; border-bottom:1px solid var(--border-color); vertical-align:top; white-space:nowrap;">
          <span class="badge ${badgeClass} filter-trigger-badge" title="${escapeHtml(item.urgensi)}で絞り込む" onclick="filterByUrgency('${escapeHtml(item.urgensi)}')">${escapeHtml(item.urgensi)}</span>
          <span class="company-cell report-date">${escapeHtml(item.tanggal)}</span>${item.authorName ? '<span class="report-author-desktop">' + escapeHtml(authorText(item.authorName, false)) + '</span>' : ''}
        </td>
        <td class="summary-td-name" style="padding:10px; border-bottom:1px solid var(--border-color); vertical-align:top;">
          <div style="display:inline-flex; align-items:center; gap:3px;">
            <b class="filter-trigger-text" title="${escapeHtml(item.nama)}の全報告を絞り込む" onclick="filterByTrainee('${escapeHtml(item.nama)}')">${escapeHtml(item.nama)}${nationalityFlagHtml(item)}</b><span class="photo-icon-name">${photoIcon}</span>
          </div>
          <span class="company-cell filter-trigger-text" title="${escapeHtml(item.perusahaan)}の全報告を絞り込む" onclick="filterByCompany('${escapeHtml(item.perusahaan)}')">🏢 ${escapeHtml(item.perusahaan)}</span>
        </td>
        <td class="summary-td-category" style="padding:10px; border-bottom:1px solid var(--border-color); vertical-align:top; white-space:nowrap;">
          <b class="filter-trigger-text" title="カテゴリ [${escapeHtml(item.kategori)}] で絞り込む" onclick="filterByCategory('${escapeHtml(item.kategori)}')">${escapeHtml(item.kategori)}</b><span class="photo-icon-category">${photoIcon}</span>
        </td>
        <td class="summary-td-detail" style="padding:10px; border-bottom:1px solid var(--border-color); vertical-align:top; line-height:1.45;">
          ${escapeHtml(item.catatan)}
          
          ${followupText}
          <div class="summary-report-actions">${item.authorName ? '<span class="report-author-mobile">' + escapeHtml(authorText(item.authorName, false)) + '</span>' : ''}${reportMenuMarkup(item)}</div>
        </td>
      </tr>`;
    });
    tbody.innerHTML = html;
  }

  function renderEntriesTable(entries) {
    const t = i18n[currentLang];
    const tbody = document.getElementById('recentTableBody');
    reportsPageEntries=entries||[];reportsSelected=new Set([...reportsSelected].filter(id=>reportsPageEntries.some(e=>e.id===id)));updateReportsControls();

    if (!entries || entries.length === 0) {
      tbody.innerHTML = `<tr><td colspan="4" style="text-align:center; padding: 20px; color:#94a3b8;">${escapeHtml(t.msgNoData)}</td></tr>`;
      return;
    }

    let html = '';
    entries.forEach(item => {
      let badgeClass = 'badge-normal';
      if (item.urgensi.includes('注意')) badgeClass = 'badge-warning';
      if (item.urgensi.includes('緊急')) badgeClass = 'badge-urgent';

      const urls = (item.fotoUrls && item.fotoUrls.length > 0) ? item.fotoUrls : (item.fotoUrl ? [item.fotoUrl] : []);
      const count = urls.length;
      const photoIcon = count > 0
        ? `<span class="photo-link-icon" role="button" tabindex="0" title="📷 ${count}" onclick="openPhotoViewerForEntry('${escapeHtml(item.id)}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();openPhotoViewerForEntry('${escapeHtml(item.id)}');}"><span class="photo-icon-emoji">📷</span><span class="photo-sep-x">x</span><span class="photo-count-num">${count}</span></span>`
        : '';

      const followupText = reportActionsHtml(item);

      html += `<tr>
        <td class="report-cell-urgency">${reportsFeed ? '' : reportSelectMarkup(item)}
          <span class="badge ${badgeClass} filter-trigger-badge" title="${escapeHtml(item.urgensi)}で絞り込む" onclick="filterByUrgency('${escapeHtml(item.urgensi)}')">${escapeHtml(item.urgensi)}</span>
          <span class="company-cell">${escapeHtml(item.tanggal)}${item.authorName ? ' · ' + escapeHtml(authorText(item.authorName, false)) : ''}</span>
        </td>
        <td class="report-cell-person">
          <div style="display:inline-flex; align-items:center;">
            <b class="filter-trigger-text" title="${escapeHtml(item.nama)}で絞り込む" onclick="filterByTrainee('${escapeHtml(item.nama)}')">${escapeHtml(item.nama)}${nationalityFlagHtml(item)}</b><span class="photo-icon-name">${photoIcon}</span>
          </div>
          <span class="company-cell filter-trigger-text" title="${escapeHtml(item.perusahaan)}で絞り込む" onclick="filterByCompany('${escapeHtml(item.perusahaan)}')">🏢 ${escapeHtml(item.perusahaan)}</span>
        </td>
        <td class="report-cell-category">
          <b class="filter-trigger-text" title="カテゴリ [${escapeHtml(item.kategori)}] で絞り込む" onclick="filterByCategory('${escapeHtml(item.kategori)}')">${escapeHtml(item.kategori)}</b><span class="photo-icon-category">${photoIcon}</span>
        </td>
        <td class="report-cell-note">
          <span class="report-note-text">${escapeHtml(item.catatan)}</span>
          
          ${followupText}
          <div class="reports-row-actions">${item.authorName ? '<span class="report-author-mobile">' + escapeHtml(authorText(item.authorName, false)) + '</span>' : ''}${reportsFeed === 'followups' ? '' : reportMenuMarkup(item)}</div>
        </td>
      </tr>`;
    });
    tbody.innerHTML = html;
    syncReportSelection();
  }

  function updateCountBadge(result) {
    const t = i18n[currentLang];
    const text = t.countBadgeTemplate
      .replace('{total}', result.totalEntries)
      .replace('{shown}', result.entries.length)
      .replace('{page}', result.currentPage)
      .replace('{totalPages}', result.totalPages);
    document.getElementById('countBadge').innerText = text;
  }

  function renderPagination(current, total) {
    const container = document.getElementById('pageNumbers');
    container.innerHTML = '';

    let start = Math.max(1, current - 3);
    let end = Math.min(total, current + 3);
    if (end - start < 6) {
      if (start === 1) end = Math.min(total, start + 6);
      else if (end === total) start = Math.max(1, end - 6);
    }

    for (let p = start; p <= end; p++) {
      const btn = document.createElement('button');
      btn.className = 'page-num-btn' + (p === current ? ' active' : '');
      btn.innerText = p;
      btn.onclick = function() { gotoPage(p); };
      container.appendChild(btn);
    }

    document.getElementById('btnPrevPage').disabled = current <= 1;
    document.getElementById('btnNextPage').disabled = current >= total;
  }

  function gotoPage(p) {
    if(packageBusy||reportsLoading)return;
    if (!lastJurnalPageResult) return;
    if (p < 1) p = 1;
    if (p > lastJurnalPageResult.totalPages) p = lastJurnalPageResult.totalPages;
    currentPage = p;
    loadJurnalPage();
  }

  function onFilterChanged() {
    if(packageBusy)return;
    currentPage = 1;
    loadJurnalPage();
  }

  function setQuickPill(urgencyVal) {
    document.querySelectorAll('.filter-pill').forEach(el => el.classList.remove('active'));
    if (urgencyVal === 'ALL') document.getElementById('pillAll').classList.add('active');
    else if (urgencyVal === '緊急') document.getElementById('pillUrgent').classList.add('active');
    else if (urgencyVal === '注意') document.getElementById('pillWarning').classList.add('active');
    else if (urgencyVal === '通常') document.getElementById('pillNormal').classList.add('active');

    currentUrgencyFilter = urgencyVal;
    onFilterChanged();
  }

  function loadJurnalPage(preserveSelection=false) {
    if(packageBusy)return;
    if(!preserveSelection){resetReportSelection();document.getElementById('reportsScrollBody').scrollTop=0;}
    reportsLoading=true;updateReportsControls();document.getElementById('recentTableBody').innerHTML='<tr><td colspan="4" style="text-align:center;padding:20px;color:#94a3b8;">'+escapeHtml(i18n[currentLang].loading)+'</td></tr>';
    const requestSequence=++jurnalRequestSequence,epoch=menuDataEpoch;
    changeMenuIntent();
    const catSelect=document.getElementById('filterCategory');
    const filters={company:document.getElementById('filterCompany').value,category:catSelect?catSelect.value:'ALL',urgency:currentUrgencyFilter,search:currentSearchTerm,page:currentPage};
    if (reportsFeed === 'attention') filters.status = '未対応';
    if (reportsFeed === 'followups') Object.assign(filters, {
      feed: 'followups', company: 'ALL', category: 'ALL', urgency: 'ALL', search: ''
    });
    const isFilterActive=Boolean(reportsFeed)||filters.company!=='ALL'||filters.category!=='ALL'||filters.urgency!=='ALL'||filters.search!=='';
    document.getElementById('countBadge').innerText='...';
    getPreparedReportPage(filters).then(result=>{
      if(requestSequence!==jurnalRequestSequence||epoch!==menuDataEpoch||!result)return;
      if ((filters.feed && result.feed !== filters.feed) || (filters.status && result.status !== filters.status)) {
        throw new Error('Could not load the selected report list.');
      }
      reportsLoading=false;
      applyJurnalPageData(result,isFilterActive);
      syncReportSelection();
      if(!mainLoadState.journal)markMainLoadReady('journal');
      warmReportNext(result,filters);
    }).catch(err=>{
      if(requestSequence!==jurnalRequestSequence)return;
      reportsLoading=false;reportsPageEntries=[];resetReportSelection(false);updateReportsControls();
      document.getElementById('recentTableBody').innerHTML='<tr><td colspan="4">'+escapeHtml(i18n[currentLang].errServer)+'</td></tr>';
      console.error('getJurnalPage failed:',err);
    });
  }

  const filterSearchInput = document.getElementById('filterSearch');
  let isComposingSearch = false;

  const debouncedRunSearch = debounce(function() {
    currentSearchTerm = normalizeSpaces(filterSearchInput.value);
    onFilterChanged();
  }, 400);

  filterSearchInput.addEventListener('compositionstart', function() {
    isComposingSearch = true;
  });

  filterSearchInput.addEventListener('compositionend', function() {
    isComposingSearch = false;
    currentSearchTerm = normalizeSpaces(filterSearchInput.value);
    onFilterChanged();
  });

  filterSearchInput.addEventListener('input', function() {
    if (isComposingSearch) return;
    debouncedRunSearch();
  });

// UI revisions are scoped to the input card and follow-up modal.
const revisionText = {
  ja: {
    eventDate: '発生日', today: '今日', backToday: '今日に戻る', prevDay: '前日', nextDay: '翌日', prevMonth: '前月', nextMonth: '翌月', closeCalendar: 'カレンダーを閉じる', selectDate: '発生日を選択',
    draftFound: '未送信の下書きがあります。', restore: '下書きを復元', discard: '破棄', draftSaved: '下書き保存済み',
    draftUnavailable: 'このブラウザーでは下書きを保存できません。', photoDraft: '写真は再度選択してください。',
    unresolved: '送信結果を確認できません。内容は保持されています。「再試行」で同じ送信を確認してください。', retry: '再試行',
    pendingDiscard: '送信結果が未確認のため、下書きを破棄できません。下書きを復元して入力を変更すると再試行します。',
    records: '対応記録', history: '対応履歴', historyLoading: '対応履歴を読み込み中...', legacy: '以前の追記（日時不明）', recorded: '記録日時', followDate: '対応日',
    followLabel: '💬 対応内容', followHint: 'Enter: 対応記録を追加（Shift+Enter: 改行）',
    followStatus: '保存後の状態', pending: '未対応', done: '完了', addFollow: '✓ 対応記録を追加', historyEmpty: '対応記録はまだありません。',
    historyError: '対応履歴を取得できませんでした。', followRetry: '送信結果が未確認です。同じ内容で再試行してください。', followSaved: '対応記録を保存しました。',
    noDraft: '下書きはありません。', draftPhotosOnly: '写真は下書きに保存されません。', otherTab: '別のタブで下書きが更新されました。このタブの内容は自動変更されません。'
  },
  en: {
    eventDate: 'Date', today: 'Today', backToday: 'Back to today', prevDay: 'Previous day', nextDay: 'Next day', prevMonth: 'Previous month', nextMonth: 'Next month', closeCalendar: 'Close calendar', selectDate: 'Select event date',
    draftFound: 'An unsent draft is available.', restore: 'Restore draft', discard: 'Discard', draftSaved: 'Draft saved.',
    draftUnavailable: 'Draft storage is unavailable in this browser.', photoDraft: 'Please select the photos again.',
    unresolved: 'The submission result is unconfirmed. Your content is preserved. Retry to confirm the same submission.', retry: 'Retry',
    pendingDiscard: 'Confirm the pending submission before discarding this draft. Restore the draft, then retry.',
    records: 'Follow-up records', history: 'Follow-up history', historyLoading: 'Loading follow-up history...', legacy: 'Earlier follow-up (date unknown)', recorded: 'Recorded at', followDate: 'Follow-up date',
    followLabel: '💬 Follow-up details', followHint: 'Enter: Add follow-up (Shift+Enter: New line)',
    followStatus: 'Status after saving', pending: 'Pending', done: 'Completed', addFollow: '✓ Add follow-up', historyEmpty: 'No follow-up history yet.',
    historyError: 'Could not load follow-up history.', followRetry: 'The result is unconfirmed. Retry the same follow-up.', followSaved: 'Follow-up saved.',
    noDraft: 'No draft.', draftPhotosOnly: 'Photos are not saved in the draft.', otherTab: 'The draft changed in another tab. This tab has not been overwritten.'
  }
};
function revisionT() { return revisionText[currentLang] || revisionText.ja; }
let eventDateValue = '';
let serverToday = '';
let calendarMonth = '';
let pendingSubmission = null;
let revisionSubmitRunning = false;
let draftStorageKey = '';
let draftOffer = null;
let draftRestoring = false;
let draftInitialized = false;
let draftStorageAvailable = true;
let draftMessageKey = '';
let revisionDraftTimer = null;
let photoWarningKey = '';
let photoWarningCount = 0;
let followUpHistoryItems = [];
let followUpHistorySequence = 0;
let pendingFollowUp = null;
let recentFollowUpEntries = [];
let recentFollowUpSequence = 0;

function loadRecentFollowUps() {
  mainLoadState.followups=false;
  const sequence = ++recentFollowUpSequence;
  // Keep the initial generic loading message until recent follow-ups finish loading.
  google.script.run.withSuccessHandler(result => {
    if (sequence !== recentFollowUpSequence) return;
    recentFollowUpsLoaded=true;recentFollowUpEntries = (result && result.entries || []).filter((item,index,entries)=>entries.findIndex(other=>other.id===item.id)===index);
    markMainLoadReady("followups");
    renderRecentFollowUps();
  }).withFailureHandler(() => {
    if (sequence === recentFollowUpSequence) {showRecentFollowUpMessage(revisionT().historyError);markMainLoadReady("followups");}
  }).getRecentFollowUps();
}

function showRecentFollowUpMessage(message) {
  document.getElementById('activityList').innerHTML = '<div class="activity-empty">' + escapeHtml(message) + '</div>';
}

function updateRecentFollowUpNameTruncation() {
  const narrowDesktop = window.matchMedia('(min-width: 1001px) and (max-width: 1400px)').matches;
  document.querySelectorAll('.col-left .activity-item-person').forEach(person => {
    const name = person.querySelector('.activity-item-person-name');
    if (!name) return;
    const fullName = name.dataset.fullName || name.textContent || '';
    name.textContent = fullName;
    if (!narrowDesktop) return;
    const space = person.querySelector('.activity-item-person-space');
    const flag = person.querySelector('.nationality-flag');
    const available = Math.max(0, person.clientWidth - (space ? space.getBoundingClientRect().width : 0) - (flag ? flag.getBoundingClientRect().width : 0));
    if (name.getBoundingClientRect().width <= available + 0.5) return;
    const chars = Array.from(fullName);
    let low = 0, high = chars.length;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      name.textContent = chars.slice(0, mid).join('') + '...';
      if (name.getBoundingClientRect().width <= available + 0.5) low = mid;
      else high = mid - 1;
    }
    name.textContent = chars.slice(0, low).join('') + '...';
  });
}
function setupRecentFollowUpNameTruncation(container) {
  if (!container._nameTruncationObserver && window.ResizeObserver) {
    container._nameTruncationObserver = new ResizeObserver(() => requestAnimationFrame(updateRecentFollowUpNameTruncation));
    container._nameTruncationObserver.observe(container);
  }
  requestAnimationFrame(updateRecentFollowUpNameTruncation);
}

function renderRecentFollowUps() {
  const container = document.getElementById('activityList');
  if (!recentFollowUpEntries.length) {
    showRecentFollowUpMessage(revisionT().historyEmpty);
    return;
  }
  const visibleEntries = recentFollowUpEntries.slice(0, reportPanelDesktop.matches ? 10 : 5);
  container.innerHTML = visibleEntries.map(item => {
    const date = item.tanggal || ''; // tanggal laporan; tanggal follow-up tetap di riwayat bawah catatan
    const author = item.authorName ? '<span class="activity-item-author">' + escapeHtml(authorText(item.authorName, false)) + '</span>' : '';
    const status = item.followStatus === '完了' ? revisionT().done : item.followStatus === '未対応' ? revisionT().pending : '';
    return '<div class="activity-item"><div class="activity-item-top"><strong class="activity-item-person"><span class="activity-item-person-name" data-full-name="' + escapeHtml(item.nama) + '">' + escapeHtml(item.nama) + '</span><span class="activity-item-person-space" aria-hidden="true"> </span>' + nationalityFlagHtml(item) +
      '</strong><span class="activity-item-date">' + escapeHtml(date) + author + '</span></div>' +
      '<div class="company-cell">' + escapeHtml(item.perusahaan || '') + '</div>' +
      '<div class="activity-report-note">' + escapeHtml(item.catatan || '') + '</div>' +
      '<div class="activity-item-note-clean">' + escapeHtml(item.followNote || '') + '</div>' +

      '<div class="recent-follow-up-footer"><span>' + escapeHtml(status) + '</span>' +
      '<button type="button" class="report-history-link" title="' + escapeHtml(revisionT().records) + '" aria-label="' + escapeHtml(revisionT().records) +
      '" onclick="openFollowUpModalById(\'' + escapeHtml(item.id) + '\')">↪</button></div></div>';
  }).join('');
  setupRecentFollowUpNameTruncation(container);
  Array.from(container.children).forEach((card,index)=>appendCardHistory(card,visibleEntries[index]));
}

reportPanelDesktop.addEventListener('change', () => {
  if (dashboardDataReady) renderAttentionList(lastDashboardData.attentionList);
  if (recentFollowUpsLoaded) renderRecentFollowUps();
});

function setupTodoScrollHandoff() {
  const list = document.getElementById('todoListItems');
  if (!list || list.dataset.scrollHandoffReady === '1') return;
  list.dataset.scrollHandoffReady = '1';
  list.addEventListener('wheel', function(event) {
    if (!window.matchMedia('(min-width: 1001px)').matches || !event.deltaY) return;
    const atTop = list.scrollTop <= 0 && event.deltaY < 0;
    const atBottom = list.scrollTop + list.clientHeight >= list.scrollHeight - 2 && event.deltaY > 0;
    if (!atTop && !atBottom) return;
    const root = document.scrollingElement || document.documentElement;
    if (!root || root.scrollHeight <= window.innerHeight + 1) return;
    event.preventDefault();
    window.scrollBy(0, event.deltaY);
  }, { passive: false });
}

function setupRevisionControls() {
  setupInputModeTextFit();
  setupMobilePanelLayout();
  setupTodoScrollHandoff();
  setupFollowUpViewport();
  setupViewerExitHint();
  setupFixedHeaderFit();
  serverToday = localDateInJapan();
  eventDateValue = '';
  calendarMonth = serverToday.slice(0, 7);
  document.getElementById('eventPrev').addEventListener('click', () => shiftEventDate(-1));
  document.getElementById('eventNext').addEventListener('click', () => shiftEventDate(1));
  document.getElementById('eventDateToggle').addEventListener('click', toggleEventCalendar);
  document.getElementById('eventToday').addEventListener('click', () => {
    if (isFormSubmissionLocked) return;
    eventDateValue = serverToday; closeEventCalendar(); renderEventDate(); scheduleDraftSave();
    focusReportNameAfterDate();
  });
  document.getElementById('eventMonthPrev').addEventListener('click', () => shiftEventMonth(-1));
  document.getElementById('eventMonthNext').addEventListener('click', () => shiftEventMonth(1));
  document.getElementById('eventCalendarClose').addEventListener('click', closeEventCalendar);
  document.getElementById('draftRestore').addEventListener('click', restoreDraft);
  document.getElementById('draftDiscard').addEventListener('click', discardDraft);
  document.getElementById('submissionRetry').addEventListener('click', retryPendingSubmission);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !document.getElementById('eventCalendar').hidden) closeEventCalendar();
  });
  updateRevisionLabels();
}

function setupInputModeTextFit() {
  const tabs = document.querySelector('#unifiedInputCard .tab-container');
  const context = document.createElement('canvas').getContext('2d');
  if (!tabs || !context) return;
  const pixels = value => parseFloat(value) || 0;
  function outerWidth(element) {
    if (!element) return 0;
    const style = getComputedStyle(element);
    return pixels(style.width) + pixels(style.marginLeft) + pixels(style.marginRight);
  }
  function fit() {
    let needsTwoLines = false;
    tabs.querySelectorAll('.tab-btn').forEach(button => {
      const style = getComputedStyle(button);
      const group = button.querySelector('.tab-text-group');
      const textWidth = Array.from(group.children).reduce((sum, text) => {
        const font = getComputedStyle(text);
        context.font = font.fontWeight + ' ' + font.fontSize + ' ' + font.fontFamily;
        return sum + context.measureText(text.textContent).width;
      }, 0);
      const required = textWidth + pixels(getComputedStyle(group).columnGap)
        + outerWidth(button.querySelector('.tab-icon')) + outerWidth(button.querySelector('.tab-spacer'))
        + pixels(style.paddingLeft) + pixels(style.paddingRight);
      if (required + 2 > button.clientWidth) needsTwoLines = true;
    });
    tabs.classList.toggle('input-modes-two-lines', needsTwoLines);
  }
  const observer = new ResizeObserver(fit);
  observer.observe(tabs);
  new MutationObserver(fit).observe(tabs, { childList:true, subtree:true, characterData:true });
  if (document.fonts) document.fonts.ready.then(fit);
  fit();
}

function setupMobilePanelLayout() {
  const layout = document.querySelector('.app-layout');
  const media = window.matchMedia('(max-width: 1000px)');
  const nodes = [document.getElementById('todoPanel'), document.querySelector('.col-center'),
    document.getElementById('attentionPanel'), document.getElementById('activityPanel'),
    document.getElementById('photoPanel'), document.querySelector('.col-bottom-reports')];
  const homes = nodes.map(node => {
    const marker = document.createComment('panel original position');
    node.before(marker);
    return marker;
  });
  function apply() {
    if (media.matches) nodes.forEach(node => layout.appendChild(node));
    else nodes.forEach((node, i) => homes[i].after(node));
    if (dashboardDataReady && mainLoadState.photos) renderPhotoGallery(lastDashboardData.latestPhotos);
  }
  media.addEventListener('change', apply);
  apply();
}

function updateTerminologyLabels() {
  const t = i18n[currentLang];
  function set(selector, value) {
    const element = document.querySelector(selector);
    if (element && value !== undefined) element.textContent = value;
  }
  set('#todoPanel .side-panel-title > span', t.todoTitle);
  set('#todoModalOverlay .gallery-modal-title', t.allTasks);
  ['todoInput','todoModalInput'].forEach(id => { document.getElementById(id).placeholder = t.taskPlaceholder; });
  set('#btnAddTodo', t.add); set('#btnAddTodoModal', t.add);
  set('#pillTodoFilterAll', t.all); set('#pillTodoFilterActive', t.openTasks); set('#pillTodoFilterCompleted', t.completedTasks);
  set('#todoModalOverlay .filter-urgency-wrapper > label', t.filter);
  document.querySelectorAll('.gallery-modal-close-btn').forEach(button => {
    if (button.textContent.trim() !== '✕') button.textContent = '✕ ' + t.close;
    button.setAttribute('aria-label', t.close);
  });
  set('#galleryModalOverlay .title-long', t.galleryTitle); set('#galleryModalOverlay .title-short', t.galleryShort);
  document.querySelectorAll('.btn-prev-long').forEach(el => el.textContent = t.pagePrev);
  document.querySelectorAll('.btn-next-long').forEach(el => el.textContent = t.pageNext);
  const headers = document.querySelectorAll('#reportsSummaryPanel thead th');
  [t.thUrgency,t.thNameComp,t.thCategory,t.thDetail].forEach((text,i) => { if (headers[i]) headers[i].textContent = text; });
  document.querySelectorAll('.btn-label-see-all span').forEach(el => {
    const action = el.parentElement.getAttribute('onclick') || '';
    const icons = {
      "openReportPanelFeed('attention')": '🔔',
      "openReportPanelFeed('followups')": '📝',
      'openReportsModal()': '📋',
      'openTodoModal()': '📝',
      'openGalleryModal()': '🖼️'
    };
    const icon = icons[action] || '🖼️';
    el.textContent = icon + ' ' + t.btnSeeAll.replace('🖼️ ', '');
  });
  ['btnSubmitSingle','btnSubmitMulti'].forEach(id => { document.getElementById(id).title = t.saveHint; });
  document.getElementById('fuOriginalNote').title = t.editDetails;
  set('#fuOriginalEditHint', t.editHint);
  document.getElementById('fuOriginalNoteInput').placeholder = t.phMultiNote;
  document.querySelectorAll('[onclick="cancelEditingDetailNote()"]')
    .forEach(el => el.textContent = t.cancelEdit);
  document.querySelectorAll('.photo-nav-prev').forEach(el => el.setAttribute('aria-label', currentLang === 'ja' ? '前の写真' : 'Previous photo'));
  document.querySelectorAll('.photo-nav-next').forEach(el => el.setAttribute('aria-label', currentLang === 'ja' ? '次の写真' : 'Next photo'));
  document.getElementById('photoViewerCloseBtn').setAttribute('aria-label',t.close);
  renderTodoList(); renderTodoModalList();
}

function newSubmissionId() {
  if (globalThis.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (globalThis.crypto && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Date.now().toString(36) + '-' + Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
}

function localDateInJapan() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const get = name => parts.find(part => part.type === name).value;
  return get('year') + '-' + get('month') + '-' + get('day');
}

function validClientDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const date = new Date(value + 'T12:00:00Z');
  return !isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value && value <= serverToday;
}

function updateRevisionLabels() {
  const viewerLabels = currentLang === 'ja'
    ? {prev:'前の写真', next:'次の写真', close:'写真を閉じる'}
    : {prev:'Previous photo', next:'Next photo', close:'Close photo'};
  [['photoViewerPrevBtn',viewerLabels.prev],['photoViewerNextBtn',viewerLabels.next],['photoViewerCloseBtn',viewerLabels.close]].forEach(([id,label]) => {
    const button=document.getElementById(id);
    button.title=label; button.setAttribute('aria-label',label);
  });
  document.getElementById('photoViewerFrame').removeAttribute('title');
  updateViewerZoomHint();
  const t = revisionT();
  document.getElementById('lblEventDate').textContent = (document.getElementById('tabMulti').classList.contains('active') ? '5. ' : '') + t.eventDate;
  document.getElementById('eventPrev').setAttribute('aria-label', t.prevDay);
  document.getElementById('eventNext').setAttribute('aria-label', t.nextDay);
  document.getElementById('eventToday').setAttribute('aria-label', t.backToday);
  document.getElementById('eventToday').title = t.backToday;
  document.getElementById('eventTodayText').textContent = t.today;
  document.getElementById('eventDateToggle').setAttribute('aria-label', t.selectDate);
  document.getElementById('eventMonthPrev').setAttribute('aria-label', t.prevMonth);
  document.getElementById('eventMonthNext').setAttribute('aria-label', t.nextMonth);
  document.getElementById('eventCalendarClose').setAttribute('aria-label', t.closeCalendar);
  document.getElementById('draftRestore').textContent = t.restore;
  document.getElementById('draftDiscard').textContent = t.discard;
  document.getElementById('submissionRetry').textContent = t.retry;
  document.getElementById('submissionPendingText').textContent = t.unresolved;
  document.getElementById('draftOfferText').textContent = t.draftFound;
  document.getElementById('lblFuHistory').textContent = t.history;
  document.getElementById('lblFollowUpInput').textContent = t.followLabel;
  document.getElementById('fuEntryHint').textContent = t.followHint;
  document.getElementById('lblFuEventDate').textContent = t.followDate;
  document.getElementById('lblFuTargetStatus').textContent = t.followStatus;
  document.getElementById('fuTargetStatus').options[0].textContent = t.pending;
  document.getElementById('fuTargetStatus').options[1].textContent = t.done;
  if (!isSubmittingFollowUp) document.getElementById('fuBtnSaveText').textContent = t.addFollow;
  if (draftMessageKey) document.getElementById('draftStatus').textContent = t[draftMessageKey] || '';
  renderEventDate();
  renderFollowUpHistory();
  renderPhotoWarning();
  updateTerminologyLabels();
  updatePackageLabels();
  updateReportsControls();
}

function renderEventDate() {
  const toggle = document.getElementById('eventDateToggle');
  if (!toggle) return;
  document.getElementById('eventDateText').textContent = (eventDateValue || serverToday || localDateInJapan()).replaceAll('-', '/');
  document.getElementById('eventNext').disabled = isFormSubmissionLocked || !eventDateValue || eventDateValue >= serverToday;
  document.getElementById('eventPrev').disabled = isFormSubmissionLocked || !eventDateValue;
  toggle.disabled = isFormSubmissionLocked || !eventDateValue;
  const reset = document.getElementById('eventToday');
  reset.style.visibility = !eventDateValue || eventDateValue === serverToday ? 'hidden' : 'visible';
  reset.disabled = isFormSubmissionLocked || eventDateValue === serverToday;
  reset.setAttribute('aria-hidden', String(eventDateValue === serverToday));
  renderEventCalendar();
}

function focusReportNameAfterDate() {
  if (isFormSubmissionLocked) return;
  const id = document.getElementById('modeSingle').style.display !== 'none'
    ? 'singleInput' : 'nameInput';
  const input = document.getElementById(id);
  if (input && !input.disabled) input.focus();
}

function shiftEventDate(amount) {
  if (isFormSubmissionLocked) return;
  const date = new Date((eventDateValue || serverToday) + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + amount);
  const value = date.toISOString().slice(0, 10);
  if (validClientDate(value)) {
    eventDateValue = value;
    closeEventCalendar();
    renderEventDate();
    scheduleDraftSave();
    focusReportNameAfterDate();
  }
}

function toggleEventCalendar() {
  if (isFormSubmissionLocked) return;
  const calendar = document.getElementById('eventCalendar');
  calendar.hidden = !calendar.hidden;
  if (!calendar.hidden) calendarMonth = eventDateValue.slice(0, 7);
  document.getElementById('eventDateToggle').setAttribute('aria-expanded', String(!calendar.hidden));
  renderEventCalendar();
}

function closeEventCalendar() {
  document.getElementById('eventCalendar').hidden = true;
  document.getElementById('eventDateToggle').setAttribute('aria-expanded', 'false');
}

function renderEventCalendar() {
  const calendar = document.getElementById('eventCalendar');
  if (!calendar || calendar.hidden || !calendarMonth) return;
  const first = new Date(calendarMonth + '-01T12:00:00Z');
  const t = revisionT();
  document.getElementById('eventMonthLabel').textContent = new Intl.DateTimeFormat(currentLang === 'en' ? 'en-US' : 'ja-JP', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(first);
  document.getElementById('eventMonthNext').disabled = calendarMonth >= serverToday.slice(0, 7);
  const names = currentLang === 'en' ? ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'] : ['日','月','火','水','木','金','土'];
  document.getElementById('eventWeekdays').replaceChildren(...names.map(name => { const span = document.createElement('span'); span.textContent = name; return span; }));
  const grid = document.getElementById('eventDays'); grid.replaceChildren();
  for (let i = 0; i < first.getUTCDay(); i++) grid.appendChild(document.createElement('span'));
  const count = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  for (let day = 1; day <= count; day++) {
    const value = calendarMonth + '-' + String(day).padStart(2, '0');
    const button = document.createElement('button'); button.type = 'button'; button.textContent = day;
    button.disabled = value > serverToday || isFormSubmissionLocked;
    button.setAttribute('aria-label', t.selectDate + ': ' + value);
    button.setAttribute('aria-pressed', String(value === eventDateValue));
    button.addEventListener('click', () => { eventDateValue = value; closeEventCalendar(); renderEventDate(); scheduleDraftSave(); focusReportNameAfterDate(); });
    grid.appendChild(button);
  }
}

function shiftEventMonth(amount) {
  const date = new Date(calendarMonth + '-01T12:00:00Z'); date.setUTCMonth(date.getUTCMonth() + amount);
  const next = date.toISOString().slice(0, 7);
  if (next <= serverToday.slice(0, 7)) { calendarMonth = next; renderEventCalendar(); }
}

function renderPhotoWarning() {
  const element = document.getElementById('photoWarningAboveSubmit');
  element.hidden = !photoWarningKey;
  element.textContent = photoWarningKey ? (i18n[currentLang][photoWarningKey] || '').replace('{n}', photoWarningCount) : '';
}
function setPhotoWarning(key, count) { photoWarningKey = key || ''; photoWarningCount = count || 0; renderPhotoWarning(); }

function captureDraft() {
  return {
    version: 3, draftId: ensureActiveDraftId(), updatedAt: Date.now(), mode: document.getElementById('modeSingle').style.display === 'none' ? 'multi' : 'single',
    single: document.getElementById('singleInput').value, name: document.getElementById('nameInput').value,
    note: document.getElementById('noteInput').value, urgency: selectedUrgencyValue, category: selectedCategoryValue,
    personSingle: selectedPersonSingle, personMulti: selectedPersonMulti,
    eventDate: eventDateValue, hadPhotos: selectedCompressedPhotos.length > 0 || draftExpectedPhotoIds.length > 0, photoIds: Array.from(new Set([...draftExpectedPhotoIds,...selectedCompressedPhotos.map(p => p.uid)])),
    // Only submitted photo IDs/URLs are retained for an uncertain submission, not image blobs.
    pending: pendingSubmission
  };
}
function hasDraftContent(draft) { return !!(draft.pending || draft.hadPhotos || draft.single.trim() || draft.name.trim() || draft.note.trim()); }
function scheduleDraftSave() {
  if (!draftInitialized || draftRestoring || draftOffer) return;
  draftSaveGeneration++;
  draftMessageKey=''; document.getElementById('draftStatus').textContent='';
  clearTimeout(revisionDraftTimer);
  revisionDraftTimer = setTimeout(saveDraftNow, 500);
}
function saveDraftNow() {
  if (!draftInitialized || draftRestoring || draftOffer || !draftStorageKey || draftConflict) return Promise.resolve(false);
  clearTimeout(revisionDraftTimer);
  const draft = captureDraft();
  const saveGeneration=++draftSaveGeneration;
  const photos = selectedCompressedPhotos.map(p => ({ uid:p.uid, base64:p.base64, mimeType:p.mimeType, url:p.url, fileId:p.fileId }));
  return queueDraftWork(async () => {
    let textOK = false, textInDB=false, failures = 0;
    const photoResults=new Map();
    try { await draftMutation(store => hasDraftContent(draft) ? store.put({key:draftStorageKey+':text', draft}) : store.delete(draftStorageKey+':text')); textOK=true; textInDB=true;
      try { if(hasDraftContent(draft))localStorage.setItem(draftStorageKey,JSON.stringify(draft));else localStorage.removeItem(draftStorageKey); } catch (_) {}
    }
    catch (err) {
      if (draftConflict) return false;
      try { if(hasDraftContent(draft))localStorage.setItem(draftStorageKey,JSON.stringify(draft));else localStorage.removeItem(draftStorageKey);textOK=true; }
      catch (_) {}
    }
    // Each photo has its own transaction: one quota/error failure does not roll back other parts.
    for (const photo of photos) {
      try { await draftMutation(store => store.put({key:photoDraftKey(draft.draftId,photo.uid), draftId:draft.draftId, photo}));
        try { localStorage.setItem(photoDraftKey(draft.draftId,photo.uid),JSON.stringify({key:photoDraftKey(draft.draftId,photo.uid),draftId:draft.draftId,photo})); } catch (_) {}
        photoResults.set(photo.uid,true); }
      catch (err) {
        if(draftConflict)return false;
        try { localStorage.setItem(photoDraftKey(draft.draftId,photo.uid),JSON.stringify({key:photoDraftKey(draft.draftId,photo.uid),draftId:draft.draftId,photo}));photoResults.set(photo.uid,true); }
        catch (_) {failures++;photoResults.set(photo.uid,false);}
      }
    }
    if(textInDB)try {
      await draftMutation(store => {
        const request=store.openCursor();
        request.onsuccess=()=>{const c=request.result;if(!c)return;
          if(c.value.draftId===draft.draftId && c.key.startsWith(draftStorageKey+':photo:') && !draft.photoIds.includes(c.value.photo.uid))c.delete();c.continue();};
      });
    } catch (_) { failures++; }
    removeFallbackPhotos(draft.draftId,draft.photoIds);
    selectedCompressedPhotos.forEach(p=>{if(photoResults.has(p.uid))p.draftSaved=photoResults.get(p.uid);});
    draftRestoring=true;renderPhotoThumbnails();draftRestoring=false;
    if(saveGeneration!==draftSaveGeneration)return textOK;
    const status=document.getElementById('draftStatus');
    if(!hasDraftContent(draft)){draftMessageKey='';status.textContent='';return textOK;}
    if (!textOK || failures) {
      draftMessageKey=''; status.textContent=currentLang==='ja'
        ? '下書きの一部を保存できませんでした。写真: '+failures+'件。再試行してください。'
        : 'Some draft parts could not be saved (photos/cleanup: '+failures+'). Edit the form to retry.';
    } else { draftMessageKey=(!draftMissingPhotos && !isProcessingPhotoFiles)?'draftSaved':'';status.textContent=draftMessageKey?revisionT().draftSaved:''; }
    if(draftMissingPhotos)status.textContent+=' '+revisionT().photoDraft+' ('+draftMissingPhotos+')';
    return textOK;
  });
}
function clearSavedDraft() {
  clearTimeout(revisionDraftTimer);
  const oldId=activeDraftId; activeDraftId=''; draftMissingPhotos=0; draftExpectedPhotoIds=[];
  removeFallbackPhotos(oldId);
  try { if(draftStorageKey)localStorage.removeItem(draftStorageKey); } catch (_) {}
  draftMessageKey=''; document.getElementById('draftStatus').textContent='';
  return queueDraftWork(async()=>{
    try { await draftMutation(store=>{
      store.delete(draftStorageKey+':text');
      const request=store.openCursor();request.onsuccess=()=>{const c=request.result;if(!c)return;
        if(c.key.startsWith(draftStorageKey+':photo:') && c.value.draftId===oldId)c.delete();c.continue();};
    }); } catch (_) { if(!draftConflict)document.getElementById('draftStatus').textContent=revisionT().draftUnavailable; }
  });
}

async function restoreDraft() {
  if (!draftOffer || draftConflict || draftRestoring) return;
  const draft = draftOffer; draftRestoring = true; draftOffer = null;
  activeDraftId = draft.draftId || (draft.pending && draft.pending.requestId) || newSubmissionId();
  document.getElementById('draftOffer').hidden = true;
  setFormInteractionLocked(false);
  document.getElementById('singleInput').value = draft.single || '';
  document.getElementById('nameInput').value = draft.name || '';
  document.getElementById('noteInput').value = draft.note || '';
  selectedUrgencyValue = draft.urgency || '🟢 通常'; selectedCategoryValue = draft.category || '日常・近況';
  selectedPersonSingle = draft.personSingle || null; selectedPersonMulti = draft.personMulti || null;
  if (validClientDate(draft.eventDate)) eventDateValue = draft.eventDate;
  switchMode(draft.mode === 'multi' ? 'multi' : 'single');
  document.querySelectorAll('#urgencyPills .form-pill').forEach(pill => {
    pill.classList.remove('active-normal','active-warning','active-urgent');
    if (pill.dataset.val === selectedUrgencyValue) pill.classList.add(selectedUrgencyValue.includes('緊急') ? 'active-urgent' : selectedUrgencyValue.includes('注意') ? 'active-warning' : 'active-normal');
  });
  document.querySelectorAll('#categoryPills .form-pill').forEach(pill => pill.classList.toggle('active-category', pill.dataset.val === selectedCategoryValue));
  parseAndPreviewSingle(document.getElementById('singleInput').value);
  pendingSubmission = draft.pending || null;
  if (pendingSubmission) {
    eventDateValue = pendingSubmission.eventDate;
    setFormInteractionLocked(true);
    showPendingSubmission(true);
  }
  selectedCompressedPhotos=[];
  draftExpectedPhotoIds=(draft.photoIds || []).slice();
  try {
    let records=[];
    try { records=await readDraftRecords(); } catch (_) {}
    records=mergeFallbackPhotos(records);
    const saved=records.filter(r=>r.draftId===activeDraftId && r.photo && r.photo.base64);
    const order=draft.photoIds || [];
    saved.sort((a,b)=>order.indexOf(a.photo.uid)-order.indexOf(b.photo.uid));
    selectedCompressedPhotos=saved.slice(0,MAX_PHOTOS_PER_ENTRY).map(r=>Object.assign({},r.photo,{
      previewUrl:'data:'+r.photo.mimeType+';base64,'+r.photo.base64,
      status:r.photo.url && r.photo.fileId?'ready':'error', retryCount:0, draftSaved:true
    }));
    if(pendingSubmission) selectedCompressedPhotos.forEach(p=>{p.status='ready';});
    draftMissingPhotos=draft.hadPhotos?Math.max(order.length-selectedCompressedPhotos.length,order.length?0:(selectedCompressedPhotos.length?0:1)):0;
    if(draftMissingPhotos)draftMessageKey='photoDraft';
  } catch (_) { if(draft.hadPhotos){draftMissingPhotos=Math.max(draftExpectedPhotoIds.length,1);draftMessageKey='photoDraft';} }
  draftRestoring = false; renderPhotoThumbnails(); renderEventDate(); updateRevisionLabels();
  saveDraftNow();
}
function discardDraft() {
  if (draftOffer && draftOffer.pending) {
    document.getElementById('draftOfferText').textContent = revisionT().pendingDiscard; return;
  }
  if (draftConflict) return;
  activeDraftId = draftOffer && draftOffer.draftId || activeDraftId;
  draftOffer = null; document.getElementById('draftOffer').hidden = true; clearSavedDraft();
}

async function initializeClientRevisions(data) {
  serverToday = data.today || localDateInJapan();
  if (!eventDateValue) eventDateValue = serverToday;
  calendarMonth = eventDateValue.slice(0, 7);
  if (draftInitialized) { renderEventDate(); return; }
  draftStorageKey = 'jurnal-draft-v3:' + data.draftScope + (desktopPanelMode === 'quick-report' ? ':desktop' : '');
  if (draftLoading) return;
  draftLoading = true;
  try {
    const raw = localStorage.getItem(draftStorageKey);
    if (raw) {
      const saved = JSON.parse(raw);
      if (saved && saved.version === 3 && typeof saved.single === 'string' && typeof saved.name === 'string' && typeof saved.note === 'string') {
        draftOffer = saved; document.getElementById('draftOffer').hidden = false;
      }
    }
  } catch (err) { draftStorageAvailable = false; draftMessageKey = 'draftUnavailable'; }
  try {
    let records=[];
    try { records=await readDraftRecords(); } catch (_) {draftMessageKey='draftUnavailable';}
    records=mergeFallbackPhotos(records);
    const head=records.find(r=>r.key===draftStorageKey+':head'); draftRevision=head?head.revision:0;
    const text=records.find(r=>r.key===draftStorageKey+':text');
    if(text && text.draft && (!draftOffer || text.draft.updatedAt>=draftOffer.updatedAt))draftOffer=text.draft;
    if(!draftOffer) {
      const photo=records.find(r=>r.photo);
      if(photo)draftOffer=Object.assign(captureDraft(),{draftId:photo.draftId,hadPhotos:true,photoIds:records.filter(r=>r.draftId===photo.draftId && r.photo).map(r=>r.photo.uid)});
    }
  } catch (_) { draftMessageKey='draftUnavailable'; }
  if(draftOffer){activeDraftId=draftOffer.draftId || (draftOffer.pending && draftOffer.pending.requestId) || newSubmissionId();draftOffer.draftId=activeDraftId;document.getElementById('draftOffer').hidden=false;}
  draftInitialized=true; draftLoading=false;
  const card = document.getElementById('unifiedInputCard');
  card.addEventListener('input', scheduleDraftSave);
  card.addEventListener('change', scheduleDraftSave);
  card.addEventListener('click', () => setTimeout(scheduleDraftSave, 0));
  window.addEventListener('pagehide', saveDraftNow);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveDraftNow(); });
  window.addEventListener('storage', event => {
    if (event.key === draftStorageKey && event.newValue) {
      draftMessageKey = 'otherTab'; document.getElementById('draftStatus').textContent = revisionT().otherTab;
    }
  });
  updateRevisionLabels();
}

function showPendingSubmission(show) {
  document.getElementById('submissionPending').hidden = !show;
  document.getElementById('submissionRetry').disabled = revisionSubmitRunning;
}
function retryPendingSubmission() {
  if (!pendingSubmission || revisionSubmitRunning) return;
  processPhotosAndSubmit(pendingSubmission.mode, pendingSubmission.urgensi, pendingSubmission.fullName,
    pendingSubmission.company, pendingSubmission.kategori, pendingSubmission.note);
}



function renderFollowUpHistory() {
  const container = document.getElementById('fuHistory'); if (!container) return;
  container.replaceChildren();
  if (!followUpHistoryItems.length) { container.textContent = revisionT().historyEmpty; return; }
  followUpHistoryItems.forEach(item => {
    const row = document.createElement('div'); row.className = 'fu-history-row';
    const meta = document.createElement('div'); meta.className = 'fu-history-meta';
    const label = item.legacy ? revisionT().legacy : revisionT().followDate + ': ' + item.eventDate + ' · ' + revisionT().recorded + ': ' + item.recordedAt;
    meta.textContent = label + (item.authorName ? ' · ' + authorText(item.authorName, false) : '');
    const note = document.createElement('div'); note.textContent = item.note; note.className = 'fu-history-note';
    row.append(meta, note);
    container.appendChild(row);
  });
}
function loadFollowUpHistory(entry) {
  const sequence = ++followUpHistorySequence;
  followUpHistoryItems = [];
  document.getElementById('fuHistory').textContent = revisionT().historyLoading;
  google.script.run.withSuccessHandler(result => {
    if (sequence !== followUpHistorySequence || !currentFollowUpEntry || currentFollowUpEntry.id !== entry.id) return;
    followUpHistoryItems = result.history || []; renderFollowUpHistory();
    if (result.recordedAt) document.getElementById('fuMeta').textContent = (entry.tanggal || '') + ' · ' + (entry.kategori || '') + ' · ' + revisionT().recorded + ': ' + result.recordedAt;
    if (result.today) { document.getElementById('fuEventDate').max = result.today; }
  }).withFailureHandler(() => {
    if (sequence === followUpHistorySequence) document.getElementById('fuHistory').textContent = revisionT().historyError;
  }).getFollowUpHistory(entry.id);
}



function setupFollowUpViewport() {
  const overlay = document.getElementById('followUpModalOverlay');
  const viewport = window.visualViewport;
  const sync = () => {
    overlay.style.setProperty('--followup-height', (viewport ? viewport.height : window.innerHeight) + 'px');
    overlay.style.setProperty('--followup-top', (viewport ? viewport.offsetTop : 0) + 'px');
  };
  window.addEventListener('resize', sync);
  if (viewport) {
    viewport.addEventListener('resize', sync);
    viewport.addEventListener('scroll', sync);
  }
  sync();
}

function setupFixedHeaderFit() {
  const title = document.getElementById('uiTitle');
  const subtitle = document.getElementById('uiSubTitle');
  const button = document.getElementById('langToggleBtn');
  const measure = document.createElement('canvas').getContext('2d');
  let scheduled = false;
  const fit = () => {
    scheduled = false;
    const text = subtitle.textContent;
    if (!subtitle.querySelector('.header-credit')) {
      const parts = text.split(' · ');
      if (parts.length === 2) {
        const summary = document.createElement('span'); summary.textContent = parts[0];
        const credit = document.createElement('span'); credit.className = 'header-credit'; credit.textContent = '· ' + parts[1];
        subtitle.replaceChildren(summary, credit);
      }
    }
    button.setAttribute('aria-label', currentLang === 'ja' ? '言語を切り替える' : 'Switch language');
    const style = getComputedStyle(title);
    if (!measure) return;
    const measureWidth = size => {
      measure.font = style.fontWeight + ' ' + size + 'px ' + style.fontFamily;
      return measure.measureText(title.textContent).width;
    };
    const header = button.closest('.header-card');
    const headerStyle = getComputedStyle(header);
    const actions = document.getElementById('headerActions');
    const accountButton = document.getElementById('reportAccountMenuButton');
    const gaps = (parseFloat(headerStyle.columnGap) || 0) * Math.max(0, header.children.length - 1);
    const actionWidth = actions ? actions.offsetWidth : button.offsetWidth;
    const fullButtonTitleSpace = header.clientWidth - parseFloat(headerStyle.paddingLeft) - parseFloat(headerStyle.paddingRight) - gaps - actionWidth;
    const compact = measureWidth(18) > fullButtonTitleSpace - 2;
    button.classList.toggle('is-icon-only', compact);
    accountButton?.classList.toggle('is-icon-only', compact);
    const width = title.clientWidth;
    if (!width) return;
    let low = 1, high = 18;
    for (let i = 0; i < 12; i++) {
      const mid = (low + high) / 2;
      if (measureWidth(mid) <= width - 2) low = mid; else high = mid;
    }
    const size = measureWidth(18) <= width - 2 ? 18 : Math.floor(low * 10) / 10;
    title.style.fontSize = size + 'px';
  };
  const queue = () => {
    if (!scheduled) { scheduled = true; requestAnimationFrame(fit); }
  };
  new MutationObserver(queue).observe(title, { childList:true, subtree:true, characterData:true });
  new MutationObserver(queue).observe(subtitle, { childList:true, subtree:true, characterData:true });
  if (window.ResizeObserver) new ResizeObserver(queue).observe(title.parentElement);
  window.addEventListener('resize', queue);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(queue);
  queue();
}
function isViewerExitPoint(event) {
  if (isDraggingPhoto || wasDraggingPhoto) return false;
  if (event.target.closest('.photo-nav-bar, #photoViewerInfo, #photoViewerThumbs, #photoViewerCloseBtn, #photoViewerCounter')) return false;
  const img=document.getElementById('photoViewerImg');
  const box=document.getElementById('photoImgBox');
  const frame=document.getElementById('photoViewerFrame');
  const deck=document.getElementById('photoViewerThumbs');
  if (deck && deck.style.display !== 'none' && event.clientY >= deck.getBoundingClientRect().top-12) return false;
  if (!img || !box || !frame) return false;
  const rect=img.getBoundingClientRect(), clip=box.getBoundingClientRect(), bounds=frame.getBoundingClientRect();
  let width=rect.width,height=rect.height;
  if (img.naturalWidth && img.naturalHeight && img.clientWidth && img.clientHeight) {
    const fit=Math.min(img.clientWidth/img.naturalWidth,img.clientHeight/img.naturalHeight);
    width=img.naturalWidth*fit*zoomLevel; height=img.naturalHeight*fit*zoomLevel;
  }
  const left=rect.left+(rect.width-width)/2,right=left+width;
  const top=rect.top+(rect.height-height)/2,bottom=top+height;
  const insidePhoto=event.clientX>=Math.max(left,bounds.left) && event.clientX<=Math.min(right,bounds.right)
    && event.clientY>=Math.max(top,clip.top,bounds.top) && event.clientY<=Math.min(bottom,clip.bottom,bounds.bottom);
  return !insidePhoto;
}
function setupViewerExitHint() {
  const overlay=document.getElementById('photoViewerOverlay');
  const mouseMode=window.matchMedia('(hover:hover) and (pointer:fine)');
  const clear=()=>overlay.removeAttribute('title');
  overlay.addEventListener('pointermove', event=>{
    if (event.pointerType==='mouse' && mouseMode.matches && isViewerExitPoint(event)) {
      overlay.title=currentLang==='ja' ? 'クリックして閉じる' : 'Click to close';
    } else clear();
  });
  overlay.addEventListener('pointerleave',clear);
  overlay.addEventListener('pointerdown',clear);
}
const originalViewerCache = new Map();
const originalViewerPending = new Map();
let originalViewerRequest = 0;
function loadOriginalViewerPhoto(url) {
  const request = ++originalViewerRequest;
  const img = document.getElementById('photoViewerImg');
  let status = document.getElementById('photoOriginalStatus');
  if (!status) {
    status = document.createElement('div'); status.id='photoOriginalStatus'; status.setAttribute('role','status');
    document.getElementById('photoImgBox').appendChild(status);
  }
  const match = String(url || '').match(/[?&]id=([A-Za-z0-9_-]+)/) || String(url || '').match(/\/d\/([A-Za-z0-9_-]+)/);
  if (!match) { img.src=url; status.textContent=''; return; }
  const id=match[1];
  viewerDragFiles.delete(img);
  img.removeAttribute('src');
  status.textContent=currentLang==='ja'?'写真を読み込み中…':'Loading photo…';
  const show=dataUrl=>{
    if(request!==originalViewerRequest || !document.getElementById('photoViewerOverlay').classList.contains('is-open'))return;
    prepareViewerDragFile(img,dataUrl);
    img.src=dataUrl; status.textContent='';
  };
  fetchOriginalViewerPhoto(id).then(show).catch(()=>{
    if(request!==originalViewerRequest || !document.getElementById('photoViewerOverlay').classList.contains('is-open'))return;
    status.textContent=currentLang==='ja'?'写真を読み込めませんでした。別の写真を選択してから、もう一度お試しください。':'Could not load photo. Select another photo, then try again.';
  });
}

function viewerPhotoFileId(url) {
  const match=String(url||'').match(/[?&]id=([A-Za-z0-9_-]+)/)||String(url||'').match(/\/d\/([A-Za-z0-9_-]+)/);
  return match?match[1]:null;
}
function fetchOriginalViewerPhotoRaw(id) {
  if(originalViewerCache.has(id)) {
    const data=originalViewerCache.get(id);
    originalViewerCache.delete(id);originalViewerCache.set(id,data);
    return Promise.resolve(data);
  }
  if(originalViewerPending.has(id))return originalViewerPending.get(id);
  const request=new Promise((resolve,reject)=>{
    google.script.run.withSuccessHandler(result=>{
      if(!result||!/^image\//.test(result.mimeType)||!result.base64){reject(new Error('Invalid photo'));return;}
      const data='data:'+result.mimeType+';base64,'+result.base64;
      originalViewerCache.set(id,data);
      const retained=new Set([...viewerPhotos.map(photo=>viewerPhotoFileId(photo.url)),...currentGalleryPhotos.map(photo=>viewerPhotoFileId(photo.fotoUrl)),...((galleryPageCache[1]&&galleryPageCache[1].photos)||[]).map(photo=>viewerPhotoFileId(photo.fotoUrl))]);
      for(const cachedId of originalViewerCache.keys()) {
        if(originalViewerCache.size<=12)break;
        if(!retained.has(cachedId))originalViewerCache.delete(cachedId);
      }
      resolve(data);
    }).withFailureHandler(reject).getOriginalViewerPhoto(id);
  }).finally(()=>originalViewerPending.delete(id));
  originalViewerPending.set(id,request);
  return request;
}
let viewerPrefetchSequence=0;
async function prepareViewerNeighbors() {
  const sequence=++viewerPrefetchSequence;
  changeMenuIntent();
  const active=viewerPhotoFileId(viewerPhotos[viewerIndex]&&viewerPhotos[viewerIndex].url);
  const near=[],remaining=[],seen=new Set(active?[active]:[]);
  const add=(index,queue)=>{
    if(index<0||index>=viewerPhotos.length)return;
    const id=viewerPhotoFileId(viewerPhotos[index].url);
    if(id&&!seen.has(id)){seen.add(id);queue.push(id);}
  };
  for(let distance=1;distance<=3;distance++) {
    add(viewerIndex+distance,near);add(viewerIndex-distance,near);
  }
  viewerPhotos.forEach((_,index)=>add(index,remaining));
  const stillActive=()=>sequence===viewerPrefetchSequence&&document.getElementById('photoViewerOverlay').classList.contains('is-open');
  if(active){try{await fetchOriginalViewerPhoto(active);}catch(_){/* Continue preloading other photos after a selected-photo failure. */}}
  // Let old background requests finish before starting another pair of workers.
  await Promise.allSettled(Array.from(originalViewerPending.values()));
  const run=async(queue)=>{
    const worker=async()=>{
      while(stillActive()&&queue.length){
        const id=queue.shift();
        try{await fetchOriginalViewerPhoto(id,80,stillActive);}catch(_){/* Background errors must not interrupt browsing. */}
      }
    };
    await Promise.all([worker(),worker()]);
  };
  await run(near);
  if(stillActive())await run(remaining);
}
const viewerDragFiles = new WeakMap();
function prepareViewerDragFile(img, dataUrl) {
  viewerDragFiles.delete(img);
  const match=String(dataUrl).match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/);
  if(!match)return;
  try {
    const decoded=atob(match[2]);
    const bytes=new Uint8Array(decoded.length);
    for(let i=0;i<decoded.length;i++)bytes[i]=decoded.charCodeAt(i);
    const extensions={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif'};
    const item=viewerPhotos[viewerIndex]||{};
    const stem=((item.nama||'photo')+'_'+(item.tanggal||'')+'_'+(viewerIndex+1)).replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').slice(0,120);
    const file=new File([bytes],stem+'.'+(extensions[match[1]]||'img'),{type:match[1]});
    viewerDragFiles.set(img,{file,dataUrl});
  } catch (_) { /* Leave native image dragging available if file preparation is unavailable. */ }
}
function attachViewerDragPayload(event,img) {
  const transfer=event.dataTransfer;
  const prepared=viewerDragFiles.get(img);
  if(!transfer||!prepared)return;
  transfer.effectAllowed='copy';
  const set=(format,value)=>{try{transfer.setData(format,value);}catch(_){}};
  set('text/html','<img src="'+escapeHtml(prepared.dataUrl)+'" alt="'+escapeHtml(prepared.file.name)+'">');
  set('DownloadURL',prepared.file.type+':'+prepared.file.name+':'+prepared.dataUrl);
  try{if(transfer.items)transfer.items.add(prepared.file);}catch(_){}
  try{transfer.setDragImage(img,Math.min(img.clientWidth/2,100),Math.min(img.clientHeight/2,100));}catch(_){}
}

function updateViewerZoomHint() {
  const img=document.getElementById('photoViewerImg');
  if(!img)return;
  const mouseMode=window.matchMedia('(hover:hover) and (pointer:fine)').matches;
  if(!mouseMode){img.removeAttribute('title');return;}
  img.title=currentLang==='ja'
    ? (zoomLevel>1?'ダブルクリックで元のサイズに戻す':'ダブルクリックで拡大')
    : (zoomLevel>1?'Double-click to reset zoom':'Double-click to zoom in');
}


// Background work shares a priority queue. User requests can use the second slot.
const menuLoadJobs=new Map();
let menuLoadOrder=0,menuLoadRunning=0,menuLoadForeground=0,menuThumbnailsRunning=0;
let menuDataEpoch=0,menuIntent=0,mainWarmSequence=0;
let menuLoadWakeTimer=null;
const galleryPreparedAt=new Map();
const reportPageCache=new Map();
let todoPreparedAt=0;
const mainLoadState={master:false,todo:false,journal:false,followups:false,photos:false};
function enqueueMenuLoad(key,priority,run,valid=()=>true) {
  const existing=menuLoadJobs.get(key);
  if(existing){existing.priority=Math.max(existing.priority,priority);existing.valid=valid;pumpMenuLoads();return existing.promise;}
  const job={key,priority,run,valid,order:++menuLoadOrder,running:false};
  job.promise=new Promise((resolve,reject)=>{job.resolve=resolve;job.reject=reject;});
  menuLoadJobs.set(key,job);pumpMenuLoads();return job.promise;
}
function pumpMenuLoads() {
  const jobs=Array.from(menuLoadJobs.values()).filter(job=>!job.running).sort((a,b)=>b.priority-a.priority||a.order-b.order);
  for(const job of jobs){
    if(!job.valid()){menuLoadJobs.delete(job.key);job.resolve(null);continue;}
    const foreground=job.priority>=100;
    // Limit visible thumbnails separately so they leave room for interactive menu reads.
    const thumbnail=job.key.startsWith('report-thumbnail:');
    if(thumbnail ? menuThumbnailsRunning>=8 : menuLoadRunning-menuThumbnailsRunning>=2)continue;
    if(!foreground&&(menuLoadRunning>0||menuLoadForeground>0||isFormSubmissionLocked||isSubmittingFollowUp))continue;
    job.running=true;menuLoadRunning++;if(foreground)menuLoadForeground++;
    if(thumbnail)menuThumbnailsRunning++;
    Promise.resolve().then(job.run).then(job.resolve,job.reject).finally(()=>{
      menuLoadJobs.delete(job.key);menuLoadRunning--;if(foreground)menuLoadForeground--;
      if(thumbnail)menuThumbnailsRunning--;
      pumpMenuLoads();
    });
  }
  if(!menuLoadRunning&&menuLoadJobs.size&&(isFormSubmissionLocked||isSubmittingFollowUp)&&!menuLoadWakeTimer) {
    menuLoadWakeTimer=setTimeout(()=>{menuLoadWakeTimer=null;pumpMenuLoads();},250);
  }
}
function menuRpc(method,...args) {
  return new Promise((resolve,reject)=>google.script.run.withSuccessHandler(resolve).withFailureHandler(reject)[method](...args));
}
function markMainLoadReady(part) {
  mainLoadState[part]=true;
  if(part==='todo')todoPreparedAt=Date.now();
  if(Object.values(mainLoadState).every(Boolean))warmMainMenus();
}
function changeMenuIntent() {menuIntent++;pumpMenuLoads();return menuIntent;}
function invalidateMenuData() {
  menuDataEpoch++;reportPageCache.clear();galleryPageCache={};galleryPreparedAt.clear();mainWarmSequence++;pumpMenuLoads();
}
function getPreparedGalleryPage(page,priority=100,valid=()=>true) {
  if(galleryPageCache[page]&&Date.now()-(galleryPreparedAt.get(page)||0)<60000)return Promise.resolve(galleryPageCache[page]);
  const epoch=menuDataEpoch;
  return enqueueMenuLoad('gallery:'+epoch+':'+page,priority,async()=>{
    const result=await menuRpc('getGalleryPhotos',page,GALLERY_PAGE_SIZE);
    if(epoch===menuDataEpoch&&result){galleryPageCache[page]=result;galleryPreparedAt.set(page,Date.now());}
    return result;
  },valid);
}
function getPreparedReportPage(filters,priority=100,valid=()=>true) {
  const cacheKey=JSON.stringify(filters),cached=reportPageCache.get(cacheKey);
  if(cached&&Date.now()-cached.at<60000)return Promise.resolve(cached.result);
  const epoch=menuDataEpoch;
  return enqueueMenuLoad('reports:'+epoch+':'+cacheKey,priority,async()=>{
    const result=await menuRpc('getJurnalPage',filters);
    if(epoch===menuDataEpoch&&result){reportPageCache.set(cacheKey,{at:Date.now(),result});while(reportPageCache.size>20)reportPageCache.delete(reportPageCache.keys().next().value);}
    return result;
  },valid);
}
function primeReportPage(result) {
  if(!result)return;
  reportPageCache.set(JSON.stringify({company:'ALL',category:'ALL',urgency:'ALL',search:'',page:result.currentPage||1}),{at:Date.now(),result});
}
let mainPrefetchScheduled = false;
function warmMainMenus() {
  if (desktopPanelMode || mainPrefetchScheduled || document.hidden || !window.ReportAuth?.hasVerifiedSession() ||
      !Object.values(mainLoadState).every(Boolean)) return;
  mainPrefetchScheduled = true;
  const run = () => {
    mainPrefetchScheduled = false;
    prepareMainMenus();
  };
  if ('requestIdleCallback' in window) window.requestIdleCallback(run, { timeout: 2000 });
  else setTimeout(run, 250);
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) warmMainMenus();
});

async function prepareMainMenus() {
  const sequence = ++mainWarmSequence;
  const intent = menuIntent;
  const mainOverlays = ['galleryModalOverlay', 'photoViewerOverlay', 'reportsModalOverlay', 'todoModalOverlay', 'followUpModalOverlay'];
  const valid = () => sequence === mainWarmSequence && intent === menuIntent &&
    !document.hidden && window.ReportAuth?.hasVerifiedSession() &&
    !mainOverlays.some(id => document.getElementById(id)?.classList.contains('is-open'));
  if (!valid()) return;

  try {
    const firstGallery = await getPreparedGalleryPage(1, 50, valid);
    if (!valid()) return;
    await warmGalleryThumbnails(firstGallery,valid);
    if (!valid()) return;
    await warmGalleryOriginals(firstGallery,valid);
    if (!valid()) return;
    const filters = { company: 'ALL', category: 'ALL', urgency: 'ALL', search: '', page: 1 };
    const firstReportPage = await getPreparedReportPage(filters, 45, valid);
    if (!valid()) return;

    if (firstReportPage?.totalPages > 1) {
      await getPreparedReportPage({ ...filters, page: 2 }, 30, valid);
    }
    if (valid() && firstGallery?.totalPages > 1) await getPreparedGalleryPage(2,20,valid);
  } catch (_) { /* Opening a menu can retry its data request. */ }
}

async function warmGalleryThumbnails(result, valid) {
  if (!reportThumbnailBatchAvailable || !valid()) return;
  const limit = window.matchMedia('(max-width: 720px)').matches ? 8 : 12;
  const ids = [...new Set((result?.photos || []).slice(0,limit)
    .map(photo => reportThumbnailFileId(photo.fotoUrl)).filter(Boolean))];
  for (let offset = 0; offset < ids.length && valid(); offset += 4) {
    const batch = ids.slice(offset,offset+4);
    try {
      await enqueueMenuLoad('warm-gallery-thumbnails:'+batch.join(','),35,async () => {
        const missing = batch.filter(id => !reportThumbnailRequests.has(id));
        if (!missing.length) return;
        const previews = await menuRpc('getPhotoThumbnails',missing);
        if (window.ReportAuth?.hasVerifiedSession()) rememberReportThumbnails(previews);
      },valid);
    } catch (_) { return; }
  }
}

async function warmGalleryOriginals(result, valid) {
  const network = navigator.connection;
  if (network?.saveData || /2g$/.test(network?.effectiveType || '')) return;
  const ids = [...new Set((result?.photos || []).slice(0,2)
    .map(photo => reportThumbnailFileId(photo.fotoUrl)).filter(Boolean))];
  for (const id of ids) {
    if (!valid()) return;
    try { await fetchOriginalViewerPhoto(id,30,valid); }
    catch (_) { /* The viewer can retry when the photo is opened. */ }
  }
}

async function warmGallerySteps(result) {
  const intent = menuIntent;
  const valid = () => intent === menuIntent &&
    document.getElementById('galleryModalOverlay').classList.contains('is-open') &&
    !document.getElementById('photoViewerOverlay').classList.contains('is-open');
  if (!valid() || result.currentPage >= result.totalPages) return;

  try {
    await getPreparedGalleryPage(result.currentPage + 1, 15, valid);
  } catch (_) { /* Page navigation can retry independently. */ }
}
function warmReportNext(result,filters) {
  const intent=menuIntent;
  const valid=()=>intent===menuIntent&&document.getElementById('reportsModalOverlay').classList.contains('is-open');
  if(result.currentPage<result.totalPages)getPreparedReportPage({...filters,page:result.currentPage+1},20,valid).catch(()=>{});
}
function fetchOriginalViewerPhoto(id,priority=100,valid=()=>true) {
  if(originalViewerCache.has(id))return fetchOriginalViewerPhotoRaw(id);
  return enqueueMenuLoad('original:'+id,priority,()=>fetchOriginalViewerPhotoRaw(id),valid);
}


// Independent draft records, serialized locally and guarded across tabs.
let draftSaveGeneration=0;
let draftMissingPhotos=0;
let draftExpectedPhotoIds=[];
let activeDraftId='', draftRevision=0, draftConflict=false, draftLoading=false;
let draftDBPromise=null, draftWork=Promise.resolve();
function ensureActiveDraftId(){return activeDraftId || (activeDraftId=newSubmissionId());}
function photoDraftKey(id,uid){return draftStorageKey+':photo:'+id+':'+uid;}
function queueDraftWork(run){const job=draftWork.then(run);draftWork=job.catch(()=>{});return job;}
function openDraftDB(){
  if(draftDBPromise)return draftDBPromise;
  draftDBPromise=new Promise((resolve,reject)=>{
    if(!window.indexedDB){reject(new Error('IndexedDB unavailable'));return;}
    const request=indexedDB.open('jurnal-local-drafts',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('parts',{keyPath:'key'});
    request.onsuccess=()=>{const db=request.result;db.onversionchange=()=>{db.close();draftDBPromise=null;};resolve(db);};
    request.onerror=()=>reject(request.error);
    request.onblocked=()=>reject(new Error('Draft database blocked'));
  });
  draftDBPromise.catch(()=>{draftDBPromise=null;});return draftDBPromise;
}
async function readDraftRecords(){
  const db=await openDraftDB();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('parts','readonly'),records=[];
    const req=tx.objectStore('parts').openCursor();
    req.onsuccess=()=>{const c=req.result;if(!c)return;if(c.key.startsWith(draftStorageKey+':'))records.push(c.value);c.continue();};
    tx.oncomplete=()=>resolve(records);tx.onabort=()=>reject(tx.error || new Error('Draft read failed'));
  });
}
async function draftMutation(change){
  if(draftConflict)throw new Error('Another tab changed this draft');
  const db=await openDraftDB();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('parts','readwrite'),store=tx.objectStore('parts');
    const request=store.get(draftStorageKey+':head');let nextRevision;
    request.onsuccess=()=>{
      const current=request.result?request.result.revision:0;
      if(current!==draftRevision){
        draftConflict=true;setFormInteractionLocked(true);
        document.getElementById('draftStatus').textContent=revisionT().otherTab+' '+(currentLang==='ja'?'再読み込みしてください。':'Reload to continue.');
        tx.abort();return;
      }
      nextRevision=current+1;
      try{change(store);store.put({key:draftStorageKey+':head',revision:nextRevision});}
      catch(err){tx.abort();}
    };
    tx.oncomplete=()=>{draftRevision=nextRevision;resolve();};
    tx.onabort=()=>reject(tx.error || new Error('Draft write cancelled'));
  });
}
async function ensureDraftPhotosAvailable(){
  if(pendingSubmission)return; // Never change a submission whose result is uncertain.
  const recentUploadCutoff = Date.now() - 10 * 60 * 1000;
  const recentlyUploaded = photo => photo.status === 'ready' && photo.uploadedAt >= recentUploadCutoff;
  const olderPhotos = selectedCompressedPhotos.filter(photo => photo.status === 'ready' && !recentlyUploaded(photo));
  const checks = olderPhotos.length
    ? await menuRpc('checkDraftPhotos', olderPhotos.map(photo => photo.fileId))
    : [];
  const available = new Set(checks.filter(check => check.available).map(check => check.fileId));
  for (const photo of selectedCompressedPhotos) {
    if (recentlyUploaded(photo) || (photo.status === 'ready' && available.has(photo.fileId))) continue;
    if(!photo.base64){photo.status='error';continue;}
    // Only missing files are reuploaded; valid existing uploads remain reusable.
    photo.status='uploading';photo.retryCount=0;renderPhotoThumbnails();
    try{
      const response=await menuRpc('uploadSinglePhoto',{base64:photo.base64,mimeType:photo.mimeType},
        selectedPersonSingle?selectedPersonSingle.fullName:(selectedPersonMulti?selectedPersonMulti.fullName:'Pemagang'));
      if(!response || !response.success)throw new Error('Upload failed');
      photo.fileId=response.fileId;photo.url=response.url;photo.status='ready';
      photo.uploadedAt = Date.now();
    }catch(_){photo.status='error';}
  }
  renderPhotoThumbnails();
}

// Independent per-photo fallback for browsers where IndexedDB is unavailable.
function mergeFallbackPhotos(records){
  const merged=new Map(records.map(r=>[r.key,r]));
  try {
    for(let i=0;i<localStorage.length;i++){
      const key=localStorage.key(i);if(!key || !key.startsWith(draftStorageKey+':photo:'))continue;
      try {const row=JSON.parse(localStorage.getItem(key));if(row && row.key===key && row.photo && row.photo.base64 && !merged.has(key))merged.set(key,row);}catch(_){}
    }
  }catch(_){}
  return Array.from(merged.values());
}
function removeFallbackPhotos(id,keep=[]){
  if(!id)return;
  try {const prefix=draftStorageKey+':photo:'+id+':';
    for(let i=localStorage.length-1;i>=0;i--){const key=localStorage.key(i);if(key && key.startsWith(prefix) && !keep.includes(key.slice(prefix.length)))localStorage.removeItem(key);}
  }catch(_){}
}


let packageManage=false,packageBusy=false,packagePhotos=[],packageConfirmAction=null,packageFocus=null,packageLoadSequence=0;
const packageWords={
 ja:{trash:'🗑 ごみ箱',manage:'写真・対応記録を管理',removeReport:'報告をごみ箱へ',removePhoto:'写真をごみ箱へ',removeFollow:'対応記録をごみ箱へ',restore:'復元',purge:'完全に削除',retry:'削除を再試行',cancel:'キャンセル',empty:'ごみ箱は空です。',loading:'読み込み中…',hint:'ごみ箱の報告は写真・対応記録とまとめて復元できます。完全削除まで自動削除されません。',soft:'ごみ箱から復元できます。報告を移動すると、写真と対応記録も一覧から非表示になります。',hard:'元に戻せません。報告を完全削除すると、すべての写真と対応記録も削除されます。写真はGoogle Driveのゴミ箱へ移動します。',token:'削除',type:'確認のため「削除」と入力してください。',report:'報告',photo:'写真',follow:'対応記録',parent:'先に報告を復元してください。',pending:'写真の削除を再試行してください。復元はできません。',unsaved:'編集中・未送信の内容があります。保存またはキャンセルしてから操作してください。',failed:'処理を完了できませんでした。同じ操作を再試行してください。',moved:'ごみ箱へ移動しました。',restored:'復元しました。',removed:'削除しました。',noPhotos:'写真はありません。'},
 en:{trash:'🗑 Trash',manage:'Manage photos and follow-ups',removeReport:'Move report to trash',removePhoto:'Move photo to trash',removeFollow:'Move follow-up to trash',restore:'Restore',purge:'Delete permanently',retry:'Retry cleanup',cancel:'Cancel',empty:'Trash is empty.',loading:'Loading…',hint:'Restore a report together with its photos and follow-ups. Items remain here until you delete them permanently.',soft:'You can restore this from Trash. Moving a report also hides its photos and follow-ups.',hard:'This cannot be undone in the app. Deleting a report removes all its photos and follow-ups. Photos move to Google Drive Trash.',token:'DELETE',type:'Type DELETE to confirm.',report:'Report',photo:'Photo',follow:'Follow-up',parent:'Restore the report first.',pending:'Photo cleanup needs a retry. Restore is no longer available.',unsaved:'Save or cancel the edits and unsent follow-up before continuing.',failed:'Could not complete this action. Retry the same action.',moved:'Moved to trash.',restored:'Restored.',removed:'Deleted.',noPhotos:'No photos.'}
};
function packageT(){return packageWords[currentLang]||packageWords.ja;}
function updatePackageLabels(){
 updateTrashBulkButtons();
 const t=packageT();[['packageManageButton',t.manage],['packageTrashReportButton',t.removeReport],['packageOpenTrash',t.trash],['packageTrashTitle',t.trash],['packageTrashHint',t.hint],['packageConfirmCancel',t.cancel]].forEach(([id,text])=>{const e=document.getElementById(id);if(e)e.textContent=text;});
}
function packageCanEdit(){return !!packageEntry && packageLoaded && !packageBusy;}
function renderPackagePhotos(){
 const box=document.getElementById('packagePhotos');if(!box)return;box.replaceChildren();if(!packagePhotos.length){box.textContent=packageT().noPhotos;return;}
 packagePhotos.forEach(photo=>{const card=document.createElement('div');card.className='package-photo';const img=document.createElement('img');setReportPhotoThumbnail(img, photo.url);img.alt=packageT().photo;
 const by=document.createElement('div');by.innerHTML=authorLabel(photo.uploaderName || packageEntry.authorName, true);card.append(img,by);const button=document.createElement('button');button.type='button';button.className='revision-small-button package-danger';button.textContent=packageT().removePhoto;
 button.onclick=()=>{if(packageCanEdit())showPackageConfirm({method:'trashJournalItem',args:['photo',packageEntry.id,photo.id],title:packageT().removePhoto,description:packageReportLabel(packageEntry),permanent:false});};card.append(button);box.appendChild(card);});
}
function packageReportLabel(entry){const excerpt=String(entry.catatan||entry.note||'').replace(/\s+/g,' ').trim();const details=[entry.nama||entry.name||'',entry.perusahaan||entry.company||'',[entry.tanggal||entry.date||'',entry.kategori||entry.category||''].filter(Boolean).join(' · '),excerpt.length>180?excerpt.slice(0,177)+'…':excerpt].filter(Boolean);return details.join('\n');}
function confirmReportTrash(){if(!packageCanEdit())return;showPackageConfirm({method:'trashJournalItem',args:['report',packageEntry.id,''],title:packageT().removeReport,description:packageReportLabel(packageEntry),permanent:false});}
function confirmFollowTrash(item){if(!packageCanEdit())return;showPackageConfirm({method:'trashJournalItem',args:['follow',packageEntry.id,item.id],title:packageT().removeFollow,description:packageReportLabel(packageEntry)+'\n\n'+item.note,permanent:false});}
function showPackageConfirm(action){
 if(packageBusy)return;packageFocus=action.returnFocus||document.activeElement;packageConfirmAction=action;const t=packageT();
 document.getElementById('packageConfirmTitle').textContent=action.title;document.getElementById('packageConfirmDescription').textContent=action.description;
 if(action.method==='trashJournalItem'&&!action.args[3])action.args[3]=newSubmissionId();
 const isReport=action.kind==='report'||(action.method==='trashJournalItem'&&action.args[0]==='report');
 document.getElementById('packageConfirmWarning').textContent=action.method==='trashJournalReports'?reportsT().bulkWarning:action.permanent?(isReport?t.hard:(currentLang==='ja'?'この項目のみを完全に削除します。報告と他の項目は残ります。元に戻せません。':'Only this item is permanently removed. The report and other items remain. This cannot be undone in the app.')):(isReport?t.soft:(currentLang==='ja'?'この項目のみをごみ箱へ移動します。報告と他の項目は残ります。ごみ箱から復元できます。':'Only this item moves to Trash. The report and other items remain. You can restore it from Trash.'));
 document.getElementById('packageConfirmTokenLabel').textContent=t.type;document.getElementById('packageConfirmTokenLabel').hidden=!action.permanent||!!action.simpleConfirmation;
 const input=document.getElementById('packageConfirmToken');input.value='';input.hidden=!action.permanent||!!action.simpleConfirmation;
 document.getElementById('packageConfirmError').textContent='';document.getElementById('packageConfirmSubmit').textContent=action.permanent?t.purge:action.title;
 document.getElementById('packageConfirmOverlay').hidden=false;syncReportsScrollLock();updatePackageConfirmButton();document.getElementById('packageConfirmCancel').focus();
}
function updatePackageConfirmButton(){document.getElementById('packageConfirmSubmit').disabled=packageBusy || !packageConfirmAction || (packageConfirmAction.permanent && !packageConfirmAction.simpleConfirmation && document.getElementById('packageConfirmToken').value.trim()!==packageT().token);}
function closePackageConfirm(){if(packageBusy)return;document.getElementById('packageConfirmOverlay').hidden=true;packageConfirmAction=null;if(packageFocus && packageFocus.isConnected)packageFocus.focus({preventScroll:true});syncReportsScrollLock();}
async function runPackageAction(){
 if(packageBusy||!packageConfirmAction||document.getElementById('packageConfirmSubmit').disabled)return;
 const action=packageConfirmAction;packageBusy=true;document.getElementById('packageConfirmCancel').disabled=true;updatePackageConfirmButton();updateReportsControls();
 try{
  const result=action.method==='clientPurgeAllTrash'?await runPackageTrashBulk('purge',action.ids):action.method==='trashJournalReports'?await runReportsBulk(action):await menuRpc(action.method,...action.args);
  if(!result||!result.success){if(result&&result.retryable&&!document.getElementById('packageTrashOverlay').hidden)await loadPackageTrash();throw Error(result&&result.message||packageT().failed);}
  packageBusy=false;closePackageConfirm();invalidateMenuData();
  if(packageEntry){if(action.method==='trashJournalItem'&&action.args[0]==='report')closePackageManager();else await reloadPackageManager();}
  loadDashboard();loadJurnalPage(action.method==='trashJournalReports');loadRecentFollowUps();if(!document.getElementById('packageTrashOverlay').hidden)await loadPackageTrash();
  if(result.bulkMessage)document.getElementById('packageTrashProgress').textContent=result.bulkMessage;
  if(result.bulkError)document.getElementById('packageTrashError').textContent=result.bulkError;
  if(action.method!=='trashJournalReports'&&action.method!=='clientPurgeAllTrash')showAutoFadeStatus(getActiveStatusId(),action.permanent?packageT().removed:packageT().moved,false);
 }catch(err){document.getElementById('packageConfirmError').textContent=err.message||packageT().failed;}
 finally{packageBusy=false;updateTrashBulkButtons();document.getElementById('packageConfirmCancel').disabled=false;updatePackageConfirmButton();updateReportsControls();syncReportSelection();}
}
let packageTrashItems=[],packageTrashLoading=false,packageTrashMarkMode=false;
const packageTrashSelected=new Set();
function trashBulkText(ja,en){return currentLang==='ja'?ja:en;}
function selectedTrashItems(){return packageTrashItems.filter(item=>packageTrashSelected.has(item.id));}
function setTrashItemSelected(item,checked){
 if(packageBusy||packageTrashLoading)return;
 if(checked){
  packageTrashSelected.add(item.id);
  if(item.parentInTrash){const parent=packageTrashItems.find(row=>row.kind==='report'&&row.entryId===item.entryId);if(parent)packageTrashSelected.add(parent.id);}
 }else{
  packageTrashSelected.delete(item.id);
  if(item.kind==='report')packageTrashItems.filter(row=>row.parentInTrash&&row.entryId===item.entryId).forEach(row=>packageTrashSelected.delete(row.id));
 }
 updateTrashBulkButtons();
}
function updateTrashBulkButtons(){
 const restore=document.getElementById('packageRestoreAll'),purge=document.getElementById('packagePurgeAll'),mark=document.getElementById('packageTrashMark'),all=document.getElementById('packageTrashSelectAll');
 if(!restore||!purge||!mark||!all)return;
 const chosen=selectedTrashItems(),selectable=packageTrashItems,blocked=packageBusy||packageTrashLoading;
 mark.textContent=packageTrashMarkMode?trashBulkText('選択を終了','Done selecting'):trashBulkText('選択','Select items');mark.disabled=blocked;
 all.hidden=!packageTrashMarkMode;all.disabled=blocked||!selectable.length;
 const allSelected=selectable.length>0&&selectable.every(item=>packageTrashSelected.has(item.id));
 all.textContent=allSelected?trashBulkText('すべて解除','Clear selection'):trashBulkText('すべて選択','Select all');
 document.getElementById('packageTrashSelectedCount').textContent=packageTrashMarkMode?trashBulkText('選択中: ','Selected: ')+chosen.length:'';
 restore.hidden=purge.hidden=!packageTrashMarkMode;
 restore.textContent=trashBulkText('選択した項目を復元','Restore selected');purge.textContent=trashBulkText('選択した項目を完全に削除','Delete selected permanently');
 restore.disabled=blocked||!chosen.some(item=>item.state==='TRASH');purge.disabled=blocked||!chosen.length;
 document.querySelectorAll('#packageTrashList .package-trash-check').forEach(check=>{check.hidden=!packageTrashMarkMode;check.disabled=blocked;check.checked=packageTrashSelected.has(check.value);});
 document.querySelectorAll('#packageTrashList .package-item > .package-footer').forEach(footer=>footer.hidden=packageTrashMarkMode);
}
function togglePackageTrashMark(){if(packageBusy||packageTrashLoading)return;packageTrashMarkMode=!packageTrashMarkMode;if(!packageTrashMarkMode)packageTrashSelected.clear();updateTrashBulkButtons();}
function selectAllPackageTrash(){
 if(packageBusy||packageTrashLoading)return;
 const available=packageTrashItems,all=available.every(item=>packageTrashSelected.has(item.id));
 packageTrashSelected.clear();if(!all)available.forEach(item=>packageTrashSelected.add(item.id));updateTrashBulkButtons();
}
function confirmPurgeAllPackageTrash(){
 if(packageBusy||packageTrashLoading)return;const chosen=selectedTrashItems();if(!chosen.length)return;
 showPackageConfirm({method:'clientPurgeAllTrash',ids:chosen.map(item=>item.id),args:[],kind:'report',permanent:true,simpleConfirmation:true,title:trashBulkText('選択した項目を完全に削除','Delete selected permanently'),description:trashBulkText('選択した項目を完全に削除します: ','Permanently delete selected items: ')+chosen.length});
 document.getElementById('packageConfirmWarning').textContent=trashBulkText('選択した報告の写真・対応記録も削除されます。元に戻せません。','Selected reports include their photos and follow-ups. This cannot be undone in the app.');
}
async function runPackageTrashBulk(mode,ids){
 const progress=document.getElementById('packageTrashProgress'),chosen=packageTrashItems.filter(item=>ids.includes(item.id)).sort((a,b)=>Number(b.kind==='report')-Number(a.kind==='report')),results=[];
 updateTrashBulkButtons();
 // One server request handles up to five selected items under a single lock.
 for(let i=0;i<chosen.length;i+=5){
  const batch=chosen.slice(i,i+5);
  progress.textContent=trashBulkText('処理中','Processing')+'… '+i+' / '+chosen.length;
  try{
   const response=await menuRpc('mutateJournalTrashBatch',mode,batch.map(item=>item.id));
   if(!response||!response.success||!Array.isArray(response.results))throw Error(response&&response.message||packageT().failed);
   batch.forEach(item=>{const result=response.results.find(result=>result.id===item.id);results.push(result||{id:item.id,success:false,message:packageT().failed});});
  }catch(error){batch.forEach(item=>results.push({id:item.id,success:false,message:error.message||packageT().failed}));}
  results.filter(result=>result.success).forEach(result=>packageTrashSelected.delete(result.id));
  progress.textContent=trashBulkText('処理中','Processing')+'… '+Math.min(i+5,chosen.length)+' / '+chosen.length;
 }
 const completed=results.filter(result=>result.success).length,failed=results.length-completed;
 const errors=results.filter(result=>!result.success).map(result=>result.message||packageT().failed);
 return {success:true,bulkMessage:trashBulkText('完了','Completed')+': '+completed+' · '+trashBulkText('失敗','Failed')+': '+failed,bulkError:[...new Set(errors)].join(' · ')};
}
async function restoreAllPackageTrash(){
 if(packageBusy||packageTrashLoading)return;
 const ids=selectedTrashItems().filter(item=>item.state==='TRASH').map(item=>item.id);if(!ids.length)return;
 packageBusy=true;updateTrashBulkButtons();let message='',error='';
 try{const result=await runPackageTrashBulk('restore',ids);message=result.bulkMessage;error=result.bulkError;}
 catch(err){error=err.message||packageT().failed;}
 finally{invalidateMenuData();loadDashboard();loadJurnalPage();loadRecentFollowUps();await loadPackageTrash();packageBusy=false;updateTrashBulkButtons();document.getElementById('packageTrashProgress').textContent=message;document.getElementById('packageTrashError').textContent=error;}
}
async function openPackageTrash(){if(reportsFeed||packageBusy)return;packageTrashMarkMode=false;packageTrashSelected.clear();document.getElementById('packageTrashProgress').textContent='';updatePackageLabels();document.getElementById('packageTrashOverlay').hidden=false;syncReportsScrollLock();document.getElementById('packageTrashOverlay').querySelector('button').focus();await loadPackageTrash();}
function closePackageTrash(){if(packageBusy)return;document.getElementById('packageTrashOverlay').hidden=true;syncReportsScrollLock();}
async function loadPackageTrash(){
 packageTrashLoading=true;updateTrashBulkButtons();
 const list=document.getElementById('packageTrashList');list.textContent=packageT().loading;document.getElementById('packageTrashError').textContent='';
 try{const result=await menuRpc('getJournalTrash');if(!result || !result.success)throw Error(packageT().failed);packageTrashItems=result.items||[];for(const id of packageTrashSelected)if(!packageTrashItems.some(item=>item.id===id))packageTrashSelected.delete(id);list.replaceChildren();
  if(!result.items.length){list.textContent=packageT().empty;return;}
  result.items.forEach(item=>{const row=document.createElement('div');row.className='package-item';const check=document.createElement('input');check.type='checkbox';check.className='package-trash-check';check.value=item.id;check.dataset.parentBlocked=String(!!item.parentInTrash);check.setAttribute('aria-label',trashBulkText('選択: ','Select: ')+item.name+' · '+item.kind);check.addEventListener('change',()=>setTrashItemSelected(item,check.checked));row.append(check);const title=document.createElement('div');title.className='package-item-title';title.textContent=packageT()[item.kind]+' · '+item.name+' · '+item.date;
   const meta=document.createElement('small');meta.textContent=item.deletedAt+' · '+item.note.slice(0,120);const buttons=document.createElement('div');buttons.className='package-footer';
   if(item.parentInTrash){const text=document.createElement('small');text.textContent=trashBulkText('選択すると元の報告も選択されます。報告から先に処理します。','Selecting this item also selects its report. The report is processed first.');row.appendChild(text);}else{
    if(item.state==='TRASH'){const restore=document.createElement('button');restore.type='button';restore.className='revision-small-button';restore.textContent=packageT().restore;
     restore.onclick=()=>restorePackageItem(item);buttons.appendChild(restore);}
    const purge=document.createElement('button');purge.type='button';purge.className='revision-small-button package-danger';purge.textContent=item.state==='PURGING'?packageT().retry:packageT().purge;
    purge.onclick=()=>showPackageConfirm({method:'purgeJournalTrash',args:[item.id],kind:item.kind,title:purge.textContent,description:packageT()[item.kind]+'\n'+packageReportLabel(item),permanent:true});buttons.appendChild(purge);
   }row.prepend(title,meta);if(item.state==='PURGING'){const text=document.createElement('small');text.textContent=packageT().pending;row.appendChild(text);}row.appendChild(buttons);list.appendChild(row);
  });
 }catch(err){packageTrashItems=[];list.textContent='';document.getElementById('packageTrashError').textContent=err.message||packageT().failed;}finally{packageTrashLoading=false;updateTrashBulkButtons();}
}
async function restorePackageItem(item){
 if(packageBusy)return;packageBusy=true;
 try{const result=await menuRpc('restoreJournalTrash',item.id);if(!result || !result.success)throw Error(result&&result.message||packageT().failed);invalidateMenuData();loadDashboard();loadJurnalPage();loadRecentFollowUps();await loadPackageTrash();}
 catch(err){document.getElementById('packageTrashError').textContent=err.message||packageT().failed;}finally{packageBusy=false;}
}


let reportsSelecting=false,reportsSelected=new Set(),reportsPageEntries=[],reportsLoading=false,reportsBulkOperationId='',packageEntry=null,packageLoaded=false,packageHistory=[];
let reportsPreviousFocus=null,reportMenuFocus=null,reportActionsEntry=null,reportActionsFocus=null;
const reportsWords={
 ja:{select:'報告を選択',finish:'選択を終了',all:'このページのすべてを選択',count:n=>n+'件を選択中',move:'ごみ箱へ移動',manage:'報告を管理',filters:'絞り込み',close:'閉じる',photo:'写真',history:'対応記録',noHistory:'対応記録はありません。',bulkTitle:n=>n+'件の報告をごみ箱へ',bulkWarning:'選択した報告と、それぞれの写真・対応記録をごみ箱へ移動します。ごみ箱から復元できます。',result:(ok,failed,unknown)=>ok+'件を移動しました。'+(failed?' '+failed+'件は失敗しました。':'')+(unknown?' '+unknown+'件は結果未確認です。':'')+((failed||unknown)?' 残っている選択を確認し、再試行してください。':''),selectItem:'この報告を選択',menu:'報告の操作'},
 en:{select:'Select reports',finish:'Finish selection',all:'Select all on this page',count:n=>n+' selected',move:'Move to trash',manage:'Manage report',filters:'Filters',close:'Close',photo:'Photos',history:'Follow-ups',noHistory:'No follow-ups.',bulkTitle:n=>'Move '+n+' reports to trash',bulkWarning:'The selected reports, their photos and their follow-ups will move to Trash. You can restore them from Trash.',result:(ok,failed,unknown)=>ok+' moved.'+(failed?' '+failed+' failed.':'')+(unknown?' '+unknown+' unconfirmed.':'')+((failed||unknown)?' Review the remaining selections and retry.':''),selectItem:'Select this report',menu:'Report actions'}
};
function reportsT(){return reportsWords[currentLang]||reportsWords.ja;}
function updateReportsControls(){
 const t=reportsT();const set=(id,text)=>{const e=document.getElementById(id);if(e)e.textContent=text;};
 set('reportsSelectMode',reportsSelecting?t.finish:t.select);set('reportsSelectAllText',t.all);set('reportsBulkCount',t.count(reportsSelected.size));set('reportsBulkMove',t.move);set('reportsFiltersLabel',t.filters);
 set('packageManagerTitle',t.manage);set('packageManagerClose',t.close);set('packageManagedPhotosLabel',t.photo);set('packageManagedHistoryLabel',t.history);
 set('packageRowActionsTitle',t.menu);set('packageRowManage',t.manage);set('packageRowTrash',packageT().removeReport);set('packageRowCancel',packageT().cancel);
 const bar=document.getElementById('reportsSelectionBar');if(!bar)return;bar.hidden=!reportsSelecting;
 const box=document.getElementById('reportsModalOverlay');box.classList.toggle('reports-selecting',reportsSelecting);box.setAttribute('aria-busy',String(packageBusy||reportsLoading));
 document.getElementById('reportsSelectMode').disabled=packageBusy||reportsLoading;
 document.getElementById('reportsBulkMove').disabled=packageBusy||reportsLoading||!reportsSelected.size;
 const all=document.getElementById('reportsSelectAll');all.disabled=packageBusy||reportsLoading||!reportsPageEntries.length;all.checked=reportsPageEntries.length>0&&reportsPageEntries.every(e=>reportsSelected.has(e.id));all.indeterminate=reportsSelected.size>0&&!all.checked;
 const button=document.getElementById('packageTrashReportButton');if(button)button.disabled=packageBusy||!packageLoaded;
}
function syncReportSelection(){
 document.querySelectorAll('#recentTableBody input[data-report-id]').forEach(input=>{input.checked=reportsSelected.has(input.dataset.reportId);input.disabled=packageBusy||reportsLoading;input.closest('tr').classList.toggle('is-selected',input.checked);});updateReportsControls();
}
function resetReportSelection(clearResult=true){reportsSelected.clear();reportsBulkOperationId='';if(clearResult)document.getElementById('reportsBulkResult').textContent='';syncReportSelection();}
function toggleReportsSelection(){if(reportsFeed||packageBusy||reportsLoading)return;reportsSelecting=!reportsSelecting;resetReportSelection();closeReportMenus();}
function toggleReportSelected(id,checked){if(packageBusy||reportsLoading||!reportsSelecting||!reportsPageEntries.some(e=>e.id===id))return;reportsBulkOperationId='';if(checked)reportsSelected.add(id);else reportsSelected.delete(id);syncReportSelection();}
function selectAllReportsOnPage(checked){if(packageBusy||reportsLoading)return;reportsBulkOperationId='';reportsSelected.clear();if(checked)reportsPageEntries.forEach(e=>reportsSelected.add(e.id));syncReportSelection();}
function closeReportMenus(){closeReportActions(false);}
function reportSelectMarkup(item){return '<label class="reports-row-select"><input type="checkbox" data-report-id="'+escapeHtml(item.id)+'" aria-label="'+escapeHtml(reportsT().selectItem+': '+item.nama)+'" onchange="toggleReportSelected(this.dataset.reportId,this.checked)"></label>';}
function reportMenuMarkup(item){return '<button type="button" class="revision-small-button reports-row-menu" data-report-id="'+escapeHtml(item.id)+'" aria-label="'+escapeHtml(reportsT().menu+': '+item.nama)+'" onclick="openReportActions(\''+escapeHtml(item.id)+'\')">⋯</button>';}
function openReportActions(id){if(packageBusy||reportsSelecting||reportsLoading)return;reportActionsFocus=document.activeElement;openPackageManager(id);}
function closeReportActions(restoreFocus=true){if(packageBusy)return;document.getElementById('packageRowActionsOverlay').hidden=true;reportActionsEntry=null;syncReportsScrollLock();if(restoreFocus&&reportActionsFocus&&reportActionsFocus.isConnected)reportActionsFocus.focus({preventScroll:true});}
function reportContext(id){return reportsPageEntries.find(e=>e.id===id)||summaryMenuEntries.find(e=>e.id===id)||null;}
function renderPackageRequestState(photoMessage, historyMessage) {
 const body=document.getElementById('packageManagerBody');if(!body)return;body.replaceChildren();
 [[editorLabel('📷 写真','📷 Photos'),photoMessage],[revisionT().records,historyMessage]].forEach(([label,message])=>{const field=document.createElement('div');field.className='editor-field';const title=document.createElement('label');title.textContent=label;const state=document.createElement('div');state.className='fu-history';state.textContent=message;field.append(title,state);body.append(field);});
}
function beginPackageManager(entry){
 const id=String(entry&&entry.id||'');if(!id)return;
 const overlay=document.getElementById('packageManagerOverlay');if(!overlay)return;
 const save=document.getElementById('editorSave');if(save)save.remove();reportEditorState=null;
 overlay.__packageLoadToken=null;packageEntry=Object.assign({},entry,{id});packageLoaded=false;packageManage=true;packagePhotos=[];packageHistory=[];
 updatePackageLabels();updateReportsControls();prepareInlineManager();overlay.hidden=false;syncReportsScrollLock();document.getElementById('packageManagerClose').focus();
 return reloadPackageManager();
}
async function openPackageManager(id){
 if(packageBusy||reportsSelecting||reportsLoading)return;const entry=reportContext(id);if(!entry)return;reportMenuFocus=reportActionsFocus||document.activeElement;closeReportMenus();
 await beginPackageManager(entry);
}
async function openPackageManagerFromRoute(id){
 if(!id)return;reportMenuFocus=document.activeElement;closeReportMenus();
 await beginPackageManager({id:String(id)});
}
window.openPackageManagerFromRoute=openPackageManagerFromRoute;
async function reloadPackageManager(){
 if(!packageEntry)return;const id=String(packageEntry.id||''),overlay=document.getElementById('packageManagerOverlay');if(!id||!overlay||overlay.hidden)return;
 const token={};overlay.__packageLoadToken=token;const isCurrent=()=>overlay.__packageLoadToken===token&&document.contains(overlay)&&!overlay.hidden&&packageEntry&&packageEntry.id===id;
 let timeoutId=0;packageLoaded=false;packagePhotos=[];packageHistory=[];reportEditorState=null;updateReportsControls();const body=document.getElementById('packageManagerBody');if(body){body.replaceChildren();const loading=document.createElement('div');loading.className='package-loading-state';loading.setAttribute('role','status');loading.innerHTML='<span class="package-loading-spinner" aria-hidden="true"></span><span>'+editorLabel('読み込み中…','Loading…')+'</span>';body.append(loading);}
 try{
  const result=await Promise.race([menuRpc('getJournalPackage',id),new Promise((_,reject)=>{timeoutId=window.setTimeout(()=>reject(Error('package-load-timeout')),30000);})]);
  if(!isCurrent())return;if(!result||!result.success)throw Error(result&&result.message||packageT().failed);
  if(result.report)packageEntry=Object.assign({},packageEntry,result.report,{id});packagePhotos=Array.isArray(result.photos)?result.photos:[];packageHistory=Array.isArray(result.history)?result.history:[];packageLoaded=true;setupReportEditor();updateReportsControls();
 }catch(err){
  if(!isCurrent())return;console.error('[Report] Failed to load report editor data',id,err);
  packageLoaded=false;renderPackageRequestState(packageT().failed,revisionT().historyError);
  const body=document.getElementById('packageManagerBody');if(!body)return;const error=document.createElement('div');error.className='package-error';error.setAttribute('role','alert');error.textContent=currentLang==='ja'?'写真・対応記録を読み込めませんでした。接続を確認して再試行してください。':'Could not load photos and follow-ups. Check the connection and retry.';
  const retry=document.createElement('button');retry.type='button';retry.className='revision-small-button';retry.textContent=editorLabel('もう一度読み込む','Retry loading');retry.onclick=()=>reloadPackageManager();body.append(error,retry);updateReportsControls();
 }finally{if(timeoutId)window.clearTimeout(timeoutId);}
}
function closePackageManager(){if(packageBusy)return;packageLoadSequence++;const overlay=document.getElementById('packageManagerOverlay');if(overlay){overlay.__packageLoadToken=null;overlay.hidden=true;}document.getElementById('reportsModalOverlay').classList.remove('report-detail-open');managerPendingFollow=null;packageEntry=null;packagePhotos=[];packageHistory=[];packageLoaded=false;packageManage=false;reportEditorState=null;document.getElementById('editorSave')?.remove();syncReportsScrollLock();if(reportMenuFocus&&reportMenuFocus.isConnected)reportMenuFocus.focus({preventScroll:true});}
function renderManagedHistory(){
 const box=document.getElementById('packageManagedHistory');if(!box)return;box.replaceChildren();if(!packageHistory.length){box.textContent=reportsT().noHistory;return;}
 packageHistory.forEach(item=>{const row=document.createElement('div');row.className='fu-history-row';const meta=document.createElement('div');meta.className='fu-history-meta';meta.textContent=(item.legacy?revisionT().legacy:(item.eventDate||'')+' · '+(item.recordedAt||''))+(item.authorName?' · '+authorText(item.authorName,false):'');const note=document.createElement('div');note.textContent=item.note;
  const remove=document.createElement('button');remove.type='button';remove.className='revision-small-button package-danger';remove.textContent=packageT().removeFollow;remove.onclick=()=>confirmFollowTrash(item);row.append(meta,note,remove);box.appendChild(row);});
}
function confirmReportFromRow(id){if(packageBusy||reportsSelecting||reportsLoading)return;const entry=reportContext(id);if(!entry)return;closeReportMenus();showPackageConfirm({method:'trashJournalItem',args:['report',id,''],kind:'report',title:packageT().removeReport,description:packageReportLabel(entry),permanent:false,returnFocus:reportActionsFocus});}
function confirmReportsBulk(){
 if(packageBusy||reportsLoading||!reportsSelected.size)return;
 const entries=reportsPageEntries.filter(e=>reportsSelected.has(e.id));if(!entries.length)return;
 if(!reportsBulkOperationId)reportsBulkOperationId=newSubmissionId();
 showPackageConfirm({method:'trashJournalReports',args:[entries.map(e=>e.id),reportsBulkOperationId],kind:'report',title:reportsT().bulkTitle(entries.length),description:entries.map(e=>(e.nama||'')+' · '+(e.tanggal||'')).join('\n'),permanent:false});
}
async function runReportsBulk(action){
 const ids=action.args[0].slice(),operationId=action.args[1],results=[];
 for(let offset=0;offset<ids.length;offset+=10){
  const batch=ids.slice(offset,offset+10);
  try{const response=await menuRpc('trashJournalReports',batch,operationId);if(!response||!Array.isArray(response.results))throw Error('Unconfirmed response');
   for(const id of batch){const r=response.results.find(r=>r.entryId===id);results.push(r||{entryId:id,success:false,uncertain:true});}
  }catch(_){ids.slice(offset).forEach(id=>results.push({entryId:id,success:false,uncertain:true}));break;}
 }
 reportsSelected=new Set(results.filter(r=>!r.success).map(r=>r.entryId));
 const ok=results.filter(r=>r.success).length,unknown=results.filter(r=>!r.success&&r.uncertain).length,failed=results.filter(r=>!r.success&&!r.uncertain).length;
 document.getElementById('reportsBulkResult').textContent=reportsT().result(ok,failed,unknown);if(!reportsSelected.size)reportsBulkOperationId='';return {success:true,partial:!!reportsSelected.size};
}
let reportsBodyLock=null;
function syncReportsScrollLock(){
 const locked=document.getElementById('reportsModalOverlay').classList.contains('is-open')||['packageRowActionsOverlay','packageManagerOverlay','packageTrashOverlay','packageConfirmOverlay'].some(id=>{const el=document.getElementById(id);return el&&!el.hidden&&el.getClientRects().length>0;});
 if(locked&&!reportsBodyLock){const y=window.scrollY;reportsBodyLock={y,position:document.body.style.position,top:document.body.style.top,left:document.body.style.left,right:document.body.style.right,overflow:document.body.style.overflow};document.body.style.position='fixed';document.body.style.top=-y+'px';document.body.style.left='0';document.body.style.right='0';document.body.style.overflow='hidden';}
 else if(!locked&&reportsBodyLock){const old=reportsBodyLock;reportsBodyLock=null;['position','top','left','right','overflow'].forEach(key=>document.body.style[key]=old[key]);window.scrollTo(0,old.y);}
}
// Closing an ancestor modal must release the scroll lock too.
const reportsLockObserver=new MutationObserver(()=>syncReportsScrollLock());
['reportsModalOverlay','packageManagerOverlay','packageRowActionsOverlay','packageTrashOverlay','packageConfirmOverlay'].forEach(id=>reportsLockObserver.observe(document.getElementById(id),{attributes:true,attributeFilter:['class','hidden']}));
function syncReportsViewport(){const vv=window.visualViewport;document.documentElement.style.setProperty('--reports-vh',(vv?vv.height:window.innerHeight)+'px');document.documentElement.style.setProperty('--reports-top',(vv?vv.offsetTop:0)+'px');}
function prepareReportsModal(){
 reportsPreviousFocus=document.activeElement;reportsSelecting=false;resetReportSelection();document.getElementById('reportsFiltersDetails').open=!window.matchMedia('(max-width:900px)').matches;closeReportMenus();updateReportsControls();syncReportsViewport();syncReportsScrollLock();
}
window.addEventListener('resize',syncReportsViewport);if(window.visualViewport){window.visualViewport.addEventListener('resize',syncReportsViewport);window.visualViewport.addEventListener('scroll',syncReportsViewport);}syncReportsViewport();
document.getElementById('reportsModalOverlay').addEventListener('click',event=>{if(packageBusy){event.preventDefault();event.stopImmediatePropagation();}},true);
document.addEventListener('keydown',event=>{
 const ids=['editorPhotoViewer','packageConfirmOverlay','packageTrashOverlay','packageManagerOverlay','packageRowActionsOverlay'];const overlay=ids.map(id=>document.getElementById(id)).find(e=>e&&!e.hidden)|| (document.getElementById('reportsModalOverlay').classList.contains('is-open')?document.getElementById('reportsModalOverlay'):null);if(!overlay)return;
 if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();if(overlay.id==='editorPhotoViewer')overlay.hidden=true;else if(overlay.id==='packageConfirmOverlay')closePackageConfirm();else if(overlay.id==='packageTrashOverlay')closePackageTrash();else if(overlay.id==='packageManagerOverlay')closePackageManager();else if(overlay.id==='packageRowActionsOverlay')closeReportActions();else closeReportsModal();}
 if(event.key==='Tab'){const controls=Array.from(overlay.querySelectorAll('button:not(:disabled),input:not([hidden]):not(:disabled),select:not(:disabled),summary,textarea:not(:disabled)')).filter(e=>e.offsetParent!==null);if(!controls.length)return;const first=controls[0],last=controls[controls.length-1];
  if(event.shiftKey&&(document.activeElement===first||!overlay.contains(document.activeElement))){event.preventDefault();last.focus();}else if(!event.shiftKey&&(document.activeElement===last||!overlay.contains(document.activeElement))){event.preventDefault();first.focus();}
 }
},true);


function updateFollowSaveButton(){
 const button=document.getElementById('fuBtnSave'),label=document.getElementById('fuBtnSaveText');
 if(!currentFollowUpEntry||isSubmittingFollowUp)return;
 const note=document.getElementById('fuNoteInput').value.trim(),changed=document.getElementById('fuTargetStatus').value!==currentFollowUpEntry.status;
 button.disabled=!note&&!changed&&!pendingFollowUp;
 label.textContent=pendingFollowUp?revisionT().retry:note?revisionT().addFollow:currentLang==='ja'?'状態変更を保存':'Save status change';
 document.getElementById('fuEventDate').disabled=!note||!!pendingFollowUp;
}
document.getElementById('fuNoteInput').addEventListener('input',updateFollowSaveButton);
document.getElementById('fuTargetStatus').addEventListener('change',updateFollowSaveButton);
function reportActionsHtml(item){
 const history=item.followHistory&&item.followHistory.length?item.followHistory:(item.catatanFollowUp?[{note:item.catatanFollowUp}]:[]);
 return history.map(action=>'<div class="report-action-line">↳ <b>'+escapeHtml(i18n[currentLang].followSummary)+'</b> '+escapeHtml(action.note)+(action.eventDate?'<div class="fu-history-meta">'+escapeHtml(action.eventDate)+(action.authorName?' · '+escapeHtml(authorText(action.authorName,false)):'')+'</div>':'')+'</div>').join('');
}
function appendCardHistory(card,item){
 card.querySelectorAll('.attention-item-followup,.activity-item-note-clean,.card-history-fold').forEach(e=>e.remove());
 const history=item.followHistory&&item.followHistory.length?item.followHistory:(item.followNote||item.catatanFollowUp?[{note:item.followNote||item.catatanFollowUp,eventDate:item.followDate||''}]:[]);
 if(!history.length)return;
 const key=card.className+':'+item.id,stack=document.createElement('div');stack.className='follow-action-stack';
 const body=document.createElement('div'),older=document.createElement('div');older.hidden=!cardHistoryOpen.has(key);
 function renderAction(action){const row=document.createElement('div');row.className='follow-action-entry';const note=document.createElement('div');note.innerHTML='↳ <b>'+escapeHtml(i18n[currentLang].followSummary)+'</b> '+escapeHtml(action.note);row.append(note);if(action.eventDate){const date=document.createElement('div');date.className='fu-history-meta';date.textContent=action.eventDate+(action.authorName?' · '+authorText(action.authorName,false):'');row.append(date);}return row;}
 history.slice(0,-1).forEach(action=>older.append(renderAction(action)));body.append(older,renderAction(history[history.length-1]));
 if(history.length>1){const arrow=document.createElement('button');arrow.type='button';arrow.className='follow-fold-arrow';const update=()=>{arrow.setAttribute('aria-expanded',String(!older.hidden));arrow.setAttribute('aria-label',currentLang==='ja'?older.hidden?'以前の対応を表示':'以前の対応を閉じる':older.hidden?'Show previous follow-ups':'Hide previous follow-ups');};update();arrow.onclick=()=>{older.hidden=!older.hidden;if(older.hidden)cardHistoryOpen.delete(key);else cardHistoryOpen.add(key);update();};stack.append(arrow);}else stack.classList.add('single-action');
 stack.append(body);const footer=card.querySelector('.attention-actions-row,.recent-follow-up-footer');if(footer)card.insertBefore(stack,footer);else card.append(stack);
}
const cardHistoryOpen=new Set();


let summaryMenuEntries=[];let managerPendingFollow=null;
function managerText(ja,en){return currentLang==='ja'?ja:en;}
function prepareInlineManager(){
 const reports=document.getElementById('reportsModalOverlay'),manager=document.getElementById('packageManagerOverlay');
 manager.dataset.returnView = reports.classList.contains('is-open') ? 'reports' : 'home';
 reports.classList.toggle('report-detail-open', manager.dataset.returnView === 'reports');
 if (manager.parentElement !== document.body) document.body.append(manager);
 document.getElementById('packageManagerClose').textContent=managerText('← 一覧に戻る','← Back');
}

let reportEditorState=null;
function editorLabel(ja,en){return currentLang==='ja'?ja:en;}
function editorCalendar(root,value,onChange,label){
 root.innerHTML="<div id=\"eventDateSection\" class=\"event-date-section\">\n          <div class=\"event-date-row\">\n            <span id=\"lblEventDate\" class=\"event-date-label\">発生日</span>\n            <button type=\"button\" id=\"eventPrev\" class=\"event-day-arrow\" aria-label=\"前日\">‹</button>\n            <button type=\"button\" id=\"eventDateToggle\" class=\"event-date-toggle\" aria-expanded=\"false\" aria-controls=\"eventCalendar\"><span id=\"eventDateText\" aria-live=\"polite\"></span></button>\n            <button type=\"button\" id=\"eventNext\" class=\"event-day-arrow\" aria-label=\"翌日\">›</button>\n            <button type=\"button\" id=\"eventToday\" class=\"event-today-button\" aria-label=\"今日に戻る\"><span class=\"return-day-icon\" aria-hidden=\"true\">⟲</span><span id=\"eventTodayText\">今日</span></button>\n          </div>\n          <div id=\"eventCalendar\" class=\"event-calendar\" hidden>\n            <div class=\"event-calendar-header\">\n              <button type=\"button\" id=\"eventMonthPrev\" aria-label=\"前月\">‹</button>\n              <span id=\"eventMonthLabel\" aria-live=\"polite\"></span>\n              <button type=\"button\" id=\"eventMonthNext\" aria-label=\"翌月\">›</button>\n              <button type=\"button\" id=\"eventCalendarClose\" aria-label=\"カレンダーを閉じる\">×</button>\n            </div>\n            <div id=\"eventWeekdays\" class=\"event-calendar-grid event-weekdays\"></div>\n            <div id=\"eventDays\" class=\"event-calendar-grid\"></div>\n          </div>\n        </div>\n\n        ";const find=id=>root.querySelector('[data-calendar-id="'+id+'"]')||root.querySelector('[id="'+id+'"]');let eventDateValue=value,calendarMonth=value.slice(0,7),isFormSubmissionLocked=false;
 function scheduleDraftSave(){onChange(eventDateValue);} 
 function renderEventDate() {
  const toggle = find('eventDateToggle');
  if (!toggle) return;
  find('eventDateText').textContent = (eventDateValue || serverToday || localDateInJapan()).replaceAll('-', '/');
  find('eventNext').disabled = isFormSubmissionLocked || !eventDateValue || eventDateValue >= serverToday;
  find('eventPrev').disabled = isFormSubmissionLocked || !eventDateValue;
  toggle.disabled = isFormSubmissionLocked || !eventDateValue;
  const reset = find('eventToday');
  reset.style.visibility = !eventDateValue || eventDateValue === serverToday ? 'hidden' : 'visible';
  reset.disabled = isFormSubmissionLocked || eventDateValue === serverToday;
  reset.setAttribute('aria-hidden', String(eventDateValue === serverToday));
  renderEventCalendar();
}

function shiftEventDate(amount) {
  if (isFormSubmissionLocked) return;
  const date = new Date((eventDateValue || serverToday) + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + amount);
  const value = date.toISOString().slice(0, 10);
  if (validClientDate(value)) { eventDateValue = value; renderEventDate(); scheduleDraftSave(); }
}

function toggleEventCalendar() {
  if (isFormSubmissionLocked) return;
  const calendar = find('eventCalendar');
  calendar.hidden = !calendar.hidden;
  if (!calendar.hidden) calendarMonth = eventDateValue.slice(0, 7);
  find('eventDateToggle').setAttribute('aria-expanded', String(!calendar.hidden));
  renderEventCalendar();
}

function closeEventCalendar() {
  find('eventCalendar').hidden = true;
  find('eventDateToggle').setAttribute('aria-expanded', 'false');
}

function renderEventCalendar() {
  const calendar = find('eventCalendar');
  if (!calendar || calendar.hidden || !calendarMonth) return;
  const first = new Date(calendarMonth + '-01T12:00:00Z');
  const t = {...revisionT(),selectDate:label===revisionT().followDate?editorLabel('対応日を選択','Select follow-up date'):revisionT().selectDate};
  find('eventMonthLabel').textContent = new Intl.DateTimeFormat(currentLang === 'en' ? 'en-US' : 'ja-JP', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(first);
  find('eventMonthNext').disabled = calendarMonth >= serverToday.slice(0, 7);
  const names = currentLang === 'en' ? ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'] : ['日','月','火','水','木','金','土'];
  const weekdays=find('eventWeekdays');if(weekdays)weekdays.replaceChildren(...names.map(name => { const span = document.createElement('span'); span.textContent = name; return span; }));
  const grid = find('eventDays'); if(!grid)return; grid.replaceChildren();
  for (let i = 0; i < first.getUTCDay(); i++) grid.appendChild(document.createElement('span'));
  const count = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  for (let day = 1; day <= count; day++) {
    const value = calendarMonth + '-' + String(day).padStart(2, '0');
    const button = document.createElement('button'); button.type = 'button'; button.textContent = day;
    button.disabled = value > serverToday || isFormSubmissionLocked;
    button.setAttribute('aria-label', t.selectDate + ': ' + value);
    button.setAttribute('aria-pressed', String(value === eventDateValue));
    button.addEventListener('click', () => { eventDateValue = value; closeEventCalendar(); renderEventDate(); scheduleDraftSave(); });
    grid.appendChild(button);
  }
}

function shiftEventMonth(amount) {
  const date = new Date(calendarMonth + '-01T12:00:00Z'); date.setUTCMonth(date.getUTCMonth() + amount);
  const next = date.toISOString().slice(0, 7);
  if (next <= serverToday.slice(0, 7)) { calendarMonth = next; renderEventCalendar(); }
}


 find('lblEventDate').textContent=label;find('eventTodayText').textContent=revisionT().today;
 const names={eventPrev:'prevDay',eventNext:'nextDay',eventMonthPrev:'prevMonth',eventMonthNext:'nextMonth',eventCalendarClose:'closeCalendar',eventToday:'backToday',eventDateToggle:'selectDate'};Object.keys(names).forEach(id=>find(id).setAttribute('aria-label',revisionT()[names[id]]));
 find('eventPrev').onclick=()=>shiftEventDate(-1);find('eventNext').onclick=()=>shiftEventDate(1);find('eventDateToggle').onclick=toggleEventCalendar;find('eventToday').onclick=()=>{eventDateValue=serverToday;closeEventCalendar();renderEventDate();scheduleDraftSave();};find('eventMonthPrev').onclick=()=>shiftEventMonth(-1);find('eventMonthNext').onclick=()=>shiftEventMonth(1);find('eventCalendarClose').onclick=closeEventCalendar;renderEventDate();
 // Scope cloned IDs so report and follow-up calendars never share identifiers.
 const prefix='editorCalendar_'+newSubmissionId()+'_';root.querySelectorAll('[id]').forEach(e=>{e.dataset.calendarId=e.id;e.id=prefix+e.id;});
}
function setupReportEditor(){
 if(!packageEntry||!packageLoaded)return;
 const root=document.getElementById('packageManagerBody');if(!root)return;root.replaceChildren();
 reportEditorState={report:{...packageEntry},actions:packageHistory.map(a=>({...a})),added:[],photos:packagePhotos.slice(),removedActions:[],removedPhotos:[],pending:null};
 document.getElementById('packageManagerTitle').textContent=editorLabel('報告を編集','Edit report');
 document.getElementById('packageManagerDescription')?.remove();
 root.innerHTML='<div hidden><p id="packageManagerDescription"></p><label id="packageManagedPhotosLabel"></label><div id="packagePhotos"></div><label id="packageManagedHistoryLabel"></label><div id="packageManagedHistory"></div></div><div class="editor-person"><b></b><div class="company-cell"></div></div><div class="editor-field"><label>'+editorLabel('🚨 緊急度','🚨 Urgency')+'</label><div class="editor-urgencies"></div></div><div class="editor-field"><label for="editorCategory">'+editorLabel('🏷️ カテゴリ','🏷️ Category')+'</label><input id="editorCategory"></div><div class="editor-field"><label for="editorNote">'+editorLabel('💬 報告内容','💬 Report details')+'</label><textarea id="editorNote" rows="3"></textarea></div><div id="editorReportDate"></div><div class="editor-field"><label>📝 '+revisionT().records+'</label><div id="editorActions"></div><button type="button" class="revision-small-button" id="editorAdd">＋ '+revisionT().addFollow.replace('✓ ','')+'</button></div><div class="editor-field"><label>'+editorLabel('📷 写真','📷 Photos')+'</label><div id="editorPhotos"></div></div><div id="packageManagerError" class="package-error" role="alert"></div>';
 root.querySelector('.editor-person b').textContent=packageEntry.nama;root.querySelector('.editor-person .company-cell').textContent=packageEntry.perusahaan||'';
 document.getElementById('editorCategory').value=packageEntry.kategori||'';document.getElementById('editorNote').value=packageEntry.catatan||'';
 ['🟢 通常','🟡 注意','🔴 緊急'].forEach((value,index)=>{const b=document.createElement('button');b.type='button';b.className='form-pill';b.textContent=currentLang==='ja'?['🟢 通常 (Normal)','🟡 注意 (Attention)','🔴 緊急 (Urgent)'][index]:['🟢 Normal','🟡 Attention','🔴 Urgent'][index];b.dataset.value=value;b.onclick=()=>{reportEditorState.report.urgensi=value;syncEditorUrgency();};root.querySelector('.editor-urgencies').append(b);});syncEditorUrgency();
 editorCalendar(document.getElementById('editorReportDate'),packageEntry.tanggal||serverToday,v=>reportEditorState.report.tanggal=v,revisionT().eventDate);
 renderEditorActions();renderEditorPhotos();document.getElementById('editorAdd').onclick=()=>{reportEditorState.added.push({id:newSubmissionId(),note:'',date:serverToday});renderEditorActions();};
 document.getElementById('packageManagerClose').textContent=editorLabel('キャンセル','Cancel');
 let save=document.getElementById('editorSave');if(!save){save=document.createElement('button');save.id='editorSave';save.type='button';save.className='btn-submit';document.getElementById('packageManagerClose').after(save);}save.textContent=editorLabel('変更を保存','Save changes');save.onclick=saveReportEditor;
 const trash=document.getElementById('packageTrashReportButton');trash.textContent=packageT().removeReport;trash.closest('.package-footer').prepend(trash);
}
function syncEditorUrgency(){document.querySelectorAll('.editor-urgencies button').forEach((b,index)=>{const selected=b.dataset.value===reportEditorState.report.urgensi;b.className='form-pill'+(selected?' active-'+['normal','warning','urgent'][index]:'');b.setAttribute('aria-pressed',String(selected));});}
const editorTrashIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"/></svg>';
function renderEditorActions(){
 const box=document.getElementById('editorActions');if(!box)return;box.replaceChildren();
 const actions=reportEditorState.actions.concat(reportEditorState.added);if(!actions.length){const empty=document.createElement('div');empty.className='fu-history';empty.textContent=reportsT().noHistory;box.append(empty);return;}actions.forEach(action=>{const added=reportEditorState.added.includes(action),wrap=document.createElement('div');wrap.className='editor-action';const line=document.createElement('div');line.className='editor-action-line';const note=document.createElement('textarea');note.rows=2;note.value=action.note;note.setAttribute('aria-label',revisionT().records);note.oninput=()=>action.note=note.value;const remove=document.createElement('button');remove.type='button';remove.className='editor-trash';remove.innerHTML=editorTrashIcon;remove.setAttribute('aria-label',packageT().removeFollow);remove.onclick=()=>{if(added)reportEditorState.added=reportEditorState.added.filter(a=>a!==action);else{reportEditorState.actions=reportEditorState.actions.filter(a=>a!==action);reportEditorState.removedActions.push(action.id);}renderEditorActions();};line.append(note,remove);wrap.append(line);
 const date=document.createElement('div');if(added)editorCalendar(date,action.date,v=>action.date=v,revisionT().followDate);else{date.className='fu-history-meta';date.textContent=revisionT().followDate+': '+(action.eventDate?action.eventDate.replaceAll('-','/'):revisionT().legacy);}wrap.append(date);box.append(wrap);});
}
function renderEditorPhotos(){const box=document.getElementById('editorPhotos');if(!box)return;box.replaceChildren();if(!reportEditorState.photos.length){box.textContent=packageT().noPhotos;return;}reportEditorState.photos.forEach(photo=>{const tile=document.createElement('div');tile.className='editor-photo';const thumb=document.createElement('button');thumb.type='button';thumb.className='editor-thumb';const img=document.createElement('img');setReportPhotoThumbnail(img, photo.url);img.alt=editorLabel('報告の写真','Report photo');thumb.append(img);thumb.onclick=()=>openEditorPhoto(photo);const remove=document.createElement('button');remove.type='button';remove.className='editor-photo-remove';remove.textContent=editorLabel('削除','Delete');remove.onclick=()=>{reportEditorState.photos=reportEditorState.photos.filter(p=>p!==photo);reportEditorState.removedPhotos.push(photo.id);renderEditorPhotos();};tile.append(thumb,remove);box.append(tile);});}
function openEditorPhoto(photo){let overlay=document.getElementById('editorPhotoViewer');if(!overlay){overlay=document.createElement('div');overlay.id='editorPhotoViewer';overlay.className='package-overlay';overlay.innerHTML='<section class="package-dialog"><img id="editorViewerImage"><div class="package-footer"><button type="button" id="editorViewerPrev">‹</button><span id="editorViewerCount"></span><button type="button" id="editorViewerNext">›</button><button type="button" id="editorViewerClose"></button></div></section>';document.body.append(overlay);}let index=reportEditorState.photos.indexOf(photo);const render=()=>{document.getElementById('editorViewerImage').src=reportEditorState.photos[index].url;document.getElementById('editorViewerCount').textContent=(index+1)+' / '+reportEditorState.photos.length;};document.getElementById('editorViewerPrev').onclick=()=>{index=(index-1+reportEditorState.photos.length)%reportEditorState.photos.length;render();};document.getElementById('editorViewerNext').onclick=()=>{index=(index+1)%reportEditorState.photos.length;render();};const close=()=>{overlay.hidden=true;};document.getElementById('editorViewerClose').textContent=editorLabel('閉じる','Close');document.getElementById('editorViewerClose').onclick=close;overlay.onclick=e=>{if(e.target===overlay)close();};overlay.hidden=false;render();}
async function saveReportEditor(){
 if(packageBusy)return;const state=reportEditorState;if(!state.pending)state.pending={entryId:packageEntry.id,urgency:state.report.urgensi,category:document.getElementById('editorCategory').value,note:document.getElementById('editorNote').value,date:state.report.tanggal,actions:state.actions.map(a=>({id:a.id,note:a.note})),added:state.added.map(a=>({...a})),removedActions:state.removedActions.slice(),removedPhotos:state.removedPhotos.slice(),operationId:newSubmissionId()};
 packageBusy=true;const controls=[...document.querySelectorAll('#packageManagerOverlay button,#packageManagerOverlay input,#packageManagerOverlay textarea')];controls.forEach(c=>c.disabled=true);
 try{const result=await menuRpc('saveJournalEditor',state.pending);if(!result||!result.success){if(result&&!result.partial)state.pending=null;throw Error(result&&result.message||packageT().failed);}state.pending=null;packageBusy=false;closePackageManager();invalidateMenuData();loadDashboard();loadJurnalPage(true);}
 catch(error){document.getElementById('packageManagerError').textContent=error.message||packageT().failed;}
 finally{packageBusy=false;controls.forEach(c=>c.disabled=!!state.pending);document.getElementById('editorSave').disabled=false;document.getElementById('packageManagerClose').disabled=false;if(state.pending)document.getElementById('editorSave').textContent=revisionT().retry;}
}
async function managerMutation(method,args){
 if(packageBusy)return;packageBusy=true;const buttons=[...document.querySelectorAll('#packageManagerOverlay button,#packageManagerOverlay input,#packageManagerOverlay textarea,#packageManagerOverlay select')];buttons.forEach(b=>b.disabled=true);
 try{const result=await menuRpc(method,...args);if(!result||!result.success)throw Error(result&&result.message||packageT().failed);if(method==='updateReportDetail'){packageEntry.catatan=args[1];document.getElementById('packageManagerDescription').textContent=packageReportLabel(packageEntry);}if(method==='setEntryStatus'){packageEntry.status=args[1];managerPendingFollow=null;}packageBusy=false;await reloadPackageManager();loadDashboard();loadJurnalPage(true);}
 catch(err){document.getElementById('packageManagerError').textContent=err.message||packageT().failed;}finally{packageBusy=false;buttons.forEach(b=>b.disabled=false);updateReportsControls();}
}

function closeReportContextMenu(){const menu=document.getElementById('reportContextMenu');if(menu)menu.remove();}
function openReportContextMenu(button,event){
 event.preventDefault();closeReportContextMenu();const id=button.dataset.reportId;if(!id)return;
 const menu=document.createElement('div');menu.id='reportContextMenu';menu.className='report-context-menu';menu.setAttribute('role','menu');
 const edit=document.createElement('button');edit.type='button';edit.setAttribute('role','menuitem');edit.textContent=currentLang==='en'?'Edit report':'報告を編集';edit.onclick=()=>{closeReportContextMenu();openReportActions(id);};
 const del=document.createElement('button');del.type='button';del.setAttribute('role','menuitem');del.textContent=currentLang==='en'?'Delete report':'報告を削除';del.onclick=()=>{closeReportContextMenu();confirmReportFromRow(id);};
 menu.append(edit,del);document.body.appendChild(menu);
 const pad=8,rect=menu.getBoundingClientRect(),left=Math.min(event.clientX,window.innerWidth-rect.width-pad),top=Math.min(event.clientY,window.innerHeight-rect.height-pad);
 menu.style.left=Math.max(pad,left)+'px';menu.style.top=Math.max(pad,top)+'px';edit.focus();
}
document.addEventListener('contextmenu',event=>{const button=event.target.closest&&event.target.closest('.reports-row-menu[data-report-id]');if(button)openReportContextMenu(button,event);});
document.addEventListener('click',event=>{const menu=document.getElementById('reportContextMenu');if(menu&&!menu.contains(event.target))closeReportContextMenu();});
document.addEventListener('keydown',event=>{if(event.key==='Escape')closeReportContextMenu();});
