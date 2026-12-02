/* Dot and bamboo artwork for the optional blue-backed set, in atlas order. */
const fs=require('node:fs');
const sheet={name:'svg',attrs:{xmlns:'http://www.w3.org/2000/svg',width:1728,height:1320},children:[]};
const ink = {black:'#222c2c', green:'#214d3d', red:'#782e38', redFive:'#932f3c', cut:'#eee9d8'};

function draw(parent, name, attrs) {
  const child={name,attrs,children:[]};
  parent.children.push(child);
  return child;
}
function group(parent, attrs = {}) { return draw(parent, 'g', attrs); }
function rect(parent,x,y,width,height,rx,fill) {
  return draw(parent,'rect',{x,y,width,height,rx,fill});
}
function disk(parent,cx,cy,r,fill,extras={}) {
  return draw(parent,'circle',{cx,cy,r,fill,...extras});
}
function path(parent,d,fill,attrs={}) { return draw(parent,'path',{d,fill,...attrs}); }
function pip(g, x, y, r, ring, core=ring) {
  const p = group(g,{transform:'translate('+x+' '+y+') scale('+r+')'});
  disk(p,0,0,1,ring);
  disk(p,0,0,.86,'none',{stroke:ink.cut,'stroke-width':'.049',opacity:'.5'});
  if (ring !== core) disk(p,0,0,.59,core,{stroke:ink.cut,'stroke-width':'.074'});
  for (let a=0; a<8; a++) {
    const rotation = 'rotate('+(a*45)+')';
    path(p,'M 0 -.755 C .18 -.695 .155 -.442 0 -.279 C -.147 -.449 -.18 -.69 0 -.755 Z',ink.cut,
      {transform:rotation,opacity:ring === core ? '.85' : '.58'});
  }
  if (ring !== core) {
    disk(p,0,0,.49,core,{stroke:ink.cut,'stroke-width':'.050'});
    for (let a=0; a<8; a++) {
      path(p,'M 0 -.414 Q .134 -.33 0 -.15 Q -.134 -.33 0 -.414 Z',ink.cut,
        {transform:'rotate('+(a*45)+')',opacity:'.88'});
    }
  }
  disk(p,0,0,ring === core ? .115 : .104,ink.cut);
}
function pinLayout(n, red) {
  const {black, red: wine, redFive} = ink;
  const pair = (x, y, r, color) => [[59-x,y,r,color],[59+x,y,r,color]];
  const run = (y, r, color) => [26,59,92].map(x => [x,y,r,color]);
  const outer = red ? redFive : black;
  const dot = red ? redFive : wine;
  switch(n) {
    case 1: return [[59,82,43,black,wine]];
    case 2: return [[59,49,25,black],[59,115,25,black]];
    case 3: return [[29,34,19,black],[59,81,19,wine],[89,128,19,black]];
    case 4: return [...pair(27,41,22,black),...pair(27,123,22,black)];
    case 5: return [...pair(27,36,21,outer),[59,82,21,dot],...pair(27,128,21,outer)];
    case 6: return [...pair(25,32,20.5,black),...pair(25,82,20.5,wine),...pair(25,132,20.5,wine)];
    case 7: return [[25,27,15.5,black],[59,45,15.5,black],[93,63,15.5,black],
      ...pair(21,103,17,wine),...pair(21,140,17,wine)];
    case 8: return [25,63,101,139].flatMap(y => pair(22,y,17.4,black));
    case 9: return [...run(38,15,black),...run(82,15,wine),...run(126,15,black)];
  }
}
function drawPin(g, n, red) {
  const layout = pinLayout(n,red);
  if (layout.length !== n) throw Error('Incorrect pip count: '+n);
  for(let i=0;i<layout.length;i++) {
    const [x,y,r,c,core] = layout[i];
    if (x-r < 4 || x+r > 114 || y-r < 4 || y+r > 160) throw Error('Pip past usable face: '+n);
    for(let j=0;j<i;j++) {
      const [xx,yy,rr] = layout[j];
      if(Math.hypot(x-xx,y-yy) <= r+rr) throw Error('Pips overlap: '+n);
    }
    pip(g,x,y,r,c,core);
  }
}
function bamboo(g,x,y,length,width,color,angle=0) {
  width *= 1.28;
  const b = group(g,{transform:'translate('+x+' '+y+') rotate('+angle+') scale('+width+' '+length+')'});
  const outline = 'M0 -.5 C.3 -.5 .5 -.449 .5 -.398 Q.5 -.348 .308 -.326 L.275 -.074 Q.451 -.062 .451 0 Q.451 .062 .275 .074 L.308 .326 Q.5 .348 .5 .398 C.5 .449 .3 .5 0 .5 C-.3 .5 -.5 .449 -.5 .398 Q-.5 .348 -.308 .326 L-.275 .074 Q-.451 .062 -.451 0 Q-.451 -.062 -.275 -.074 L-.308 -.326 Q-.5 -.348 -.5 -.398 C-.5 -.449 -.3 -.5 0 -.5 Z';
  path(b,outline,color);
  path(b,'M-.11 -.31 L-.14 -.077 M-.14 .091 L-.10 .309 M-.27 -.402 Q0 -.438 .24 -.404 M-.25 .002 Q-.06 -.013 .15 -.001 M-.27 .398 Q0 .377 .25 .398',
    'none',{stroke:'#e4e9cd','stroke-width':'1.15','stroke-linecap':'round','vector-effect':'non-scaling-stroke',opacity:'.55'});
}
function bridge(g, center, reverse) {
  const delta = reverse ? -1 : 1;
  const shoulder = center + 15 * delta;
  const peak = center - 13 * delta;
  const connector = 'M31 '+shoulder+' L59 '+peak+' L87 '+shoulder;
  path(g,connector,'none',{stroke:ink.green,'stroke-width':'11','stroke-linejoin':'round','stroke-linecap':'round'});
  bamboo(g,45,(shoulder+peak)/2,30,12,ink.green,delta*45);
  bamboo(g,73,(shoulder+peak)/2,30,12,ink.green,-delta*45);
  disk(g,59,peak,4.7,ink.green);
  disk(g,59,peak,1.27,'#b0b99b');
  bamboo(g,31,center,55,16,ink.green);
  bamboo(g,87,center,55,16,ink.green);
}
function bird(g) {
  const h = group(g,{transform:'translate(1 2)'});
  const green = ink.green;
  const shades=['#633741','#774451','#84515a'];
  const fan = [[24,52,-55],[31,42,-43],[37,32,-29],[47,25,-16],[57,22,-1],[67,24,14],
    [77,32,30],[85,41,43],[91,52,57],[39,54,-40],[50,45,-19],[62,43,4],[75,49,28],
    [84,60,42],[52,61,-22],[65,58,12],[75,64,29]];
  path(h,'M14 66 Q18 46 33 30 Q46 10 62 11 Q82 16 97 48 Q109 65 91 78 Q68 88 41 85 Q22 82 14 66 Z','#353d38');
  for(let i=0;i<fan.length;i++){
    const [x,y,a]=fan[i];
    const feather = group(h,{transform:'translate('+x+' '+y+') rotate('+a+')'});
    path(feather,'M0 14 Q-7 3 -5 -6 Q-4 -11 0 -12 Q5 -10 5.8 -4 Q6 3 0 14 Z',shades[i%3],
      {stroke:'#282e2b','stroke-width':'1.6','stroke-linejoin':'round'});
    path(feather,'M0 -8 Q4 -5 0 0 Q-3 -3 0 -8 Z','#d5bb9a');
    disk(feather,0,-4,1.05,'#443638');
  }
  path(h,'M77 90 Q99 82 104 69 Q106 81 97 90 C105 86 110 85 112 85 Q105 101 91 107 Q106 102 106 102 Q101 116 84 125 Z',green);
  path(h,'M23 134 Q12 141 8 141 Q15 127 29 122 Q17 123 15 121 Q24 112 35 111 Z',green);
  path(h,'M39 83 Q42 76 50 77 Q60 78 58 88 Q53 94 55 101 Q70 87 85 91 Q98 96 93 113 Q88 125 77 131 Q65 141 48 135 Q33 132 31 122 Q29 107 43 97 Q48 92 46 88 Q42 87 39 91 Q35 92 32 90 Q34 86 39 83 Z',
    '#e7e9d4',{stroke:green,'stroke-width':'3.1','stroke-linejoin':'round'});
  path(h,'M39 81 Q36 74 35 76 Q41 74 45 82 Q48 73 52 74 L48 84 Z',green);
  path(h,'M35 87 L25 91 L35 94 L41 89 Z','#8d4049');
  disk(h,45,85,1.65,ink.black);
  path(h,'M49 108 Q63 92 83 93 Q92 95 87 105 Q77 123 56 125 Q50 122 49 108 Z',green);
  for (const [x,y,a] of [[56,106,-38],[64,103,-29],[72,99,-24],[61,113,-25],[69,110,-19],[77,106,-12],[68,118,-19],[77,113,-12]]) {
    path(h,'M-1 -3 Q4 -2 3 3 Q0 3 -1 -3Z','#c2cfab',{transform:'translate('+x+' '+y+') rotate('+a+')'});
  }
  path(h,'M53 135 L48 150 L40 152 M48 150 L48 154 M48 150 L54 153 M71 135 L70 150 L62 153 M70 150 L73 154 M70 150 L77 152',
    'none',{stroke:green,'stroke-width':2.3,'stroke-linecap':'round','stroke-linejoin':'round'});
  path(h,'M94 95 L101 89 M91 105 L102 98 M90 113 L99 108 M20 134 L28 130','none',
    {stroke:'#c0c9a3','stroke-width':'1.1','stroke-linecap':'round'});
}
function drawSou(g, n, red) {
  const {green, red: wine, redFive} = ink;
  if (n === 1) {bird(g);return;}
  if (n === 8) {bridge(g,48,false);bridge(g,116,true);return;}
  const pieces = [];
  const add = (x,y,length,width,color=green) => {pieces.push([x,y,length,width,color]);};
  const pair = (y,length,width,x,color=green) => {add(59-x,y,length,width,color);add(59+x,y,length,width,color);};
  function trio(y,length,width,accent=false) {for(const x of [28,59,90]) add(x,y,length,width,x===59 && accent ? wine : green);}
  switch(n) {
    case 2: add(59,48,59,20);add(59,116,59,20);break;
    case 3: add(59,48,58,19);pair(116,58,19,25);break;
    case 4: pair(48,57,19,25);pair(116,57,19,25);break;
    case 5:
      pair(47,60,19,25,red ? redFive : green);
      add(59,82,60,19,red ? redFive : wine);
      pair(117,60,19,25,red ? redFive : green);
      break;
    case 6: trio(48,57,17);trio(116,57,17);break;
    case 7: add(59,37,37,18,wine);trio(82,37,18);trio(127,37,18);break;
    case 9: trio(37,37,18,true);trio(82,37,18,true);trio(127,37,18,true);break;
  }
  if (pieces.length !== n) throw Error('Incorrect bamboo count: '+n);
  for(const piece of pieces) bamboo(g,...piece);
}


function emit(parent, drawFace, number, col, row, red=false) {
  const slot=group(parent,{transform:'translate('+col*192+' '+row*264+') scale('+192/118+' '+264/164+')'});
  drawFace(slot,number,red);
}
rect(sheet,0,0,1728,1320,0,'white');
for (const [row,drawFace] of [[1,drawPin],[2,drawSou]]) {
  for (let number=1; number<=9; number++) emit(sheet,drawFace,number,number-1,row);
  emit(sheet,drawFace,5,row,4,true);
}

function serialize(node) {
  const attributes=Object.entries(node.attrs).map(([key,value])=>' '+key+'="'+value+'"').join('');
  return '<'+node.name+attributes+'>'+node.children.map(serialize).join('')+'</'+node.name+'>';
}
fs.writeFileSync(process.argv[2],serialize(sheet),'utf8');
