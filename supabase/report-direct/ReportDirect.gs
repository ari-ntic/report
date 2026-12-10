// Integrates with the existing Report_Database gateway. All entry points in
// this file are private Apps Script functions.
function reportDirectHash_(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)
    .map(function(byte) { return ((byte + 256) % 256).toString(16).padStart(2, '0'); })
    .join('');
}

function reportDirectEnabled_() {
  const mode = PropertiesService.getScriptProperties().getProperty('REPORT_DIRECT_ENABLED');
  return mode === 'pilot' || mode === '1';
}

function reportDirectGrant_(sessionToken) {
  if (!reportDirectEnabled_()) throw new Error('REPORT_DIRECT_DISABLED');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    // Verify again while holding the access lock. A revocation that ran first
    // makes this call fail before it can issue another direct grant.
    const user = reportVerifyAppSession_(sessionToken);
    if (user.role !== 'admin' && user.role !== 'member') {
      throw new Error('ACCESS_DENIED: Account not permitted.');
    }
    if (PropertiesService.getScriptProperties().getProperty('REPORT_DIRECT_ENABLED') === 'pilot' &&
        user.role !== 'admin') throw new Error('REPORT_DIRECT_DISABLED');
    const token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').toLowerCase();
    const expiresAt = reportSupabaseRpc_('ntic_report_direct_issue_grant', {
      p_token_hash: reportDirectHash_(token),
      p_session_hash: reportDirectHash_(sessionToken),
      p_actor_email: String(user.email).toLowerCase(),
      p_role: user.role,
      p_session_expires_ms: user.sessionExpiresAt
    });
    if (typeof expiresAt !== 'number' || expiresAt <= Date.now()) {
      throw new Error('AUTH_EXPIRED: Report session expired.');
    }
    return { token: token, expiresAt: expiresAt };
  } finally {
    lock.releaseLock();
  }
}

function reportDirectRevokeSession_(sessionToken) {
  if (!reportDirectEnabled_() || typeof sessionToken !== 'string' ||
      !/^rpt_[0-9a-f-]{60,80}$/i.test(sessionToken)) return;
  reportSupabaseRpc_('ntic_report_direct_revoke_grants', {
    p_session_hash: reportDirectHash_(sessionToken),
    p_actor_email: null
  });
}

function reportDirectRevokeMember_(email) {
  if (!reportDirectEnabled_()) return;
  reportSupabaseRpc_('ntic_report_direct_revoke_grants', {
    p_session_hash: null,
    p_actor_email: String(email).toLowerCase()
  });
}

function reportDirectLogout_(sessionToken) {
  if (!reportDirectEnabled_()) { reportDeleteAppSession_(sessionToken); return; }
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    reportDirectRevokeSession_(sessionToken);
    reportDeleteAppSession_(sessionToken);
  } finally { lock.releaseLock(); }
}

// Owner-run initialization. No session credentials or personal data are logged.
function initializeReportDirectMetadata() {
  reportSupabaseRequireMigrationOwner_();
  const props = PropertiesService.getScriptProperties();
  const owner = String(Session.getActiveUser().getEmail()).toLowerCase();
  const authors = reportAuthorMap_();
  const knownUsers = JSON.parse(props.getProperty('REPORT_ALLOWED_USERS') || '{}');
  const historicalProfiles = JSON.parse(props.getProperty('REPORT_USER_PROFILES') || '{}');
  const profiles = {};
  new Set([owner].concat(Object.keys(knownUsers),Object.keys(historicalProfiles),Object.values(authors)))
    .forEach(function(email) {
      if (email) profiles[String(email).toLowerCase()] = reportUserProfile_(email);
    });
  traineeNationality_('');
  if (reportSupabaseRpc_('ntic_report_direct_sync_metadata', {
    p_owner: owner, p_authors: authors, p_profiles: profiles, p_nationalities: traineeNationalityIndex_
  }) !== true) throw new Error('Report metadata could not be staged.');
  return true;
}

function enableReportDirectPilot() {
  initializeReportDirectMetadata();
  PropertiesService.getScriptProperties().setProperty('REPORT_DIRECT_ENABLED','pilot');
  return true;
}

function enableReportDirectJournal() {
  reportSupabaseRequireMigrationOwner_();
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('REPORT_DIRECT_ENABLED') !== 'pilot') throw new Error('Run and verify the pilot first.');
  props.setProperty('REPORT_DIRECT_ENABLED','1');
  return true;
}

function reportDirectRevision_() {
  return reportSupabaseRpc_('ntic_report_direct_revision', {});
}

function reportDirectPhotoPanel_(includeThumbnails) {
  const dashboard = buildDashboardData_(readAllJurnalRows_());
  const photoPanel = { latestPhotos: dashboard.latestPhotos || [], totalPhotos: dashboard.totalPhotos || 0 };
  reportDecorateContentAuthors_('getDashboardData', photoPanel);
  const result = { dashboard: photoPanel };
  if (includeThumbnails === true) {
    const ids = photoPanel.latestPhotos.slice(0,18).map(function(photo) {
      const id = extractDriveFileId_(photo.fotoUrl);
      return /^[A-Za-z0-9_-]{1,150}$/.test(id || '') ? id : '';
    }).filter(Boolean);
    result.thumbnailPreviews = reportReadThumbnailBatch_(ids,true);
  }
  return result;
}

function reportDirectRecordLegacyAuthor_(kind,id,email) {
  if (kind === 'report' && reportDirectEnabled_()) {
    reportSupabaseRpc_('ntic_report_direct_sync_author',{p_report_id:id,p_email:email});
  }
}

function reportDirectSyncProfile_(email,name,initials) {
  if (reportDirectEnabled_()) {
    reportSupabaseRpc_('ntic_report_direct_sync_profile',{p_email:email,p_display_name:name,p_initials:initials});
  }
}
