import {aircraftFamily} from "./core.mjs";
import {finite,clamp,converted,units,resolveAdsbColor,resolveMlatColor,automaticAdsbColor,automaticMlatColor} from './core.mjs';
import {RadarMap} from './map.mjs';
import {aircraftName} from './intelligence.mjs';
import {sources,SOURCE_NAMES,elapsed,observationAt,advanceTime,validTrack,trackView,logbookCSV,trackCSV,demoHistory,demoListing} from './history-core.mjs';

const $=id=>document.getElementById(id);
const qs=new URLSearchParams(location.search),demo=qs.get('demo')==='1',storage='skyscope1090.settings.v1';
let cfg={theme:'dark',metric:false,font:13,name:'',base:'openfree',iconSize:100};
try{cfg={...cfg,...JSON.parse(localStorage.getItem(storage)||'{}')}}catch{}
let base=qs.get('grid')==='1'?'grid':(['openfree','osm','grid'].includes(cfg.base)?cfg.base:'openfree');
const demoNow=Math.floor(Date.now()/1000),synthetic=demo?demoHistory(demoNow):[];
let listing=null,selection=null,loaded=null,trail=[],page=1,listToken=0,trackToken=0,playhead=0,playing=false,frame=0,lastTick=0,lastPaint=0;
let listController=null,trackController=null;
const map=new RadarMap($('map'),$('mapCanvas'),()=>{},()=>mapAttribution());
const fmt=(n,d=0)=>finite(n)?n.toLocaleString('en-US',{maximumFractionDigits:d,minimumFractionDigits:d}):'—';
const txt=(id,v)=>$(id).textContent=v??'—';
const utc=t=>finite(t)?new Date(t*1000).toISOString().slice(0,19).replace('T',' ')+' UTC':'—';
const clock=t=>finite(t)?new Date(t*1000).toISOString().slice(11,19):'—';
const value=(n,kind,d=0)=>finite(n)?fmt(converted(n,kind,cfg.metric),d)+' '+units(cfg.metric)[kind]:'—';
const dataMode=demo?'?demo=1'+(qs.get('grid')==='1'?'&grid=1':''):'';
$('liveLink').href='/'+dataMode;
$('gainLink').href='gain.html'+dataMode;
$('healthLink').href='health.html'+dataMode;
$('analyticsLink').href='analytics.html'+dataMode;
$('demoLink').href=demo?'history.html':'history.html?demo=1&grid=1';
txt('demoLink',demo?'Go to local history':'Demo');
txt('stationName',demo?'Demo receiver':cfg.name||'Local receiver');
txt('replayBadge',demo?'DEMO · SYNTHETIC':'HISTORY · NOT LIVE');
$('mapBase').value=base;
const fromHex=qs.get('hex')||'';
if(!demo&&/^~?[a-f0-9]{6}$/i.test(fromHex)){$('search').value=fromHex.toUpperCase();$('period').value='7d'}

const fromType=qs.get('type')||'';
if(/^[A-Z0-9]{2,5}$/.test(fromType)){$('search').value='type:'+fromType;$('period').value='30d'}

function persist(){
  try{const old=JSON.parse(localStorage.getItem(storage)||'{}');localStorage.setItem(storage,JSON.stringify({...old,theme:cfg.theme,metric:cfg.metric}))}catch{}
}
function mapAttribution(){
  const state=map.vector.state,effective=base==='openfree'?(state==='ready'?'openfree':state==='failed'?'osm':'grid'):base;
  txt('mapProviderStatus',base==='openfree'?(state==='ready'?'OpenFreeMap · Vector':state==='failed'?'Vector unavailable · OSM fallback':'Loading vector map…'):base==='osm'?'OpenStreetMap':'Offline grid');
  const a=$('attribution');a.replaceChildren();
  const link=(name,url)=>{if(a.childNodes.length)a.append(' · ');const l=document.createElement('a');l.href=url;l.target='_blank';l.rel='noopener noreferrer';l.textContent=name;a.append(l)};
  if(effective==='openfree'){link('OpenFreeMap','https://openfreemap.org/');link('© OpenMapTiles','https://openmaptiles.org/');link('Data from OpenStreetMap','https://www.openstreetmap.org/copyright')}
  else if(effective==='osm'){link('© OpenStreetMap contributors','https://www.openstreetmap.org/copyright');link('Report map issue','https://www.openstreetmap.org/fixthemap')}
  else a.append('Offline geographic grid');
}
function theme(){
  const root=document.documentElement;
  root.dataset.theme=cfg.theme==='light'?'light':'dark';
  root.style.setProperty('--font',clamp(Number(cfg.font)||13,11,18)+'px');
  root.style.setProperty('--adsb',resolveAdsbColor(cfg.theme,cfg.adsb,automaticAdsbColor(cfg)));
  root.style.setProperty('--mlat',resolveMlatColor(cfg.theme,cfg.mlat,automaticMlatColor(cfg)));
  if(/^#[a-f0-9]{6}$/i.test(cfg.other||''))root.style.setProperty('--other',cfg.other);
  txt('theme',cfg.theme==='light'?'☾':'☀');txt('units',cfg.metric?'Metric · km / m':'Aviation · NM / ft');
  txt('altHeader','Max alt ('+units(cfg.metric).alt+')');txt('rangeHeader','Range ('+units(cfg.metric).dist+')');
  map.configure({wheelSpeed:cfg.wheelSpeed,base,theme:cfg.theme,ofmStyle:cfg.ofmStyle||'auto',osmUrl:'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    metric:cfg.metric,rings:false,trail:true,labels:true,iconSize:cfg.iconSize,colorMode:'source'});
  mapAttribution();renderRows();renderPlayback();
}
function banner(message){$('banner').hidden=!message;txt('banner',message||'')}
function updateSummary(){
  const d=listing;
  for(const [id,v] of [['total',d?.total],['unique',d?.unique_aircraft],['points',d?.points]])txt(id,fmt(v));
  txt('retention',d?d.days+'d · '+d.interval+'s':'—');
  txt('pointLimit',d?(demo?'Synthetic demo positions':fmt(d.max_points)+' cap · '+fmt(d.bytes/1048576,1)+' MiB database'):'Local database');
  txt('oldest',d?.oldest?'Oldest: '+utc(d.oldest):'No recording yet');
  const observed=d?.last_observed??d?.last_snapshot;
  const fresh=d&&!d.error&&finite(observed)&&d.now-observed>=-10&&d.now-observed<=Math.max(45,d.interval*3);
  $('statusDot').className='status-dot '+(fresh||demo?'live':'offline');
  txt('collectorStatus',demo?'DEMO · synthetic history':d?.error?'Collector warning':fresh?'Recording · local history':d?'Waiting for fresh decoder data':'History unavailable');
  if(demo)banner('Synthetic demonstration. No actual aircraft or local receiver history is shown.');
  else if(d?.error)banner('The collector reported an error. Previously recorded sessions remain available.');
  else if(d?.capacity_limited)banner('The position cap has been reached. Older complete sessions are removed to limit local storage.');
  else if(fresh&&d.storage?.pending)banner('Recording · showing saved sessions. Samples are saved together every '+d.storage.commit_s+' s.');
  else if(d&&!d.points)banner('Recording begins after installation. No pre-existing flight history can be reconstructed.');
  else if(d&&!fresh)banner('The receiver has no fresh snapshot. Previously recorded sessions remain available.');
  else banner('');
}
function makeCell(tr,main,sub='',className=''){
  const td=document.createElement('td');
  if(sub){const b=document.createElement('b'),small=document.createElement('small');b.textContent=main;small.textContent=sub;if(className)small.className=className;td.append(b,small)}
  else td.textContent=main;
  tr.append(td);return td;
}
function renderRows(){
  const rows=listing?.sessions||[];
  const frag=document.createDocumentFragment(),focus=document.activeElement?.dataset?.id;
  for(const s of rows){
    const tr=document.createElement('tr');tr.dataset.id=s.id;tr.tabIndex=0;
    tr.setAttribute('aria-selected',String(s.id===selection));
    const td=makeCell(tr,s.flight||s.reg||s.hex,[s.reg,s.type,s.hex].filter(Boolean).join(' · '));
    const src=document.createElement('small');src.className='source-text';src.textContent=sources(s.sources);td.append(src);
    makeCell(tr,clock(s.last),utc(s.last).slice(0,10));
    makeCell(tr,elapsed(s.last-s.first));makeCell(tr,finite(s.max_alt_ft)?fmt(converted(s.max_alt_ft,'alt',cfg.metric)):'—');
    makeCell(tr,finite(s.max_range_km)?fmt(converted(s.max_range_km,'dist',cfg.metric),1):'—');
    tr.onclick=()=>loadTrack(s.id,true);tr.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();loadTrack(s.id,true)}};
    frag.append(tr);
  }
  $('rows').replaceChildren(frag);
  if(focus&&document.hasFocus())[...$('rows').children].find(r=>r.dataset.id===focus)?.focus({preventScroll:true});
  $('empty').hidden=!!rows.length;
  if(listing)txt('empty','No matching observation sessions. Try a wider time range or clear the search.');
  const pages=listing?Math.max(1,Math.ceil(listing.total/listing.page_size)):1;
  txt('resultCount',listing?fmt(listing.total)+' matching sessions · newest first':'Search received targets');
  txt('pageLabel','Page '+page+' of '+pages);
  $('previous').disabled=page<=1||!listing;$('next').disabled=!listing||page>=pages;
  $('exportLog').disabled=!rows.length;
}
async function requestJSON(url,controller){
  const timer=setTimeout(()=>controller.abort(),8000);
  try{
    const r=await fetch(url,{cache:'no-store',signal:controller.signal});
    if(!r.ok)throw Error('HTTP '+r.status);
    return await r.json();
  }finally{clearTimeout(timer)}
}
async function loadList(reset=false){
  if(reset)page=1;
  const token=++listToken;listController?.abort();listController=new AbortController();
  $('refresh').disabled=true;
  const period=$('period').value,q=$('search').value.trim(),source=$('source').value;
  try{
    const next=demo?demoListing(synthetic,period,q,source,page,demoNow):await requestJSON('api/history?'+new URLSearchParams({period,q,source,page:String(page)}),listController);
    if(token!==listToken)return;
    if(!Array.isArray(next.sessions)||!finite(next.total)||!finite(next.page_size))throw Error('Invalid history response');
    if(page>1&&!next.sessions.length){page=Math.max(1,Math.ceil(next.total/next.page_size));return loadList()}
    listing=next;updateSummary();renderRows();
    if(next.sessions.length){
      const id=next.sessions.some(s=>s.id===selection)?selection:next.sessions[0].id;
      // Refresh a paused session, or keep playback uninterrupted if the same
      // recording is still in the current result page.
      if(id!==selection||!playing)loadTrack(id);
    }else clearTrack();
  }catch(e){
    if(token!==listToken)return;
    listing=null;clearTrack();renderRows();updateSummary();
    banner('Flight history unavailable. Check that the local collector is enabled and its database is writable.');
    txt('empty','No local history available.');
  }finally{if(token===listToken)$('refresh').disabled=false}
}
function pause(){
  playing=false;if(frame)cancelAnimationFrame(frame);frame=0;
  txt('play','▶ Play');
}
function clearTrack(message='Select an observation session to replay'){
  trackController?.abort();++trackToken;pause();selection=null;loaded=null;trail=[];playhead=0;
  txt('sessionLabel','Observation session');txt('flightTitle','Select an aircraft');txt('flightModel','Open a logbook row to view its track');
  $('mapEmpty').hidden=false;txt('mapEmpty',message);
  $('timeline').min='0';$('timeline').max='1';$('timeline').value='0';
  renderRows();renderPlayback();
}
function fitTrack(){
  if(!loaded)return;
  const view=trackView(loaded.points,$('map').clientWidth,$('map').clientHeight);
  if(view)map.setView(...view);
}
async function loadTrack(id,manual=false){
  clearTrack('Loading recorded observations…');selection=id;renderRows();
  const token=++trackToken;trackController=new AbortController();
  try{
    const data=demo?synthetic.find(t=>t.session.id===id):await requestJSON('api/history/track?'+new URLSearchParams({id:String(id)}),trackController);
    if(token!==trackToken)return;
    if(!validTrack(data)||data.session.id!==id)throw Error('Invalid track');
    loaded=data;trail=data.points.map(p=>({lat:p.lat,lon:p.lon,time:p.t}));playhead=data.points[0].t;
    const s=data.session;
    txt('sessionLabel',s.hex+' · '+sources(s.sources)+' · '+fmt(s.samples)+' samples');
    txt('flightTitle',s.flight||s.reg||s.hex);
    const model=aircraftName({t:s.type,r:s.reg,desc:s.description});
    txt('flightModel',[s.reg,s.type,model].filter(Boolean).join(' · '));
    $('mapEmpty').hidden=true;
    $('timeline').min=String(trail[0].time);$('timeline').max=String(trail.at(-1).time);
    $('timeline').value=String(playhead);
    fitTrack();renderPlayback();
    if(manual&&matchMedia('(max-width:1050px)').matches)$('replayPanel').scrollIntoView({block:'start'});
  }catch(e){
    if(token!==trackToken)return;
    clearTrack('Observation session is unavailable or has expired. Refresh the logbook.');
    txt('flightModel','Refresh the logbook to load another session.');
  }
}
function renderPlayback(){
  const d=loaded,s=d?.session,points=d?.points||[],enabled=!!points.length,multiple=points.length>1;
  for(const id of ['timeline','play','prevSample','nextSample'])$(id).disabled=!multiple;
  $('exportTrack').disabled=!enabled;$('fit').disabled=!enabled;
  if(!enabled){
    for(const id of ['replayClock','startTime','endTime','altitude','groundSpeed','distance','rssi','pointSource','sampleCount'])txt(id,'—');
    txt('observationNote','No session selected');map.setData([],null,null,[]);drawProfile();return;
  }
  const obs=observationAt(points,playhead),p=obs.point;
  $('timeline').value=String(Math.floor(playhead));
  $('timeline').setAttribute('aria-valuetext',utc(Math.floor(playhead)));
  txt('replayClock',utc(Math.floor(playhead)));
  txt('startTime',utc(points[0].t));txt('endTime',utc(points.at(-1).t));
  txt('sampleCount',(obs.index+1)+' / '+fmt(points.length)+' samples');
  txt('observationNote',!p?'Reception gap · no position':obs.age>=1?'Last observation '+elapsed(obs.age)+' earlier':'Recorded observation');
  txt('altitude',p?.ground?'Ground':value(p?.alt_ft,'alt'));txt('groundSpeed',value(p?.gs_kt,'speed'));
  txt('distance',value(p?.range_km,'dist',1));txt('rssi',finite(p?.rssi_dbfs)?fmt(p.rssi_dbfs,1)+' dBFS':'—');
  txt('pointSource',p?SOURCE_NAMES[p.source]||p.source:'—');
  const markers=p?[{hex:s.hex,flight:s.flight||s.reg,r:s.reg,t:s.type,desc:s.description,lat:p.lat,lon:p.lon,position:true,
    seen_pos:0,track:p.track,altitude:p.ground?'ground':p.alt_ft,source:SOURCE_NAMES[p.source]||'Other'}]:[];
  map.setData(markers,null,s.hex,trail);drawProfile();
}
function seek(time){
  if(!loaded)return;
  pause();playhead=clamp(Number(time),trail[0].time,trail.at(-1).time);
  renderPlayback();
}
function tick(now){
  if(!playing||!loaded)return;
  playhead=advanceTime(playhead,now-lastTick,Number($('speed').value),trail[0].time,trail.at(-1).time);
  lastTick=now;
  if(now-lastPaint>=110||playhead>=trail.at(-1).time){lastPaint=now;renderPlayback()}
  if(playhead>=trail.at(-1).time){pause();return}
  frame=requestAnimationFrame(tick);
}
function togglePlay(){
  if(!loaded||trail.length<2)return;
  if(playing){pause();return}
  if(playhead>=trail.at(-1).time)playhead=trail[0].time;
  playing=true;lastTick=performance.now();lastPaint=0;txt('play','❚❚ Pause');frame=requestAnimationFrame(tick);
}
function stepSample(dir){
  if(!loaded)return;
  const {index}=observationAt(loaded.points,playhead);
  const target=dir>0?index+1:Math.max(0,index-(playhead===loaded.points[index]?.t?1:0));
  seek(loaded.points[clamp(target,0,loaded.points.length-1)].t);
}
function profileGeometry(){
  const canvas=$('profile'),w=canvas.clientWidth,h=canvas.clientHeight;
  return {canvas,w,h,left:51,top:15,right:13,bottom:29};
}
function drawProfile(){
  const {canvas,w,h,left,top,right,bottom}=profileGeometry();if(!w||!h)return;
  const dpr=Math.min(devicePixelRatio||1,2),ctx=canvas.getContext('2d');
  if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr)}
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
  const css=getComputedStyle(document.documentElement),ink=css.getPropertyValue('--text'),muted=css.getPropertyValue('--muted'),grid=css.getPropertyValue('--border'),accent=css.getPropertyValue('--accent');
  const points=loaded?.points||[],alts=points.map(p=>p.alt_ft).filter(finite).map(v=>converted(v,'alt',cfg.metric));
  ctx.font='10px system-ui';ctx.textBaseline='middle';
  if(!alts.length||!points.length){ctx.fillStyle=muted;ctx.textAlign='center';ctx.fillText('No recorded altitude data',w/2,h/2);return}
  const min=Math.min(0,...alts),max=Math.max(1,...alts),magnitude=10**Math.floor(Math.log10(Math.max(1,max-min)/3));
  const step=Math.max(1,Math.ceil((max-min)/3/magnitude)*magnitude),lo=Math.floor(min/step)*step,hi=Math.ceil(max/step)*step;
  const start=points[0].t,end=points.at(-1).t,span=Math.max(1,end-start);
  const x=t=>left+(w-left-right)*(t-start)/span,y=a=>top+(h-top-bottom)*(hi-a)/Math.max(1,hi-lo);
  ctx.strokeStyle=grid;ctx.fillStyle=muted;ctx.textAlign='right';ctx.lineWidth=1;
  for(let n=lo;n<=hi;n+=step){const yy=y(n);ctx.beginPath();ctx.moveTo(left,yy);ctx.lineTo(w-right,yy);ctx.stroke();ctx.fillText(fmt(n),left-6,yy)}
  ctx.fillText(units(cfg.metric).alt,left-6,5);
  ctx.textAlign='center';
  for(let i=0;i<3;i++){const t=start+span*i/2;ctx.fillText(clock(t).slice(0,5),x(t),h-10)}
  ctx.strokeStyle=accent;ctx.lineWidth=2;ctx.beginPath();let last=null;
  for(const p of points){
    if(!finite(p.alt_ft)){last=null;continue}
    const xx=x(p.t),yy=y(converted(p.alt_ft,'alt',cfg.metric));
    if(last===null||p.t-last>90)ctx.moveTo(xx,yy);else ctx.lineTo(xx,yy);last=p.t;
  }
  ctx.stroke();ctx.strokeStyle=ink;ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(x(playhead),top);ctx.lineTo(x(playhead),h-bottom);ctx.stroke();
  const point=observationAt(points,playhead).point;
  if(point&&finite(point.alt_ft)){ctx.fillStyle=ink;ctx.beginPath();ctx.arc(x(point.t),y(converted(point.alt_ft,'alt',cfg.metric)),3.5,0,Math.PI*2);ctx.fill()}
}
function download(contents,name){
  const blob=new Blob([contents],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
$('filters').onsubmit=e=>{e.preventDefault();loadList(true)};
$('period').onchange=$('source').onchange=()=>loadList(true);
$('refresh').onclick=()=>{loadList();loadTypes()};$('previous').onclick=()=>{if(page>1){page--;loadList()}};
$('next').onclick=()=>{if(listing&&page*listing.page_size<listing.total){page++;loadList()}};
$('exportLog').onclick=()=>{if(listing)download(logbookCSV(listing.sessions,demo),'skyscope-logbook-'+(demo?'demo-':'')+new Date().toISOString().slice(0,10)+'.csv')};
$('exportTrack').onclick=()=>{if(loaded)download(trackCSV(loaded,demo),'skyscope-track-'+(demo?'demo-':'')+loaded.session.id+'.csv')};
$('play').onclick=togglePlay;$('timeline').oninput=e=>seek(e.target.value);
$('prevSample').onclick=()=>stepSample(-1);$('nextSample').onclick=()=>stepSample(1);
$('mapBase').onchange=e=>{base=e.target.value;theme()};
$('units').onclick=()=>{cfg.metric=!cfg.metric;persist();theme()};
$('theme').onclick=()=>{cfg.theme=cfg.theme==='light'?'dark':'light';persist();theme()};
$('zoomIn').onclick=()=>map.zoomAt(1);$('zoomOut').onclick=()=>map.zoomAt(-1);$('fit').onclick=fitTrack;
$('profile').onclick=e=>{if(!loaded)return;const {canvas,w,left,right}=profileGeometry(),r=canvas.getBoundingClientRect();
  const f=clamp((e.clientX-r.left-left)/Math.max(1,w-left-right),0,1);seek(trail[0].time+f*(trail.at(-1).time-trail[0].time))};
new ResizeObserver(drawProfile).observe($('profile'));
document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()});
let discovery=null,discoveryRequest=null;
function showTypes(){
  const list=$('typeList'),mode=$('typeMode').value;
  list.replaceChildren();
  if(!discovery)return;
  const rows=discovery.types.filter(row=>mode==='all'||row[mode]);
  const rare=discovery.types.filter(row=>row.rare).length;
  const fresh=discovery.types.filter(row=>row.recent).length;
  txt('typeCount',fresh+' first seen in 24 h · '+(discovery.days>=3?rare+' rare locally':'building baseline'));
  txt('typeHelp',discovery.days+' UTC recording days · '+rows.length+' types shown'+(discovery.truncated?' · newest 4,096 types only':''));
  if(!rows.length)list.append(document.createTextNode(mode==='rare'&&discovery.days<3?
    'Rarity needs recordings on at least three UTC dates.':'No matching types in retained history.'));
  for(const row of rows){
    const button=document.createElement('button'),title=document.createElement('strong');
    const stats=document.createElement('small'),first=document.createElement('small');
    title.textContent=[row.type,aircraftFamily(row.type)?.name].filter(Boolean).join(' · ');
    stats.textContent=[row.recent?'First in 24 h':'',row.rare?'Rare locally':'',
      row.sessions+' session'+(row.sessions===1?'':'s')].filter(Boolean).join(' · ');
    first.textContent='First · '+utc(row.first);
    button.append(title,stats,first);
    button.onclick=()=>{
      $('period').value='30d';$('source').value='all';$('search').value='type:'+row.type;
      loadList(true);$('filters').scrollIntoView({block:'nearest'});
    };
    list.append(button);
  }
}
async function loadTypes(){
  discoveryRequest?.abort();
  const controller=discoveryRequest=new AbortController();
  try{
    const next=demo?{days:1,types:synthetic.map(({session:s})=>({type:s.type,sessions:1,first:s.first,
      last:s.last,recent:true,rare:false}))}:await requestJSON('api/history/types',controller);
    if(discoveryRequest!==controller)return;
    discovery=next;showTypes();
  }catch{
    if(discoveryRequest!==controller)return;
    discovery=null;showTypes();txt('typeCount','History unavailable');txt('typeHelp','Enable the local history collector.');
  }
}
$('typeMode').onchange=showTypes;
loadTypes();
theme();loadList(true);

document.getElementById('stationsLink').href='stations.html'+(new URLSearchParams(location.search).get('demo')==='1'?'?demo=1&grid=1':'');
