import {test} from 'node:test';
import assert from 'node:assert/strict';
import {VectorBasemap,vectorBase,vectorStyle,vectorCamera,safeStyleURL} from '../web/vector.mjs';
import {altitudeBand,altitudeColor,iconScale,trafficMatches,project} from '../web/core.mjs';

test('vector provider theme resolution and explicit HTTP(S) custom styles',()=>{
  assert.equal(vectorStyle({base:'openfree',theme:'light',ofmStyle:'auto'}),'https://tiles.openfreemap.org/styles/positron');
  assert.equal(vectorStyle({base:'openfree',theme:'dark'}),'https://tiles.openfreemap.org/styles/dark');
  assert.equal(vectorStyle({base:'openfree',theme:'dark',ofmStyle:'liberty'}),'https://tiles.openfreemap.org/styles/liberty');
  assert.equal(vectorStyle({base:'openmaptiles',theme:'dark',omtStyle:'http://example.test/day.json',omtDark:'https://example.test/night.json'}),'https://example.test/night.json');
  assert.equal(vectorStyle({base:'openmaptiles',theme:'dark',omtStyle:'http://example.test/day.json'}),'http://example.test/day.json');
  assert.equal(safeStyleURL('javascript:alert(1)'),'');
  assert.equal(safeStyleURL('https://user:pass@example.test/style'),'');
  assert.equal(vectorStyle({base:'grid'}),'');
  assert.equal(vectorBase('osm'),false);
});
test('MapLibre and Canvas camera world sizes remain aligned',()=>{
  const center=[53.8,9.5], z=7,camera=vectorCamera(center,z);
  assert.deepEqual(camera,{center:[9.5,53.8],zoom:6,bearing:0,pitch:0});
  assert.equal(512*2**camera.zoom,256*2**z);
  assert.ok(project(...center,z).every(Number.isFinite));
});
test('altitude bands and icon size are bounded, ground and missing distinct',()=>{
  assert.equal(altitudeBand('ground').key,'ground');assert.equal(altitudeBand(null).key,'unknown');
  assert.equal(altitudeBand(4999).key,'low');assert.equal(altitudeBand(5000).key,'lower');
  assert.equal(altitudeBand(15000).key,'upper');assert.equal(altitudeBand(30000).key,'high');
  assert.notEqual(altitudeColor(12000,'light'),altitudeColor(12000,'dark'));
  assert.equal(iconScale(100),1);assert.equal(iconScale(900),1.6);assert.equal(iconScale(10),.65);
});
test('type, altitude and distance filters exclude unknowns only when constrained',()=>{
  const p={t:'A359',altitude:30000,distance:250};
  assert.ok(trafficMatches(p,{type:'a3',minAlt:29000,maxDist:300}));
  assert.equal(trafficMatches(p,{type:'B7'}),false);
  assert.equal(trafficMatches(p,{maxAlt:20000}),false);
  assert.equal(trafficMatches(p,{maxDist:200}),false);
  assert.ok(trafficMatches({altitude:'ground'},{maxAlt:0}));
  assert.ok(trafficMatches({},{}));
  assert.equal(trafficMatches({},{maxDist:300}),false);
  assert.equal(trafficMatches({},{minAlt:0}),false);
});
const container=()=>({dataset:{},setAttribute(){},removeAttribute(){},clientWidth:800,clientHeight:600});
class FakeMap{
  constructor(opts){this.opts=opts;this.events=new Map();this.camera={center:opts.center,zoom:opts.zoom};this.removed=false}
  on(name,cb){this.events.set(name,cb)} once(name,cb){this.on(name,cb)}
  emit(name){this.events.get(name)?.()}
  resize(){} jumpTo(cam){this.camera=cam}
  getCenter(){return {lat:this.camera.center[1],lng:this.camera.center[0]}}
  getZoom(){return this.camera.zoom}
  getProjection(){return {type:'mercator'}}
  remove(){this.removed=true}
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('vector lifecycle, theme replacement, stale callback and raster fallback',async()=>{
  const changes=[],v=new VectorBasemap(container(),s=>changes.push(s),async()=>({Map:FakeMap}),1000);
  v.configure({base:'openfree',theme:'dark'},[53,10],7);await tick();
  const first=v.map;assert.equal(v.state,'loading');
  first.emit('load');assert.equal(v.state,'ready');
  assert.deepEqual(v.sync([28,-15],8,800,600),{center:[28,-15],zoom:8});
  v.configure({base:'openfree',theme:'light'},[28,-15],8);await tick();
  assert.ok(first.removed);first.emit('load');assert.equal(v.state,'loading');
  v.map.emit('error');v.map.emit('load');assert.equal(v.state,'failed');
  v.retry({base:'openfree',theme:'light'},[28,-15],8);await tick();v.map.emit('load');assert.equal(v.state,'ready');
  v.configure({base:'osm'},[28,-15],8);assert.equal(v.state,'inactive');
  assert.deepEqual(changes,['loading','ready','loading','failed','loading','ready','inactive']);
});
test('missing library and timeout fail safely',async()=>{
  const v=new VectorBasemap(container(),()=>{},async()=>{throw Error('missing')},1000);
  v.configure({base:'openfree'},[0,0],4);await tick();assert.equal(v.state,'failed');
  const stalled=new VectorBasemap(container(),()=>{},()=>new Promise(()=>{}),10);
  stalled.configure({base:'openfree'},[0,0],4);
  await new Promise(resolve=>setTimeout(resolve,30));assert.equal(stalled.state,'failed');
});
