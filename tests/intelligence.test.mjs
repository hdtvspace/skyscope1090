import {test} from 'node:test';
import assert from 'node:assert/strict';
import {estimateLeg,aircraftName,airportFlag,SelectionLookup,drawItinerary} from '../web/intelligence.mjs';
import {demo,demoDetails} from '../web/demo.mjs';
import {RadarMap} from '../web/map.mjs';
import {normalize,converted,displayType,markerProfile,matchesAircraftSearch} from '../web/core.mjs';

const from={lat:50,lon:7}, to={lat:49,lon:7,iata:'XYZ'};
const route={status:'probable',stops:[from,to]};
const plane={hex:'AAAAAA',flight:'XYZ101',position:true,lat:49.9,lon:7,track:180,seen_pos:1,gs:200};
const now=Date.UTC(2026,1,1,23,55);

test('German UL registrations supply a searchable display class without inventing a type',()=>{
  const a={hex:'3FFD71',r:'D-MMLW',t:'ZZZZ',desc:'L1P',reported_nickname:'Meine Liebe Wa Wa!'};
  for(const q of ['D-MMLW','DMMLW','3ffd71','Wa Wa!','ultralight'])assert.ok(matchesAircraftSearch(a,q),q);
  assert.equal(displayType(a),'');
  for(const r of ['D-MMLW','dmmlw',' D-MAbC ']){
    assert.equal(aircraftName({...a,r}),'Ultralight aircraft');
    assert.equal(markerProfile({...a,r}).shape,'ultralight');
  }
  assert.equal(aircraftName({r:a.r,model:'Ikarus C42'}),'Ikarus C42');
  assert.equal(aircraftName({r:a.r,t:'DA40'}),'Diamond DA40 Diamond Star');
  assert.equal(aircraftName({t:'ULAC'}),'Ultralight aircraft');
  assert.equal(aircraftName({t:'UHEL'}),'Ultralight helicopter');
  assert.equal(aircraftName({t:'GYRO'}),'Ultralight autogyro');
  for(const t of ['UHEL','GYRO'])assert.equal(markerProfile({t,r:a.r}).kind,'rotorcraft');
  for(const other of [{flight:'DMMLW'},{r:'D-MABCX'},{r:'D-MA12'},{r:'D-MAB'},{r:'D-EABC'},
    {r:a.r,t:'A320'},{r:a.r,category:'C2'},{r:a.r,category:'A7'},{r:a.r,desc:'L2J'},
    {r:a.r,disputed_label:'D-TEST'},{r:a.r,flight:'7777XCAN'}]){
    assert.notEqual(aircraftName(other),'Ultralight aircraft');
    assert.notEqual(markerProfile(other).shape,'ultralight');
  }
});

test('business jet names work offline and avionics require explicit model data',()=>{
  assert.equal(aircraftName({t:'fa8x',flight:'EASYIII',desc:'L3J'}),'Dassault Falcon 8X');
  assert.equal(aircraftName({t:'ZZZZ'},{type:'FA8X'}),'Dassault Falcon 8X');
  assert.equal(aircraftName({t:'FA8X',desc:'(FA8X) Dassault Falcon 8X EASy III'}),'Dassault Falcon 8X EASy III');
  assert.equal(aircraftName({t:'FA8X',desc:'Dassault Falcon 8X'},{model:'Falcon 8X EASy IV'}),'Dassault Falcon 8X EASy IV');
  assert.equal(aircraftName({t:'FA8X'},{model:'Falcon 8X EASy III',model_from_type:true}),'Dassault Falcon 8X');
  assert.equal(aircraftName({t:'LJ31'},{model:'31',model_from_type:true}),'Learjet 31');
  assert.equal(aircraftName({t:'GA7C',desc:'Business jet'}),'Gulfstream G700');
  assert.equal(aircraftName({t:'C56X',desc:'L2J',model:'Cessna Citation XLS+'}),'Cessna Citation XLS+');
  assert.equal(aircraftName({t:'CL35'},{maker:'Bombardier',model:'Challenger 3500'}),'Bombardier Challenger 3500');
  assert.match(aircraftName({t:'GALX'}),/Gulfstream G200/);
  assert.match(aircraftName({t:'G200'}),/Giles/);
});

test('GA, regional, airliner and military types have labels with only a type code',()=>{
  const labels={P28R:'Arrow',P28S:'Turbo Arrow III',P28T:'Arrow IV',P28U:'Turbo Arrow IV',
    AC50:'Commander 500',DA40:'Diamond DA40',E170:'ERJ-170-100',E175:'ERJ-170-200',
    E75L:'long wing',E75S:'short wing',B52:'Stratofortress',K35R:'KC-135',K35E:'KC-135E',
    B752:'757-200',B753:'757-300',BCS1:'A220-100',BCS3:'A220-300',A318:'Airbus A318',
    A319:'Airbus A319',A19N:'Airbus A319neo',DH8A:'Dash 8-100',DH8B:'Dash 8-200',
    DH8C:'Dash 8-300',DH8D:'Q400'};
  for(const [t,label] of Object.entries(labels)){
    assert.ok(aircraftName({t:t.toLowerCase()}).includes(label),t);
    assert.ok(aircraftName({desc:'Unknown'},{type:t}).includes(label),t);
  }
  assert.equal(aircraftName({category:'C1'}),'Airport emergency vehicle');
  assert.equal(aircraftName({category:'C2'}),'Airport service vehicle');
  assert.equal(aircraftName({},{type:'GND'}),'Ground vehicle');
  assert.equal(aircraftName({flight:'7777XCAN',category:'C2'}),'ADS-B ground station');
});

test('C-32 and KC-135 variants require explicit evidence beyond the shared code',()=>{
  for(const [t,desc,name] of [
    ['B752','Boeing C-32A','Boeing C-32A (757-200)'],['B752','C32B','Boeing C-32B (757-200)'],
    ['K35R','Boeing KC-135R','Boeing KC-135R Stratotanker'],['K35R','KC135T','Boeing KC-135T Stratotanker']]){
    assert.equal(aircraftName({t,desc}),name);
    assert.equal(aircraftName({t},{model:desc}),name);
    assert.notEqual(aircraftName({t,flight:desc}),name);
    assert.notEqual(aircraftName({t},{model:desc,model_from_type:true}),name);
  }
  assert.equal(aircraftName({t:'B752',flight:'SAM123'}),'Boeing 757-200');
  assert.equal(aircraftName({t:'K35R',flight:'RCH42'}),'Boeing KC-135 Stratotanker family');
  assert.equal(aircraftName({t:'B752',desc:'C-32A/B'}),'Boeing 757-200');
  assert.equal(aircraftName({t:'K35R',desc:'KC-135R/T'}),'Boeing KC-135 Stratotanker family');
  assert.equal(aircraftName({t:'K35R',desc:'KC-135R'},{model:'KC-135T'}),'Boeing KC-135 Stratotanker family');
});

test('great circle to the destination and rough UTC estimate use knots',()=>{
  const leg=estimateLeg(plane,{route},true,0,now);
  assert.ok(Math.abs(leg.km-100.075)<.01);
  assert.ok(Math.abs(converted(leg.km,'dist',false)-54.04)<.02);
  assert.equal(leg.eta.toISOString().slice(0,16),'2026-02-02T00:11');
  assert.deepEqual(leg.points.at(-1),[to.lat,to.lon]);
  assert.deepEqual(leg.points[0],[plane.lat,plane.lon]);
  assert.equal(estimateLeg({...plane,gs:0},{route},true).eta,null);
  assert.equal(estimateLeg({...plane,gs:null},{route},true).eta,null);
  assert.equal(estimateLeg({...plane,gs:1700},{route},true).eta,null);
});

test('suppress predictions for stale fixes, dubious, ambiguous or multi-stop routes',()=>{
  for(const leg of [
    estimateLeg(plane,{route},false),
    estimateLeg(plane,{route},true,30),
    estimateLeg(plane,{route,updated:1},true),
    estimateLeg({...plane,position:false},{route},true),
    estimateLeg({...plane,altitude:'ground'},{route},true),
    estimateLeg({...plane,seen_pos:null},{route},true),
    estimateLeg({...plane,track:0},{route},true),
    estimateLeg({...plane,lon:40},{route},true),
    estimateLeg(plane,{route:{status:'ambiguous'}},true),
    estimateLeg(plane,{route:{...route,stops:[{},to]}},true),
    estimateLeg(plane,{route:{...route,stops:[from,to,from]}},true)
  ]){
    assert.equal(leg.points,undefined);
    assert.equal(leg.eta,undefined);
    assert.equal(leg.km,undefined);
  }
  assert.ok(estimateLeg({...plane,track:0},{route},true).mismatch);
});

test('demo traffic has a direct, multi-leg and unknown example without lookups',()=>{
  const planes=demo(1234).aircraft.aircraft.map(a=>normalize(a,null));
  const [multi,unknown,direct]=planes;
  assert.equal(demoDetails(multi).route.stops.length,4);
  assert.equal(demoDetails(unknown).route.status,'unknown');
  const data=demoDetails(direct);
  assert.equal(estimateLeg(direct,data,true).to.icao,'GCLP');
  assert.equal(aircraftName(direct,data),'Airbus A321neo');
  assert.equal(aircraftName({...direct,desc:'Receiver description'},data),'Receiver description');
  assert.equal(aircraftName(direct,{maker:'Airbus',model:'A-321neo'}),'Airbus A321neo');
  assert.equal(aircraftName({t:'B789'},{maker:'Boeing'}),'Boeing 787-9');
  assert.equal(aircraftName({t:'A20N'},{}),'Airbus A320neo');
  assert.equal(airportFlag('DE'),'🇩🇪');
  assert.equal(airportFlag('<x>'),'');
});

test('only the current selection can populate the card, including a callsign change',async()=>{
  const pending=[], requests=[];
  let changes=0;
  const local=new SelectionLookup(url=>{
    requests.push(url);
    return new Promise(resolve=>pending.push(resolve));
  },()=>changes++);
  assert.equal(local.read(plane).status,'loading');
  local.read(plane);
  const next={...plane,flight:'XYZ102'};
  local.read(next);
  assert.deepEqual(requests,['api/intelligence?hex=AAAAAA','api/intelligence?hex=AAAAAA']);
  pending[1]({hex:next.hex,flight:next.flight,route});
  pending[0]({hex:plane.hex,flight:plane.flight});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(changes,1);
  assert.equal(local.read(next).flight,'XYZ102');
  local.read(plane);
  pending[2]({hex:plane.hex,flight:'XYZ999'});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(local.read(plane).status,'changed');
  local.read(next);
  local.reset();
  pending[3]({});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(changes,2);
});

test('dashed map overlay respects selection, visibility, setup and world wrap',()=>{
  const segments=[],dashes=[];
  const ctx={save(){},restore(){},beginPath(){},stroke(){},moveTo(x,y){segments.push(['M',x,y])},
    lineTo(x,y){segments.push(['L',x,y])},setLineDash(v){dashes.push(v)},arc(){},fill(){},strokeText(){},fillText(){}};
  const map=Object.assign(Object.create(RadarMap.prototype),{
    ctx,selected:plane.hex,opts:{routeLine:true},planes:[plane],zoom:3,center:[0,0],w:900,h:600,
    root:{clientWidth:900,clientHeight:600},request(){},
    leg:{hex:plane.hex,to,points:[[2,179],[2,-179],[2,-178]]}
  });
  map.drawLeg('#fff','#123');
  assert.deepEqual(segments.map(p=>p[0]),['M','M','L']);
  assert.deepEqual(dashes,[[8,7],[]]);
  map.fitLeg();
  assert.ok(Math.abs(map.center[1])>175);
  map.opts.routeLine=false;map.drawLeg('#fff','#123');
  map.opts.routeLine=true;map.planes=[];map.drawLeg('#fff','#123');
  map.planes=[plane];map.selected=null;map.drawLeg('#fff','#123');
  assert.equal(segments.length,3);
});

test('regional and military labels work without a database and A20N needs variant evidence',()=>{
  for(const [t,name] of Object.entries({AT75:'ATR 72-500',AT76:'ATR 72-600',
    E295:'Embraer E195-E2',A400:'Airbus A400M Atlas',A400M:'Airbus A400M Atlas'})){
    assert.equal(aircraftName({t:t.toLowerCase()}),name);
    assert.equal(aircraftName({},{type:t}),name);
  }
  assert.equal(aircraftName({t:'A20N',desc:'Airbus A320-251N'}),'Airbus A320-251N (A320neo)');
  assert.equal(aircraftName({t:'A20N',desc:'A320neo'},{model:'A-320-251N'}),'Airbus A320-251N (A320neo)');
  assert.equal(aircraftName({t:'A20N'},{model:'A320-271N'}),'Airbus A320-271N (A320neo)');
  assert.equal(aircraftName({t:'A20N'},{maker:'Airbus'}),'Airbus A320neo');
  assert.equal(aircraftName({flight:'7777xcan',desc:'Aircraft'}),'ADS-B ground station');
});

test('general aviation families, precise supplied models and generic receiver description',()=>{
  const families={C206:'Cessna 206 Stationair',P208:'Tecnam P2008',P68:'Partenavia P.68',PIVI:'Pipistrel Virus family'};
  for(const [type,name] of Object.entries(families)){
    assert.equal(aircraftName({t:type}),name);
    assert.equal(aircraftName({t:type,desc:'Aircraft type unknown'}),name);
    assert.equal(aircraftName({},{type}),name);
  }
  for(const [type,maker,model] of [
    ['C206','Cessna','U206F Stationair'],
    ['P208','Tecnam','P2008JC MkII'],
    ['P68','Partenavia','P.68 Observer'],
    ['PIVI','Pipistrel','Explorer (Virus SW 121A)']
  ]){
    assert.equal(aircraftName({t:type,desc:type},{type,maker,model,reference:true}),maker+' '+model);
  }
  assert.equal(aircraftName({t:'C206',desc:'Decoder specific variant'}),'Decoder specific variant');
  assert.equal(estimateLeg(plane,{route:{status:'general-aviation'}},true).points,undefined);
});

test('general aviation route explanation stays visible even while bulk data is pending',()=>{
  const container={textContent:'',replaceChildren(){this.textContent=''}};
  drawItinerary(container,{status:'pending',route:{status:'general-aviation'}});
  assert.equal(container.textContent,'No verified route · general aviation');
  drawItinerary(container,{status:'disabled',route:{status:'unknown'}});
  assert.equal(container.textContent,'Local route data not configured');
});

test('shared designators describe families until specific model evidence arrives',()=>{
  const models=[
    ['P06T','Tecnam P2006T'],['DA62','Diamond DA62'],['P28A','Piper PA-28 family'],
    ['A332','Airbus A330 family'],['FA50','Dassault Falcon 50'],['T50','Cessna T-50 Bobcat'],
    ['RFAL','Dassault Rafale'],['EUFI','Eurofighter Typhoon'],['SB39','Saab JAS 39 Gripen'],
    ['P8','Boeing P-8 Poseidon'],['E3TF','Boeing E-3 Sentry (AWACS)'],['T22M','Tupolev Tu-22M']
  ];
  for(const [t,name] of models){
    assert.equal(aircraftName({t:t.toLowerCase(),flight:'FORTE10'}),name);
    assert.equal(aircraftName({t,desc:t}),name);
    assert.equal(aircraftName({},{type:t,maker:'Other',model:''}),name);
  }
  assert.equal(aircraftName({t:'P06T'},{maker:'Tecnam',model:'P-2006T'}),'Tecnam P2006T');
  assert.equal(aircraftName({t:'DA62'},{maker:'Diamond',model:'DA-62'}),'Diamond DA62');
  assert.equal(aircraftName({t:'P28A',desc:'PA-28-161 Warrior'}),'PA-28-161 Warrior');
  assert.equal(aircraftName({t:'A332',flight:'MRTT01'}),'Airbus A330 family');
  assert.equal(aircraftName({t:'FA50',flight:'FA50PL'}),'Dassault Falcon 50');
  assert.equal(aircraftName({flight:'FORTE10'}),'Aircraft type unknown');
  assert.equal(aircraftName({flight:'DEIIH',disputed_label:'D-FERO'}),'Unverified aircraft identity');
  assert.equal(aircraftName({t:'SU54'}),'SU54');
});

test('confirmed variants can refine a family, never a different aircraft',()=>{
  for(const [t,desc,expected] of [
    ['P28A','PA-28-181 Archer LX','Piper PA-28-181 Archer LX'],
    ['A332','A-330-MRTT Voyager','Airbus A330 MRTT'],['P8','P-8A','Boeing P-8A Poseidon'],
    ['Q4','RQ-4D','Northrop Grumman RQ-4D Phoenix'],['Q9','MQ-9 Reaper','General Atomics MQ-9 Reaper'],
    ['K50','FA-50PL','KAI FA-50PL'],['K50','FA-50GF','KAI FA-50GF'],
    ['M346','M-346FA','Leonardo M-346FA'],['L39','L-39NG','Aero L-39NG Skyfox'],
    ['MG29','MiG-35','Mikoyan MiG-35'],['SU27','Su-30','Sukhoi Su-30'],
    ['F18H','EF-18M','McDonnell Douglas EF-18M Hornet'],['F4','F-4E','McDonnell Douglas F-4E Phantom II'],
    ['F5','F-5M','Northrop F-5M'],['HAWK','Hawk Mk. 66','BAE Hawk 66'],
    ['HAWK','Hawk 51','BAE Hawk 51'],['L159','L-159A','Aero L-159A ALCA']
  ]){
    assert.equal(aircraftName({t,desc}),expected);
    assert.equal(aircraftName({t},{model:desc}),expected);
    assert.notEqual(aircraftName({t,flight:desc}),expected);
  }
});

test('U2 covers both Dragon Lady and ER-2, with no operator inferred',()=>{
  assert.equal(aircraftName({t:'U2'}),'Lockheed U-2 Dragon Lady / ER-2 family');
  assert.equal(aircraftName({t:'U2',desc:'Lockheed U-2S'}),'Lockheed U-2S Dragon Lady');
  assert.equal(aircraftName({t:'U2'},{maker:'Lockheed',model:'TU-2S'}),'Lockheed TU-2S Dragon Lady');
  assert.equal(aircraftName({t:'U2',desc:'U2'},{model:'ER-2'}),'Lockheed ER-2');
  assert.equal(aircraftName({t:'U2',desc:'U2'}),aircraftName({t:'U2'}));
  assert.equal(aircraftName({t:'ER2'}),'Lockheed ER-2');
  assert.equal(aircraftName({flight:'U21234'}),'Aircraft type unknown');
});

test('helicopters get local names and callsigns never identify a specific aircraft',()=>{
  for(const [t,name] of [['EC45','Airbus EC145 / H145 family'],['H145','Airbus H145'],
      ['EC35','Airbus EC135 / H135 family'],['H135','Airbus H135'],['R44','Robinson R44'],
      ['AW139','Leonardo AW139'],['H47','Boeing CH-47 Chinook']]){
    assert.equal(aircraftName({t,desc:'H2T'}),name);
    assert.equal(aircraftName({flight:'CHX42'},{type:t,flight_id:'CHX42'}),name);
  }
  assert.equal(aircraftName({category:'A7',t:'ZZZZ'}),'Helicopter');
  assert.equal(aircraftName({desc:'H2T'}),'Helicopter');
  assert.equal(aircraftName({flight:'CHX42'},{flight_id:'CHX42'}),'Rescue helicopter · callsign match');
  assert.equal(aircraftName({t:'EC45',desc:'MBB-BK117 D-3'}),'Airbus H145 (D-3)');
  assert.equal(aircraftName({},{type:'EC45',model:'H145 D2'}),'Airbus H145 (D-2)');
  assert.equal(aircraftName({flight:'CHX42',t:'A320'}),'Airbus A320');
  assert.equal(aircraftName({t:'EC35',desc:'Airbus H135 P3'}),'Airbus H135 P3');
});
