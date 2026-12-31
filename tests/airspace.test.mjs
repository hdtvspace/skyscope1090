import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SessionTracks,trailSettings,recentFix,validBookmarks,maxBookmarks,LabelGrid} from '../web/airspace.mjs';
import {RadarMap} from '../web/map.mjs';

const plane=(hex='A1',extra={})=>({hex,position:true,seen_pos:0,lat:40,lon:10,...extra});
const all={trailMode:'all',trailMinutes:30};
const camera=props=>Object.assign(Object.create(RadarMap.prototype),props);

test('upgrade keeps disabled trails and accepts only known times and modes',()=>{
  assert.deepEqual(trailSettings({}),{trailMode:'selected',trailMinutes:5});
  assert.equal(trailSettings({trail:false}).trailMode,'off');
  assert.equal(trailSettings({trail:true}).trailMode,'selected');
  assert.deepEqual(trailSettings({trail:false,...all}),all);
  assert.deepEqual(trailSettings({trailMinutes:-1,trailMode:'unlimited'}),trailSettings({}));
});

test('only aircraft with current, valid fixes can be followed',()=>{
  assert.ok(recentFix(plane()));
  assert.ok(recentFix(plane('A',{seen_pos:19}),1));
  assert.ok(!recentFix(plane('A',{seen_pos:19}),3));
  assert.ok(!recentFix(null));
  for(const extra of [{lat:91},{position:false},{seen_pos:NaN},{seen_pos:-1},
    {seen_pos:21},{category:'C2'},{category:'C5'},{flight:'7777XCAN'}]){
    assert.equal(recentFix(plane('A',extra)),false);
  }
});

test('live trails respect filters, current selection, fix time and duration',()=>{
  const data=new SessionTracks();
  const targets=t=>[plane('A',{lat:40+t/100}),plane('B',{lon:10+t/100,seen_pos:1}),
    plane('C',{category:'C1'}),plane('D',{seen_pos:22})];
  for(const t of [100,120,160,180])data.record(targets(t),t);
  assert.equal(data.tracks.size,2);
  assert.deepEqual(data.visible(targets(180),'A',all,180).map(r=>r.plane.hex),['B','A']);
  assert.deepEqual(data.visible([targets(180)[0]],'B',all,180).map(r=>r.plane.hex),['A']);
  assert.deepEqual(data.visible(targets(180),'A',{trailMinutes:1},180)[0].points.map(p=>p.time),[120,160,180]);
  assert.deepEqual(data.visible(targets(180),'B',{trailMinutes:1},180)[0].points.map(p=>p.time),[159,179]);
  assert.deepEqual(data.visible(targets(180),null,{},180),[]);
  assert.deepEqual(data.visible(targets(180),'A',{trailMode:'off'},180),[]);
  assert.deepEqual(data.visible(targets(180),'A',all,2100),[]);
});

test('tracks expire and never mix identities or receiver sessions',()=>{
  const data=new SessionTracks(2);
  const a=plane('A',{flight:'FIRST'});
  data.record([a],100);
  data.record([{...a,lat:39}],103);
  data.record([{...a,lat:38}],103);
  assert.equal(data.tracks.get('A').points.at(-1).lat,39);
  data.record([{...a,flight:'NEXT',lat:37}],110);
  assert.deepEqual(data.visible([a],'A',all,110),[]);
  data.record([plane('B'),plane('C')],120);
  assert.deepEqual([...data.tracks.keys()],['B','C']);
  data.record([plane('B',{category:'C2'})],130);
  assert.deepEqual([...data.tracks.keys()],['C']);
  data.record([a],10);
  assert.deepEqual([...data.tracks.keys()],['A']);
  data.record([],1811);
  assert.equal(data.tracks.size,0);
  data.record([a],1820);
  data.clear();
  assert.equal(data.tracks.size,0);
  assert.equal(data.last,null);
});

test('half-hour trails stay bounded and retain the most recent fix',()=>{
  const data=new SessionTracks();
  for(let t=0;t<4000;t++)data.record([plane('A',{lon:2+t*.001})],t);
  const pts=data.tracks.get('A').points;
  assert.ok(pts.length>=360&&pts.length<=362);
  assert.ok(pts[0].time>=2199&&pts[0].time<=2204);
  assert.equal(pts.at(-1).time,3999);
  data.record([plane('A',{lon:8})],4200);
  assert.equal(pts.at(-2).time,3999);
  data.record([plane('A',{lon:8})],4201);
  assert.equal(pts.at(-2).time,3999);
});

test('track strokes break across reception gaps and the wrapped map edge',()=>{
  const ops=[],ctx={beginPath(){},save(){},restore(){},stroke(){},moveTo(){ops.push('M')},lineTo(){ops.push('L')}};
  const map=camera({ctx,zoom:2,center:[0,0],w:1000,h:480});
  const points=[[0,12],[90,20],[181,179],[182,-179],[184,-175]].map(([time,lon])=>({lat:3,time,lon}));
  map.drawTrack(points,'cyan',true);
  assert.deepEqual(ops,['M','L','M','M','L']);
  ops.length=0;
  map.center=[0,180];
  map.drawTrack(points.slice(2),'cyan',true);
  assert.deepEqual(ops,['M','L','L']);
});

test('bookmarks keep only a valid name, center and fractional zoom',()=>{
  const v={name:'Bay',lat:45,lon:-170,zoom:7.45};
  assert.deepEqual(validBookmarks('broken'),[]);
  assert.deepEqual(validBookmarks([null,{...v,name:'  Bay ',key:'private'},v,{...v,name:'bay'},
    {...v,name:'zero',zoom:0},{...v,name:'bad',lat:89},{...v,name:'bad',lon:190},
    {...v,name:' '},{...v,name:'X'.repeat(41)}]),[v]);
  assert.equal(validBookmarks(Array.from({length:40},(_,i)=>({...v,name:String(i)}))).length,maxBookmarks);
});

test('labels stay on screen and avoid adjacent cells, markers and each other',()=>{
  const g=new LabelGrid(240,150);
  g.reserve(60,40,40,40);
  assert.equal(g.rect(90,40,15,12),true);
  assert.equal(g.rect(100,40,15,12),false);
  const [x,y]=g.place(235,90,8,48);
  assert.ok(x>=2&&x+48<235&&y>12&&y<150);
  assert.equal(g.rect(x,y-8,48,8),true);
  g.reserve(0,0,240,150);
  assert.equal(g.place(20,10,12,48),null);
  assert.ok(g.place(20,10,12,48,true));
});

test('dense clusters keep selection first, stable priority and all hit targets',()=>{
  const labels=[],ctx={measureText:()=>({width:45}),strokeText(){},fillText:(name,x,y)=>labels.push([name,x,y])};
  const map=camera({ctx,w:250,h:140,root:{},opts:{labels:true}});
  const cluster=Array.from({length:25},(_,i)=>({hex:'A'+i,caption:'A'+i,x:125,y:70,r:12,selected:i===24}));
  map.targets=cluster.map(a=>a.hex);
  map.drawLabels([...cluster],'black','teal','white');
  assert.equal(labels[0][0],'A24');
  assert.ok(labels.length>1&&labels.length<25);
  for(const [i,[,x,y]] of labels.entries()){
    for(const [,xx,yy] of labels.slice(i+1))assert.ok(Math.abs(xx-x)>=49||Math.abs(yy-y)>=17);
  }
  const first=labels.splice(0);
  map.drawLabels([...cluster].reverse(),'black','teal','white');
  assert.deepEqual(labels,first);
  assert.equal(map.targets.length,25);
  labels.length=0;
  map.opts.smartLabels=false;
  map.drawLabels([...cluster],'black','teal','white');
  assert.equal(labels.length,25);
});

test('follow centers the visible part on desktop and mobile, allowing zoom and manual exit',()=>{
  const card={offsetLeft:58,offsetTop:10,offsetWidth:330};
  const root={clientWidth:550,clientHeight:400,querySelector:()=>card};
  const map=camera({root,w:550,h:400,zoom:8,tracked:plane(),request(){}});
  map.onNavigate=()=>{map.tracked=null};
  const at=(x,y)=>{
    map.centerFollow(map.w,map.h);
    const [sx,sy]=map.screen(map.tracked.lat,map.tracked.lon);
    assert.ok(Math.abs(sx-x)<1e-6&&Math.abs(sy-y)<1e-6);
  };
  at(469,200);
  map.zoomAt(.25,65,123);
  map.tracked.lat=41;
  at(469,200);
  assert.equal(map.zoom,8.25);
  Object.assign(card,{offsetLeft:8,offsetTop:150,offsetWidth:374});
  map.w=390;
  at(195,75);
  map.shift(-50,0);
  assert.equal(map.tracked,null);
  map.tracked=plane();
  map.setView(30,40,7);
  assert.equal(map.tracked,null);
});
