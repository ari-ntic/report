/* Report username and password authentication. */
(() => {
  'use strict';
  // Keep active Google-era Report sessions under their original key.
  const passwordPilot=new URLSearchParams(location.search).get('test')==='1';
  const sessionKey=passwordPilot?'nticReportPasswordPilotSession':'nticReportSession';
  let token='',expires=0,waiters=[],validator,accessTransport,currentUser=null,accountOutsideHandler;
  let authStarted=false,restoreGeneration=0,restoreStartedAt=0,restoreDeadlineTimer=0,validatorWaitTimer=0;
  let pendingUsername='',pendingPassword='';
  const styles=document.createElement('style');
  styles.textContent="\n#reportLogin,#reportAccessPanel,.report-password-dialog{color:#182733;font:15px/1.55 Inter,system-ui,sans-serif}\n#reportLogin[hidden]{display:none!important}\n#reportLogin{background:radial-gradient(ellipse at 50% 0%,#e8f4f3 0%,#f4f7fa 60%)!important}\n#reportLogin>div,.report-password-dialog form{border:1px solid #dbe5e9!important;border-radius:20px!important;box-shadow:0 18px 48px #20394312!important}\n#reportLogin h1,#reportLogin h2,#reportAccessPanel h2,.report-password-dialog h2{letter-spacing:-.025em;color:#132e39}\n #reportLoginTitle,#reportLoginIntro,#reportLogin>div>footer{text-align:center}\n#reportLoginForm{text-align:left}\n#reportLoginLinks{flex-direction:column;align-items:center}\n#reportLogin #reportLoginSubmit{width:100%}\n#reportLogin #reportForgotPasswordButton{border:0;background:transparent;box-shadow:none;padding-inline:0;font-weight:500;text-decoration:underline;text-underline-offset:3px;color:#146c63}\n#reportLoginIntro{color:#415762;font-size:14px;margin:6px 0 20px}\n#reportLoginForm,#reportForgotPanel form,.report-password-dialog form{gap:10px!important}\n#reportLogin label,#reportAccessPanel label,.report-password-dialog label{font-weight:650;font-size:.9rem;color:#2d4654}\n#reportLogin input,#reportAccessPanel input,.report-password-dialog input{box-sizing:border-box;width:100%;min-width:0;min-height:44px;border:1px solid #b9cbd2!important;border-radius:10px!important;background:#fff;color:#182733;padding:9px 12px;font:inherit}\n#reportLogin :focus-visible,#reportAccessPanel :focus-visible,.report-password-dialog :focus-visible{outline:2px solid #137b73;outline-offset:2px}\n#reportLogin button,#reportAccessPanel button,.report-password-dialog button{box-sizing:border-box;min-height:44px;border:1px solid #c4d5da;border-radius:10px;padding:8px 14px;background:#fff;color:#173b47;font:650 14px/1.25 Inter,system-ui,sans-serif;cursor:pointer}\n#reportLogin #reportLoginSubmit,#reportLogin #reportResetSubmit,.report-auth-primary,.report-password-dialog button[type=submit]{background:#146c63!important;border-color:#146c63!important;color:#fff!important}\n#reportLogin button:disabled,#reportAccessPanel button:disabled,.report-password-dialog button:disabled{opacity:.6;cursor:wait}\n#reportLogin :is(input,button,section,div,span,form,fieldset,label,p)[hidden],#reportAccessPanel [hidden],.report-password-dialog [hidden]{display:none!important}\n.report-auth-notice{display:flex;align-items:flex-start;gap:10px;text-align:start;margin:10px 0;padding:10px 12px;border-radius:10px;background:#edf4f6;color:#304b58;overflow-wrap:anywhere}\n.report-auth-notice[data-state=error]{background:#fff0ed;color:#882e28}\n.report-auth-notice[data-state=success]{background:#e7f4ec;color:#185b3c}\n.report-auth-notice[data-state=working]::before{content:'';box-sizing:border-box;flex:0 0 16px;width:16px;height:16px;margin-top:4px;border:2px solid #a5c6c3;border-top-color:#146c63;border-radius:50%;animation:reportAuthProgress .85s linear infinite}\n@keyframes reportAuthProgress{to{transform:rotate(360deg)}}\n#reportLoginStatus{height:auto;min-height:0!important;justify-content:flex-start!important;text-align:start}\n#reportLoginStatus .report-auth-notice{flex:1}\n#reportPendingStatus{background:#f0f6f6;border:1px solid #d9e7e8;border-radius:12px;padding:14px;text-align:start;margin-block:12px}\n#reportPendingStatus p{margin:0 0 8px}\n#reportPendingStatus progress{width:100%;height:8px;display:block;accent-color:#146c63}\n#reportPendingStatus .report-auth-controls{margin-top:12px}\n.report-auth-controls{display:flex;flex-wrap:wrap;gap:8px;align-items:center}\n#reportAccessPanel{background:#eff4f6!important;padding:clamp(12px,4vw,36px)!important;box-sizing:border-box}\n.report-auth-admin-card{max-width:820px;margin:auto;border:1px solid #dbe5e9;background:#fff;border-radius:20px;padding:clamp(14px,4vw,28px);box-shadow:0 12px 40px #2039430e}\n.report-auth-admin-head{display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px;align-items:center;margin-bottom:14px}\n.report-auth-admin-head h2{margin:0}\n.report-auth-user-row{background:#f6f9fa;border:1px solid #e1eaed;border-radius:12px;padding:12px;margin-block:8px;overflow-wrap:anywhere}\n.report-auth-user-row>p{font-weight:650;margin:0 0 8px}\n.report-auth-fields{display:grid;grid-template-columns:minmax(0,1fr) minmax(80px,.5fr) auto;align-items:end;gap:8px;margin:8px 0}\n.report-auth-fields label{display:grid;gap:4px}\n.report-password-dialog{overflow:auto;box-sizing:border-box}\n.report-password-dialog form{box-sizing:border-box}\n.report-password-dialog input{display:block;margin-top:4px}\n@media(max-width:480px){.report-auth-fields{grid-template-columns:minmax(0,1fr) minmax(72px,.55fr)}.report-auth-fields button{grid-column:1/-1}}\n@media(prefers-reduced-motion:reduce){.report-auth-notice[data-state=working]::before{animation:none}}\n\n.report-password-dialog::backdrop{background:#16314288}\n";
  styles.textContent += `
    #reportAccessPanel [data-users] {
      display: grid;
      gap: 12px;
    }
    #reportAccessPanel [data-users] > h3 {
      margin: 12px 0 0;
      font-size: .95rem;
    }
    #reportAccessPanel .report-auth-user-row {
      display: grid;
      gap: 12px;
      margin: 0;
      padding: clamp(12px, 3vw, 16px);
    }
    #reportAccessPanel .report-auth-user-row > p {
      margin: 0;
    }
    #reportAccessPanel .report-auth-fields {
      align-items: end;
      gap: 10px;
      margin: 0;
    }
    #reportAccessPanel .report-auth-fields > label,
    .report-password-dialog .report-password-fields > label {
      display: grid;
      gap: 5px;
      align-content: start;
      min-width: 0;
      height: auto;
      margin: 0;
      line-height: 1.4;
    }
    #reportAccessPanel .report-auth-user-row > .report-auth-controls:empty {
      display: none;
    }
    #reportAccessPanel .report-auth-fields > button,
    .report-password-dialog .report-auth-controls > button {
      margin: 0;
    }
    .report-password-dialog {
      width: min(calc(100% - 24px), 440px);
      max-width: none;
      max-height: calc(100% - 24px);
      padding: 0;
      border: 0;
      border-radius: 20px;
      background: transparent;
    }
    .report-password-dialog form {
      display: grid;
      padding: clamp(16px, 5vw, 24px);
      background: white;
    }
    .report-password-dialog h2 {
      margin: 0 0 4px;
      font-size: clamp(1.1rem, 3.5vw, 1.3rem);
      line-height: 1.3;
    }
    .report-password-dialog .report-password-fields {
      display: grid;
      gap: 12px;
    }
    .report-password-dialog .report-password-fields input,
    .report-password-dialog .report-auth-notice {
      margin: 0;
    }
    .report-password-dialog .report-auth-controls {
      justify-content: flex-end;
      margin-top: 4px;
    }
    @media (max-width: 480px) {
      #reportAccessPanel .report-auth-fields {
        grid-template-columns: minmax(0, 1fr) minmax(84px, .65fr);
      }
      .report-password-dialog .report-auth-controls > button {
        flex: 1 1 120px;
      }
    }
`;
  document.head.append(styles);
  function accountMenu(user){
    document.getElementById('reportAccountMenu')?.remove();
    const host=document.querySelector('.header-card');if(!host)return;
    const wrap=document.createElement('div');wrap.id='reportAccountMenu';wrap.style.cssText='position:relative;flex:0 0 auto;z-index:10';
    const trigger=document.createElement('button');trigger.type='button';trigger.id='reportAccountMenuButton';trigger.className='report-account-trigger';trigger.setAttribute('aria-haspopup','true');trigger.setAttribute('aria-expanded','false');
    trigger.textContent=String(user.initials||'').slice(0,4)||'•';trigger.setAttribute('aria-label',(user.displayName||user.username||'Account')+' — アカウント / Account');
    trigger.style.cssText='display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;width:38px;height:38px;min-width:38px;padding:0;border:1px solid #64748b;border-radius:50%;background:#334155;color:#fff;font:700 13px/1 system-ui,sans-serif;letter-spacing:.2px;cursor:pointer;transition:background-color .15s,box-shadow .15s';
    trigger.addEventListener('mouseenter',()=>{trigger.style.backgroundColor='#475569';});trigger.addEventListener('mouseleave',()=>{trigger.style.backgroundColor='#334155';});
    trigger.addEventListener('focus',()=>{trigger.style.boxShadow='0 0 0 2px #94a3b8';});trigger.addEventListener('blur',()=>{trigger.style.boxShadow='none';});
    const menu=document.createElement('div');menu.hidden=true;menu.setAttribute('role','menu');menu.style.cssText='position:absolute;right:0;top:calc(100% + 8px);width:min(280px,calc(100vw - 32px));padding:10px;background:#fff;border:1px solid #cbd5e1;border-radius:12px;box-shadow:0 8px 28px #0002;color:#0f172a';
    function item(label,action){const button=document.createElement('button');button.type='button';button.setAttribute('role','menuitem');button.textContent=label;button.style.cssText='display:block;width:100%;min-height:44px;text-align:left;padding:9px 12px;border:0;border-radius:8px;background:#fff;color:#0f172a;font:inherit;cursor:pointer';button.onmouseenter=()=>button.style.background='#f1f5f9';button.onmouseleave=()=>button.style.background='#fff';button.onclick=()=>{close();action();};menu.append(button);return button;}
    const adminMenuItem=user.role==='admin'?item(typeof currentLang!=='undefined'&&currentLang==='en'?'Users':'利用者',openAccessPanel):null;
    const changePasswordMenuItem=user.username
      ? item(typeof currentLang!=='undefined'&&currentLang==='en'?'Change password':'パスワード変更',changePasswordDialog)
      : item(typeof currentLang!=='undefined'&&currentLang==='en'?'Set up username':'ユーザー名を設定',enrollUsernameDialog);
    const logoutMenuItem=item(typeof currentLang!=='undefined'&&currentLang==='en'?'Log out':'ログアウト',()=>window.ReportAuth.signOut());
    function syncMenuLanguage(){const english=typeof currentLang!=='undefined'&&currentLang==='en';trigger.setAttribute('aria-label',(user.displayName||user.username||'Account')+' — アカウント / Account');if(adminMenuItem)adminMenuItem.textContent=english?'Users':'利用者';changePasswordMenuItem.textContent=user.username?(english?'Change password':'パスワード変更'):(english?'Set up username':'ユーザー名を設定');logoutMenuItem.textContent=english?'Log out':'ログアウト';}
    window.addEventListener('report-language-change',syncMenuLanguage);syncMenuLanguage();
    function close(){menu.hidden=true;trigger.setAttribute('aria-expanded','false');if(accountOutsideHandler){document.removeEventListener('click',accountOutsideHandler);accountOutsideHandler=null;}}
    trigger.onclick=()=>{const opening=menu.hidden;menu.hidden=!opening;trigger.setAttribute('aria-expanded',String(opening));if(opening){accountOutsideHandler=event=>{if(!wrap.contains(event.target))close();};setTimeout(()=>document.addEventListener('click',accountOutsideHandler),0);}};
    wrap.append(trigger,menu);const actions=document.getElementById('headerActions')||host;const languageButton=document.getElementById('langToggleBtn');if(languageButton&&languageButton.parentElement===actions)languageButton.after(wrap);else actions.append(wrap);
    if(user.role==='admin'&&new URL(location.href).searchParams.get('access')==='1')openAccessPanel();
  }

  async function openAccessPanel(){
    if(document.getElementById('reportAccessPanel'))return;
    const previousFocus=document.activeElement;
    const panel=document.createElement('dialog');
    panel.id='reportAccessPanel';
    panel.setAttribute('aria-labelledby','reportUsersTitle');
    panel.style.cssText='position:fixed;inset:0;width:100%;max-width:none;height:100%;max-height:none;margin:0;border:0;overflow:auto';
    panel.innerHTML='<div class="report-auth-admin-card"><header class="report-auth-admin-head"><h2 id="reportUsersTitle">利用者管理 / Manage users</h2><div class="report-auth-controls"><button type="button" data-refresh>再読み込み / Refresh</button><button type="button" data-close>閉じる / Close</button></div></header><div data-status class="report-auth-notice" role="status" hidden></div><div data-result class="report-auth-notice" role="status" hidden></div><div data-users></div></div>';
    document.body.append(panel);
    const list=panel.querySelector('[data-users]');
    const status=panel.querySelector('[data-status]');
    const result=panel.querySelector('[data-result]');
    const reload=panel.querySelector('[data-refresh]');
    let working=false;

    panel.addEventListener('close',()=>{panel.remove();previousFocus?.focus();},{once:true});
    panel.addEventListener('cancel',e=>{if(working)e.preventDefault();});
    panel.querySelector('[data-close]').onclick=()=>panel.close();
    panel.showModal();

    function section(label){
      const heading=document.createElement('h3');
      heading.textContent=label;
      list.append(heading);
    }
    function row(label){
      const item=document.createElement('article');
      item.className='report-auth-user-row';
      const title=document.createElement('p');
      title.textContent=label;
      const actions=document.createElement('div');
      actions.className='report-auth-controls';
      item.append(title,actions);
      list.append(item);
      return {item,actions};
    }
    function button(parent,label,run,primary=false){
      const control=document.createElement('button');
      control.type='button';
      control.textContent=label;
      if(primary)control.classList.add('report-auth-primary');
      control.onclick=run;
      parent.append(control);
    }
    async function fetchUsers(){
      const session=await window.ReportAuth.token();
      const [access,resets]=await Promise.all([
        accessTransport('listReportAccess',[],session),
        accessTransport('listReportPasswordResets',[],session)
      ]);
      list.replaceChildren();
      const pending=access.requests.filter(request=>request.status==='pending');
      section('承認待ち / Pending approval ('+pending.length+')');
      if(!pending.length)row('保留中の申請はありません。 / No pending requests.');
      for(const request of pending){
        const {actions}=row(request.name&&request.name!==request.email?request.name+' · '+request.email:request.email);
        const decide=decision=>perform(
          decision==='approve'?'アクセスを承認中… / Approving access…':'申請を却下中… / Declining the request…',
          'decideReportAccess',[request.email,request.id,decision],
          decision==='approve'?'アクセスを承認しました。 / Access approved.':'申請を却下しました。 / Request declined.'
        );
        button(actions,'承認 / Approve',()=>decide('approve'),true);
        button(actions,'却下 / Decline',()=>decide('reject'));
      }
      const resetsByUser=new Map(resets.map(reset=>[reset.username,reset]));
      section('登録済み / Registered users ('+access.users.length+')');
      for(const user of access.users){
        const role=user.role==='admin'?'管理者 / Admin':'メンバー / Member';
        const {item,actions}=row(user.email+' · '+role);
        const fields=document.createElement('div');
        fields.className='report-auth-fields';
        function field(label,value,length){
          const wrapper=document.createElement('label');
          const caption=document.createElement('span');
          caption.textContent=label;
          const input=document.createElement('input');
          input.value=value||'';
          input.maxLength=length;
          wrapper.append(caption,input);
          fields.append(wrapper);
          return input;
        }
        const name=field('表示名 / Display name',user.displayName,60);
        const initials=field('イニシャル / Initials',user.initials,4);
        button(fields,'保存 / Save',()=>perform('プロフィールを保存中… / Saving profile…','updateReportUserProfile',[user.email,name.value,initials.value],'プロフィールを保存しました。 / Profile saved.',()=>{
          if(currentUser?.email===user.email){
            currentUser={...currentUser,displayName:name.value.trim(),initials:initials.value.trim()};
            const avatar=document.getElementById('reportAccountMenuButton');
            if(avatar)avatar.textContent=currentUser.initials||'•';
          }
        }),true);
        item.insertBefore(fields,actions);
        const reset=resetsByUser.get(user.username||user.email);
        if(reset)button(actions,'リセットコードを発行 / Issue reset code',()=>{
          if(!confirm('本人確認は済みましたか？ コードは発行から3時間有効です。 / Have you verified this user’s identity? The code will be valid for 3 hours.'))return;
          return perform('コードを発行中… / Issuing reset code…','issueReportPasswordReset',[reset.username],'',issued=>{
            const expiry=new Date(issued.expiresAt);
            updateStatus(result,'リセットコード / Reset code — '+issued.username+': '+issued.code+' · 有効期限 / Expires '+expiry.toLocaleString()+ '。本人にのみ安全な方法で共有してください。 / Share it privately with this user.','success');
          });
        });
        if(user.role==='member')button(actions,'アクセスを取り消す / Revoke access',()=>{
          if(confirm(user.email+' のアクセスを取り消しますか？ / Revoke access for '+user.email+'?')){
            return perform('アクセスを取り消し中… / Revoking access…','revokeReportAccess',[user.email],'アクセスを取り消しました。 / Access revoked.');
          }
        });
      }
    }
    function setWorking(value){
      working=value;
      panel.setAttribute('aria-busy',String(value));
      panel.querySelectorAll('button,input').forEach(control=>control.disabled=value);
    }
    async function refresh(){
      if(working)return;
      setWorking(true);
      updateStatus(status,'利用者を読み込み中… / Loading users…','working');
      try{await fetchUsers();updateStatus(status,'');}
      catch(_){updateStatus(status,'利用者を読み込めませんでした。再読み込みしてください。 / Could not load users. Try Refresh.','error');}
      finally{setWorking(false);}
    }
    async function perform(message,method,args,success,after){
      if(working)return;
      setWorking(true);
      updateStatus(status,message,'working');
      let saved=false;
      try{
        const response=await accessTransport(method,args,await window.ReportAuth.token());
        if(response?.success===false||response?.ok===false)throw Error('Unconfirmed change');
        saved=true;
        after?.(response);
        await fetchUsers();
        updateStatus(status,success,'success');
      }catch(_){
        updateStatus(status,saved?'変更は保存されました。一覧を再読み込みしてください。 / Saved. Refresh to update the list.':'処理結果を確認できませんでした。一覧を再読み込みしてください。 / Could not confirm the change. Refresh to check.','error');
      }finally{setWorking(false);}
    }
    reload.onclick=refresh;
    await refresh();
  }

  function passwordOverlay(){
    const visible=document.getElementById('reportLogin');
    if(visible)return visible;
    const box=document.createElement('section');
    box.id='reportLogin';
    box.setAttribute('role','dialog');
    box.setAttribute('aria-modal','true');
    box.setAttribute('aria-labelledby','reportLoginTitle');
    box.style.cssText='position:fixed;inset:0;z-index:30000;display:grid;place-items:safe center;overflow-y:auto;box-sizing:border-box;padding:16px';
    box.innerHTML='<div style="box-sizing:border-box;width:min(100%,440px);padding:clamp(18px,5vw,30px);background:#fff"><h1 id="reportLoginTitle" style="margin:0;font-size:1.35rem">NTIC 報告記録</h1><p id="reportLoginIntro"></p><form id="reportLoginForm" novalidate style="display:grid"><label for="reportLoginUsername">ユーザー名 / Username</label><input id="reportLoginUsername" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required maxlength="100" aria-describedby="reportUsernameHelp"><small id="reportUsernameHelp">半角英数字を使用してください。大文字と小文字は区別しません。 / Use Latin letters or numbers. Case does not matter.</small><label for="reportLoginPassword">パスワード / Password</label><input id="reportLoginPassword" name="password" type="password" autocomplete="current-password" required minlength="4" maxlength="6"><label for="reportConfirmPassword">パスワードの確認（申請時のみ） / Confirm password (access requests only)</label><input id="reportConfirmPassword" name="confirmPassword" type="password" autocomplete="new-password" minlength="4" maxlength="6"><button id="reportLoginSubmit" type="submit"></button></form><div id="reportLoginLinks" class="report-auth-controls" style="margin-top:10px"><button id="reportRequestAccess" type="button"></button><button id="reportForgotPasswordButton" type="button">パスワードをお忘れですか？ / Forgot password?</button></div><div id="reportLegacyGoogle" style="margin-top:12px;text-align:center"></div><section id="reportForgotPanel" hidden><h2 style="margin:0">パスワード再設定 / Reset password</h2><p id="reportResetHelp"></p><form id="reportResetForm" style="display:grid"><label for="reportResetUsername">登録済みのユーザー名 / Registered username</label><input id="reportResetUsername" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="100" required><fieldset id="reportResetCodeFields" hidden disabled style="display:grid;gap:8px;border:0;padding:0;margin:0;min-width:0"><label for="reportResetCode">4桁のコード / 4-digit code</label><input id="reportResetCode" inputmode="numeric" autocomplete="one-time-code" maxlength="4" required><label for="reportResetPassword">新しいパスワード / New password</label><input id="reportResetPassword" type="password" autocomplete="new-password" minlength="4" maxlength="6" required><label for="reportResetConfirm">新しいパスワードの確認 / Confirm new password</label><input id="reportResetConfirm" type="password" autocomplete="new-password" minlength="4" maxlength="6" required></fieldset><button id="reportResetSubmit" type="submit"></button></form><div class="report-auth-controls" style="margin-top:10px"><button id="reportResetMode" type="button"></button><button id="reportResetBack" type="button">ログインに戻る / Back to sign in</button></div></section><section id="reportPendingStatus" hidden><h2 style="margin:0 0 8px;font-size:1.1rem">承認待ち / Awaiting approval</h2><p id="reportPendingNote"></p><p id="reportPendingCountdown" aria-live="off"></p><progress id="reportPendingProgress" max="20000" value="20000" aria-label="次の確認まで / Time until next check"></progress><div class="report-auth-controls"><button id="reportPendingCheck" type="button">今すぐ確認 / Check now</button><button id="reportPendingBack" type="button">ログインに戻る / Back to sign in</button></div></section><div id="reportLoginStatus" hidden><p id="reportLoginMessage" role="status" aria-live="polite"></p></div><button id="reportLoginReload" type="button" hidden>セッションを再確認 / Retry session check</button><footer style="margin-top:16px"><a href="../privacy.html" style="font-size:.8rem;color:#415762">プライバシー / Privacy</a></footer></div>';
    const get=id=>box.querySelector('#'+id);
    const login=get('reportLoginForm'),reset=get('reportResetForm');
    const username=get('reportLoginUsername'),password=get('reportLoginPassword'),confirmPassword=get('reportConfirmPassword');
    const resetUsername=get('reportResetUsername'),resetCode=get('reportResetCode'),resetPassword=get('reportResetPassword'),resetConfirm=get('reportResetConfirm');
    const submit=get('reportLoginSubmit'),request=get('reportRequestAccess'),forgot=get('reportForgotPasswordButton');
    let enterCode=false;
    const normalized=input=>input.value.trim().toLowerCase();
    const validName=value=>/^[a-z0-9][a-z0-9._@+-]{2,99}$/.test(value);
    const nameError='ユーザー名は半角英数字で3〜100文字です。記号 . _ @ + - も使用できます。 / Use 3–100 Latin letters, digits or . _ @ + - for your username.';
    const mismatch='パスワードが一致しません。 / The passwords do not match.';

    box.setAuthView=next=>{
      const showLogin=next==='login';
      login.hidden=get('reportLoginLinks').hidden=get('reportLoginIntro').hidden=!showLogin;
      if(showLogin&&!passwordPilot)renderLegacyGoogle(get('reportLegacyGoogle'));
      get('reportLegacyGoogle').hidden=!showLogin||passwordPilot;
      get('reportForgotPanel').hidden=next!=='reset';
      get('reportPendingStatus').hidden=next!=='pending';
    };
    submit.textContent='ログイン / Sign in';
    request.textContent='アクセスを申請 / Request access';
    get('reportLoginIntro').textContent='ユーザー名とパスワードでログインしてください。アクセス申請時のみ、確認用パスワードも入力してください。 / Enter your username and password. Confirm your password only when requesting access.';
    function resetMode(useCode,focus=true){
      enterCode=useCode;
      const fields=get('reportResetCodeFields');
      fields.hidden=fields.disabled=!useCode;
      get('reportResetSubmit').textContent=useCode?'新しいパスワードを保存 / Save new password':'管理者に依頼 / Request a reset';
      get('reportResetMode').textContent=useCode?'リセットを依頼する / Request a reset':'コードを入力する / I have a code';
      get('reportResetHelp').textContent=useCode?'管理者から受け取った4桁のコードを入力してください。発行から3時間有効です。 / Enter the four-digit code your administrator gave you. It expires three hours after issue.':'登録済みのユーザー名を入力してください。管理者に通知します。 / Enter your registered username to notify your administrator.';
      if(focus)(useCode&&resetUsername.value?resetCode:resetUsername).focus();
    }
    forgot.onclick=()=>{
      reset.reset();
      resetUsername.value=normalized(username);
      box.setAuthView('reset');
      resetMode(false);
      passwordMessage('');
    };
    get('reportResetMode').onclick=()=>{resetMode(!enterCode);passwordMessage('');};
    get('reportResetBack').onclick=()=>{
      reset.reset();
      box.setAuthView('login');
      passwordMessage('');
      forgot.focus();
    };
    get('reportPendingCheck').onclick=()=>void passwordCheckPending();
    get('reportPendingBack').onclick=()=>{
      passwordLock();
      passwordMessage('');
      username.focus();
    };
    get('reportLoginReload').onclick=()=>{
      if(readSavedSession()&&validator)restorePasswordSession(true);
      else location.reload();
    };

    async function authenticate(registering){
      if(submit.disabled)return;
      confirmPassword.required=registering;
      confirmPassword.disabled=!registering;
      const valid=login.reportValidity();
      confirmPassword.required=false;
      confirmPassword.disabled=false;
      if(!valid)return;
      const name=normalized(username),secret=password.value;
      if(!validName(name)){passwordMessage(nameError,false,'error');username.focus();return;}
      if(registering&&secret!==confirmPassword.value){passwordMessage(mismatch,false,'error');confirmPassword.focus();return;}
      ++restoreGeneration;
      restoreStartedAt=0;
      clearTimeout(restoreDeadlineTimer);
      clearTimeout(validatorWaitTimer);
      clearPending();
      const controls=[submit,request,forgot,username,password,confirmPassword];
      controls.forEach(element=>element.disabled=true);
      passwordMessage('接続中… / Connecting…',false,'working');
      let slowTimer;
      const onSent=()=>{
        passwordMessage(registering?'申請を送信中… / Sending your request…':'ログイン情報を確認中… / Checking your credentials…',false,'working');
        slowTimer=setTimeout(()=>{
          passwordMessage(registering?'サーバーで申請を処理中です。 / The server is still processing your request.':'サーバーでログイン情報を確認中です。 / The server is still verifying your sign-in.',false,'working');
        },12000);
      };
      function handle(state){
        if(state?.sessionToken&&state.expiresAt){passwordFinishSignIn(state,state.sessionToken,state.expiresAt);return true;}
        if(state?.status!=='pending')return false;
        pendingUsername=name;
        pendingPassword=secret;
        showPending(state.notificationSent===false);
        return true;
      }
      try{
        if(!accessTransport)throw Error('Service unavailable');
        const state=await accessTransport(registering?'requestReportAccess':'loginReportUser',[name,secret],'',onSent);
        clearTimeout(slowTimer);
        if(!handle(state))passwordMessage('承認済みのアクセスがありません。管理者に確認してください。 / This account has no approved access. Contact your administrator.',false,'error');
      }catch(error){
        clearTimeout(slowTimer);
        const detail=String(error?.message||error);
        if(registering&&/server did not respond|timed out/i.test(detail)){
          passwordMessage('申請が保存されたか確認中… / Checking whether your request was saved…',false,'working');
          try{if(handle(await accessTransport('loginReportUser',[name,secret],'')))return;}catch(_){}
        }
        const message=/LOGIN_THROTTLED/.test(detail)
          ?'試行回数が多すぎます。10分後にお試しください。 / Too many attempts. Try again in ten minutes.'
          :/(?:AUTH|ACCOUNT)_SETUP_REQUIRED/.test(detail)
            ?'アカウントの設定を管理者に確認してください。 / Ask your administrator to check the account setup.'
          :/AUTH_INVALID/.test(detail)
            ?'ユーザー名またはパスワードが正しくありません。 / The username or password is incorrect.'
            :registering?'申請の送信を確認できませんでした。ログインで申請状況を確認できます。 / Could not confirm delivery. Sign in to check your request status.'
            :/server did not respond|timed out/i.test(detail)
              ?'サーバーから応答がありませんでした。もう一度お試しください。 / The sign-in server did not respond. Try again.'
              :'ログインを確認できませんでした。接続を確認してもう一度お試しください。 / Could not verify sign-in. Check your connection and try again.';
        passwordMessage(message,false,'error');
      }finally{
        clearTimeout(slowTimer);
        controls.forEach(element=>element.disabled=false);
      }
    }
    login.onsubmit=event=>{event.preventDefault();return authenticate(false);};
    request.onclick=()=>authenticate(true);

    reset.onsubmit=async event=>{
      event.preventDefault();
      const name=normalized(resetUsername),code=resetCode.value.normalize('NFKC').trim(),secret=resetPassword.value;
      if(!validName(name)){passwordMessage(nameError,false,'error');resetUsername.focus();return;}
      if(enterCode&&!/^\d{4}$/.test(code)){passwordMessage('4桁のコードを入力してください。 / Enter a four-digit code.',false,'error');resetCode.focus();return;}
      if(enterCode&&secret!==resetConfirm.value){passwordMessage(mismatch,false,'error');resetConfirm.focus();return;}
      const controls=[...reset.querySelectorAll('input,button'),get('reportResetMode'),get('reportResetBack')];
      controls.forEach(element=>element.disabled=true);
      passwordMessage(enterCode?'新しいパスワードを保存中… / Saving your new password…':'再設定の依頼を送信中… / Sending your reset request…',false,'working');
      try{
        if(!accessTransport)throw Error('Service unavailable');
        const response=enterCode
          ?await accessTransport('resetReportPassword',[name,code,secret],'')
          :await accessTransport('requestReportPasswordReset',[name],'');
        if(response?.success===false)throw Error('Unconfirmed reset');
        if(enterCode){
          reset.reset();
          box.setAuthView('login');
          username.value=name;
          password.value='';
          passwordMessage('パスワードを更新しました。新しいパスワードでログインしてください。 / Password updated. Sign in with your new password.',false,'success');
          password.focus();
        }else{
          resetMode(true,false);
          passwordMessage('登録済みの場合、管理者に通知されます。管理者からコードを受け取ってください。 / If the account is registered, your administrator will be notified. Ask them for the code.',false,'success');
        }
      }catch(error){
        const details=String(error?.message||error);
        passwordMessage(/RESET_CODE_INVALID/.test(details)
          ?'コードが無効か期限切れです。管理者に確認してください。 / The code is invalid or expired. Contact your administrator.'
          :enterCode?'保存を確認できませんでした。新しいパスワードでログインをお試しください。 / Could not confirm the update. Try signing in with your new password.'
          :'送信を確認できませんでした。管理者に確認してください。 / Could not confirm delivery. Contact your administrator.',false,'error');
      }finally{
        controls.forEach(element=>element.disabled=false);
      }
    };
    document.body.append(box);
    box.setAuthView('login');
    return box;
  }

  let pendingDeadline=0, pendingTimer=0, pendingAttempt=0, pendingActive=false, pendingMailUnconfirmed=false;
  const pendingInterval=20000;
  function updateStatus(node,text,state='info'){
    node.classList.add('report-auth-notice');
    node.hidden=!text;
    node.dataset.state=state;
    node.textContent=text;
  }
  function passwordMessage(text, retry=false, state='info'){
    const box=passwordOverlay();
    updateStatus(box.querySelector('#reportLoginMessage'),text,state);
    box.querySelector('#reportLoginStatus').hidden=!text;
    box.querySelector('#reportLoginReload').hidden=!retry;
  }
  function readSavedSession(){
    try{return localStorage.getItem(sessionKey)||'';}catch(_){return '';}
  }
  function clearSavedSession(){
    try{localStorage.removeItem(sessionKey);}catch(_){}
  }
  function clearPending(){
    clearTimeout(pendingTimer);
    pendingTimer=0;
    pendingDeadline=0;
    pendingActive=false;
    pendingMailUnconfirmed=false;
    ++pendingAttempt;
    pendingUsername='';
    pendingPassword='';
  }
  function lockApplication(){
    const app=document.querySelector('.container');
    app?.setAttribute('inert','');
    app?.style.setProperty('visibility','hidden');
  }
  function passwordLock(){
    token='';
    expires=0;
    currentUser=null;
    ++restoreGeneration;
    restoreStartedAt=0;
    clearTimeout(restoreDeadlineTimer);
    clearPending();
    document.getElementById('reportAccountMenu')?.remove();
    document.getElementById('reportAccessPanel')?.remove();
    document.querySelector('.report-password-dialog')?.remove();
    const box=passwordOverlay();
    box.hidden=false;
    box.setAuthView('login');
    box.querySelector('#reportLoginForm').reset();
    lockApplication();
  }
  function passwordFinishSignIn(user,sessionToken,expiresAt){
    user={...user,username:user.username||''};
    currentUser=user;
    token=sessionToken;
    expires=Number(expiresAt)||0;
    ++restoreGeneration;
    restoreStartedAt=0;
    clearTimeout(restoreDeadlineTimer);
    clearPending();
    try{localStorage.setItem(sessionKey,sessionToken);}catch(_){}
    const box=document.getElementById('reportLogin');
    if(box){
      box.querySelector('#reportLoginForm').reset();
      passwordMessage('');
      box.hidden=true;
    }
    const app=document.querySelector('.container');
    app?.removeAttribute('inert');
    app?.style.removeProperty('visibility');
    for(const job of waiters.splice(0))job.resolve(token);
    document.getElementById('singleInput')?.focus();
    window.dispatchEvent(new CustomEvent('report-login',{detail:{email:user.email,username:user.username||user.email,role:user.role}}));
    accountMenu(user);
    if(!passwordPilot&&user.role==='admin'&&!user.username)enrollUsernameDialog();
    if(user.username)document.getElementById('reportEnrollmentStatus').textContent='Username: '+user.username;
  }
  function showPending(unconfirmed=false){
    pendingMailUnconfirmed=pendingMailUnconfirmed||unconfirmed;
    const box=passwordOverlay();
    box.querySelector('#reportPendingNote').textContent=pendingMailUnconfirmed
      ?'申請は保存済みです。管理者への通知は確認できませんでした。 / Your request is saved. Delivery to your administrator could not be confirmed.'
      :'管理者の承認を待っています。承認されると自動でログインします。 / Waiting for your administrator. You’ll sign in automatically after approval.';
    box.setAuthView('pending');
    box.querySelector('#reportLoginForm').reset();
    schedulePending();
  }
  function schedulePending(connectionFailed=false){
    clearTimeout(pendingTimer);
    pendingDeadline=Date.now()+pendingInterval;
    passwordMessage(connectionFailed?'承認状況を確認できませんでした。自動で再試行します。 / Could not check approval. We’ll retry automatically.':'',false,connectionFailed?'error':'info');
    tickPending();
  }
  function tickPending(){
    if(!pendingUsername||!pendingPassword||pendingActive)return;
    const box=passwordOverlay();
    const counter=box.querySelector('#reportPendingCountdown');
    const bar=box.querySelector('#reportPendingProgress');
    const remaining=Math.max(0,pendingDeadline-Date.now());
    box.querySelector('#reportPendingCheck').disabled=document.hidden;
    bar.hidden=false;
    bar.value=remaining;
    if(document.hidden){
      counter.textContent='画面に戻ると確認を再開します。 / Checks resume when this page is visible.';
      return;
    }
    if(!remaining){void passwordCheckPending();return;}
    counter.textContent='次の確認まで '+Math.ceil(remaining/1000)+' 秒 / Checking again in '+Math.ceil(remaining/1000)+' s';
    pendingTimer=setTimeout(tickPending,Math.min(remaining,250));
  }
  async function passwordCheckPending(){
    if(!pendingUsername||!pendingPassword||pendingActive||document.hidden)return;
    pendingActive=true;
    clearTimeout(pendingTimer);
    const attempt=++pendingAttempt;
    const box=passwordOverlay();
    const check=box.querySelector('#reportPendingCheck');
    check.disabled=true;
    box.querySelector('#reportPendingProgress').hidden=true;
    box.querySelector('#reportPendingCountdown').textContent='';
    passwordMessage('承認状況を確認中… / Checking approval…',false,'working');
    try{
      const state=await accessTransport('loginReportUser',[pendingUsername,pendingPassword],'');
      if(attempt!==pendingAttempt)return;
      pendingActive=false;
      if(state?.sessionToken&&state.expiresAt){passwordFinishSignIn(state,state.sessionToken,state.expiresAt);return;}
      if(state?.status==='pending'){showPending(state.notificationSent===false);return;}
      passwordLock();
      passwordMessage('承認待ちの申請はありません。管理者に確認してください。 / No approval is pending. Contact your administrator.',false,'error');
    }catch(error){
      if(attempt!==pendingAttempt)return;
      pendingActive=false;
      if(/AUTH_INVALID|LOGIN_THROTTLED/.test(String(error?.message||error))){
        passwordLock();
        passwordMessage('承認状況を確認できませんでした。もう一度ログインしてください。 / Could not verify your account. Please sign in again.',false,'error');
        return;
      }
      schedulePending(true);
    }
  }
  function restorePasswordSession(force=false){
    const saved=readSavedSession();
    if(!saved||!validator||(!force&&restoreStartedAt))return;
    const attempt=++restoreGeneration;
    restoreStartedAt=Date.now();
    clearTimeout(restoreDeadlineTimer);
    const box=passwordOverlay();
    box.hidden=false;
    box.setAuthView('restoring');
    passwordMessage('セッションを確認中… / Checking your saved session…',false,'working');
    function failed(text,discard=false){
      if(attempt!==restoreGeneration)return;
      if(discard)clearSavedSession();
      passwordLock();
      passwordMessage(text,!discard,'error');
    }
    restoreDeadlineTimer=setTimeout(()=>failed('セッションを確認できませんでした。再試行するかログインしてください。 / Session check timed out. Retry or sign in.'),25000);
    Promise.resolve().then(()=>validator(saved)).then(user=>{
      if(attempt!==restoreGeneration)return;
      if(user?.sessionToken&&user.expiresAt&&user.role!=='pending'){passwordFinishSignIn(user,user.sessionToken,user.expiresAt);return;}
      failed('セッションの有効期限が切れました。もう一度ログインしてください。 / Session expired. Please sign in again.',true);
    }).catch(error=>{
      const invalid=/AUTH_(?:INVALID|EXPIRED|REQUIRED)|ACCESS_DENIED/.test(String(error?.message||error));
      failed(invalid?'セッションの有効期限が切れました。もう一度ログインしてください。 / Session expired. Please sign in again.':'セッションを確認できませんでした。接続を確認してください。 / Could not check your saved session. Check your connection.',invalid);
    });
  }
  function initializePasswordAuth(){
    authStarted=true;
    lockApplication();
    if(readSavedSession()&&validator){restorePasswordSession();return;}
    if(readSavedSession()){
      validatorWaitTimer=setTimeout(()=>{
        if(validator){restorePasswordSession();return;}
        passwordLock();
        passwordMessage('ログインサービスに接続できませんでした。 / Could not reach the sign-in service.',true,'error');
      },8000);
      return;
    }
    passwordLock();
    passwordMessage('');
  }

  function changePasswordDialog(){
    if(document.querySelector('.report-password-dialog'))return;
    const previousFocus=document.activeElement;
    const panel=document.createElement('dialog');
    panel.className='report-password-dialog';
    panel.setAttribute('aria-labelledby','reportChangePasswordTitle');
    panel.innerHTML=`
      <form>
        <h2 id="reportChangePasswordTitle">パスワード変更 / Change password</h2>
        <div class="report-password-fields">
          <label><span>現在のパスワード / Current password</span>
            <input name="current" type="password" autocomplete="current-password" required>
          </label>
          <label><span>新しいパスワード / New password</span>
            <input name="next" type="password" autocomplete="new-password" minlength="4" maxlength="6" required>
          </label>
          <label><span>新しいパスワードの確認 / Confirm new password</span>
            <input name="confirm" type="password" autocomplete="new-password" minlength="4" maxlength="6" required>
          </label>
        </div>
        <p role="status" hidden></p>
        <div class="report-auth-controls">
          <button type="button" data-close>閉じる / Close</button>
          <button type="submit">変更する / Save password</button>
        </div>
      </form>`;
    const form=panel.querySelector('form');
    const close=form.querySelector('[data-close]');
    const submit=form.querySelector('[type=submit]');
    const status=form.querySelector('[role=status]');
    const fields=Array.from(form.querySelectorAll('input'));
    close.onclick=()=>panel.close();
    panel.addEventListener('close',()=>{form.reset();panel.remove();previousFocus?.focus();},{once:true});
    panel.addEventListener('cancel',e=>{if(close.disabled)e.preventDefault();});
    form.onsubmit=async event=>{
      event.preventDefault();
      const current=form.elements.current.value,next=form.elements.next.value;
      if(next!==form.elements.confirm.value){
        updateStatus(status,'新しいパスワードが一致しません。 / The new passwords do not match.','error');
        form.elements.confirm.focus();
        return;
      }
      [...fields,close,submit].forEach(element=>element.disabled=true);
      form.setAttribute('aria-busy','true');
      updateStatus(status,'パスワードを更新中… / Updating your password…','working');
      let saved=false;
      try{
        const result=await accessTransport('changeReportPassword',[current,next],await window.ReportAuth.token());
        if(result?.success===false)throw Error('Unconfirmed change');
        saved=true;
        form.reset();
        updateStatus(status,'パスワードを変更しました。 / Password updated.','success');
        close.disabled=false;
        close.focus();
      }catch(error){
        updateStatus(status,/AUTH_INVALID/.test(String(error?.message||error))?'現在のパスワードが正しくありません。 / The current password is incorrect.':'変更を確認できませんでした。接続を確認してください。 / Could not confirm the change. Check your connection.','error');
      }finally{
        form.removeAttribute('aria-busy');
        if(!saved)[...fields,close,submit].forEach(element=>element.disabled=false);
      }
    };
    document.body.append(panel);
    panel.showModal();
    form.elements.current.focus();
  }

  let googleScript;
  function renderLegacyGoogle(host){
    if(host.childElementCount||!window.REPORT_CONFIG?.googleClientId)return;
    const label=document.createElement('p');
    label.textContent='既存アカウント / Existing Google account';
    label.style.cssText='margin:0 0 6px;font-size:.8rem';
    const button=document.createElement('div');
    button.style.cssText='display:flex;justify-content:center';
    host.append(label,button);
    if(!googleScript)googleScript=new Promise((resolve,reject)=>{
      if(window.google?.accounts?.id){resolve();return;}
      const script=document.createElement('script');
      script.src='https://accounts.google.com/gsi/client';
      script.async=true;
      script.onload=resolve;
      script.onerror=()=>{script.remove();reject(new Error('Google sign-in failed to load'));};
      document.head.append(script);
    });
    googleScript.then(()=>{
      const googleId=window.google.accounts.id;
      googleId.initialize({client_id:window.REPORT_CONFIG.googleClientId,callback:signInLegacyGoogle,auto_select:false,ux_mode:'popup',itp_support:true,use_fedcm_for_button:false});
      googleId.renderButton(button,{theme:'outline',size:'medium',text:'signin_with',shape:'rectangular',width:220});
    }).catch(()=>{
      googleScript=null;
      button.textContent='Google ログインを読み込めません。 / Google sign-in unavailable.';
    });
  }

  async function signInLegacyGoogle({credential}){
    let box=passwordOverlay();
    if(!credential||!validator||currentUser||box.querySelector('#reportLoginSubmit').disabled)return;
    ++restoreGeneration;
    restoreStartedAt=0;
    clearTimeout(restoreDeadlineTimer);
    clearTimeout(validatorWaitTimer);
    box.setAuthView('restoring');
    passwordMessage('Google ログインを確認しています… / Verifying Google sign-in…',false,'working');
    const attempt=restoreGeneration;
    try{
      const user=await validator(credential);
      if(attempt!==restoreGeneration)return;
      if(user?.sessionToken&&user.expiresAt&&user.role!=='pending'){
        passwordFinishSignIn(user,user.sessionToken,user.expiresAt);
        return;
      }
      box.setAuthView('login');
      passwordMessage(user?.status==='pending'
        ? '承認をお待ちください。 / Your existing access request is awaiting approval.'
        : 'アクセス権がありません。ユーザー名で申請してください。 / No approved access. Request access with a username.',false,'info');
    }catch(_){
      if(attempt!==restoreGeneration)return;
      box.setAuthView('login');
      passwordMessage('Google ログインを確認できません。再試行してください。 / Could not verify Google sign-in. Try again.',false,'error');
    }
  }

  function enrollUsernameDialog(){
    if(document.querySelector('.report-password-dialog'))return;
    const previousFocus=document.activeElement;
    const panel=document.createElement('dialog');
    panel.className='report-password-dialog';
    panel.setAttribute('aria-labelledby','reportEnrollUsernameTitle');
    panel.innerHTML=`
      <form>
        <h2 id="reportEnrollUsernameTitle">ユーザー名を設定 / Set up username</h2>
        <div class="report-password-fields">
          <label><span>ユーザー名 / Username</span><input name="username" autocomplete="username" maxlength="100" required></label>
          <label><span>パスワード / Password</span><input name="password" type="password" autocomplete="new-password" minlength="4" maxlength="6" required></label>
          <label><span>パスワードの確認 / Confirm password</span><input name="confirmation" type="password" autocomplete="new-password" minlength="4" maxlength="6" required></label>
        </div>
        <p role="status" hidden></p>
        <div class="report-auth-controls">
          <button type="button" data-close>閉じる / Close</button>
          <button type="submit">保存 / Save</button>
        </div>
      </form>`;
    const form=panel.querySelector('form');
    const status=form.querySelector('[role=status]');
    const close=form.querySelector('[data-close]');
    const submit=form.querySelector('[type=submit]');
    if(currentUser?.role==='admin')form.elements.username.value='ari';
    close.onclick=()=>panel.close();
    panel.addEventListener('cancel',event=>{if(submit.disabled)event.preventDefault();});
    panel.addEventListener('close',()=>{form.reset();panel.remove();previousFocus?.focus();},{once:true});
    form.onsubmit=async event=>{
      event.preventDefault();
      if(submit.disabled)return;
      const name=form.elements.username.value.trim().toLowerCase();
      const pwd=form.elements.password.value;
      if(!/^[a-z0-9][a-z0-9._+-]{2,99}$/.test(name)){
        updateStatus(status,'半角英数字を使用してください。 / Use Latin letters or numbers.','error');return;
      }
      if(pwd!==form.elements.confirmation.value){
        updateStatus(status,'パスワードが一致しません。 / The passwords do not match.','error');return;
      }
      for(const control of form.elements)control.disabled=true;
      updateStatus(status,'ユーザー名を設定中… / Setting up your username…','working');
      try{
        const result=await accessTransport('enrollReportUsername',[name,pwd],await window.ReportAuth.token());
        if(!result?.username)throw new Error('Enrollment unconfirmed');
        currentUser={...currentUser,username:result.username};
        document.getElementById('reportEnrollmentStatus').textContent='Username: '+result.username;
        accountMenu(currentUser);
        form.reset();
        panel.close();
        document.getElementById('reportAccountMenuButton')?.focus();
      }catch(error){
        const claimed=/USERNAME_TAKEN/.test(String(error?.message||error));
        updateStatus(status,claimed
          ? 'そのユーザー名は使用できません。 / That username is unavailable.'
          : '保存できませんでした。もう一度お試しください。 / Could not save your username. Try again.','error');
      }finally{
        for(const control of form.elements)control.disabled=false;
      }
    };
    document.body.append(panel);
    panel.showModal();
  }

  window.ReportAuth={
    hasVerifiedSession(){return Boolean(token&&expires>Date.now()+30000);},
    setValidator(fn){
      validator=fn;
      clearTimeout(validatorWaitTimer);
      if(validator&&authStarted&&readSavedSession()&&!token)restorePasswordSession();
    },
    setAccessTransport(fn){accessTransport=fn;},
    token(){
      if(token&&expires>Date.now()+30000)return Promise.resolve(token);
      const pending=new Promise((resolve,reject)=>waiters.push({resolve,reject}));
      if(readSavedSession()&&validator)restorePasswordSession();
      else if(!authStarted)initializePasswordAuth();
      return pending;
    },
    invalidate(){
      clearSavedSession();
      passwordLock();
      passwordMessage('セッションが終了しました。もう一度ログインしてください。 / Your session ended. Please sign in again.',false,'error');
    },
    async signOut(){
      const previous=token;
      clearSavedSession();
      passwordLock();
      passwordOverlay().setAuthView('restoring');
      passwordMessage('ログアウト中… / Signing out…',false,'working');
      try{if(previous&&accessTransport)await accessTransport('logoutReportSession',[],previous);}
      catch(_){}
      finally{location.reload();}
    }
  };
  function resumePasswordAuth(){
    if(document.hidden)return;
    if(pendingUsername&&!pendingActive){clearTimeout(pendingTimer);tickPending();}
    else if(!token&&readSavedSession()&&validator)restorePasswordSession();
  }
  window.addEventListener('pageshow',event=>{if(event.persisted)resumePasswordAuth();});
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden&&pendingUsername&&!pendingActive){clearTimeout(pendingTimer);tickPending();}
    else resumePasswordAuth();
  });
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',initializePasswordAuth,{once:true});
  else initializePasswordAuth();
})();
