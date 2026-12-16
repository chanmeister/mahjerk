const MJ=require('../src/engine.js'); global.MJ=MJ;
const B=require('../src/bots.js'), G=require('../src/game.js');
const sh=(s,N=4)=>B.stdShanten(B.counts34(s.split(' ')),N);
console.log('complete -1:',sh('1m 2m 3m 4p 5p 6p 7s 8s 9s E E E C C'));
console.log('tenpai 0:',sh('1m 2m 3m 4p 5p 6p 7s 8s 9s E E E C'));
console.log('1-shanten:',sh('1m 2m 3m 4p 5p 6p 7s 8s E E E C F'));
console.log('junk:',sh('1m 4m 7m 1p 4p 7p 1s 4s 7s E S W N'));
console.log('7p:',B.sevenShanten(B.counts34('1m 1m 2m 2m 3p 3p 4p 4p 5s 5s 6s 6s E'.split(' '))));
const seats=[0,1,2,3].map(i=>B.create({seed:i+1}));
const m=new G.Match({rules:MJ.Rules.defaults('cantonese'),seats,seed:42,opts:{length:'east'}});
let t=Date.now();
while(!m.over){const h=m.nextHand();h.run();m.finishHand();const r=h.result;console.log(r.handNo,r.type,r.winners.map(w=>`p${w.p} ${w.faan}f ${w.winType} ${w.hits.map(x=>x.id).join(',')}`).join('|'),r.deltas.join(' '),'wall',h.wallLeft,'events',h.events.length);}
console.log('scores',m.scores,'ms',Date.now()-t);
