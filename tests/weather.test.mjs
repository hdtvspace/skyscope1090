import {test} from 'node:test';
import assert from 'node:assert/strict';
import {wxFresh,wxSpeed,wxVisibility,wxDemo,drawWeather} from '../web/weather.mjs';
import {demoAnalytics} from '../web/analytics-core.mjs';

test('wind conversions, visibility lower bounds and stale reports',()=>{
  assert.equal(wxSpeed(18.52,false),wxSpeed(10,false,true));
  assert.equal(wxSpeed(10,true,true),'19 km/h');
  assert.equal(wxSpeed(null,true),'—');
  assert.equal(wxVisibility({visibility:10000,minimum:true},true),'≥ 10.0 km');
  assert.equal(wxVisibility({visibility:1852},false),'1.0 NM');
  assert.equal(wxFresh({time:1000},6401),false);
  assert.equal(wxFresh({time:1000},800),false);
  assert.equal(wxFresh({time:1000},1599),true);
});

test('airport targets and wind arrows can be toggled independently and expire',()=>{
  const weather=wxDemo(),calls=[];
  const ctx=new Proxy({},{get:(target,k)=>(...args)=>calls.push([k,...args])});
  const map={weather,ctx,screen:()=>[150,112],opts:{wxAirports:true,wxWind:true,wxAlerts:true},w:300,h:200};
  drawWeather(map,'#fff','#000');
  assert.equal(map.wxTargets.length,4);
  assert.equal(calls.filter(r=>r[0]==='rotate').length,5);
  assert.equal(calls.find(r=>r[0]==='rotate')[1],420*Math.PI/180);
  calls.length=0;
  map.opts.wxAirports=false;
  weather.airports[0].metar.time=100;
  drawWeather(map,'#fff','#000');
  assert.deepEqual(map.wxTargets,[]);
  assert.equal(calls.filter(r=>r[0]==='rotate').length,4);
  map.opts.wxWind=map.opts.wxAlerts=false;
  calls.length=0;
  drawWeather(map,'#fff','#000');
  assert.deepEqual(calls.map(c=>c[0]),['save','restore']);
});

test('synthetic weather history is paired with the example receiver',()=>{
  const d=demoAnalytics('24h','adsb','all',1700000000);
  assert.ok(d.weather.length>20);
  for(const row of d.weather){
    assert.equal(row.station,'DEMO');
    assert.equal(row.range_km,d.traffic.find(r=>r.time===row.time).max_adsb);
    assert.equal(row.ppm,d.stats.find(r=>r.time===row.time).ppm);
  }
});
