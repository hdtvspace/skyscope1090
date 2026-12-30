import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sources,elapsed,observationAt,advanceTime,validTrack,trackView,csvCell,logbookCSV,trackCSV,demoHistory,demoListing} from '../web/history-core.mjs';

test('binary seek returns last actual fix and hides the marker during a long reception gap',()=>{
  const points=[{t:100,lat:28,lon:-15},{t:115,lat:28.1,lon:-15.1},{t:300,lat:29,lon:-15}];
  assert.equal(observationAt(points,99).point,null);
  assert.equal(observationAt(points,110).point,points[0]);
  assert.equal(observationAt(points,115).point,points[1]);
  assert.equal(observationAt(points,200).age,85);
  assert.equal(observationAt(points,206).point,null);
  assert.equal(observationAt(points,300).point,points[2]);
  assert.equal(observationAt([],123).index,-1);
  assert.equal(advanceTime(100,1000,30,100,300),130);
  assert.equal(advanceTime(290,1000,30,100,300),300);
  assert.equal(advanceTime(120,-1000,30,100,300),120);
});

test('track bounds follow the shortest longitude wrap and validate samples',()=>{
  const points=[{t:100,lat:10,lon:179},{t:110,lat:11,lon:-179}];
  const view=trackView(points,900,500);
  assert.ok(Math.abs(view[1])>175);
  assert.ok(view[2]>=5);
  assert.deepEqual(trackView([points[0]],900,500),[10,179,9]);
  assert.equal(validTrack({session:{},points}),true);
  assert.equal(validTrack({session:{},points:[points[1],points[0]]}),false);
  assert.equal(validTrack({session:{},points:[{t:1,lat:NaN,lon:1}]}),false);
  assert.equal(validTrack({session:{},points:[]}),false);
});

test('session source and duration formatting',()=>{
  assert.equal(sources(3),'ADS-B / MLAT');
  assert.equal(sources(4),'Other');
  assert.equal(elapsed(3660),'1h 01m');
  assert.equal(elapsed(75),'1m 15s');
  assert.equal(elapsed(3),'3s');
});

test('CSV tracks contain UTC, original measurement units, and formula-safe fields',()=>{
  const data=demoHistory(100000)[0];
  data.session.flight='=1+1';
  const text=trackCSV(data,true);
  assert.ok(text.includes('DEMO_SYNTHETIC'));
  assert.ok(text.includes("'=1+1"));
  assert.ok(text.includes('Altitude (ft)'));
  assert.ok(text.includes('1970-01-02T'));
  assert.ok(logbookCSV([data.session]).includes('LOCAL_HISTORY'));
  assert.equal(csvCell('hi,"yes"'),'"hi,""yes"""');
  assert.equal(csvCell('-50'),'"\'-50"');
  assert.equal(csvCell(-50),'"-50"');
  assert.equal(csvCell(null),'');
});

test('synthetic history can be searched and filtered without receiver data',()=>{
  const now=1000000,tracks=demoHistory(now);
  assert.ok(tracks.every(validTrack));
  const all=demoListing(tracks,'24h','','all',1,now);
  assert.equal(all.total,6);
  assert.equal(demoListing(tracks,'24h','FA8X','all',1,now).sessions[0].flight,'DEMO29');
  assert.equal(demoListing(tracks,'24h','p68','all',1,now).total,1);
  assert.equal(demoListing(tracks,'24h','','mlat',1,now).total,2);
  assert.equal(demoListing(tracks,'1h','','all',1,now).total,1);
  assert.equal(demoListing(tracks,'24h','','all',2,now).sessions.length,0);
  assert.ok(tracks[2].points.some((p,i)=>i>0&&p.t-tracks[2].points[i-1].t>90));
});
