// Integrates with the existing Report_Database gateway. All entry points in
// this file are private Apps Script functions.
function reportDirectHash_(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)
    .map(function(byte) { return ((byte + 256) % 256).toString(16).padStart(2, '0'); })
    .join('');
}

function reportDirectEnabled_() {
  return PropertiesService.getScriptProperties().getProperty('REPORT_DIRECT_ENABLED') === '1';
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
