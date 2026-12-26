import test from 'node:test';
import assert from 'node:assert/strict';
import {parseUTC,utcInput,checkWindows,loadProfiles,assessment,comparisonRows,bearingRows,exportCSV,warnings,hardwareTemplates,components} from '../web/gain-core.mjs';

const w={start:3600,end:7200,total:{samples:60,gain:31.2,seconds:3600,rate:12,strong_pct:2.1,noise:-34},
  coverage:{hours:1,sectors:[{sector:0,km:185.2,hits:17}]},
  gains:[{gain:31.2,seconds:1840,paired:1840,rate:12,strong_pct:2.1,matched:{rate:11}}],
  suggestion:{limit:5,minimum:1800,gain:31.2,hours:3}};
const b={...w,start:7200,end:10800,total:{samples:55,gain:38.6,seconds:3300,rate:14,strong_pct:3.1},
  coverage:{hours:1,sectors:[{sector:0,km:370.4,hits:18},{sector:12,km:65,hits:3}]}};
const profile={id:'profile-1',start:3600,end:7200,name:' =DANGER',sdr:'Demo, "receiver"',antenna:'vertical',lna:'',filter:'',cable:'',notes:''};
test('explicit UTC and window validation',()=>{
  assert.equal(parseUTC('1970-01-01T01:00'),3600);
  assert.equal(utcInput(3600),'1970-01-01T01:00');
  assert.equal(checkWindows([w,b],10800),'');
  assert.match(checkWindows([w,w],10800),/overlap/);
  assert.match(checkWindows([b],7400),/ended/);
  assert.ok(checkWindows([{start:4,end:3}],100));
  assert.ok(checkWindows([{start:0,end:31*86400}],32*86400));
  assert.deepEqual(loadProfiles(JSON.stringify([profile,{id:'x'},null])),[profile]);
});
test('hardware templates label live windows without becoming saved profiles',()=>{
  assert.equal(new Set(hardwareTemplates.map(t=>t.id)).size,hardwareTemplates.length);
  for(const t of hardwareTemplates){
    assert.ok(t.id.startsWith('template-')&&t.name&&components.sdr.includes(t.sdr));
    assert.ok(!('start' in t)&&!('end' in t));
    if(t.lna)assert.ok(components.lna.includes(t.lna));
    if(t.filter)assert.ok(components.filter.includes(t.filter));
  }
  assert.deepEqual(loadProfiles(JSON.stringify([profile,...hardwareTemplates])),[profile]);
  const setups=hardwareTemplates.filter(t=>t.sdr==='RTL-SDR Blog V3');
  const csv=exportCSV({demo:false,windows:[w,b]},setups);
  assert.match(csv,/"LOCAL_HISTORY","A","1970-01-01T01:00:00.000Z","1970-01-01T02:00:00.000Z","RTL-SDR Blog V3"/);
  assert.match(csv,/"LOCAL_HISTORY","B".*"Uputronics 1090 MHz"/);
});
test('hardware differences preserve gaps, direction, site and units',()=>{
  const data={windows:[w,b]};
  assert.equal(comparisonRows(data,true)[1].diff,2);
  assert.equal(comparisonRows(data,true)[5].diff,null);
  assert.equal(bearingRows(data,true)[0][3],185.2);
  assert.ok(Math.abs(bearingRows(data,false)[0][3]-100)<1e-8);
  assert.equal(bearingRows(data,true)[12][3],null);
  assert.equal(warnings(data),'');
  data.different_sites=true;
  assert.equal(bearingRows(data,true)[0][3],null);
  assert.equal(comparisonRows(data,true).at(-1).diff,null);
  assert.match(warnings(data),/locations/);
});
test('gain and hardware CSV label synthetic records and escape profile text',()=>{
  const csv=exportCSV({demo:true,windows:[w]},[profile]);
  assert.match(csv,/DEMO_SYNTHETIC/);
  assert.ok(csv.includes("' =DANGER"));
  assert.ok(csv.includes('Demo, ""receiver""'));
  assert.equal(assessment(w.gains[0],w.suggestion),'Test candidate');
  assert.equal(assessment({...w.gains[0],gain:29,paired:120},w.suggestion),'Short sample');
  const compare=exportCSV({demo:false,windows:[w,b]},[profile],false);
  assert.match(compare,/LOCAL_HISTORY/);
  assert.equal(exportCSV({demo:false,windows:[w,b]},[profile]),compare);
  assert.match(exportCSV({demo:false,windows:[w,b]},[profile],true),/"km"/);
  assert.match(compare,/Sector 350–360 deg/);
  assert.match(compare,/"NM"/);
  assert.match(compare,/"pp"/);
  assert.equal(compare.trim().split('\r\n').length,91);
});
