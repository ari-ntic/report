// The authenticated bridge may validate uploaded files. It does not submit
// the report or attach file URLs to journal rows.
function reportPhotoDirectEnabled_() {
  return PropertiesService.getScriptProperties().getProperty('REPORT_PHOTO_DIRECT_ENABLED') === '1';
}

function enableReportPhotoDirect() {
  reportSupabaseRequireMigrationOwner_();
  PropertiesService.getScriptProperties().setProperty('REPORT_PHOTO_DIRECT_ENABLED','1');
  return true;
}

function reportReservedPhotoIds_() {
  const protectedIds = new Set();
  if (reportPhotoDirectEnabled_()) {
    // This must throw on a failed read. Deletion is unsafe without the claims.
    const claimedIds = reportSupabaseRpc_('ntic_report_protected_photo_links', {});
    if (!Array.isArray(claimedIds)) throw new Error('Photo reservations unavailable');
    claimedIds.forEach(id => protectedIds.add(String(id)));
  }
  return protectedIds;
}

function prepareReportPhotoLinks_(reportId, fileIds) {
  const actor = reportRequireUser_('prepareReportPhotoLinks');
  if (!reportPhotoDirectEnabled_()) throw new Error('REPORT_PHOTO_DIRECT_DISABLED');
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(reportId || '') || !Array.isArray(fileIds) || !fileIds.length ||
        fileIds.length > 5 || fileIds.some(id => !/^[A-Za-z0-9_-]{10,150}$/.test(id || '')) ||
        new Set(fileIds).size !== fileIds.length) throw new Error('Invalid photo link request');
  return withJurnalLock_(function() {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const entry = findSubmission_(reportJournalSheet_(ss, 'Jurnal'),reportId);
    if (entry && !packageActive_(ss,reportId)) throw new Error('Report not available');
    const existing = new Set((entry ? packagePhotos_(entry.values) : []).map(extractDriveFileId_));
    const pending = ss.getSheetByName(PENDING_SHEET_NAME);
    const uploads = pending ? pending.getDataRange().getValues().slice(1) : [];
    const authors = reportAuthorMap_();
    const referenced = referencedPhotoIds_(ss);
    const photos = fileIds.filter(id => !existing.has(id)).map(function(fileId) {
      const row = uploads.find(item => String(item[0])===fileId && item[4]==='PENDING');
      if (!row || referenced.has(fileId) || authors['photo|'+fileId]!==actor.email.toLowerCase() ||
          extractDriveFileId_(row[1])!==fileId || DriveApp.getFileById(fileId).isTrashed()) {
        throw new Error('写真を確認し、再度添付してください。 / Please check the uploaded photo.');
      }
      return {fileId:fileId,url:String(row[1])};
    });
    if (photos.length && reportSupabaseRpc_('ntic_report_prepare_photo_links', {
      p_report_id:reportId,p_email:actor.email.toLowerCase(),p_photos:photos
    }) !== true) throw new Error('Photo reservations unavailable');
    return {success:true};
  });
}
