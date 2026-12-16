// Headless checks: node test/sim.js [hands]
const MJ=require('../src/engine.js'); global.MJ=MJ;
const B=require('../src/bots.js'), G=require('../src/game.js');
const HANDS=+process.argv[2]||300;
const fail=(m)=>{console.error('FAIL',m);process.exitCode=1;};
const stats={hands:0,draws:0,wins:0,self:0,forms:{},hits:{},faan:{},claims:{chow:0,pung:0,kong:0},kongs:0,robs:0,steps:0,ms:0,maxStep:0,bySeat:[0,0,0,0]};
function conserve(h){
  let n=h.wall.remaining;
  for(const p of h.players){n+=p.hand.length+p.flowers.length+p.melds.reduce((s,m)=>s+m.tiles.length,0)+p.discards.filter(d=>!d.claimed).length;}
  // a robbed tile lives in the winner's hand already
  return n;
}
function play(cfg){
  const m=new G.Match(cfg);
  while(!m.over && stats.hands<HANDS){
    const h=m.nextHand();
    for(let i=0;i<5000;i++){
      const t=Date.now(); const r=h.step(); const dt=Date.now()-t; stats.maxStep=Math.max(stats.maxStep,dt); stats.ms+=dt; stats.steps++;
      if(r.waiting){ // human seat: follow the hint of a bot brain, sometimes pass/discard randomly
        const o=r.waiting, v=h.view(o.seat); const brain=cfg.human;
        let a=brain.hint(v,o); if(Math.random()<0.2) a=o.kind==='turn'?{type:'discard',tile:o.discard[0]}:{type:'pass'};
        h.act(o.seat,a); continue;}
      if(r.ended) break;
    }
    if(!h.result) {fail('hand stuck '+h.handNo);break;}
    const extra=h.result.winners.filter(w=>w.winType==='discard').length; const total=conserve(h)-Math.max(0,extra-1); if(total!==h.wall.total) fail(`tiles ${total} != ${h.wall.total} hand ${h.handNo}`);
    for(const p of h.players) if(p.hand.some(MJ.Tiles.isBonus)) fail('flower left in hand');
    const r=h.result; stats.hands++;
    if(Math.abs(r.deltas.reduce((a,b)=>a+b,0))>1e-6) fail('not zero-sum');
    for(const e of h.events){ if(e.t==='claim') stats.claims[e.type]++; if(e.t==='kong') stats.kongs++; }
    if(r.type==='draw'){stats.draws++;}
    for(const w of r.winners){
      stats.wins++; if(w.winType==='self') stats.self++; if(w.robbing) stats.robs++; stats.bySeat[w.p]++;
      stats.forms[w.result.best.form]=(stats.forms[w.result.best.form]||0)+1;
      stats.faan[w.faan]=(stats.faan[w.faan]||0)+1;
      for(const x of w.hits) stats.hits[x.id]=(stats.hits[x.id]||0)+1;
      if(!w.result.meetsMin) fail('win below minimum');
      const pl=h.players[w.p]; if(pl.hand.length+pl.melds.length*3!==14) fail('winner tile count '+(pl.hand.length+pl.melds.length*3));
    }
    m.finishHand();
  }
  const s=m.scores.reduce((a,b)=>a+b,0); if(Math.abs(s)>1e-6) fail('match not zero-sum');
  return m;
}
const styles=['balanced','speed','bigHands'], temps=['aggressive','normal','conservative'];
let seed=1;
const house=Object.assign(MJ.Rules.defaults('cantonese'),{limitFaan:9,patterns:{thirteenOrphans:{enabled:true,special:true}}});
while(stats.hands<HANDS){
  const seats=[0,1,2,3].map(i=>B.create({seed:seed*10+i,style:styles[(seed+i)%3],temperament:temps[(seed+2*i)%3]}));
  const human=seed%3===0; const cfg={rules:seed%2?house:MJ.Rules.defaults('cantonese'),seats:human?[null,...seats.slice(1)]:seats,human:seats[0],seed:seed,
    opts:{length:'east',multipleWin:seed%4===0?'all':'headBump'}};
  play(cfg); seed++;
}
const pct=(n)=>(100*n/stats.hands).toFixed(1)+'%';
console.log(`hands ${stats.hands}  draws ${pct(stats.draws)}  wins ${stats.wins} (self-drawn ${(100*stats.self/stats.wins).toFixed(0)}%)  robbed kongs ${stats.robs}`);
console.log('wins by seat',stats.bySeat.join(' '),' claims',JSON.stringify(stats.claims),'kongs',stats.kongs);
console.log('forms',JSON.stringify(stats.forms));
console.log('faan',JSON.stringify(stats.faan));
console.log('hits',Object.entries(stats.hits).sort((a,b)=>b[1]-a[1]).map(([k,v])=>k+':'+v).join(' '));
console.log(`avg step ${(stats.ms/stats.steps).toFixed(2)}ms  max step ${stats.maxStep}ms`);
console.log(process.exitCode?'SOME CHECKS FAILED':'ALL CHECKS PASSED');
