const MJ=require('../src/engine.js'); global.MJ=MJ;
const B=require('../src/bots.js'), G=require('../src/game.js');
const kinds=[['balanced','normal'],['speed','normal'],['bigHands','normal'],['balanced','conservative'],['balanced','aggressive']];
const tot={},wins={},big={},hands={},dealIn={};
for(let g=0;g<40;g++){
  const pick=[0,1,2,3].map(i=>kinds[(g+i*(1+g%2))%kinds.length]);
  const seats=pick.map((k,i)=>B.create({style:k[0],temperament:k[1],seed:g*7+i}));
  const m=new G.Match({rules:MJ.Rules.defaults('cantonese'),seats,seed:1000+g,opts:{length:'east'}});
  while(!m.over){const h=m.nextHand();h.run();m.finishHand();
    pick.forEach((k,i)=>{const id=k.join('/');hands[id]=(hands[id]||0)+1;tot[id]=(tot[id]||0)+h.result.deltas[i];});
    for(const w of h.result.winners){const id=pick[w.p].join('/');wins[id]=(wins[id]||0)+1;if(w.faan>=6)big[id]=(big[id]||0)+1;
      if(w.from!=null){const d=pick[w.from].join('/');dealIn[d]=(dealIn[d]||0)+1;}}}
}
for(const id in hands) console.log(id.padEnd(22),'per hand',(tot[id]/hands[id]).toFixed(2).padStart(7),' win%',(100*(wins[id]||0)/hands[id]).toFixed(1),' big wins',big[id]||0,' deal-in%',(100*(dealIn[id]||0)/hands[id]).toFixed(1));
