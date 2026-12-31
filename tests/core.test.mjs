import {test} from 'node:test';
import assert from 'node:assert/strict';
import {source,stats,normalize,sortAircraft,haversine,project,unproject,destination,converted,ADSB_COLORS,automaticAdsbColor,resolveAdsbColor,MLAT_COLORS,automaticMlatColor,resolveMlatColor,markerProfile} from '../web/core.mjs';
test('strong percentage counts accepted local messages at all correction levels, never remote',()=>{let s=stats({gain_db:38.6,last1min:{start:0,end:60,messages:1200,local:{accepted:[750,230,20],strong_signals:35},remote:{accepted:[90000]}}});assert.equal(s.accepted,1000);assert.equal(s.percent,3.5);assert.equal(s.gain,38.6);assert.equal(s.rate,20);assert.equal(s.strongRate,35/60)});
test('missing or zero local denominator reports unavailable; zero strong is valid',()=>{assert.equal(stats({last1min:{local:{accepted:[0],strong_signals:0}}}).percent,null);assert.equal(stats({last1min:{local:{accepted:[100],strong_signals:0}}}).percent,0);assert.equal(stats({last1min:{remote:{accepted:[100]}}}).percent,null);assert.equal(stats({}).gain,null)});
test('current gain uses latest reported field and preserves zero',()=>{assert.equal(stats({latest:{local:{gain_db:0}},last1min:{local:{gain_db:20}}}).gain,0)});
test('source classification and no speculative positions',()=>{assert.equal(source({type:'adsb_icao'}),'ADS-B');assert.equal(source({type:'mlat'}),'MLAT');assert.equal(source({type:'mode_s'}),'Mode-S');assert.equal(source({type:'adsb_icao',mlat:['lat','lon']}),'MLAT');assert.equal(source({type:'tisb_trackfile'}),'TIS-B');assert.equal(source({lat:3,lon:4}),'Unknown');assert.equal(normalize({hex:'aaaaaa',lat:0,lon:0,seen_pos:61},null).position,false);assert.equal(normalize({hex:'aaaaaa',lat:0,lon:0},null).position,true)});
test('unit conversion and distances',()=>{assert.equal(converted(1000,'alt',true),304.8);assert.ok(Math.abs(converted(100,'speed',true)-185.2)<1e-8);assert.equal(converted(1.852,'dist',false),1);assert.ok(Math.abs(converted(1000,'vr',true)-5.08)<1e-8);assert.ok(Math.abs(haversine(0,0,0,1)-111.195)<.01);assert.ok(Math.abs(haversine(0,179,0,-179)-222.39)<.02)});
test('projection roundtrip, destination',()=>{const p=unproject(...project(53.8,9.5,7),7);assert.ok(Math.abs(p[0]-53.8)<1e-8&&Math.abs(p[1]-9.5)<1e-8);const q=destination(28,-15,100,90);assert.ok(Math.abs(haversine(28,-15,...q)-100)<1e-8)});
test('sort numerical values, ground, missing last in both directions',()=>{const a=[{hex:'B',altitude:30000},{hex:'A',altitude:null},{hex:'C',altitude:'ground'},{hex:'D',altitude:0}];assert.deepEqual(sortAircraft(a,'altitude',1).map(a=>a.hex),['C','D','B','A']);assert.deepEqual(sortAircraft(a,'altitude',-1).map(a=>a.hex),['B','D','C','A'])});


test('ADS-B automatic colors follow the theme',()=>{
  assert.equal(resolveAdsbColor('dark',null), '#49e0c1');
  assert.equal(resolveAdsbColor('light',null), '#006b63');
  assert.equal(resolveAdsbColor('dark',ADSB_COLORS.light,true),ADSB_COLORS.dark);
});
test('migrates only legacy default ADS-B color, preserves custom colors',()=>{
  assert.equal(automaticAdsbColor({}),true);
  assert.equal(automaticAdsbColor({adsb:'#49E0C1'}),true);
  assert.equal(automaticAdsbColor({adsb:'#123456'}),false);
  assert.equal(automaticAdsbColor({adsb:'#49e0c1',adsbAuto:false}),false);
  assert.equal(automaticAdsbColor({adsb:'#123456',adsbAuto:true}),true);
  assert.equal(resolveAdsbColor('light','#49e0c1',false),'#49e0c1');
  assert.equal(resolveAdsbColor('light','#123456',false),'#123456');
  assert.equal(resolveAdsbColor('light','invalid',false),ADSB_COLORS.light);
});

test('MLAT automatic colors, migration and custom override',()=>{
  assert.equal(resolveMlatColor('light',null),'#9a4304');
  assert.equal(resolveMlatColor('dark',null),'#f3b85c');
  assert.equal(resolveMlatColor('dark',MLAT_COLORS.light,true),MLAT_COLORS.dark);
  assert.equal(automaticMlatColor({}),true);
  assert.equal(automaticMlatColor({mlat:'#F3B85C'}),true);
  assert.equal(automaticMlatColor({mlat:'#123456'}),false);
  assert.equal(automaticMlatColor({mlat:'#f3b85c',mlatAuto:false}),false);
  assert.equal(automaticMlatColor({mlat:'#123456',mlatAuto:true}),true);
  assert.equal(resolveMlatColor('light','#f3b85c',false),'#f3b85c');
  assert.equal(resolveMlatColor('light','#123456',false),'#123456');
  assert.equal(resolveMlatColor('light','invalid',false),MLAT_COLORS.light);
});
test('type-specific silhouettes distinguish light aircraft, jets, widebodies and jumbos',()=>{
  const sizes=['C172','C56X','E190','A320','A359','A388'].map(t=>markerProfile({t}).size);
  assert.ok(sizes.every((size,i)=>i===0||size>sizes[i-1]));
  assert.equal(markerProfile({t:' b789 ',type:'mlat'}).kind,'widebody');
  assert.equal(markerProfile({t:'B748'}).shape,'jumbo');
  assert.equal(markerProfile({t:'R44'}).shape,'lightRotor');
  assert.equal(markerProfile({t:'AT76'}).shape,'turboprop');
  assert.equal(markerProfile({t:'GLID'}).shape,'glider');
  assert.equal(markerProfile({t:'C172'}).shape,'prop');
  assert.notEqual(markerProfile({t:'B789'}).shape,markerProfile({t:'A320'}).shape);
});
test('metadata fallback uses emitter category, not source or speed',()=>{
  assert.equal(markerProfile({t:'R44',category:'A3'}).kind,'rotorcraft');
  assert.equal(markerProfile({t:'ZZZZ',category:'a7'}).shape,'helicopter');
  assert.equal(markerProfile({category:'A5'}).kind,'heavy');
  assert.equal(markerProfile({category:'A4'}).kind,'highVortex');
  assert.equal(markerProfile({category:'A1'}).kind,'light');
  assert.equal(markerProfile({category:'B1'}).shape,'glider');
  assert.equal(markerProfile({category:'B2'}).shape,'dot');
  assert.equal(markerProfile({category:'C2'}).shape,'service');
  assert.equal(markerProfile({category:'C1'}).shape,'emergency');
  assert.equal(markerProfile({type:'A388',category:'A0',gs:500}).kind,'unknown');
  assert.equal(markerProfile({t:'constructor'}).kind,'unknown');
  assert.equal(markerProfile({}).kind,'unknown');
});

test('planforms distinguish aircraft with similar gross weight but different geometry',()=>{
  const shape=t=>markerProfile({t}).shape;
  const shapes=['C172','DA42','PC12','GLID','AT76','A400','C56X','CRJ7','E190',
    'A320','B738','A21N','A333','B789','A346','MD11','B748','A388'];
  assert.equal(new Set(shapes.map(shape)).size,shapes.length);
  assert.equal(shape('MD90'),'rearJet');
  assert.equal(shape('B38M'),shape('B738'));
  assert.equal(shape('A35K'),shape('A359'));
  assert.equal(shape('A20N'),shape('A320'));
  assert.equal(markerProfile({t:'BE20'}).kind,'turboprop');
  assert.equal(markerProfile({t:'A388'}).kind,'jumbo');
});
test('rotorcraft take precedence over a conflicting category and support A7 fallback',()=>{
  for(const t of ['R22','R44','EC35','EC45','H145','AS50','EXPL','A139','S92','EC25','H47']){
    assert.equal(markerProfile({t,category:'A3',type:'mlat'}).kind,'rotorcraft');
  }
  assert.equal(markerProfile({t:' ec35 '}).shape,markerProfile({category:'a7'}).shape);
  const rotorcraft=['R44','EC35','S92','EC25','H47'].map(t=>markerProfile({t}));
  assert.equal(new Set(rotorcraft.map(p=>p.shape)).size,rotorcraft.length);
  assert.ok(rotorcraft[0].size<rotorcraft[1].size&&rotorcraft[1].size<rotorcraft[2].size);
  assert.equal(markerProfile({type:'R44',gs:40}).kind,'unknown');
});

test('rescue variants require model evidence and only use category as fallback',()=>{
  assert.equal(markerProfile({flight:'CHX42'}).kind,'unknown');
  assert.equal(markerProfile({flight:'CHX42',category:'A7'}).shape,'helicopter');
  assert.equal(markerProfile({desc:'H2T'}).shape,'helicopter');
  assert.equal(markerProfile({desc:'H2T',category:'A3'}).kind,'large');
  assert.equal(markerProfile({t:'EC45',model:'MBB-BK 117 D3'}).shape,'rescueFive');
  assert.equal(markerProfile({t:'EC45',desc:'H145 D-2'}).shape,'helicopter');
  assert.equal(markerProfile({t:'EC35',desc:'H145 D-3'}).shape,'helicopter');
  assert.equal(markerProfile({t:'A320',desc:'H145 D-3'}).shape,'jet');
});
