import {test} from 'node:test';
import assert from 'node:assert/strict';
import {terrainData,terrainRings,terrainAltitudeLabel,terrainSiteMismatch,demoTerrain} from '../web/terrain.mjs';
import {RadarMap} from '../web/map.mjs';

const fixture={lat:50,lon:8,rings:[{alt:12192,points:[[53,8],[50,13],[47,8],[50,3]]},{alt:3048,points:[[51,8],[50,10],[49,8],[50,6]]}]};
test('metres, feet, stable altitude colors and independently selected outlines',()=>{
  const data=terrainData(fixture);
  assert.deepEqual(data.rings.map(r=>r.alt),[3048,12192]);
  assert.equal(terrainAltitudeLabel(3048,false),'10,000 ft');
  assert.equal(terrainAltitudeLabel(12192,true),'12,192 m');
  assert.equal(terrainRings(data,'off','dark').length,0);
  assert.equal(terrainRings(data,'all','dark').length,2);
  assert.equal(terrainRings(data,'12192','dark')[0].color,terrainRings(data,'all','dark')[1].color);
  assert.notEqual(terrainRings(data,'12192','dark')[0].color,terrainRings(data,'12192','light')[0].color);
});
test('bad contours rejected, origin mismatch is explicit, synthetic example separate',()=>{
  assert.throws(()=>terrainData({rings:[{alt:3048,points:[[0,0],[89,10],[91,3]]}]}));
  assert.throws(()=>terrainData({rings:[]}));
  assert.throws(()=>terrainData({rings:[{}]}));
  const {origin}=terrainData(fixture);
  assert.equal(terrainSiteMismatch(origin,{lat:50,lon:8}),false);
  assert.equal(terrainSiteMismatch(origin,{lat:53,lon:8}),true);
  assert.equal(terrainSiteMismatch(null,{lat:53,lon:8}),false);
  assert.equal(terrainData(demoTerrain({lat:30,lon:-20})).rings.length,4);
});
test('terrain rendered with line halo, closed contour and no false dateline chord',()=>{
  const calls=[];
  const ctx={save(){},restore(){},beginPath(){},setLineDash(){},moveTo(x,y){calls.push(['move',x,y])},lineTo(x,y){calls.push(['line',x,y])},stroke(){calls.push(['stroke',this.strokeStyle])}};
  const m=Object.assign(Object.create(RadarMap.prototype),{ctx,zoom:2,opts:{theme:'dark'},terrain:[{color:'#87c8ff',dash:[3,4],points:[[0,179],[1,-179],[2,-178]]}],screen:(lat,lon)=>[lon*1024/360,lat]});
  m.drawTerrain();
  assert.equal(calls.filter(c=>c[0]==='move').length,3); // opening plus two seam crossings
  assert.deepEqual(calls.filter(c=>c[0]==='stroke'),[['stroke','#0b111bdd'],['stroke','#87c8ff']]);
  m.terrain[0].points=[[0,1],[1,2],[2,1]];calls.length=0;m.drawTerrain();
  assert.deepEqual(calls.filter(c=>['move','line'].includes(c[0])).at(-1).slice(1),calls[0].slice(1));
});
test('fit terrain unwraps longitude near the date line',()=>{
  const m=Object.assign(Object.create(RadarMap.prototype),{root:{clientWidth:1000,clientHeight:700},terrain:[{points:[[1,179],[0,-179],[-1,179]]}],setView(lat,lon,z){this.fitted={lat,lon,z}}});
  m.fitTerrain({lat:0,lon:179.9});
  assert.ok(Math.abs(m.fitted.lon)>178);
  assert.ok(m.fitted.z>=6);
});
