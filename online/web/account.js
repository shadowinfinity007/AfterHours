'use strict'
const accounts=(()=>{
 const el=id=>document.getElementById(id)
 const account=el('account'), board=el('ongoing'), list=el('liveRooms')
 let client,session,version=0,signup=false,configured=true
 const tabs=document.querySelectorAll('#tabs button')
 const roomState=el('roomState')
 function navigate(page){
   for(const tab of tabs){
     if(tab.dataset.page===page)tab.setAttribute('aria-current','page')
     else tab.removeAttribute('aria-current')
   }
   document.querySelectorAll('.intro,.film-shelf').forEach(node=>node.hidden=page!=='home')
   el('roomsPage').hidden=page!=='rooms'
   el('accountPage').hidden=page!=='account'
   document.body.classList.toggle('insideTab',page!=='home')
   if(page==='rooms'){renderCalls();refresh()}
   window.scrollTo(0,0)
 }
 for(const tab of tabs)tab.onclick=()=>navigate(tab.dataset.page)
 el('profile').onclick=()=>navigate('account')
 el('findRoom').onclick=()=>{navigate('home');el('roomOpen').click()}
 el('mobileSolo').onclick=()=>el('solo').click()
 el('authAction').onclick=()=>account.click()
 function identity(user){
   const meta=user?.user_metadata||{}
   const name=[meta.full_name,meta.name,user?.email?.split('@')[0]].find(x=>typeof x==='string'&&x.trim())?.trim()||'Member'
   el('profile').hidden=!user
   document.body.classList.toggle('signedIn',!!user)
   el('fullName').textContent=el('profileName').textContent=user?name:'Guest'
   el('emailAddress').textContent=user?.email||'Sign in to keep track of your rooms.'
   el('authAction').textContent=user?'Sign out':'Sign in'
   const avatar=el('avatar')
   avatar.textContent=Array.from(name)[0].toUpperCase()
   const picture=meta.avatar_url||meta.picture
   if(user&&typeof picture==='string'&&/^https:\/\/lh[0-9]+\.googleusercontent\.com\//.test(picture)){
     const photo=new Image()
     photo.alt='';photo.referrerPolicy='no-referrer'
     photo.onerror=()=>photo.remove()
     photo.src=picture;avatar.append(photo)
   }
 }
 const pendingKey='afterhours.oauth.room'
 function login(request=null,message=''){
   signup=false
   show('Sign in',`<form id="credentials">
   <button type="button" id="googleAuth">
     <svg aria-hidden="true" viewBox="0 0 18 18" width="18" height="18">
       <path fill="#4285F4" d="M17.64 9.205c0-.638-.057-1.252-.164-1.841H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.716v2.258h2.909c1.702-1.567 2.683-3.875 2.683-6.614z"/>
       <path fill="#34A853" d="M9 18c2.43 0 4.467-.806 5.957-2.181l-2.909-2.258c-.806.54-1.836.859-3.048.859-2.344 0-4.328-1.583-5.036-3.71H.957v2.332A9 9 0 0 0 9 18z"/>
       <path fill="#FBBC05" d="M3.964 10.71a5.41 5.41 0 0 1 0-3.42V4.958H.957a9 9 0 0 0 0 8.084l3.007-2.332z"/>
       <path fill="#EA4335" d="M9 3.58c1.321 0 2.507.454 3.44 1.346l2.581-2.582C13.463.892 11.426 0 9 0A9 9 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z"/>
     </svg>Continue with Google
   </button>
   <span class="divider">or use email</span>
   <label for="email">Email</label><input type="email" id="email" placeholder="you@example.com" autocomplete="email" autocapitalize="none" required>
   <label for="password">Password</label>
   <span class="passwordField"><input id="password" type="password" autocomplete="current-password" required>
     <button type="button" id="reveal" aria-label="Show password"><i data-lucide="eye"></i></button>
   </span>
   <p id="authMessage" role="status"></p><button id="submitAuth">Sign in</button>
   <button type="button" id="switchAuth">Create an account</button></form>`)
   const submit=el('submitAuth'),other=el('switchAuth'),note=el('authMessage'),pwd=el('password')
   const google=el('googleAuth'),reveal=el('reveal')
   const busy=value=>{google.disabled=submit.disabled=other.disabled=value}
   note.textContent=message
   reveal.onclick=()=>{
     const visible=pwd.type==='password'
     pwd.type=visible?'text':'password'
     reveal.setAttribute('aria-label',visible?'Hide password':'Show password')
     reveal.innerHTML=visible?'<i data-lucide="eye-off"></i>':'<i data-lucide="eye"></i>'
     lucide.createIcons()
   }
   google.onclick=async()=>{
     busy(true)
     note.textContent='Opening Google…'
     try{
       // The invite stays in this tab. Never pass it or a file to the provider.
       const code=(request?.invite||'').split('#join=').pop().trim()
       sessionStorage.setItem(pendingKey,/^[a-f0-9]{32}$/.test(code)?code:request?'host':'')
       const {data,error}=await client.signInWithOAuth({provider:'google',
         options:{redirectTo:location.origin+'/',skipBrowserRedirect:true}})
       if(error||!data?.url)throw Error()
       if(google.isConnected)location.assign(data.url)
     }catch{
       note.textContent='Could not open Google. Allow site storage or sign in with email.'
     }finally{busy(false)}
   }
   other.onclick=()=>{
     signup=!signup
     el('heading').textContent=submit.textContent=signup?'Create account':'Sign in'
     other.textContent=signup?'Already registered? Sign in':'Create an account'
     pwd.autocomplete=signup?'new-password':'current-password'
     note.textContent=''
   }
   // A confirmation link can complete sign-in in a second tab.
   el('credentials').addEventListener('authenticated',()=>{
     if(request)rooms(request)
     else modal.close()
   },{once:true})
   el('credentials').onsubmit=async e=>{
     e.preventDefault()
     busy(true)
     note.textContent=''
     const creds={email:el('email').value.trim(),password:pwd.value}
     try{
       const {data,error}=await (signup?client.signUp(creds):client.signInWithPassword(creds))
       if(error)throw error
       if(!submit.isConnected||data.session)return
       other.disabled=false
       if(signup)other.click()
       note.textContent='Check your inbox. Open the confirmation link in this browser or sign in here after confirming.'
     }catch(err){note.textContent=err.message}
     finally{busy(false)}
   }
 }
 async function token(){
   if(!configured)return ''
   if(!client)throw Error('Sign-in is unavailable.')
   const {data,error}=await client.getSession()
   if(error||!data.session)throw Error('Please sign in again.')
   return data.session.access_token
 }
 // Never store the invite, password, participant list or reconnect credential.
 function recentKey(){return session?'afterhours.calls.v1:'+session.user.id:null}
 function readCalls(){
   const key=recentKey()
   if(!key)return []
   try{
     const rows=JSON.parse(localStorage.getItem(key)||'[]')
     return Array.isArray(rows)?rows.filter(r=>r&&typeof r.host==='string'&&Number.isFinite(r.at)).slice(0,20):[]
   }catch{return []}
 }
 function renderCalls(){
   const rows=readCalls(),history=el('callHistory')
   history.replaceChildren()
   el('recentCalls').hidden=!session
   if(!rows.length){
     const empty=document.createElement('li')
     empty.textContent='No recent calls yet.'
     history.append(empty)
   }
   el('clearCalls').hidden=!rows.length
   for(const row of rows){
     const item=document.createElement('li'),label=document.createElement('strong'),date=document.createElement('time')
     label.textContent=(row.mine?'You hosted':'Hosted by '+row.host)+(row.private?' · Private':'')
     date.textContent=new Date(row.at).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})
     item.append(label,date);history.append(item)
   }
 }
 function recordCall(uid,host,mine,locked){
   if(!uid||uid!==session?.user.id)return
   const rows=readCalls()
   rows.unshift({host,mine,private:locked,at:Date.now()})
   try{localStorage.setItem(recentKey(),JSON.stringify(rows.slice(0,20)))}catch{return}
   renderCalls()
 }
 el('clearCalls').onclick=()=>{
   const key=recentKey()
   if(!key||!confirm('Clear your recent calls on this device?'))return
   try{localStorage.removeItem(key)}catch{return}
   renderCalls()
 }
 window.addEventListener('storage',e=>{if(e.key===recentKey())renderCalls()})
 async function refresh(){
   if(!session||modal.open||document.hidden)return
   const v=++version
   try{
     const res=await fetch('/ongoing',{headers:{Authorization:'Bearer '+await token()},cache:'no-store',signal:AbortSignal.timeout(10000)})
     if(!res.ok)throw Error()
     const rows=await res.json()
     if(v!==version)return
     const cards=rows.map(r=>{
       const card=document.createElement('article'),title=document.createElement('strong'),btn=document.createElement('button')
       title.textContent=r.host+' is hosting'+(r.private?' · Private':'')
       btn.textContent=r.call?'Rejoin call':'Rejoin'
       btn.onclick=()=>rooms({invite:r.code,rejoin:true,joinCall:r.call,locked:r.private})
       card.append(title,btn)
       return card
     })
     list.replaceChildren(...cards)
     board.hidden=!cards.length
     roomState.hidden=!!cards.length
     roomState.textContent='No ongoing rooms. Rooms you join will appear here while the host is online.'
     if(homeNotice.dataset.network){
       homeNotice.textContent=cards.length?'Connection restored. Choose a room to rejoin.':'No ongoing rooms found.'
       delete homeNotice.dataset.network
     }
   }catch{
     if(v===version){roomState.hidden=true;board.hidden=false;list.textContent='Unable to check rooms. Retrying…'}
   }
 }
 function update(s){
   version++
   if(session?.user.id!==s?.user.id){list.replaceChildren();board.hidden=true}
   if(session&&!s&&modal.open){clean();modal.close()}
   if(session?.user.id!==s?.user.id){
     roomState.hidden=false
     roomState.textContent=s?'Checking for ongoing rooms…':'Sign in to see your ongoing rooms.'
     if(!s)navigate('home')
   }
   session=s
   identity(s?.user)
   renderCalls()
   if(s&&modal.open)el('credentials')?.dispatchEvent(new Event('authenticated'))
   account.textContent=s?'Sign out':'Sign in'
   account.title=s?.user.email||''
   account.onclick=async()=>{
     if(!session)return login()
     const {error}=await client.signOut({scope:'local'})
     if(error)alert(error.message)
   }
   setTimeout(refresh,0)
 }
 async function finishRedirect(){
   const query=new URLSearchParams(location.search)
   const error=query.get('error')||entry.get('error')
   const code=query.get('code')
   if(!error&&!code&&!entry.has('access_token'))return
   // auth-js exchanges the one-time PKCE code using the verifier kept by this browser.
   history.replaceState(null,'',location.pathname)
   let request=null
   try{
     const pending=sessionStorage.getItem(pendingKey)
     sessionStorage.removeItem(pendingKey)
     if(pending==='host')request={}
     else if(/^[a-f0-9]{32}$/.test(pending))request={invite:pending}
     if(code&&!error){
       const result=await client.exchangeCodeForSession(code)
       if(result.data.session)return {request}
     }
   }catch{}
   return {request,message:error==='access_denied'?'Google sign-in was cancelled. Try again or use email.':
     'Sign in again to continue. Open confirmation links in the same browser.'}
 }
 const ready=(async()=>{
   if(document.readyState==="loading")await new Promise(resolve=>document.addEventListener("DOMContentLoaded",resolve,{once:true}))
   try{
     const response=await fetch('/account-config',{cache:'no-store'})
     if(!response.ok)throw Error()
     const cfg=await response.json()
     if(!cfg){
       configured=false
       roomState.textContent='Use an invite to join a local room.'
       el('authAction').hidden=true
       el('emailAddress').textContent='Accounts are disabled on this server.'
       return
     }
     client=new AfterAuth.AuthClient({url:cfg.url+'/auth/v1',headers:{apikey:cfg.key},storageKey:'afterhours-'+cfg.url,flowType:'pkce',detectSessionInUrl:false})
     const callback=await finishRedirect()
     client.onAuthStateChange((event,s)=>update(s))
     update((await client.getSession()).data.session)
     account.hidden=false
     setInterval(refresh,30000)
     window.addEventListener('online',refresh)
     document.addEventListener('visibilitychange',refresh)
     modal.addEventListener('close',refresh)
     return callback
   }catch{
     account.hidden=false;account.textContent='Retry sign-in';account.onclick=()=>location.reload()
     homeNotice.textContent='Sign-in unavailable. Reload to retry.';homeNotice.hidden=false
   }
 })()
 return {ready,token,recordCall,guard(request){if(!configured||session)return true;if(client)login(request);return false},
   resume(callback){
     if(callback?.message)return login(callback.request,callback.message)
     if(callback?.request)return rooms(callback.request)
     if(entry.has('join')||entry.has('host'))rooms({invite:entry.get('join')})
   },
   get uid(){return session?.user.id},get enabled(){return configured}}
})()
