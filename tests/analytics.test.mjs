import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chartSegments,chartExtent,polarScale,demoAnalytics,latest,maximum} from '../web/analytics-core.mjs';
test('chart gaps preserve missing and skipped sample intervals',()=>{
  const rows=[{time:0,v:0},{time:60,v:2},{time:120,v:null},{time:180,v:4},{time:360,v:5}];
  assert.deepEqual(chartSegments(rows,'v',60).map(x=>x.map(r=>r.time)),[[0,60],[180],[360]]);
  assert.equal(latest(rows,'v'),5);assert.equal(maximum(rows,'missing'),null);
});
test('chart extent includes genuine zero without clipping or invented samples',()=>{
  const [lo,hi]=chartExtent([{v:0},{v:1}],[ 'v'],{zero:true});assert.equal(lo,0);assert.ok(hi>=1);
  assert.deepEqual(chartExtent([],['v'],{zero:true}),[0,1]);
  const range=chartExtent([{v:-35}],['v'],{minSpan:5});assert.ok(range[0]<-35&&range[1]>-35);
});
test('polar scale covers maximum in both unit systems',()=>{
  assert.ok(polarScale(725,false).km>=725);assert.ok(polarScale(725,true).km>=725);
});
test('demo uses synthetic, filterable bin data and time ranges',()=>{
  const a=demoAnalytics('1h','adsb','mid',1700000000);const b=demoAnalytics('7d','mlat','high',1700000000);
  assert.ok(a.stats.length>=60);assert.ok(a.coverage.cells.length>0);
  assert.ok(a.coverage.polar.every(p=>p.band==='mid'));
  assert.ok(b.coverage.polar.every(p=>p.band==='high'));assert.equal(b.bucket,300);
  assert.equal(a.coverage.hits,a.coverage.cells.reduce((n,c)=>n+c.hits,0));
});
