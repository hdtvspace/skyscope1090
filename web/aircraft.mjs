// SkyScope 1090 • original plan-view vectors, MIT.
// North is up. The nominal extent is 100 units around the reported position.
// Use a single closed contour so the border never cuts through a wing root.
// Each segment on the right half is a line, quadratic or cubic Bézier curve.
function outline(nose,...side){
  let x=0,y=nose, forward='M0 '+nose, backward='';
  for(const segment of side){
    const command=segment.length===2?'L':segment.length===4?'Q':'C';
    forward+=command+segment.join(' ');
    const reverse=[];
    for(let i=segment.length-4;i>=0;i-=2)reverse.push(-segment[i],segment[i+1]);
    reverse.push(-x,y);
    backward=command+reverse.join(' ')+backward;
    [x,y]=segment.slice(-2);
  }
  return forward+backward+'Z';
}

// Assemble a rotor once. All blades and bodies use the same winding so their
// overlapping areas form a continuous silhouette even on a busy map.
function rotor(y,r,count,start,width){
  let path='';
  for(let i=0;i<count;i++){
    const a=(start+i*360/count)*Math.PI/180, c=Math.cos(a),s=Math.sin(a);
    const point=(u,v)=>[u*c-v*s,y+u*s+v*c].map(v=>+v.toFixed(2)).join(' ');
    path+='M'+point(0,-width*.32)+'L'+point(r*.39,-width*.52)+'L'+point(r*.92,-width*.50)
      +'L'+point(r,0)+'L'+point(r-.5,width*.44)+'L'+point(r*.23,width*.36)+'L'+point(0,width*.32)+'Z';
  }
  return path;
}

const mediumCabin=outline(-38,[10,-38,13,-29,13,-14],
  [13,-2,10,6,5,9],[3,28],[15,31],[15,36],[3,35],[4,45],[0,50])
  +'M-6 39L4 39L4 45L-6 44Z';
const heavyCabin=outline(-40,[10,-40,13,-32,13,-20],
    [13,-5],[17,-2],[17,6],[11,6],[5,14],[3,31],[17,34],[17,39],
    [3,38],[4,47],[0,50]);

// Vary span relative to the fuselage for the stretched aircraft. Dash 8
// nacelles run well aft of the high wing. The 757 has a long, raked nose.
function dash8(span){
  return outline(-49,[6,-47,7,-39],[7,-14],[16,-13],[17,-26],[19,-29,22,-29,24,-26],
    [25,-12],[span,-9],[span,-2],[25,0],[24,12],[21,16],[18,12],[16,1],
    [7,2],[6,22],[3,33],[19,39],[19,45],[3,43],[0,50]);
}
function boeing757(span){
  return outline(-50,[3,-49,5,-42,5,-34],[5,-12],[14,-7],[14,-15],[15,-18,22,-18,23,-15],
    [23,-2],[span,10],[span,16],[23,9],[11,8],[5,6],[5,26],[3,33],
    [16,42],[16,47],[2,43],[0,50]);
}
const silhouettes=Object.freeze({
  // Straight wing, tapered aft fuselage and rounded stabilizer.
  prop:outline(-43,[6,-42,7,-39],[8,-18],[34,-18],[48,-17,50,-14],[50,-5],
    [46,-2,32,0],[8,1],[3,28],[18,33],[19,39],[3,38],[0,44]),
  ultralight:outline(-31,[8,-31,10,-23,10,-15],[46,-15],[50,-15,50,-10],
    [50,-3],[50,1,46,1],[9,1],[4,9],[3,26],[18,27],[20,35],[3,34],[0,38]),
  twinProp:outline(-45,[6,-44,7,-31],[7,-13],[15,-12],[16,-26],[17,-30,23,-30,24,-26],
    [25,-10],[47,-6],[50,-5,50,5],[25,7],[23,14],[17,14],[15,7],[7,7],
    [3.7,30],[20,36],[20,43],[3,42],[0,47]),
  commander:outline(-34,[5,-34,8,-27,8,-21],[8,-11],[13,-11],[14,-24],
    [17,-28,22,-28,23,-24],[24,-10],[49,-9],[50,-2],[24,1],[22,9],[16,9],
    [13,2],[7,2],[3,25],[20,30],[19,36],[3,34],[0,39]),
  dash8:dash8(50),dash8long:dash8(41),
  singleTurbine:outline(-50,[4,-48,5,-42],[8,-24],[8,-10],[47,-6],[50,-5,50,4],
    [8,9],[4,31],[20,39],[20,45],[3,44],[0,50]),
  glider:outline(-27,[3,-26,4,-18],[4,-8],[47,-5],[50,-9],[50,-1],[41,0],
    [3,1],[2,22],[13,25],[13,29],[2,28],[0,31]),
  turboprop:outline(-50,[6,-49,7,-38],[7,-13],[15,-12],[16,-23],[18,-27,23,-27,24,-23],
    [25,-11],[45,-8],[47,-7,47,0],[24,4],[22,13],[17,13],[15,5],[7,6],
    [3,32],[17,39],[17,45],[3,44],[0,50]),
  transport:outline(-48,[8,-47,10,-35],[10,-15],[14,-15],[15,-25],[17,-28,22,-28,23,-25],
    [24,-15],[30,-15],[31,-24],[33,-27,38,-27,39,-24],[40,-14],[50,-11],[50,0],
    [40,2],[37,8],[33,8],[30,3],[24,4],[21,11],[17,11],[14,5],[10,5],
    [9,20],[5,30],[23,38],[23,45],[4,43],[0,50]),

  // Military planforms. Wing sweep, canards and tails stay legible at map scale.
  fighter:outline(-50,[4,-46,6,-26],[11,-17],[13,-7],[36,10],[36,16],[13,13],
    [12,25],[24,35],[24,42],[8,37],[7,45],[2,45],[0,42]),
  canard:outline(-50,[5,-41,6,-26],[18,-17],[18,-12],[7,-15],[8,-9],[40,26],
    [40,32],[9,27],[7,42],[2,42],[0,39]),
  delta:outline(-50,[5,-41,7,-24],[10,-20],[41,27],[42,34],[8,30],[6,42],[0,42]),
  stealth:outline(-50,[5,-47,10,-29],[15,-24],[16,-16],[39,9],[39,17],
    [23,11],[15,20],[28,34],[27,44],[12,37],[8,42],[2,41],[0,37]),
  trainer:outline(-47,[5,-45,6,-32],[8,-10],[36,3],[38,12],[8,6],[5,26],
    [19,35],[19,41],[4,37],[0,46]),
  attack:outline(-46,[6,-45,8,-33],[9,-13],[45,-8],[47,0],[11,4],[12,17],
    [6,20],[5,29],[20,33],[20,39],[3,38],[0,48]),
  swingWing:outline(-50,[4,-46,6,-24],[11,-19],[12,-9],[39,19],[38,26],
    [10,10],[9,26],[22,36],[22,44],[8,40],[7,46],[0,46]),
  awacs:outline(-49,[5,-48,6,-39],[6,-13],[12,-10],[12,-16],[19,-16],[20,-6],
    [27,-2],[27,-8],[33,-8],[34,2],[46,12],[46,17],[16,8],
    [18,21,11,26,6,26],[4,32],[18,42],[18,47],[2,43],[0,50]),
  sixJet:outline(-44,[7,-43,10,-36,10,-26],[10,-15],[14,-14],[14,-22],[20,-22],
    [20,-12],[25,-10],[25,-18],[31,-18],[31,-8],[36,-6],[36,-14],[42,-14],
    [42,-4],[50,-1],[50,5],[10,1],[6,28],[20,31],[20,25],[24,25],[24,44],
    [20,44],[20,39],[4,40],[0,45]),
  // U-2 family: long tapered wings with underwing pods and a conventional tail.
  dragonLady:outline(-30,[3,-30,3.8,-24,3.8,-18],[5,-15],[5,-11],[20,-10],
    [20,-14],[20,-17,24,-17,24,-14],[24,-9.6],[49,-7],[50,-6,50,-3],
    [24,-2],[23.5,1.5],[21,1.5],[20,-2],[5,-1],[3,12],[2,21],
    [13,25],[13,28],[2,26],[0,30]),
  // High aspect ratio wing, rear engine / pusher and angled tail surfaces.
  globalHawk:outline(-25,[4,-25,6,-20,6,-11],[49,-6],[50,-2],[6,-4],[5,9],
    [16,19],[15,23],[3,17],[0,20]),
  reaper:outline(-34,[5,-33,5,-24],[5,-10],[50,-6],[50,-1],[5,1],
    [3,20],[17,28],[17,33],[3,28],[2,34],[0,35]),

  // Swept planforms. Engine pods are part of the outer contour so they
  // remain distinct down to the smallest symbol size.
  generic:outline(-50,[5,-48,6,-36],[6,-12],[43,10],[45,12,45,19],[6,9],
    [4,31],[18,40],[18,46],[2,43],[0,50]),
  // Business jets: short cabin and low sweep through to long-range twins.
  smallBusiness:outline(-46,[6,-44,7,-31],[7,-10],[47,0],[49,-3],[49,7],[7,4],
    [6,12],[10,12],[11,8,17,8,17,12],[16,23],[11,23],[9,19],[5,19],
    [3,31],[19,37],[19,43],[3,40],[0,46]),
  business:outline(-50,[4,-48,6,-33],[6,-12],[44,12],[44,19],[6,6],[6,16],
    [10,16],[11,12,16,12,16,16],[15,27],[11,27],[9,23],[5,23],
    [3,32],[16,41],[16,46],[2,43],[0,50]),
  largeBusiness:outline(-50,[5,-48,5.5,-35],[5.5,-13],[40,10],[46,8],[45,17],
    [18,9],[6,7],[6,16],[9,16],[10,12,17,12,17,16],[16,29],[10,29],
    [9,24],[4,24],[3,33],[20,44],[20,49],[2,44],[0,50]),
  // The Falcon's centre engine sits between the two rear nacelles.
  // Unlike the airliner trijet there are no underwing pods.
  falconTrijet:outline(-50,[5,-48,6,-35],[6,-15],[46,7],[49,5],[49,14],[6,3],
    [6,13],[10,13],[10,8,18,8,18,13],[17,25],[11,25],[10,21],[6,21],
    [5,31],[21,41],[21,46],[4,42],[4,49],[0,49]),
  // Overwing nacelles, then a short V-tail jet and a conventional single.
  hondaJet:outline(-44,[6,-44,8,-30],[8,-6],[17,-4],[17,-10],[18,-14,25,-14,26,-10],
    [26,-3],[47,1],[50,-2],[50,8],[25,7],[24,14],[19,14],[18,7],[7,6],
    [3,30],[18,37],[18,43],[3,40],[0,46]),
  visionJet:outline(-33,[7,-33,10,-22,10,-9],[47,-4],[50,-6],[50,2],[9,4],
    [6,15],[19,28],[19,35],[3,24],[0,25]),
  singleJet:outline(-41,[6,-40,8,-27],[8,-6],[49,0],[50,7],[8,6],
    [6,19],[3,27],[18,33],[18,39],[3,36],[0,43]),
  // JetStar: paired rear nacelles and long external wing tanks.
  jetStar:outline(-50,[6,-47,7,-33],[7,-15],[23,-7],[24,-15,27,-15,28,-5],
    [46,5],[46,12],[28,8],[26,18,24,17,23,7],[7,4],[6,14],[10,14],[10,10],
    [21,10],[20,25],[11,25],[9,21],[5,21],[3,32],[19,42],[19,47],[2,43],[0,50]),
  rearJet:outline(-50,[4,-49,5,-39],[5,-6],[37,10],[38,9],[38,16],[5,9],
    [5,17],[9,17],[10,14,15,14,15,17],[14,28],[10,28],[8,24],[4,24],
    [3,34],[15,42],[15,47],[2,44],[0,50]),
  regional:outline(-50,[5,-49,5.5,-38],[5.5,-10],[13,-7],[13,-13],[14,-15,21,-15,21,-13],
    [21,-3],[38,5],[41,2],[41,11],[19,8],[6,8],[5,25],[3,32],[16,41],[16,46],[2,43],[0,50]),
  a220:outline(-50,[6,-47,6,-36],[6,-12],[15,-8],[15,-15],[17,-19,25,-19,26,-15],
    [26,-3],[42,5],[47,2],[46,12],[25,7],[6,6],[5,26],[3,33],
    [17,40],[17,46],[2,43],[0,50]),
  b757:boeing757(43),b757long:boeing757(37),
  // Four pods and a narrow, stowed refuelling boom.
  kc135:outline(-49,[6,-46,6,-37],[6,-15],[13,-11],[13,-19],[21,-19],[21,-6],
    [28,-2],[28,-10],[35,-10],[35,2],[47,10],[47,16],[18,6],[6,4],[5,18],
    [3,25],[18,34],[18,39],[2,34],[2,43],[7,46],[7,49],[2,47],[1,50],[0,50]),
  jet:outline(-50,[4,-49,6,-43,6,-36],[6,-12],[14,-8],[14,-15],[14,-18,23,-18,23,-15],
    [23,-3],[45,9],[47,7],[47,15],[23,9],[16,9],[6,7],[5.5,26],[3,34],
    [18,42],[18,47],[2,44],[0,50]),
  winglet:outline(-50,[2,-49,5.3,-43,5.3,-36],[5.3,-11],[13,-7],[13,-14],
    [14,-17,21,-17,22,-14],[22,-2],[42,10],[46,5],[46,17],[20,10],[6,8],
    [5,24],[3,32],[17,41],[17,47],[2,43],[0,50]),
  stretch:outline(-50,[4,-49,5,-44,5,-39],[5,-10],[12,-6],[12,-13],
    [12,-16,20,-16,20,-13],[20,-2],[37,8],[40,5],[40,14],[19,9],[5,7],
    [5,26],[2.5,35],[15,42],[15,47],[2,44],[0,50]),
  widebody:outline(-50,[4,-50,6,-44,6,-37],[6,-15],[14,-10],[14,-18],
    [15,-21,23,-21,24,-18],[24,-3],[46,12],[48,11],[48,18],[20,9],
    [6,8],[6,25],[3,33],[18,42],[18,47],[2,44],[0,50]),
  raked:outline(-50,[4,-49,5.6,-44,5.6,-38],[5.6,-15],[14,-10],[14,-18],
    [14,-21,24,-21,24,-18],[24,-3],[40,8],[46,12,49,13,50,16],
    [48,17,42,16,36,14],[19,9],[6,8],[5.5,24],[3,33],[17,42],[17,47],[2,44],[0,50]),
  quad:outline(-50,[4,-49,5,-44,5,-38],[5,-14],[12,-10],[12,-16],
    [13,-18,19,-18,19,-16],[19,-5],[27,0],[27,-7],[28,-9,34,-9,34,-7],
    [34,4],[45,11],[46,16],[16,9],[5,7],[5,25],[2.5,34],[16,42],[16,46],[2,43],[0,50]),
  trijet:outline(-50,[5,-49,6,-42,6,-36],[6,-14],[15,-9],[15,-17],
    [16,-19,23,-19,24,-17],[24,-3],[42,9],[44,6],[44,16],[17,8],[6,7],
    [6,23],[4,28],[4,32],[18,41],[18,46],[4,42],[3.5,49],[0,49]),
  jumbo:outline(-50,[4,-50,6,-45,6,-38],[6,-16],[13,-11],[13,-19],
    [14,-21,20,-21,21,-19],[21,-5],[28,0],[28,-8],[29,-10,35,-10,36,-8],
    [36,5],[45,12],[47,10],[47,18],[19,10],[6,9],[6,23],[3,32],
    [20,43],[20,48],[3,44],[0,50]),
  super:outline(-47,[5,-47,7,-41,7,-35],[7,-17],[14,-13],[14,-22],
    [15,-25,23,-25,23,-22],[23,-7],[31,-2],[31,-10],[32,-13,40,-13,40,-10],
    [40,4],[49,10],[50,16],[24,10],[7,9],[7,22],[4,30],[22,41],
    [22,46],[3,43],[0,48]),

  // Pilot's view is along the long axis. Stagger the blades so the tail
  // boom remains recognizable at oblique headings and on small displays.
  lightRotor:rotor(-9,47,2,-25,7)+outline(-36,[10,-36,12,-28,12,-16],
    [12,-4,9,1,4,5],[2.6,30],[13,34],[13,39],[2.6,37],[3,46],[0,50])
    +'M-8 43L3 41L3 46L-8 47Z',
  helicopter:rotor(-9,47,4,-41,6.6)+mediumCabin,
  rescueFive:rotor(-9,45,5,-36,6.4)+mediumCabin,
  heavyRotor:rotor(-8,47,4,-37,6.6)+heavyCabin,
  fiveRotor:rotor(-7,44,5,-29,6.1)+heavyCabin,
  tandem:rotor(-19,32,3,-101,6.2)+rotor(19,32,3,79,6.2)+outline(-34,
    [8,-34,10,-29,10,-17],[10,9],[15,12],[15,23],[10,24],[9,34,0,34]),
  // A non-directional cue for a rotorcraft reporting no track or heading.
  rotor:'M-40 0A40 40 0 1 1 40 0A40 40 0 1 1 -40 0Z M-35 0A35 35 0 1 0 35 0A35 35 0 1 0 -35 0Z'+rotor(0,38,4,28,8)+'M-12 0A12 12 0 1 1 12 0A12 12 0 1 1 -12 0Z',
  // Four high-mounted engines, swept wings and a broad T-tail.
  airlift:outline(-49,[6,-49,8,-39,8,-33],[8,-13],[13,-11],[13,-18],[20,-18],[20,-8],
    [28,-4],[28,-11],[34,-11],[34,-1],[49,8],[50,3],[50,14],[9,4],[8,19],
    [4,34],[20,42],[20,47],[3,44],[0,50]),
  flyingWing:outline(-23,[50,16],[31,8],[24,14],[14,9],[7,15],[0,10]),
  stratofortress:outline(-45,[4,-44,4,-35],[4,-17],[13,-13],[13,-20],[21,-20],[21,-9],
    [29,-5],[29,-12],[37,-12],[37,0],[50,8],[50,13],[4,-5],[3,31],
    [16,39],[16,44],[3,40],[0,46]),
  stingray:outline(-33,[5,-31,7,-18],[8,-7],[50,7],[49,12],[7,6],[5,18],[16,28],
    [16,32],[3,26],[0,29]),
  // Upright envelope, neck and basket. A balloon's drift is not its heading.
  balloon:outline(-49,[21,-49,35,-34,35,-15],[35,4,19,14,12,26],[10,30],[0,30])
    +'M-10 34H10L8 49H-8Z',
  // Fixed transmitter with a braced tower and two pairs of radio waves.
  mast:'M-24 47L-5 -9H5L24 47H13L10 36H-10L-13 47Z M-7 27H7L0 5Z'
    +'M-10 -15A10 10 0 1 1 10 -15A10 10 0 1 1 -10 -15Z'
    +'M-21 -35Q-38 -15 -21 5L-15 -1Q-27 -15 -15 -29Z M21 -35Q38 -15 21 5L15 -1Q27 -15 15 -29Z'
    +'M-34 -46Q-60 -15 -34 16L-28 10Q-49 -15 -28 -40Z M34 -46Q60 -15 34 16L28 10Q49 -15 28 -40Z',
  vehicle:outline(-39,[22,-39],[26,-34],[26,33],[21,39],[0,39]),
  service:outline(-40,[20,-40],[25,-34],[25,-24],[31,-24],[31,-16],[25,-16],
    [25,-5],[19,-5],[19,1],[28,1],[28,39],[0,39]),
  emergency:outline(-48,[6,-48],[6,-39],[25,-39],[30,-33],[30,35],[25,41],[0,41]),
});

// Tiny cockpit windows, intakes and rotor hubs. Keep details off the
// smallest markers and give the full silhouette priority over the keyline.
const cockpit='M-4 -38L-2 -40H2L4 -38V-35L1 -37H-1L-4 -35Z';
const intakes=(x,y)=>'M'+(x-3)+' '+y+'h6v2h-6Z M'+(-x-3)+' '+y+'h6v2h-6Z';
const cabin='M-9 -22Q-6 -30 0 -30T9 -22L8 -19L0 -22L-8 -19Z';
const dash8Details=cockpit+'M-31 -26H-10V-22H-31Z M10 -26H31V-22H10Z';
const hub=y=>'M-5 '+y+'a5 5 0 1 0 10 0a5 5 0 1 0 -10 0Z';
const details={
  balloon:'M-5 -43Q-28 -18 -6 22L-11 20Q-37 -16 -12 -42Z M5 -43Q28 -18 6 22L11 20Q37 -16 12 -42Z',
  dragonLady:'M-2 -23Q0 -27 2 -23L2 -18L-2 -18Z',
  awacs:cockpit+'M-14 14A14 14 0 1 1 14 14A14 14 0 1 1 -14 14Z',
  sixJet:cockpit+intakes(17,-22)+intakes(28,-18)+intakes(39,-14),
  prop:'M-5 -26H5V-21H-5Z',twinProp:'M-5 -22L0 -25L5 -22V-18H-5Z',
  commander:'M-6 -22Q0 -27 6 -22V-19H-6Z',dash8:dash8Details,dash8long:dash8Details,
  a220:cockpit+intakes(20.5,-15),b757:cockpit+intakes(18.5,-15),b757long:cockpit+intakes(18.5,-15),
  kc135:cockpit+intakes(17,-19)+intakes(31.5,-10),
  singleTurbine:'M-5 -20L0 -23L5 -20V-16H-5Z',turboprop:cockpit,transport:cockpit,
  jet:cockpit+intakes(18.5,-15),winglet:cockpit+intakes(17.5,-14),stretch:cockpit,regional:cockpit,
  smallBusiness:cockpit, business:cockpit, largeBusiness:cockpit+intakes(13,15),
  falconTrijet:cockpit+intakes(14,12)+'M-4 18Q0 14 4 18L3 23H-3Z',
  hondaJet:cockpit+intakes(21.5,-10),jetStar:cockpit+intakes(13,11)+intakes(19,11),
  visionJet:'M-6 -22Q0 -28 6 -22V-19Q0 -23 -6 -19Z M-4 1H4V6H-4Z',
  singleJet:'M-5 -29Q0 -34 5 -29V-26H-5Z',
  rearJet:cockpit,widebody:cockpit+intakes(19,-18),
  raked:cockpit+intakes(19,-18),quad:cockpit+intakes(15.5,-15)+intakes(30.5,-6),
  trijet:cockpit+'M-3 27H3V31H-3Z',jumbo:cockpit+intakes(17,-18)+intakes(32,-7),
  super:cockpit+intakes(18.5,-21)+intakes(35.5,-9),
  lightRotor:cabin+hub(-9),helicopter:cabin+hub(-9),rescueFive:cabin+hub(-9),heavyRotor:cabin+hub(-8),fiveRotor:cabin+hub(-7),
  tandem:hub(-19)+hub(19),rotor:hub(0),vehicle:'M-19 -22H19L16 -9H-16Z',
  service:'M-20 -30H20L16 -16H-16Z M-18 9H18V29H-18Z',
  emergency:'M-23 -29H23V-17H-23Z M-7 -10H7V2H20V16H7V29H-7V16H-20V2H-7Z',
};
const pathCache=new Map();
function pathsFor(shape){
  if(!pathCache.has(shape)){
    pathCache.set(shape,{
      body:new Path2D(silhouettes[shape]),
      detail:details[shape]?new Path2D(details[shape]):null,
    });
  }
  return pathCache.get(shape);
}

// Choose the keyline against the marker itself. A bright custom color on a
// light or satellite basemap still needs a dark border, and vice versa.
export function symbolOutline(fill){
  const rgb=Number.parseInt(fill.slice(1),16);
  const brightness=299*(rgb>>16)+587*((rgb>>8)&255)+114*(rgb&255);
  return brightness>=135000?'#081522':'#ffffff';
}

// The detail badge reuses the map's vector paths. When heading is absent,
// show a static plan view here while the map keeps its neutral marker.
export function updateSymbolBadge(svg,profile,fill,heading){
  const shape=profile.shape;
  const [body,detail]=svg.children;
  if(svg.dataset.shape!==shape){
    svg.dataset.shape=shape;
    body.setAttribute('d',shape==='dot'?'M-22 0a22 22 0 1 1 44 0a22 22 0 1 1 -44 0Z':silhouettes[shape]);
    detail.setAttribute('d',details[shape]||'');
  }
  const angle=Number.isFinite(heading)&&!['mast','balloon','dot'].includes(shape)?heading:0;
  svg.style.transform='rotate('+angle+'deg)';
  body.setAttribute('fill',fill);
  body.setAttribute('stroke',symbolOutline(fill));
  detail.setAttribute('fill',symbolOutline(fill));
}

// Input is a trusted profile from markerProfile. The caller manages the
// surrounding canvas state (position, selection, stale opacity, restore).
export function drawSymbol(ctx,profile,size,fill,heading){
  const direction=Number.isFinite(heading);
  const upright=profile.shape==='mast'||profile.shape==='balloon';
  const shape=direction||profile.kind==='vehicle'||upright?profile.shape:
    profile.kind==='rotorcraft'?'rotor':'dot';
  const ink=symbolOutline(fill);
  ctx.strokeStyle=ink;
  ctx.fillStyle=fill;
  ctx.lineJoin='round';
  if(shape==='dot'){
    ctx.beginPath();
    ctx.arc(0,0,Math.max(4,size*.22),0,Math.PI*2);
    ctx.lineWidth=2;
    ctx.stroke();
    ctx.fill();
    return;
  }
  const {body,detail}=pathsFor(shape);
  if(direction&&!upright)ctx.rotate(heading*Math.PI/180);
  const scale=size/100;
  ctx.scale(scale,scale);
  // Stroke behind the body: the border has a fixed CSS width at every zoom.
  ctx.lineWidth=(size>=26?2.4:2)/scale;
  ctx.stroke(body);
  ctx.fill(body);
  if(detail&&(size>=29||(shape==='falconTrijet'&&size>=22)||shape==='balloon'||profile.kind==='rotorcraft'||profile.kind==='vehicle')){
    ctx.fillStyle=ink;
    ctx.fill(detail);
  }
}
