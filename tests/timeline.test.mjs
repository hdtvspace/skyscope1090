import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validTimes,tileInArea,weatherZoom,weatherTime,weatherProducts,WeatherTrack} from '../web/timeline.mjs';

test('weather tracks are chronological, bounded and named by source',()=>{
  const times=[1700000100,1700000400];
  assert.deepEqual(validTimes('rain',{source:'rain',times}),times);
  for(const list of [[],[1,1],[2,1],[0,2],[1,1.3],['1'],Array(14).fill(3)])assert.throws(()=>validTimes('rain',{source:'rain',times:list}));
  assert.throws(()=>validTimes('rain',{source:'dwd',times}));
  assert.equal(weatherTime(times[0]),'14 Nov 22:15 UTC');
  const us=weatherProducts.noaa.area;
  assert.equal(tileInArea(us,7,67,41),false);
  assert.equal(tileInArea(us,7,32,46),true);
  assert.equal(tileInArea(weatherProducts.satellite.area,7,58,53),true);
  assert.equal(tileInArea(weatherProducts.dwd.area,7,58,53),false);
  assert.equal(weatherZoom({w:320,h:300,zoom:15}),7);
  assert.ok(weatherZoom({w:2300,h:1200,zoom:7})<7);
});

function fixture(t,read){
  const before=globalThis.document;
  globalThis.document={hidden:false,addEventListener(){}};
  const elements=new Map();
  const box={querySelector(q){
    if(!elements.has(q))elements.set(q,{setAttribute(){}});
    return elements.get(q);
  }};
  const ready={ready:1,errors:0,waiting:0};
  const map={request(){},h:300,w:500,center:[53,10],zoom:7,layer:()=>ready};
  const track=new WeatherTrack(map,box,'radar',read);
  t.after(()=>{track.select('');globalThis.document=before});
  return track;
}

test('a late response cannot resurrect a disabled source or replace a new selection',async t=>{
  const requests=[];
  const track=fixture(t,()=>new Promise(resolve=>requests.push(resolve)));
  track.select('rain');track.select('dwd');
  requests[1]({source:'dwd',times:[300,600]});
  await Promise.resolve();
  requests[0]({source:'rain',times:[900]});
  await Promise.resolve();
  assert.equal(track.wanted,600);
  track.draw(.5);assert.equal(track.drawn,600);
  track.select('rain');track.select('');
  requests[2]({source:'rain',times:[900]});
  await Promise.resolve();
  assert.equal(track.wanted,null);
  assert.ok(track.el.hidden);
});

test('playback keeps the previous timestamp while waiting and respects coverage',async t=>{
  const track=fixture(t,async()=>({source:'dwd',times:[300,600]}));
  track.select('dwd');await Promise.resolve();
  track.draw(.6);assert.equal(track.drawn,600);
  track.play.onclick();
  track.map.layer=()=>({ready:0,waiting:1,errors:0});
  track.draw(.6);
  assert.equal(track.wanted,300);assert.equal(track.clock.textContent,weatherTime(600));
  track.map.layer=()=>({ready:2,waiting:0,errors:0});
  track.draw(.6);assert.equal(track.drawn,300);
  track.map.center=[28,-16];track.map.layer=()=>assert.fail('outside Germany');
  track.draw(.6);
  assert.equal(track.status.textContent,'Outside coverage');
  assert.equal(track.playing,false);
  track.last.onclick();assert.equal(track.wanted,600);
});

test('unavailable frames do not leave a stale time or running animation',async t=>{
  const track=fixture(t,async()=>({source:'rain',times:[300,600]}));
  track.select('rain');await Promise.resolve();
  track.draw(.6);track.play.onclick();
  track.read=async()=>{throw Error('offline')};
  await track.refresh();
  assert.equal(track.clock.textContent,'');
  assert.equal(track.last.textContent,'Retry');
  assert.equal(track.playing,false);
  assert.equal(track.wanted,null);
});

test('fractional zoom shares edges across translucent weather tiles',async()=>{
  const {RadarMap}=await import('../web/map.mjs');
  const calls=[];
  const map=Object.assign(Object.create(RadarMap.prototype),{
    w:950,h:480,center:[45,0],zoom:5.25,image:()=>({state:'ready'}),
    ctx:{save(){},restore(){},drawImage(img,x,y,w,h){calls.push({x,y,w,h})}}
  });
  const result=map.layer('local/{z}/{x}/{y}',.5);
  assert.ok(result.ready>=4);
  const first=calls.filter(c=>c.y===calls[0].y);
  assert.ok(first.length>1);
  for(let i=1;i<first.length;i++)assert.equal(first[i].x,first[i-1].x+first[i-1].w);
  const next=calls.find(c=>c.y!==first[0].y);
  assert.equal(first[0].y+first[0].h,next.y);
});
