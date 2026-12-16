const fs=require('fs');
const map=[['CSS','style.css'],['ENGINE','engine.js'],['TESTS','tests.js'],['TILEART','tileart.js'],['SFX','sfx.js'],['GAME','game.js'],['BOTS','bots.js'],['APP','app.js'],['PLAY','play.js'],['BACKUP','backup.js']];
let t=fs.readFileSync('src/index.template.html','utf8');
for(const [k,f] of map){const tag='/*'+k+'*/';if(t.includes(tag)){const c=fs.readFileSync('src/'+f,'utf8');t=t.split(tag).join(c.replace(/<\/script/gi,'<\\/script'));}}
fs.mkdirSync('dist',{recursive:true});fs.writeFileSync('dist/index.html',t);fs.writeFileSync('index.html',t);console.log('built',t.length);
