;(()=>{
 const films=[
   ['Interstellar',2014,'/6.jpg','/hero.jpg'],
   ['Dune: Part Two',2024,'/0.jpg'],
   ['The Dark Knight',2008,'/1.jpg'],
   ['Fight Club',1999,'/2.jpg'],
   ['The Godfather',1972,'/3.jpg'],
   ['Oppenheimer',2023,'/4.jpg'],
   ['The Fellowship of the Ring',2001,'/5.jpg'],
   ['Inception',2010,'/8.svg']
 ]
 const layers=document.querySelectorAll('.cinema-backdrop img')
 const grid=document.querySelector('.film-grid'),toggle=document.querySelector('#backgroundToggle')
 const reduced=matchMedia('(prefers-reduced-motion: reduce)')
 let index=0,active=0,paused=reduced.matches,sequence=0
 const cards=films.map(([title,year,poster],i)=>{
   const card=document.createElement('button'),picture=new Image(),caption=document.createElement('span')
   card.type='button'
   card.className='film-card'
   card.setAttribute('aria-label','Use '+title+' as backdrop')
   card.setAttribute('aria-pressed',String(i===index))
   picture.alt=''
   picture.loading='lazy'
   picture.src=poster
   caption.textContent=title
   card.title=title+' · '+year
   card.append(picture,caption)
   card.onclick=()=>choose(i)
   return card
 })
 grid.append(...cards)
 function pause(value){
   paused=value
   toggle.title=paused?'Resume backgrounds':'Pause backgrounds'
   toggle.setAttribute('aria-label',toggle.title)
   toggle.innerHTML=paused?'<i data-lucide="play"></i>':'<i data-lucide="pause"></i>'
   lucide.createIcons()
 }
 async function choose(next,manual=true){
   const ticket=++sequence
   if(manual)pause(true)
   const [title,,poster,hero]=films[next],layer=layers[1-active]
   layer.src=hero||poster
   layer.classList.toggle('poster',!hero)
   try{await layer.decode()}catch{return}
   if(ticket!==sequence||(!manual&&paused))return
   layers[active].classList.remove('active')
   layer.classList.add('active')
   active=1-active
   cards[index].setAttribute('aria-pressed','false')
   index=next
   cards[index].setAttribute('aria-pressed','true')
   document.querySelector('#pickTitle').textContent=title
   if(manual){
     const center=cards[index].offsetLeft+(cards[index].offsetWidth-grid.clientWidth)/2
     grid.scrollTo({left:center,behavior:reduced.matches?'instant':'smooth'})
   }
 }
 pause(paused)
 toggle.onclick=()=>pause(!paused)
 document.querySelector('#previous').onclick=()=>choose((index+films.length-1)%films.length)
 document.querySelector('#next').onclick=()=>choose((index+1)%films.length)
 setInterval(()=>{
   if(!paused&&!document.hidden&&!document.querySelector('dialog[open]'))choose((index+1)%films.length,false)
 },10000)
})()
