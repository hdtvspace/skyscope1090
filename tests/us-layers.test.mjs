import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readGeometry,drawGeometry} from '../web/layers.mjs';
import {usBounds,usDataset,usPeriod,usView} from '../web/us-layers.mjs';

const fetched=1798905600;
const area=(code,lon=-100)=>({
  type:'Feature',properties:{code,name:code},
  geometry:{type:'Polygon',coordinates:[[[lon,33],[lon+.2,33],[lon+.2,33.2],[lon,33]]]}
});
const data=(source,features)=>({source,features,fetched,type:'FeatureCollection',refreshIn:280});
const tfr={...data('tfr',[area('7/0010'),area('7/0010')]),
  generated:fetched-10,notices:[{id:'7/0010'},{id:'7/0011'}]};

test('TFR lists preserve all parts and allow notices with no geometry',()=>{
  const parsed=usDataset('tfr',tfr,readGeometry);
  assert.equal(parsed.notices.get('7/0010').parts.length,2);
  assert.equal(parsed.notices.get('7/0011').parts.length,0);
  assert.equal(usBounds(parsed.notices.get('7/0011').parts),null);
  assert.equal(usDataset('tfr',{...tfr,features:[]},readGeometry).notices.size,2);
  assert.equal(parsed.stamp,'2027-01-02 15:59 UTC');
});

test('reject mixed, stale and invalid FAA records',()=>{
  for(const diff of [{source:'sua'},{refreshIn:0},{refreshIn:301},{generated:fetched-700},
    {generated:fetched+180},{notices:[{id:'bad'}]},{features:[area('7/0099')]}]){
    assert.throws(()=>usDataset('tfr',{...tfr,...diff},readGeometry));
  }
});

test('notice window uses UTC, preserves an unknown end and checks the requested ID',()=>{
  const details={id:'7/0010',start:fetched,end:null};
  assert.equal(usPeriod(details,'7/0010'),'Notice window · 2027-01-02 16:00 UTC – Unknown');
  assert.throws(()=>usPeriod(details,'7/0011'));
});

test('larger FAA dataset budget leaves the original local import limits intact',()=>{
  const chart=data('sua',Array(1600).fill(area('MOA')));
  assert.throws(()=>readGeometry(chart));
  const parsed=usDataset('sua',chart,readGeometry);
  assert.equal(parsed.shapes.length,1600);
  assert.equal(parsed.shapes[0].group,'MOA');
  assert.throws(()=>usDataset('sua',data('sua',Array(6001).fill(area('R'))),readGeometry));
});

test('map fits multiple polygons across the date line in the same view',()=>{
  const parts=readGeometry(data('tfr',[area('7/0010',179.7),area('7/0010',-179.9)]),true);
  const bounds=usBounds(parts);
  assert.ok(bounds.right-bounds.left<1);
  const [lat,lon,zoom]=usView(bounds,350,480);
  assert.ok(Math.abs(lat-33.1)<.01&&Math.abs(Math.abs(lon)-180)<.01);
  assert.ok(zoom>8&&zoom<=12);
});

test('ARTCC has no fill, TFR label takes precedence at the same location',()=>{
  const calls=[];
  const ctx=new Proxy({},{get:(_,key)=>(...args)=>calls.push([key,...args])});
  const map={center:[33.1,-99.9],zoom:7,w:640,h:430,ctx};
  const sets=['artcc','sua','tfr'].map(us=>({
    color:'red',opacity:.8,us,shapes:readGeometry(data(us,[area(us)]),true)
  }));
  drawGeometry(map,sets,'black','white');
  assert.equal(calls.filter(c=>c[0]==='fill').length,2);
  assert.deepEqual(calls.filter(c=>c[0]==='fillText').map(c=>c[1]),['tfr']);
  assert.deepEqual(calls.filter(c=>c[0]==='setLineDash').map(c=>c[1]),[[6,4],[],[],[]]);
});
