'use strict'
const accounts=(()=>{
 const el=id=>document.getElementById(id)
 const account=el('account'), board=el('ongoing'), list=el('liveRooms')
 let client,session,version=0,signup=false,configured=true
 function login(){
   signup=false
   show('Sign in',`<form id="credentials"><label for="email">Email</label><input type="email" id="email" autocomplete="email" required>
   <label for="password">Password</label><input id="password" type="password" autocomplete="current-password" required>
   <p id="authMessage" role="status"></p><button id="submitAuth">Sign in</button>
   <button type="button" id="switchAuth">Create an account</button></form>`)
   const submit=el('submitAuth'),other=el('switchAuth'),note=el('authMessage'),pwd=el('password')
   other.onclick=()=>{
     signup=!signup
     el('heading').textContent=submit.textContent=signup?'Create account':'Sign in'
     other.textContent=signup?'Already registered? Sign in':'Create an account'
     pwd.autocomplete=signup?'new-password':'current-password'
     note.textContent=''
   }
   el('credentials').onsubmit=async e=>{
     e.preventDefault()
     submit.disabled=other.disabled=true
     const creds={email:el('email').value.trim(),password:pwd.value}
     try{
       const {data,error}=await (signup?client.signUp(creds):client.signInWithPassword(creds))
       if(error)throw error
       if(!data.session){other.disabled=false;other.click();note.textContent='Check your inbox to confirm your email, then sign in here.';return}
       if(!submit.isConnected)return
       session=data.session
       if(entry.get('join'))rooms()
       else modal.close()
     }catch(err){note.textContent=err.message}
     finally{submit.disabled=other.disabled=false}
   }
 }
 async function token(){
   if(!configured)return ''
   if(!client)throw Error('Sign-in is unavailable.')
   const {data,error}=await client.getSession()
   if(error||!data.session)throw Error('Please sign in again.')
   return data.session.access_token
 }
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
       title.textContent=r.host+' is hosting'
       btn.textContent=r.call?'Rejoin call':'Rejoin'
       btn.onclick=()=>rooms({invite:r.code,rejoin:true,joinCall:r.call})
       card.append(title,btn)
       return card
     })
     list.replaceChildren(...cards)
     board.hidden=!cards.length
     if(homeNotice.dataset.network){
       homeNotice.textContent=cards.length?'Connection restored. Choose a room to rejoin.':'No ongoing rooms found.'
       delete homeNotice.dataset.network
     }
   }catch{
     if(v===version){board.hidden=false;list.textContent='Unable to check rooms. Retrying…'}
   }
 }
 function update(s){
   version++
   if(session?.user.id!==s?.user.id){list.replaceChildren();board.hidden=true}
   if(session&&!s&&modal.open){clean();modal.close()}
   session=s
   account.textContent=s?'Sign out':'Sign in'
   account.title=s?.user.email||''
   account.onclick=async()=>{
     if(!session)return login()
     const {error}=await client.signOut({scope:'local'})
     if(error)alert(error.message)
   }
   setTimeout(refresh,0)
 }
 const ready=(async()=>{
   if(document.readyState==="loading")await new Promise(resolve=>document.addEventListener("DOMContentLoaded",resolve,{once:true}))
   try{
     const response=await fetch('/account-config',{cache:'no-store'})
     if(!response.ok)throw Error()
     const cfg=await response.json()
     if(!cfg){configured=false;return}
     client=new AfterAuth.AuthClient({url:cfg.url+'/auth/v1',headers:{apikey:cfg.key},storageKey:'afterhours-'+cfg.url,detectSessionInUrl:false})
     client.onAuthStateChange((event,s)=>update(s))
     update((await client.getSession()).data.session)
     account.hidden=false
     setInterval(refresh,30000)
     window.addEventListener('online',refresh)
     document.addEventListener('visibilitychange',refresh)
     modal.addEventListener('close',refresh)
   }catch{
     account.hidden=false;account.textContent='Retry sign-in';account.onclick=()=>location.reload()
     homeNotice.textContent='Sign-in unavailable. Reload to retry.';homeNotice.hidden=false
   }
 })()
 return {ready,token,guard(){if(!configured||session)return true;if(client)login();return false},
   get uid(){return session?.user.id},get enabled(){return configured}}
})()
