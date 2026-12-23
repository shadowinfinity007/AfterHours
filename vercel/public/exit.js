// Keep the player and its connections mounted until the user confirms.
function guardExit(owner,minimize,leave){
 const dialog=document.createElement('dialog')
 dialog.className='exitCheck'
 dialog.setAttribute('aria-labelledby','exitTitle')
 dialog.setAttribute('aria-describedby','exitText')
 dialog.innerHTML=`<h2 id="exitTitle">Are you sure?</h2>
 <p id="exitText">${owner?'Ending this room disconnects everyone. You’ll need a new invite to start again.':'Leaving disconnects you from the room. You’ll need the host to let you back in.'}</p>
 <button autofocus class="stay">Stay in room</button>
 <button class="park">Minimize room</button>
 <button class="depart">${owner?'End room for everyone':'Leave room'}</button>`
 document.body.append(dialog)
 const park=dialog.querySelector('.park')
 park.hidden=!minimize
 dialog.querySelector('.stay').onclick=()=>dialog.close()
 park.onclick=()=>{dialog.close();minimize()}
 dialog.querySelector('.depart').onclick=()=>{dialog.close();dispose();leave()}
 function warn(e){e.preventDefault();e.returnValue=true}
 window.addEventListener('beforeunload',warn)
 function dispose(){
   window.removeEventListener('beforeunload',warn)
   dialog.close();dialog.remove()
 }
 return {ask(){if(!dialog.open)dialog.showModal()},dispose}
}
