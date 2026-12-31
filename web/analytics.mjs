import {finite,coord,converted,units,clamp,project,destination} from './core.mjs';
import {RadarMap} from './map.mjs';
import {TerrainLayer} from './terrain.mjs';
import {BAND_KEYS,BAND_COLORS,bandNames,maximum,latest,chartExtent,chartSegments,polarScale,demoAnalytics} from './analytics-core.mjs';

const $=id=>document.getElementById(id);
const qs=new URLSearchParams(location.search),demo=qs.get('demo')==='1',storage='skyscope1090.settings.v1';
let cfg={theme:'dark',metric:false,font:13,name:'',base:'openfree'};
try{cfg={...cfg,...JSON.parse(localStorage.getItem(storage)||'{}')}}catch{}
let coverageBase=qs.get('grid')==='1'?'grid':(['openfree','osm','grid'].includes(cfg.base)?cfg.base:'openfree');
let data=null,controller=null,requestId=0,timer=null,initialStation=null,lastFilter=null;
const map=new RadarMap($('map'),$('mapCanvas'),()=>{},()=>updateAttribution());
const terrain=new TerrainLayer(map);
const chartNodes=[];
const colors=()=>cfg.theme==='light'?['#006d66','#9b4a07','#3156b5','#8351a9','#526477']:['#49e0c1','#f3b85c','#8cabff','#c6a6ff','#a7bacd'];
const fmt=(n,d=0)=>finite(n)?n.toLocaleString('en-US',{maximumFractionDigits:d,minimumFractionDigits:d}):'—';
const txt=(id,v)=>$(id).textContent=v??'—';
const shortTime=t=>new Date(t*1000).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
const fullTime=t=>finite(t)?new Date(t*1000).toLocaleString([], {dateStyle:'medium',timeStyle:'short'}):'—';
const dist=v=>finite(v)?fmt(converted(v,'dist',cfg.metric),0)+' '+units(cfg.metric).dist:'—';
const withUnit=(v,u,d=1)=>finite(v)?fmt(v,d)+' '+u:'—';
const last=key=>data?.stats?.at(-1)?.[key]??null;
const filter=()=>({period:$('range').value,source:$('coverageSource').value,band:$('coverageBand').value});

function persist(){
  try{const old=JSON.parse(localStorage.getItem(storage)||'{}');localStorage.setItem(storage,JSON.stringify({...old,theme:cfg.theme,metric:cfg.metric}))}catch{}
}
function theme(){
  document.documentElement.dataset.theme=cfg.theme==='light'?'light':'dark';
  document.documentElement.style.setProperty('--font',clamp(Number(cfg.font)||13,11,18)+'px');
  if(cfg.theme==='light')document.documentElement.style.setProperty('--accent','#087f75');
  else document.documentElement.style.removeProperty('--accent');
  txt('theme',cfg.theme==='light'?'☾':'☀');txt('units',cfg.metric?'Metric · km / m':'Aviation · NM / ft');
  const names=bandNames(cfg.metric);for(const option of $('coverageBand').options)if(names[option.value])option.textContent=names[option.value];
  configureMap();render();
}
function updateAttribution(){
  const state=map.vector.state,effective=coverageBase==='openfree'?(state==='ready'?'openfree':state==='failed'?'osm':'grid'):coverageBase;
  txt('mapProviderStatus',coverageBase==='openfree'?(state==='ready'?'OpenFreeMap · Vector':state==='failed'?'Vector unavailable · OSM fallback':'Loading vector map…'):coverageBase==='osm'?'OpenStreetMap':'Offline grid');
  const a=$('attribution');a.replaceChildren();
  const link=(name,url)=>{if(a.childNodes.length)a.append(' · ');const l=document.createElement('a');l.href=url;l.target='_blank';l.rel='noopener noreferrer';l.textContent=name;a.append(l)};
  if(effective==='openfree'){link('OpenFreeMap','https://openfreemap.org/');link('© OpenMapTiles','https://openmaptiles.org/');link('Data from OpenStreetMap','https://www.openstreetmap.org/copyright')}
  else if(effective==='osm'){link('© OpenStreetMap contributors','https://www.openstreetmap.org/copyright');link('Report map issue','https://www.openstreetmap.org/fixthemap')}
  else a.append('Offline geographic grid');
}
function configureMap(){
  map.configure({wheelSpeed:cfg.wheelSpeed,base:coverageBase,theme:cfg.theme,ofmStyle:'auto',osmUrl:'https://tile.openstreetmap.org/{z}/{x}/{y}.png',metric:cfg.metric,rings:true,labels:false,trail:false});
  updateAttribution();
}
function fitCoverage(){
  const station=data?.station;if(!station||!coord(station.lat,station.lon))return;
  const max=maximum(data.coverage.polar,'max_km')||100;
  const center=project(station.lat,station.lon,0),pts=[0,90,180,270].map(a=>project(...destination(station.lat,station.lon,Math.max(max,30),a),0));
  const dx=Math.max(...pts.map(p=>Math.min(Math.abs(p[0]-center[0]),256-Math.abs(p[0]-center[0]))),.01);
  const dy=Math.max(...pts.map(p=>Math.abs(p[1]-center[1])),.01);
  const z=Math.floor(Math.log2(Math.min(Math.max(100,$('map').clientWidth-50)/(dx*2),Math.max(100,$('map').clientHeight-45)/(dy*2))));
  map.setView(station.lat,station.lon,clamp(z,2,12));
}
function surface(canvas){
  const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h)return null;
  const dpr=Math.min(devicePixelRatio||1,2),ctx=canvas.getContext('2d');
  if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr)}
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
  const css=getComputedStyle(document.documentElement);
  return {ctx,w,h,text:css.getPropertyValue('--text').trim(),muted:css.getPropertyValue('--muted').trim(),border:css.getPropertyValue('--border').trim()};
}
function drawPolar(){
  const s=surface($('polar'));if(!s)return;
  const {ctx,w,h,text,muted,border}=s,rows=data?.coverage?.polar||[],max=maximum(rows,'max_km'),scale=polarScale(max,cfg.metric);
  const cx=w/2,cy=h/2,r=Math.max(15,Math.min(w,h)/2-36),palette=BAND_COLORS[cfg.theme==='light'?'light':'dark'];
  ctx.font='11px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';
  for(let i=1;i<=4;i++){const rr=r*i/4;ctx.strokeStyle=border;ctx.lineWidth=1;ctx.beginPath();ctx.arc(cx,cy,rr,0,Math.PI*2);ctx.stroke();ctx.fillStyle=muted;ctx.fillText(fmt(scale.unitMax*i/4,scale.unitMax%4===0?0:1),cx+rr-15,cy-7)}
  for(let i=0;i<8;i++){const a=i*Math.PI/4-Math.PI/2;ctx.strokeStyle=border;ctx.beginPath();ctx.moveTo(cx,cy);ctx.lineTo(cx+Math.cos(a)*r,cy+Math.sin(a)*r);ctx.stroke();ctx.fillStyle=text;ctx.fillText(['N','NE','E','SE','S','SW','W','NW'][i],cx+Math.cos(a)*(r+17),cy+Math.sin(a)*(r+17))}
  // An arc represents the maximum within one sector; absent sectors stay blank.
  for(const row of rows){if(!finite(row.max_km)||!palette[row.band])continue;
    const rr=Math.max(2,row.max_km/scale.km*r),a=(row.sector*10-90)*Math.PI/180;
    ctx.strokeStyle=palette[row.band];ctx.globalAlpha=.92;ctx.lineWidth=3.0;ctx.lineCap='round';ctx.beginPath();ctx.arc(cx,cy,rr,a+.015,a+10*Math.PI/180-.015);ctx.stroke();
  }
  ctx.globalAlpha=1;
  if(!rows.length){ctx.fillStyle=muted;ctx.font='12px system-ui';ctx.fillText('No observed positions',cx,cy)}
  ctx.font='10px system-ui';ctx.fillStyle=muted;ctx.fillText(units(cfg.metric).dist,cx,cy+r+31);
  const l=$('polarLegend');l.replaceChildren();const names=bandNames(cfg.metric),b=$('coverageBand').value;
  for(const key of BAND_KEYS.filter(x=>b==='all'||x===b)){const span=document.createElement('span'),i=document.createElement('i');i.style.background=palette[key];span.append(i,names[key]);l.append(span)}
  txt('polarMax',dist(max));txt('polarSubtitle',($('coverageSource').value==='adsb'?'ADS-B':'MLAT')+' · maximum per 10° sector');
}

const charts=[
 {title:'Message rate',description:'All sources vs local SDR',unit:'msg/s',rows:'stats',series:[['rate','All sources'],['local_rate','Local SDR']],zero:true},
 {title:'Strong signals',description:'Local accepted messages above −3 dBFS',unit:'%',rows:'stats',series:[['strong_pct','Strong share']],zero:true,minSpan:1,percent:true},
 {title:'SDR gain',description:'Reported current gain · average in larger buckets',unit:'dB',rows:'stats',series:[['gain','Gain'],['gain_min','Min'],['gain_max','Max']],minSpan:3},
 {title:'Signal & noise',description:'Local interval mean RSSI, noise and peak',unit:'dBFS',rows:'stats',series:[['signal','Mean signal'],['noise','Noise'],['peak','Peak']],minSpan:5},
 {title:'Estimated frequency error',description:'Decoder-reported oscillator estimate',unit:'ppm',rows:'stats',series:[['ppm','Estimated PPM']],minSpan:1},
 {title:'Aircraft received',description:'Mean concurrent aircraft per time bucket',unit:'aircraft',rows:'traffic',series:[['total','All'],['adsb','ADS-B'],['mlat','MLAT'],['positioned','Fresh position'],['mode_s','Mode-S']],zero:true},
 {title:'Observed range',description:'Maximum sampled distance per bucket (not a radio horizon)',unit:'dist',rows:'traffic',series:[['max_adsb','ADS-B'],['max_mlat','MLAT']],zero:true},
 {title:'Dropped SDR blocks',description:'Decoder-reported dropped sample blocks',unit:'blocks',rows:'stats',series:[['dropped','Dropped blocks']],zero:true}
];
function initCharts(){
  for(const c of charts){
    const card=document.createElement('article');card.className='analysis-card chart-card';
    const head=document.createElement('div');head.className='analysis-card-head';
    const desc=document.createElement('div'),h=document.createElement('h3'),small=document.createElement('small'),value=document.createElement('span');h.textContent=c.title;small.textContent=c.description;desc.append(h,small);value.className='small-tag';head.append(desc,value);
    const legend=document.createElement('div');legend.className='plot-legend';const canvas=document.createElement('canvas');canvas.className='history-chart';canvas.setAttribute('aria-label',c.title+' time series');
    const readout=document.createElement('div');readout.className='chart-value';
    card.append(head,legend,canvas,readout);$('chartGrid').append(card);
    const node={c,canvas,legend,value,readout,hover:null};chartNodes.push(node);
    canvas.addEventListener('pointermove',e=>{if(!data)return;const rect=canvas.getBoundingClientRect();const f=clamp((e.clientX-rect.left-53)/Math.max(1,rect.width-67),0,1);node.hover=data.since+(data.now-data.since)*f;drawChart(node)});
    canvas.addEventListener('pointerleave',()=>{node.hover=null;drawChart(node)});
  }
}
function drawChart(node){
  const {c,canvas,value,legend,readout}=node,s=surface(canvas);if(!s)return;
  const {ctx,w,h,muted,border}=s,raw=data?.[c.rows]||[],cols=colors();
  const convert=v=>c.unit==='dist'?converted(v,'dist',cfg.metric):v;
  const unit=c.unit==='dist'?units(cfg.metric).dist:c.unit;
  const rows=raw.map(r=>({...r,...Object.fromEntries(c.series.map(([key])=>[key,convert(r[key])]))}));
  const keys=c.series.map(x=>x[0]),bucket=data?.bucket||60;
  let [ymin,ymax]=chartExtent(rows,keys,{zero:c.zero,minSpan:c.minSpan||1});
  if(c.percent){ymin=0;ymax=Math.min(100,Math.max(1,ymax))}
  if(ymax<=ymin)ymax=ymin+1;
  const since=data?.since||Date.now()/1000-86400,end=data?.now||Date.now()/1000,x0=53,y0=11,ww=Math.max(1,w-x0-14),hh=Math.max(1,h-y0-28);
  const px=t=>x0+(t-since)/Math.max(1,end-since)*ww,py=v=>y0+(ymax-v)/(ymax-ymin)*hh;
  ctx.font='10px system-ui';ctx.textAlign='right';ctx.textBaseline='middle';ctx.fillStyle=muted;ctx.strokeStyle=border;ctx.lineWidth=1;
  for(let i=0;i<=4;i++){const v=ymin+(ymax-ymin)*i/4,y=py(v);ctx.beginPath();ctx.moveTo(x0,y);ctx.lineTo(w-14,y);ctx.stroke();ctx.fillText(fmt(v,Math.abs(ymax-ymin)<10?1:0),x0-6,y)}
  const tickLabel=t=>end-since>172800?new Date(t*1000).toLocaleDateString([], {month:'short',day:'numeric'}):shortTime(t);
  ctx.textBaseline='top';
  for(let i=0;i<4;i++){const t=since+(end-since)*i/3,x=px(t);ctx.textAlign=i===0?'left':i===3?'right':'center';ctx.fillText(tickLabel(t),x,y0+hh+7)}
  ctx.save();ctx.beginPath();ctx.rect(x0,y0,ww,hh);ctx.clip();
  let any=false;
  for(const [i,[key]] of c.series.entries()){
    if(!rows.some(r=>finite(r[key])))continue;any=true;
    ctx.strokeStyle=cols[i%cols.length];ctx.fillStyle=ctx.strokeStyle;ctx.lineWidth=i===0?1.8:1.35;
    for(const segment of chartSegments(rows,key,bucket)){
      ctx.beginPath();for(const [j,row] of segment.entries()){const x=px(row.time),y=py(row[key]);if(j)ctx.lineTo(x,y);else ctx.moveTo(x,y)}ctx.stroke();
      if(segment.length===1){const p=segment[0];ctx.beginPath();ctx.arc(px(p.time),py(p[key]),2.4,0,Math.PI*2);ctx.fill()}
    }
  }
  let hovered=null;
  if(node.hover!==null&&rows.length){
    hovered=rows.reduce((best,row)=>Math.abs(row.time-node.hover)<Math.abs(best.time-node.hover)?row:best,rows[0]);
    if(Math.abs(hovered.time-node.hover)>bucket*1.6)hovered=null;
    if(hovered){ctx.strokeStyle=muted;ctx.lineWidth=1;ctx.setLineDash([3,3]);ctx.beginPath();ctx.moveTo(px(hovered.time),y0);ctx.lineTo(px(hovered.time),y0+hh);ctx.stroke();ctx.setLineDash([])}
  }
  ctx.restore();
  if(!any){ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle=muted;ctx.font='12px system-ui';ctx.fillText('No recorded data',x0+ww/2,y0+hh/2)}
  legend.replaceChildren();
  for(const [i,[key,label]] of c.series.entries()){const span=document.createElement('span'),dot=document.createElement('i');dot.style.background=cols[i%cols.length];span.append(dot,label);legend.append(span)}
  value.textContent=withUnit(latest(rows,keys[0]),unit,c.unit==='%'||c.unit==='ppm'?2:c.unit==='dist'||c.unit==='aircraft'||c.unit==='blocks'?0:1);
  readout.textContent=hovered?fullTime(hovered.time)+' · '+c.series.map(([k,label])=>label+': '+withUnit(hovered[k],unit,c.unit==='%'||c.unit==='ppm'?2:1)).join('  ·  '):
    node.hover!==null?'No sample near this time':any?'Move over the chart to inspect an interval':'Measurements are not reported or not yet collected.';
}
function weatherStation(){
  const select=$('wxHistoryStation'),selected=select.value;
  const sites=new Map((data?.weather||[]).map(r=>[r.station,r.name]));
  select.replaceChildren();
  for(const [code,name] of sites)select.add(new Option(name+' · '+code,code));
  select.hidden=!sites.size;
  if(sites.has(selected))select.value=selected;
  else if(sites.size)select.value=data.weather.at(-1).station;
  drawWeatherPlot();
}

function drawWeatherPlot(){
  const canvas=$('wxPlot'),s=surface(canvas);
  if(!s)return;
  const {ctx,w,h,text,muted,border}=s;
  const records=(data?.weather||[]).filter(r=>r.station===$('wxHistoryStation').value);
  const range='Max ADS-B range ('+units(cfg.metric).dist+')';
  const [x,y,xName,yName]={
    temp:['temp','range_km','Temperature (°C)',range],
    humidity:['humidity','signal','Humidity (%)','Mean signal (dBFS)'],
    rain:['rain','rate','Rainfall (mm)','Messages / second'],
    pressure:['pressure','range_km','Pressure (hPa)',range],
    ppm:['temp','ppm','Temperature (°C)','Estimated PPM']
  }[$('wxPair').value];
  const points=records.filter(r=>finite(r[x])&&finite(r[y])).map(r=>({
    time:r.time,x:r[x],y:y==='range_km'?converted(r[y],'dist',cfg.metric):r[y]
  }));
  const detail=points.length?'Select a point for the observation time and values':'';
  txt('wxReadout',detail);
  txt('wxSamples',fmt(points.length)+' paired observations'+(records.length?' · '+records[0].period+' min intervals':''));
  canvas.onpointermove=canvas.onpointerdown=null;
  ctx.font='12px system-ui';ctx.textAlign='center';ctx.fillStyle=muted;
  if(!points.length){
    ctx.fillText(records.length?'No overlapping measurements for this pair':'Waiting for weather and receiver history',w/2,h/2,w-18);
    return;
  }
  const limits=k=>{
    let lo=Infinity,hi=-Infinity;
    for(const p of points){lo=Math.min(lo,p[k]);hi=Math.max(hi,p[k])}
    const pad=(hi-lo)*.08||.5;
    return [lo-pad,hi+pad];
  };
  const [x0,x1]=limits('x'),[y0,y1]=limits('y'),left=64,right=w-26,base=h-44,top=32;
  const X=v=>left+(right-left)*(v-x0)/(x1-x0),Y=v=>base-(base-top)*(v-y0)/(y1-y0);
  ctx.fillStyle=text;ctx.fillText(xName,w/2,h-4);
  ctx.textAlign='left';ctx.fillText(yName,5,18);
  ctx.fillStyle=muted;ctx.strokeStyle=border;ctx.lineWidth=1;
  for(let i=0;i<=4;i++){
    const v=y0+i*(y1-y0)/4;
    ctx.beginPath();ctx.moveTo(left,Y(v));ctx.lineTo(right,Y(v));ctx.stroke();
    ctx.textAlign='right';ctx.fillText(fmt(v,y1-y0<1?3:1),left-6,Y(v)+4);
  }
  ctx.textAlign='center';
  const n=Math.max(2,Math.floor((right-left)/86));
  for(let i=0;i<=n;i++){
    const v=x0+i*(x1-x0)/n;
    ctx.fillText(fmt(v,x1-x0<1?2:1),X(v),base+17);
  }
  ctx.fillStyle=colors()[0];ctx.globalAlpha=points.length>250?.38:.82;
  for(const p of points){
    ctx.beginPath();ctx.arc(X(p.x),Y(p.y),points.length>250?2.4:3.5,0,Math.PI*2);ctx.fill();
  }
  ctx.globalAlpha=1;
  canvas.onpointerdown=canvas.onpointermove=e=>{
    const rect=canvas.getBoundingClientRect();
    let closest=null,distance=18;
    for(const p of points){
      const d=Math.hypot(X(p.x)+rect.left-e.clientX,Y(p.y)+rect.top-e.clientY);
      if(d<distance){distance=d;closest=p}
    }
    txt('wxReadout',closest?fullTime(closest.time)+' · '+xName+' '+fmt(closest.x,1)+' · '+yName+' '+fmt(closest.y,2):detail);
  };
}
$('wxPair').onchange=$('wxHistoryStation').onchange=drawWeatherPlot;

function render(){
  const d=data,stats=d?.stats||[],traffic=d?.traffic||[],cov=d?.coverage;
  txt('kpiRate',withUnit(last('rate'),'msg/s',0));txt('kpiGain',withUnit(last('gain'),'dB'));
  txt('kpiStrong',withUnit(last('strong_pct'),'%',2));txt('strongSummary',finite(last('strong_rate'))?withUnit(last('strong_rate'),'msg/s')+' · local':'Local accepted messages');
  txt('kpiNoise',withUnit(last('noise'),'dBFS'));txt('kpiRange',dist(maximum(traffic,'max_adsb')));
  txt('kpiAircraft',fmt(maximum(traffic,'peak_total')));txt('gainSummary',d?.bucket>60?'Mean of reported gains':'Latest recorded gain');
  txt('historySubtitle',d?'Chart buckets: '+(d.bucket/60)+' min · '+stats.reduce((n,r)=>n+(r.samples||0),0).toLocaleString()+' completed receiver intervals':'Recorded intervals · missing measurements remain gaps');
  txt('rangeDescription',d?fullTime(d.since)+' – '+fullTime(d.now):'Historical reception and coverage');
  txt('retention',d?'Retention: '+d.retention_days+'d receiver · '+d.coverage_days+'d coverage (row cap)':'History stays on this receiver');
  $('export').disabled=!stats.length&&!traffic.length;
  const station=d?.station&&coord(d.station.lat,d.station.lon)?{lat:d.station.lat,lon:d.station.lon}:null;
  terrain.sync(cfg,station);
  map.setData([],station,null,[]);map.setCoverage(cov?.cells||[],cov?.grid||.1);
  $('heatEmpty').hidden=!!cov?.cells?.length;txt('heatEmpty',!station?'Receiver coordinates or coverage not available':'No coverage observations for this filter yet');
  txt('heatSubtitle',cov?fmt(cov.hits)+' position samples · '+fmt(cov.cells.length)+' cells':'Density of sampled positions · 0.1° cells');
  txt('heatMaximum',cov?.cells?.length?'Max '+fmt(maximum(cov.cells,'hits'))+'/cell':'—');
  const source=$('coverageSource').value;
  txt('coverageNote',(source==='adsb'?'ADS-B positions from the decoder; remote network-fed positions may be included (not confirmed local RF reception).':'MLAT positions show multilateration availability, not antenna range.')+
    ' Counts are sampled reports, not unique aircraft. 0.1° cells; observations within 1,000 km. '+(cov?.first_hour!==null&&finite(cov?.first_hour)?'Coverage available from '+fullTime(cov.first_hour)+'. ':'Hourly coverage aggregates; no observations yet. ')+(station&&finite(d?.station?.last_seen)&&d.now-d.station.last_seen>120?'Last coverage-site position: '+fullTime(d.station.last_seen)+'. ':'')+(cov?.truncated?'Map capped to highest-density cells. ':'')+(d&&d.period==='30d'&&d.coverage_days<30?'Coverage retention is shorter than this interval.':''));
  const changes=d?.gain_changes||[],body=$('gainRows');body.replaceChildren();
  txt('gainChangeCount',changes.length===50?'50 most recent':fmt(changes.length)+' changes');
  if(!changes.length){const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=5;td.textContent='No observed gain changes for this period.';tr.append(td);body.append(tr)}
  for(const r of changes){const tr=document.createElement('tr'),delta=r.new_gain-r.previous_gain;
    for(const v of [fullTime(r.time),withUnit(r.previous_gain,'dB'),withUnit(r.new_gain,'dB'),(delta>0?'+':'')+withUnit(delta,'dB'),fmt(r.observation_gap/60,1)+' min'+(r.observation_gap>180?' · data gap':'')]){const td=document.createElement('td');td.textContent=v;tr.append(td)}body.append(tr)}
  drawPolar();chartNodes.forEach(drawChart);weatherStation();
}
function report(){
  const d=data,now=Date.now()/1000;
  let text='Waiting for history',kind='offline';
  if(demo){text='DEMO · synthetic history';kind='live'}
  else if(d?.collector_error){text='Collector error · see journal';kind='offline'}
  else if(d&&finite(d.last_data)&&now-d.last_data<90&&d.storage?.pending){text='Recording · save every '+d.storage.commit_s+' s';kind='live'}
  else if(d&&finite(d.last_poll)&&now-d.last_poll<90&&(finite(d.last_stats)&&now-d.last_stats<180||finite(d.last_traffic)&&now-d.last_traffic<120)){text='Recording · local history';kind='live'}
  else if(d&&finite(d.last_poll)&&now-d.last_poll<90)text='Collector running · awaiting decoder data';
  else if(d)text='Collector inactive or history stale';
  txt('collectorStatus',text);$('statusDot').className='status-dot '+kind;
  const note=demo?'Synthetic demo only. No live aircraft data or real receiver history.':d?.collector_error?'The history collector reported an error. Existing recorded data is retained.':d&&!d.stats.length&&!d.traffic.length?'No history recorded for this time range yet. Measurements appear after the next database save.':null;
  $('banner').hidden=!note;txt('banner',note||'');
}
async function load(resetView=false){
  clearTimeout(timer);const id=++requestId;controller?.abort();controller=new AbortController();
  const f=filter();const key=f.period+'|'+f.source+'|'+f.band;
  $('refresh').disabled=true;
  const activeController=controller,timeout=setTimeout(()=>activeController.abort(),9000);
  try{
    let next;
    if(demo)next=demoAnalytics(f.period,f.source,f.band);
    else{const response=await fetch('api/analytics?'+new URLSearchParams(f),{cache:'no-store',signal:activeController.signal});
      if(!response.ok){let msg='Analytics unavailable';try{msg=(await response.json()).error||msg}catch{}throw Error(msg)}
      next=await response.json()}
    if(id!==requestId)return;
    data=next;report();render();
    const site=next.station?next.station.lat+','+next.station.lon:null;
    if(site&&(resetView||site!==initialStation||key!==lastFilter))fitCoverage();
    initialStation=site;lastFilter=key;
  }catch(e){
    if(id!==requestId)return;
    $('banner').hidden=false;txt('banner',(e.name==='AbortError'?'Analytics request timed out':e.message||'Analytics unavailable')+(data?' · showing previously loaded history.':'. Live traffic continues separately.'));
    txt('collectorStatus','History unavailable');$('statusDot').className='status-dot offline';if(!data)render();
  }finally{clearTimeout(timeout);if(id===requestId){$('refresh').disabled=false;timer=setTimeout(()=>load(),60000)}}
}
function csv(){
  if(!data)return;
  const statKeys=['rate','local_rate','strong_rate','strong_pct','accepted','strong_count','signal','noise','peak','gain','gain_min','gain_max','ppm','dropped'];
  const trafficKeys=['total','positioned','adsb','mlat','mode_s','max_adsb','max_mlat','peak_total'];
  const rows=new Map();
  for(const r of data.stats)rows.set(r.time,{...r,receiver_samples:r.samples});
  for(const r of data.traffic)rows.set(r.time,{...rows.get(r.time),...r,traffic_samples:r.samples});
  const header=['mode','bucket_utc','bucket_seconds','receiver_samples','traffic_samples',...statKeys,...trafficKeys.map(k=>k.startsWith('max_')?k+'_km':k)];
  const lines=[header.join(','),...[...rows.entries()].sort((a,b)=>a[0]-b[0]).map(([t,r])=>[demo?'DEMO_SYNTHETIC':'LOCAL_HISTORY',new Date(t*1000).toISOString(),data.bucket,r.receiver_samples??'',r.traffic_samples??'',...statKeys.map(k=>r[k]??''),...trafficKeys.map(k=>r[k]??'')].join(','))];
  const blob=new Blob([lines.join('\r\n')],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='skyscope-analytics-'+(demo?'demo-':'')+data.period+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
$('liveLink').href='/'+(demo?'?demo=1'+(qs.get('grid')==='1'?'&grid=1':''):'');
$('gainLink').href='gain.html'+(demo?'?demo=1'+(qs.get('grid')==='1'?'&grid=1':''):'');
$('healthLink').href='health.html'+(demo?'?demo=1'+(qs.get('grid')==='1'?'&grid=1':''):'');
$('historyLink').href='history.html'+(demo?'?demo=1'+(qs.get('grid')==='1'?'&grid=1':''):'');
txt('stationName',demo?'Demo receiver':cfg.name||'Local receiver');$('coverageBase').value=coverageBase;
$('coverageBase').onchange=e=>{coverageBase=e.target.value;configureMap()};
$('theme').onclick=()=>{cfg.theme=cfg.theme==='light'?'dark':'light';persist();theme()};
$('units').onclick=()=>{cfg.metric=!cfg.metric;persist();theme()};
for(const id of ['range','coverageSource','coverageBand'])$(id).onchange=()=>load(true);
$('refresh').onclick=()=>load();$('export').onclick=csv;
$('zoomIn').onclick=()=>map.zoomAt(1);$('zoomOut').onclick=()=>map.zoomAt(-1);$('home').onclick=fitCoverage;
initCharts();
const observer=new ResizeObserver(()=>{drawPolar();chartNodes.forEach(drawChart);drawWeatherPlot()});observer.observe($('wxPlot'));observer.observe($('polar'));chartNodes.forEach(n=>observer.observe(n.canvas));
theme();terrain.load(demo,demo?{lat:50,lon:8}:null);load(true);

document.getElementById('stationsLink').href='stations.html'+(new URLSearchParams(location.search).get('demo')==='1'?'?demo=1&grid=1':'');
