// Only Drive-generated derivatives enter this bounded cache. Originals stay in Drive.
function reportCacheSupabaseThumbnails_(previews,revision,dashboard) {
  const thumbnails=Object.create(null);
  for(const [id,preview] of Object.entries(previews||{})) {
    if (/^[A-Za-z0-9_-]{10,150}$/.test(id) && preview?.thumbnail===true &&
        /^image\/(jpeg|png|webp|gif)$/.test(preview.mimeType||'') &&
        preview.base64 && preview.base64.length<=533336) {
      thumbnails[id]={mimeType:preview.mimeType,base64:preview.base64};
    }
  }
  if(!Object.keys(thumbnails).length&&!dashboard)return;
  try { reportSupabaseRpc_('ntic_report_cache_thumbnails',{
    p_thumbnails:thumbnails,p_revision:revision||null,p_home:dashboard||null
  }); } catch(error) { console.warn('Report thumbnail cache update deferred: '+error.message); }
}

function seedReportThumbnailCache() {
  const owner=String(REPORT_MAIL_ADMIN_).toLowerCase();
  if(String(Session.getEffectiveUser().getEmail()).toLowerCase()!==owner||reportAllowedUser_(owner).role!=='admin') {
    throw Error('Administrator only.');
  }
  const before=reportRequestUser_;
  reportRequestUser_={email:owner,role:'admin'};
  try {
    const dashboard=reportDirectPhotoPanel_(false).dashboard;
    const ids=[...new Set(dashboard.latestPhotos.slice(0,18).map(photo=>extractDriveFileId_(photo.fotoUrl)).filter(Boolean))];
    let cached=0;
    for(let offset=0;offset<ids.length;offset+=4) {
      const batch=Object.create(null);
      for(const id of ids.slice(offset,offset+4)) {
        try {
          const file=DriveApp.getFileById(id);
          if(file.isTrashed())continue;
          const preview=file.getThumbnail();
          if(!preview)continue;
          const type=preview.getContentType();
          const bytes=preview.getBytes();
          if(!/^image\/(jpeg|png|webp|gif)$/.test(type||'')||bytes.length>400000)continue;
          batch[id]={mimeType:type,base64:Utilities.base64Encode(bytes),thumbnail:true};
          cached++;
        } catch (_) { /* Report still uses the existing Drive path for a cache miss. */ }
      }
      reportCacheSupabaseThumbnails_(batch,null,null);
    }
    console.log('Prepared '+cached+' Drive thumbnails for the private Supabase cache.');
  } finally { reportRequestUser_=before; }
}
