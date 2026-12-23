// A fixed upstream, bounded results and no media uploads.
const origin='https://v3-cinemeta.strem.io'
const short=(s,n=120)=>typeof s==='string'?s.trim().slice(0,n):''
const names=v=>(Array.isArray(v)?v:[]).map(x=>short(x,65)).filter(Boolean).slice(0,7)
function clean(m){
 const id=m?.imdb_id||m?.id
 if(!/^tt[0-9]{5,12}$/.test(id)||!short(m?.name))return null
 const year=parseInt(m.year||m.releaseInfo||m.released,10)
 const score=parseFloat(m.imdbRating)
 return {id,title:short(m.name,200),year:year>=1880&&year<=2100?year:null,
   score:score>0&&score<=10?score:null,minutes:parseInt(m.runtime,10)||null,
   genres:names(m.genre||m.genres),cast:names(m.cast),directors:names(m.director),
   overview:short(m.description,1400),poster:short(m.poster,600),backdrop:short(m.background,600)}
}
module.exports=async function movies(req,res){
 if(req.method!=='GET')return res.status(405).end()
 const q=short(req.query.q,101),id=short(req.query.id)
 if(id?!/^tt[0-9]{5,12}$/.test(id):!q||q.length>100||/[\x00-\x1f]/.test(q))return res.status(400).json({error:'Invalid search'})
 const path=id?'/meta/movie/'+id:('/catalog/movie/top/search='+encodeURIComponent(q))
 try{
   const response=await fetch(origin+path+'.json',{signal:AbortSignal.timeout(6500)})
   if(!response.ok)throw Error()
   const body=await response.json()
   const items=(id?[body.meta]:body.metas).slice(0,20).map(clean).filter(Boolean)
   res.setHeader('Cache-Control','public, max-age=900, s-maxage=43200, stale-while-revalidate=86400')
   res.status(200).json({items})
 }catch{res.status(502).json({error:'Movie lookup unavailable'})}
}
