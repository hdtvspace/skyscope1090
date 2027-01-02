import {test} from 'node:test';
import assert from 'node:assert/strict';
import {aircraftFamily,markerProfile,iconScale,isAircraft,groundVehicle,matchesTargetFilter} from '../web/core.mjs';
import {drawSymbol,symbolOutline,updateSymbolBadge} from '../web/aircraft.mjs';
import {demo} from '../web/demo.mjs';

// Canvas calls are recorded in Node. Browser smoke tests also check pixels.
function record(profile,heading,percent=100,fill='#49e0c1'){
  const paths=[], rotations=[], layers=[], arcs=[];
  let scale=1;
  const old=globalThis.Path2D;
  globalThis.Path2D=class {
    constructor(d){
      assert.match(d,/^M.+Z$/);
      assert.doesNotMatch(d,/NaN|undefined|Infinity/);
      this.d=d;
    }
  };
  const ctx={
    rotate(angle){rotations.push(angle)},
    scale(x,y){assert.equal(x,y);scale=x},
    beginPath(){},arc(...args){arcs.push(args)},
    stroke(path){layers.push({stroke:this.strokeStyle,width:this.lineWidth*scale,path})},
    fill(path){paths.push(path);layers.push({fill:this.fillStyle,path})},
  };
  try{drawSymbol(ctx,profile,profile.size*iconScale(percent),fill,heading)}
  finally{if(old===undefined)delete globalThis.Path2D;else globalThis.Path2D=old}
  return {paths,rotations,layers,arcs,scale};
}

test('aircraft profiles use distinct, cached vector paths at all symbol sizes',()=>{
  const types=['C172','DA42','PC12','GLID','AT76','A400','C56X','CRJ7','E190','A320',
    'B738','A21N','A333','B789','A346','MD11','B748','A388','R44','EC35','S92','EC25','H47','ZZZZ'];
  const outlines=new Set();
  for(const t of types){
    const p=markerProfile({t});
    const {paths,rotations,scale,layers}=record(p,135,65);
    const large=record(p,0,160);
    assert.equal(scale,p.size*.65/100);
    assert.strictEqual(paths[0],large.paths[0]);
    assert.strictEqual(layers[0].path,paths[0]);
    assert.ok(layers[0].width>=1.99&&layers[0].width<=2.41);
    assert.deepEqual(rotations,[135*Math.PI/180]);
    assert.equal(layers[1].fill,'#49e0c1');
    outlines.add(paths[0].d);
  }
  assert.equal(outlines.size,types.length);
});
test('a neutral rotor without a tail replaces a helicopter with no direction',()=>{
  const missing=record(markerProfile({category:'A7'}),null);
  const unknown=record(markerProfile({t:'H47'}),NaN);
  const tracked=record(markerProfile({t:'EC35'}),90);
  assert.strictEqual(missing.paths[0],unknown.paths[0]);
  assert.notStrictEqual(missing.paths[0],tracked.paths[0]);
  assert.deepEqual(missing.rotations,[]);
  assert.equal(missing.arcs.length,0);
  assert.equal(record(markerProfile({t:'A320'}),null).arcs.length,1);
  assert.equal(record(markerProfile({category:'B2'}),90).arcs.length,1);
  assert.ok(record(markerProfile({category:'C2'}),null).paths[0]);
});
test('marker borders contrast with source colors and user overrides',()=>{
  for(const color of ['#006b63','#9a4304','#000000','#7134ab']){
    assert.equal(symbolOutline(color),'#ffffff');
  }
  for(const color of ['#49e0c1','#f3b85c','#FFFFFF','#a8a6e9']){
    assert.equal(symbolOutline(color),'#081522');
  }
  const {layers}=record(markerProfile({t:'A388'}),0,100,'#123456');
  assert.equal(layers[0].stroke,'#ffffff');
  assert.equal(layers[1].fill,'#123456');
});
test('synthetic traffic includes both rotorcraft and fixed-wing MLAT examples',()=>{
  const records=demo(1000).aircraft.aircraft;
  assert.equal(records.filter(isAircraft).length,42);
  assert.equal(records.filter(a=>matchesTargetFilter(a,'vehicles')).length,3);
  const mlat=records.filter(a=>a.type==='mlat');
  assert.ok(mlat.some(a=>markerProfile(a).kind==='rotorcraft'));
  assert.ok(mlat.some(a=>markerProfile(a).kind==='jumbo'));
  assert.ok(records.filter(a=>a.lat!=null).every(a=>markerProfile(a).kind!=='unknown'));
});

test('7777XCAN is a fixed mast, even with no track or a misleading aircraft type',()=>{
  const station=markerProfile({flight:' 7777xcan ',t:'B738',category:'A7'});
  assert.equal(station.shape,'mast');
  assert.equal(markerProfile({r:'7777XCAN'}),station);
  for(const heading of [undefined,0,165]){
    const drawing=record(station,heading);
    assert.deepEqual(drawing.rotations,[]);
    assert.equal(drawing.paths.length,1);
    assert.equal(drawing.arcs.length,0);
  }
  for(const flight of ['7777XCA','777XCAN','7777XCANX','XCAN','']){
    assert.equal(markerProfile({flight,t:'AT76',alt_baro:'ground'}).shape,'turboprop');
  }
});

test('vehicles are identified independently of altitude, callsign and source',()=>{
  const vehicles=[{category:'C1'},{category:'c2 '},{t:'GND'},{t:'serv'},{t:'EMER'}];
  for(const a of vehicles){
    assert.equal(isAircraft(a),false);
    assert.equal(matchesTargetFilter(a,'vehicles'),true);
    assert.equal(matchesTargetFilter(a,'aircraft'),false);
    assert.equal(markerProfile(a).kind,'vehicle');
    assert.equal(record(markerProfile(a),null).paths.length,2);
  }
  assert.equal(groundVehicle({t:'GND',category:'C1'}),groundVehicle({t:'EMER'}));
  assert.equal(groundVehicle({t:'GND',category:'C2'}),groundVehicle({t:'SERV'}));
  assert.equal(groundVehicle({flight:'7777XCAN',category:'C1'}),undefined);
  assert.equal(matchesTargetFilter({category:'C3'},'vehicles'),false);
  for(const a of [{t:'A319',alt_baro:'ground',gs:0},{t:'C1'},{flight:'SERV',alt_baro:'ground'}]){
    assert.equal(matchesTargetFilter(a,'aircraft'),true);
    assert.equal(matchesTargetFilter(a,'vehicles'),false);
  }
});

test('Commander, A220, 757, Dash 8, tanker and airport vehicles have distinct paths',()=>{
  const types=['AC50','DA42','BCS3','A319','B752','B753','A321','DH8A','DH8D','AT76','K35R','A346','SERV','EMER','GND'];
  assert.equal(new Set(types.map(t=>record(markerProfile({t}),45).paths[0].d)).size,types.length);
  for(const [small,large] of [['BCS1','BCS3'],['B752','B753'],['DH8A','DH8C'],['DH8C','DH8D']]){
    assert.ok(markerProfile({t:small}).size<markerProfile({t:large}).size);
  }
  assert.equal(markerProfile({t:'K35E'}),markerProfile({t:'K35R'}));
});

test('general aviation uses small single and twin piston silhouettes',()=>{
  for(const t of ['C206','P208','PIVI']){
    assert.equal(markerProfile({t}).shape,'prop');
    assert.ok(markerProfile({t}).size<markerProfile({t:'B789'}).size);
  }
  assert.equal(markerProfile({t:'P68'}).shape,'twinProp');
  assert.ok(markerProfile({t:'P68'}).size<markerProfile({t:'A320'}).size);
});

test('audited business jet codes share the catalog with live traffic and replay',()=>{
  const jets=[
    'FA10 FA20 FA50 F900 F2TH FA6X FA7X FA8X',
    'C500 C501 C510 C525 C25A C25B C25C C25M C550 C551 C55B C560 C56X C650 C680 C68A C700 C750',
    'CL30 CL35 CL60 GL5T GLEX GL7T LJ23 LJ24 LJ25 LJ28 LJ31 LJ35 LJ40 LJ45 LJ55 LJ60 LJ70 LJ75',
    'E35L E50P E55P E545 E550 ASTR G150 GALX G280 GLF2 GLF3 GLF4 GLF5 GLF6 GA4C GA5C GA6C GA7C GA8C',
    'H25A H25B H25C HA4T BE40 BE4W PRM1 HDJT SF50 PC24 EA50 MU30 SJ30 WW24 SBR1 SBR2 JCOM L29B MS76 GSPN S716',
  ].join(' ').split(' ');
  assert.equal(new Set(jets).size,84);
  for(const t of jets){
    const family=aircraftFamily(t);
    assert.equal(family?.role,'Business jet',t);
    assert.equal(markerProfile({t:t.toLowerCase(),type:'mlat',category:'A7'}).kind,'business',t);
  }
  assert.equal(markerProfile({t:'G200'}).shape,'prop');
  assert.equal(markerProfile({t:'GALX'}).kind,'business');
  assert.equal(markerProfile({flight:'FA8X',type:'mlat'}).kind,'unknown');
  for(const t of ['B738','CRJ2','E190'])assert.notEqual(markerProfile({t}).kind,'business');
});

test('business jet sizes, engines and Falcon trijet planforms stay distinct',()=>{
  const profile=t=>markerProfile({t});
  assert.ok(profile('C510').size<profile('C56X').size);
  assert.ok(profile('C56X').size<profile('GA7C').size);
  assert.ok(profile('GA7C').size<profile('A320').size);
  for(const t of ['FA50','F900','FA7X','FA8X']){
    assert.equal(profile(t).shape,'falconTrijet');
    assert.equal(record(profile(t),90).paths.length,2);
  }
  for(const t of ['FA10','FA20','FA6X','F2TH','MD11'])assert.notEqual(profile(t).shape,'falconTrijet');
  const samples=['C510','C56X','GA7C','FA8X','HDJT','SF50','L29B','S716'];
  assert.equal(new Set(samples.map(t=>record(profile(t),90).paths[0].d)).size,samples.length);
  assert.equal(record(profile('FA8X'),null).arcs.length,1);
});

test('catalog designators are unique and resolve to drawable vector profiles',async()=>{
  const {readFileSync}=await import('node:fs');
  const catalog=JSON.parse(readFileSync(new URL('../web/aircraft-types.json',import.meta.url)));
  const codes=new Set();
  for(const row of catalog){
    for(const t of row.codes.split(' ')){
      assert.match(t,/^[A-Z0-9]{2,5}$/);
      assert.ok(!codes.has(t),t);codes.add(t);
      const rotorcraft=['Helicopter','Autogyro'].includes(row.role);
      const profile=markerProfile({t,category:rotorcraft?'A3':'A7'});
      assert.equal(profile.kind==='rotorcraft',rotorcraft,t);
      assert.notEqual(profile.kind,'unknown',t);
      assert.ok(record(profile,150).paths.length,t);
    }
  }
  for(const t of 'C30J A400 P06T DA62 P28A F18H F18S F35 F16 F22 F4 F5 RFAL TOR M346 MIR2 MG29 MG31 E314 Y130 SU24 SU25 SU27 SU57 T22M T160 TU95 AN2 AN12 AN22 A124 A225 Q4 Q9'.split(' ')){
    assert.ok(codes.has(t),t);
  }
  assert.equal(markerProfile({t:'FA50'}).kind,'business');
  assert.equal(markerProfile({t:'K50'}).kind,'trainer');
  assert.equal(markerProfile({t:'Q4'}).kind,'uas');
  assert.notEqual(markerProfile({t:'Q4'}).shape,markerProfile({t:'Q9'}).shape);
  assert.equal(markerProfile({flight:'FORTE10'}).kind,'unknown');
  assert.equal(markerProfile({t:'SU54'}).kind,'unknown');
  assert.equal(markerProfile({t:'E3CF'}).shape,'awacs');
  assert.ok(markerProfile({t:'A225'}).size>markerProfile({t:'A124'}).size);
});

test('the U-2 family has a dedicated long-wing profile independent of the callsign',()=>{
  const u2=markerProfile({t:'u2'});
  assert.equal(u2.shape,'dragonLady');
  for(const t of ['U2S','U2R','TU2S','ER2'])assert.equal(markerProfile({t}),u2);
  assert.notEqual(record(u2,90).paths[0],record(markerProfile({t:'Q4'}),90).paths[0]);
  assert.notEqual(markerProfile({flight:'U21234',alt_baro:69000}).shape,'dragonLady');
  assert.notEqual(markerProfile({t:'TR1'}).shape,'dragonLady');
});

test('only an explicit BALL type gets an upright balloon including without a track',()=>{
  const profile=markerProfile({t:'BALL'});
  assert.equal(profile.shape,'balloon');
  for(const heading of [undefined,0,180]){
    const drawing=record(profile,heading);
    assert.deepEqual(drawing.rotations,[]);
    assert.equal(drawing.paths.length,2);
  }
  assert.equal(markerProfile({flight:'HBAL042'}).kind,'unknown');
  assert.equal(markerProfile({flight:'HBAL042',category:'B2'}).shape,'dot');
  assert.equal(markerProfile({t:'B2'}).shape,'flyingWing');
  assert.equal(markerProfile({t:'C17'}).shape,'airlift');
  assert.ok(markerProfile({t:'C5M'}).size>markerProfile({t:'C17'}).size);
  assert.equal(markerProfile({t:'Q25'}).kind,'uas');
  assert.notEqual(markerProfile({flight:'RCH042'}).shape,'airlift');
});

test('selection SVG shares the map paths and replaces details on every shape change',()=>{
  const svg={children:[{},{}].map(()=>({setAttribute(key,v){this[key]=v}})),style:{},dataset:{}};
  const [body,detail]=svg.children;
  for(const [plane,heading,rotation] of [
    [{category:'C1'},30,30],[{t:'SERV'},null,0],[{t:'DH8D'},45,45],[{t:'K35R'},180,180],
    [{t:'FA8X'},135,135],[{t:'FA6X'},235,235],[{t:'SF50'},null,0],[{t:'HDJT'},90,90],
    [{t:'EC45',desc:'MBB-BK117 D-3'},235,235],[{t:'EC35'},null,0],[{t:'B738'},125,125],
    [{t:'H47'},350,350],[{t:'BALL'},220,0],[{flight:'7777XCAN'},32,0],[{t:'R44'},70,70]]){
    const profile=markerProfile(plane);
    updateSymbolBadge(svg,profile,'#006b63',heading);
    const paths=record(profile,90,160).paths;
    assert.equal(body.d,paths[0].d);
    assert.equal(detail.d,paths[1]?.d||'');
    assert.equal(svg.style.transform,'rotate('+rotation+'deg)');
    assert.equal(body.stroke,'#ffffff');
  }
  updateSymbolBadge(svg,markerProfile({category:'B2'}),'#49e0c1',90);
  assert.equal(detail.d,'');
  assert.match(body.d,/^M/);
  assert.equal(body.stroke,'#081522');
});
