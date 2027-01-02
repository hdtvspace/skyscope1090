import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readGeometry,drawGeometry,layerOpacity,europeanLayers} from '../web/layers.mjs';

const polygon=[[[179,11],[-179,11],[-179,13],[179,11]],[[179.8,11.3],[179.9,11.3],[179.9,11.4],[179.8,11.3]]];
test('GeoJSON preserves holes, short dateline edges and ignores external properties',()=>{
  const shapes=readGeometry({type:'FeatureCollection',features:[{type:'Feature',properties:{name:'A'.repeat(100),url:'https://invalid.invalid/'},
    geometry:{type:'GeometryCollection',geometries:[{type:'MultiPolygon',coordinates:[polygon]},
    {type:'MultiLineString',coordinates:[[[179,11],[-179,11]]]},
    {type:'MultiPoint',coordinates:[[179.5,12],[-179.5,12]]}]}}]});
  assert.equal(shapes.length,4);assert.equal(shapes[0].coordinates.length,2);
  assert.ok(shapes.every(s=>s.right-s.left<2&&s.label.length===55&&!s.url));
  const calls=[];
  const ctx=new Proxy({},{get:(_,key)=>(...args)=>calls.push([key,...args])});
  const map={center:[12,-180],zoom:6,w:650,h:600,ctx};
  drawGeometry(map,[{shapes,color:'#834879',opacity:.8}],'black','white');
  assert.equal(calls.filter(c=>c[0]==='closePath').length,2);
  assert.ok(calls.some(c=>c[0]==='fill'&&c[1]==='evenodd'));
  assert.ok(calls.filter(c=>c[0]==='moveTo').every(c=>c[1]>0&&c[1]<650));
  calls.length=0;
  drawGeometry({...map,center:[0,0]},[{shapes,opacity:1}]);
  assert.ok(!calls.some(c=>c[0]==='stroke'));
});
test('GeoJSON parser bounds untrusted data and layer controls',()=>{
  for(const entry of [null,{}, {type:'Point',coordinates:[0,'2']},{type:'Point',coordinates:[0,91]},
    {type:'Polygon',coordinates:[[[1,2],[3,4],[4,5],[2,1]]]}, {type:'FeatureCollection',features:[]},
    {type:'LineString',coordinates:Array(30001).fill([0,1])},
    {type:'MultiPoint',coordinates:Array(1001).fill([10,55])}]){
    assert.throws(()=>readGeometry(entry));
  }
  assert.equal(europeanLayers.length,6);
  assert.deepEqual([undefined,Infinity,57.4,110,-12].map(v=>layerOpacity(v)),[75,75,57,100,0]);
});
