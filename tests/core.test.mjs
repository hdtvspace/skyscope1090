import {test} from 'node:test';
import assert from 'node:assert/strict';
import {source,stats,normalize,sortAircraft,haversine,project,unproject,destination,converted,ADSB_COLORS,automaticAdsbColor,resolveAdsbColor} from '../web/core.mjs';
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
