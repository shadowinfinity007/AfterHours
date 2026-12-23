const {strict:assert}=require('node:assert')
const fs=require('node:fs'),vm=require('node:vm'),ctx={}
vm.runInNewContext(fs.readFileSync('public/metadata.js','utf8'),ctx)
const {movieQuery,exactFilm}=ctx
for(const [file,title,year] of [
 ['Interstellar.2014.1080p.BluRay.mkv','Interstellar',2014],
 ['Dune (2021) [2160p].mp4','Dune',2021],
 ['1917 (2019).mp4','1917',2019],
 ['2001 A Space Odyssey.mkv','2001 A Space Odyssey',null],
 ['മഞ്ഞുമ്മൽ ബോയ്സ് (2024).mp4','മഞ്ഞുമ്മൽ ബോയ്സ്',2024]
]){
 const q=movieQuery(file)
 assert.equal(q.title,title)
 assert.equal(q.year,year)
}
const hits=[{title:'Dune',year:1984},{title:'Dune',year:2021}]
assert.equal(exactFilm(movieQuery('Dune.mp4'),hits),null)
assert.equal(exactFilm(movieQuery('Dune (2021).mp4'),hits),hits[1])
assert.equal(exactFilm(movieQuery('Dune (2022).mp4'),hits),null)
console.log('Title, year and ambiguous matches passed')
