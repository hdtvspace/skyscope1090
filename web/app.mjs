import {LayerCenter,layerSource} from './layers.mjs';
import {MapTools} from './navigation.mjs';
import {setupSpotting} from './spotting.mjs';
import {SessionTracks,trailSettings,recentFix,validBookmarks,maxBookmarks} from './airspace.mjs';
import {setupFlightIDs,flightIDEntry} from './flight-ids.mjs';
import {WeatherCenter} from './weather.mjs';
import {AIRCRAFT_DATA_CREDITS,aircraftFamily,germanUltralight,matchesAircraftSearch,isGroundStation,groundVehicle,isAircraft,matchesTargetFilter,finite,coord,normalize,stats,units,converted,sortAircraft,clamp,ADSB_COLORS,automaticAdsbColor,resolveAdsbColor,MLAT_COLORS,automaticMlatColor,resolveMlatColor,ALTITUDE_BANDS,markerProfile,markerColors,markerFill,markerHeading,displayType,iconScale,trafficMatches} from './core.mjs';
import {vectorBase,vectorStyle,safeStyleURL,OFM_STYLES} from './vector.mjs';
import {drawSymbol,updateSymbolBadge} from './aircraft.mjs';
import {RadarMap,wheelSpeed} from './map.mjs';
import {SelectionLookup,estimateLeg,aircraftName,drawItinerary} from './intelligence.mjs';
import {demo,demoDetails} from './demo.mjs';
import {TerrainLayer} from './terrain.mjs';
const $=id=>document.getElementById(id), standalone=document.documentElement.dataset.standalone==='1', storage=standalone?'skyscope1090.preview.v1':'skyscope1090.settings.v1';
const defaults={theme:'dark',metric:false,font:13,adsb:ADSB_COLORS.dark,adsbAuto:true,mlat:MLAT_COLORS.dark,mlatAuto:true,other:'#a8a6e9',accent:'#25c9ca',labels:true,smartLabels:true,rings:true,trailMode:'selected',trailMinutes:5,routeLine:true,name:'',lat:null,lon:null,poll:1,base:'openfree',ofmStyle:'auto',omtStyle:'',omtDark:'',omtAttribution:'',iconSize:100,wheelSpeed:100,colorMode:'source',sidebarHidden:false,osmUrl:'https://tile.openstreetmap.org/{z}/{x}/{y}.png',attribution:'',esriKey:'',aipKey:'',aip:false,rain:false,radarSource:'rain',wxAirports:true,wxWind:true,wxAlerts:true,period:'last1min'};
let saved={};try{saved=JSON.parse(localStorage.getItem(storage)||'{}')||{}}catch{}let cfg={...defaults,...saved,...trailSettings(saved),adsbAuto:automaticAdsbColor(saved),mlatAuto:automaticMlatColor(saved)};
const qs=new URLSearchParams(location.search);let isDemo=standalone||qs.get('demo')==='1';if(isDemo&&qs.get('grid')==='1')Object.assign(cfg,{base:'grid',aip:false,rain:false});if(standalone)Object.assign(cfg,{base:'grid',aip:false,rain:false});
let receiver={},raw=null,rawStats=null,station=null,planes=[],filtered=[],selection=null,sort={key:'distance',dir:1},trails=new SessionTracks(),initialView=false,lastFetch=0,lastStats=0,lastReceiver=0,lastError='',timer=null,epoch=0,weather=null,weatherTimer=null,toastTimer=null,fresh=false,staleAge=null,filteredCount=0;
let advanced={type:'',minAlt:null,maxAlt:null,maxDist:null};
const map=new RadarMap($('map'),$('mapCanvas'),id=>select(id,false),()=>updateMapProvider());
const terrain=new TerrainLayer(map);
const layerCenter=new LayerCenter(map,()=>cfg,()=>isDemo,persist,mapOptions);
const wxCenter=new WeatherCenter(map,()=>cfg,()=>{persist();mapOptions()},getJSON);
const lookupSelection=new SelectionLookup(getJSON,renderDetail);
let detailKey=null, displayedInfo=null;
function persist(){try{localStorage.setItem(storage,JSON.stringify(cfg))}catch{notice('Browser storage is not available; settings are session-only.')}}
function notice(message){$('toast').textContent=message;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,4200)}
function txt(id,value){$(id).textContent=value??'—'}function number(v,dec=0){return finite(v)?v.toLocaleString('en-US',{maximumFractionDigits:dec,minimumFractionDigits:dec}):'—'}
function val(v,kind,withUnit=false){if(v==='ground')return 'Ground';if(!finite(v))return '—';const dec=kind==='vr'&&cfg.metric?1:kind==='dist'?1:0;return `${number(converted(v,kind,cfg.metric),dec)}${withUnit?' '+units(cfg.metric)[kind]:''}`}
function metric(id,v,u=''){const e=$(id);e.replaceChildren(document.createTextNode(v));if(u&&v!=='—'){const s=document.createElement('span');s.className='unit';s.textContent=u;e.append(s)}}
function getStation(){if(!isDemo&&coord(cfg.lat,cfg.lon))return {lat:cfg.lat,lon:cfg.lon};if(coord(receiver.lat,receiver.lon))return {lat:receiver.lat,lon:receiver.lon};return null}
const worldImagery='https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer';
let imageryCredits='', requestedImageryKey=null;
function refreshImageryCredits(){
  if(cfg.base!=='esri'||!cfg.esriKey||requestedImageryKey===cfg.esriKey)return;
  const key=requestedImageryKey=cfg.esriKey;
  imageryCredits='';
  getJSON(worldImagery+'?f=json&token='+encodeURIComponent(key)).then(metadata=>{
    if(requestedImageryKey!==key||typeof metadata.copyrightText!=='string')return;
    imageryCredits=metadata.copyrightText.trim();
    if(cfg.base==='esri')updateMapProvider();
  }).catch(()=>{requestedImageryKey=null});
}
function mapOptions(){
  if(standalone)Object.assign(cfg,{base:'grid',aip:false,rain:false});
  const esriUrl=cfg.esriKey?`${worldImagery}/tile/{z}/{y}/{x}?token=${encodeURIComponent(cfg.esriKey)}`:'';
  const aipUrl=cfg.aipKey?`https://api.tiles.openaip.net/api/data/openaip/{z}/{x}/{y}.png?apiKey=${encodeURIComponent(cfg.aipKey)}`:'';
  map.configure({...cfg,esriUrl,aipUrl,rainUrl:!isDemo&&cfg.rain&&weather?weather.url:''});
  $('base').value=cfg.base;
  $('aip').setAttribute('aria-pressed',String(cfg.aip));$('rain').value=!isDemo&&cfg.rain?cfg.radarSource:'off';
  $('rain').disabled=isDemo||wxCenter.data?.status==='off';
  $('colorMode').value=cfg.colorMode;layerCenter.sync();updateMapProvider();renderLegend();
}
function updateMapProvider(){
  const requested=vectorBase(cfg.base),state=map.vector.state;
  const effective=requested?(state==='ready'?cfg.base:state==='failed'?'osm':'grid'):cfg.base;
  txt('mapProviderStatus',requested?(state==='ready'?(cfg.base==='openfree'?'OpenFreeMap · Vector':'OpenMapTiles · Vector'):state==='failed'?'Vector unavailable · OSM fallback':'Loading vector map…'):'');
  $('retryMap').hidden=!(requested&&state==='failed');
  const a=$('attribution');a.replaceChildren();
  function link(label,href){if(a.childNodes.length)a.append(' · ');const l=document.createElement('a');l.href=href;l.target='_blank';l.rel='noopener noreferrer';l.textContent=label;a.append(l)}
  if(effective==='openfree'){link('OpenFreeMap','https://openfreemap.org/');link('© OpenMapTiles','https://openmaptiles.org/');link('Data from OpenStreetMap','https://www.openstreetmap.org/copyright')}
  if(effective==='openmaptiles'){link('© OpenMapTiles','https://openmaptiles.org/');link('© OpenStreetMap contributors','https://www.openstreetmap.org/copyright');if(cfg.omtAttribution)a.append(' · '+cfg.omtAttribution)}
  if(effective==='osm'){if(cfg.osmUrl===defaults.osmUrl){link('© OpenStreetMap contributors','https://www.openstreetmap.org/copyright');link('Report map issue','https://www.openstreetmap.org/fixthemap')}else a.append(cfg.attribution||'Custom map provider')}
  a.classList.toggle('imagery-attribution',effective==='esri');
  if(effective==='esri'){
    link('Powered by Esri','https://www.esri.com/');
    a.append(' · '+(imageryCredits||'Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community'));
  }
  if(cfg.aip&&cfg.aipKey){
    link('© OpenAIP','https://www.openaip.net/');
    link('CC BY-NC 4.0','https://creativecommons.org/licenses/by-nc/4.0/');
  }
  if(!isDemo&&cfg.rain&&weather){
    if(weather.source==='dwd')link('Radar · © Deutscher Wetterdienst','https://www.dwd.de/');
    else link('Weather data by RainViewer','https://www.rainviewer.com/');
  }
  if(layerCenter.visible.some(row=>row.source))link('Reference · tar1090 (historical)',layerSource);
  if(!a.childNodes.length)a.append('Offline geographic grid');
}
function renderLegend(){
  const container=$('legendItems');container.replaceChildren();
  const add=(name,fill)=>{const span=document.createElement('span'),dot=document.createElement('i');dot.className='legend-dot';dot.style.background=fill;span.append(dot,name);container.append(span)};
  if(cfg.colorMode==='altitude'){
    const u=units(cfg.metric).alt, threshold=ft=>Math.round(converted(ft,'alt',cfg.metric)).toLocaleString('en-US');
    const names=['Ground','< '+threshold(5000)+' '+u,threshold(5000)+'–'+threshold(15000),threshold(15000)+'–'+threshold(30000),'≥ '+threshold(30000)+' '+u,'Unknown'];
    ALTITUDE_BANDS.forEach((b,i)=>add(names[i],b[cfg.theme==='light'?'light':'dark']));
  }else{add('ADS-B','var(--adsb)');add('MLAT','var(--mlat)');add('Other source','var(--other)')}
}
function syncSidebar(){
  $('workspace').classList.toggle('sidebar-hidden',!!cfg.sidebarHidden);
  $('toggleTraffic').setAttribute('aria-pressed',String(!!cfg.sidebarHidden));
  $('toggleTraffic').textContent=cfg.sidebarHidden?'Show list':'Hide list';
  $('toggleTraffic').title=cfg.sidebarHidden?'Show aircraft list':'Hide aircraft list';
}
function syncFilterUnits(){
  const u=units(cfg.metric);
  document.querySelectorAll('.altUnit').forEach(el=>el.textContent=u.alt);txt('rangeUnit',u.dist);
  for(const [id,key,kind] of [['minAlt','minAlt','alt'],['maxAlt','maxAlt','alt'],['maxDist','maxDist','dist']]){
    const v=advanced[key];$(id).value=finite(v)?String(Number(converted(v,kind,cfg.metric).toFixed(3))):'';
  }
}
function filterAdvanced(){
  const get=(id,factor)=>$(id).value===''||!Number.isFinite($(id).valueAsNumber)?null:$(id).valueAsNumber*factor;
  advanced={type:$('filterType').value,minAlt:get('minAlt',cfg.metric?1/.3048:1),maxAlt:get('maxAlt',cfg.metric?1/.3048:1),maxDist:get('maxDist',cfg.metric?1:1.852)};
  txt('filterActive',Object.values(advanced).some(v=>v!==null&&v!=='')?'Active':'');
  renderTable();
}
function setKiosk(active){
  document.body.classList.toggle('kiosk',active);$('kiosk').setAttribute('aria-pressed',String(active));
  $('kiosk').title=active?'Exit kiosk (Esc)':'Kiosk mode';$('kiosk').setAttribute('aria-label',$('kiosk').title);
  $('kiosk').textContent=active?'↩':'▣';
}
function apply(){const root=document.documentElement;root.dataset.theme=cfg.theme==='light'?'light':'dark';root.style.setProperty('--adsb',resolveAdsbColor(cfg.theme,cfg.adsb,cfg.adsbAuto));root.style.setProperty('--mlat',resolveMlatColor(cfg.theme,cfg.mlat,cfg.mlatAuto));for(const c of ['other','accent'])root.style.setProperty('--'+c,/^#[a-fA-F0-9]{6}$/.test(cfg[c])?cfg[c]:defaults[c]);if(cfg.theme==='light'&&String(cfg.accent).toLowerCase()===defaults.accent)root.style.setProperty('--accent','#087f75');root.style.setProperty('--font',`${clamp(Number(cfg.font)||13,11,18)}px`);txt('units',cfg.metric?'Metric · km / m':'Aviation · NM / ft');txt('theme',cfg.theme==='dark'?'☀':'☾');$('theme').title=cfg.theme==='dark'?'Switch to light mode':'Switch to dark mode';$('period').value=cfg.period;if(!['openfree','openmaptiles','osm','esri','grid'].includes(cfg.base))cfg.base='openfree';if(cfg.base==='openmaptiles'&&(!safeStyleURL(cfg.omtStyle)||!cfg.omtAttribution))cfg.base='openfree';if(cfg.base==='esri'&&!cfg.esriKey)cfg.base='osm';if(!OFM_STYLES.includes(cfg.ofmStyle))cfg.ofmStyle='auto';if(!['source','altitude'].includes(cfg.colorMode))cfg.colorMode='source';if(cfg.aip&&!cfg.aipKey)cfg.aip=false;syncSidebar();syncFilterUnits();mapOptions();buildColumns();wxCenter.render();update();}
async function getJSON(url){const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),4500);try{const r=await fetch(url,{cache:'no-store',signal:controller.signal});if(!r.ok)throw Error(`HTTP ${r.status}`);return await r.json()}finally{clearTimeout(timeout)}}
async function poll(){const token=epoch;try{if(isDemo){const d=demo();receiver=d.receiver;raw=d.aircraft;rawStats=d.stats;lastFetch=lastStats=lastReceiver=Date.now();lastError=''}else{const now=Date.now(),jobs=[getJSON('api/aircraft').catch(()=>getJSON('data/aircraft.json'))];const doStats=now-lastStats>5000,doReceiver=now-lastReceiver>30000;if(doStats)jobs.push(getJSON('data/stats.json'));if(doReceiver)jobs.push(getJSON('data/receiver.json'));const results=await Promise.allSettled(jobs);if(token!==epoch)return;let j=0;const ar=results[j++];if(ar.status==='fulfilled'&&Array.isArray(ar.value?.aircraft)){raw=ar.value;lastFetch=Date.now();lastError=''}else lastError='Aircraft data unavailable';if(doStats){const sr=results[j++];if(sr.status==='fulfilled'){rawStats=sr.value;lastStats=Date.now()}}if(doReceiver){const rr=results[j++];if(rr.status==='fulfilled'){receiver=rr.value;lastReceiver=Date.now()}}}if(token!==epoch)return;update()}finally{if(token===epoch)timer=setTimeout(poll,clamp(Number(cfg.poll)||1,1,15)*1000)}}
function restart(){stopFollowing();map.tools.reset();epoch++;refreshHealthBadge();clearTimeout(timer);raw=null;rawStats=null;receiver={};lastFetch=lastStats=lastReceiver=0;lastError='';trails.clear();selection=null;initialView=false;terrain.load(isDemo,isDemo?demo().receiver:null);startWeather();update();poll()}
const columns=[['flight','Flight'],['source','Source'],['altitude','Alt'],['gs','GS'],['distance','Range'],['rssi','RSSI'],['vertical','V/S'],['track','Track'],['squawk','Squawk'],['t','Type'],['r','Reg'],['hex','ICAO'],['messages','Msgs'],['seen','Seen']];
function buildColumns(){const tr=$('columns');tr.replaceChildren();const u=units(cfg.metric);for(let [key,label] of columns){const th=document.createElement('th');th.scope='col';const b=document.createElement('button');const suffix={altitude:u.alt,gs:u.speed,distance:u.dist,rssi:'dBFS',vertical:u.vr,track:'°',seen:'s'}[key];b.textContent=label+(suffix?` (${suffix})`:'');if(sort.key===key){b.textContent+=sort.dir===1?' ↑':' ↓';th.setAttribute('aria-sort',sort.dir===1?'ascending':'descending')}else th.setAttribute('aria-sort','none');b.addEventListener('click',()=>{sort=sort.key===key?{key,dir:-sort.dir}:{key,dir:1};buildColumns();renderTable()});th.append(b);tr.append(th)}}
function color(a){return a.source==='ADS-B'?'var(--adsb)':a.source==='MLAT'?'var(--mlat)':a.source==='Mode-S'?'var(--mode)':'var(--other)'}
function cell(a,key){switch(key){case 'altitude':return val(a.altitude,'alt');case 'gs':return val(a.gs,'speed');case 'distance':return val(a.distance,'dist');case 'vertical':return val(a.vertical,'vr');case 'rssi':return number(a.rssi,1);case 'seen':return number(a.seen,1);case 'messages':return number(a.messages);case 'track':return finite(a.track)?number(a.track)+'°':'—';default:return a[key]??'—'}}
let following=null;
function syncFollow(){
  const target=filtered.find(a=>a.hex===selection);
  const current=fresh&&recentFix(target,Date.now()/1000-raw.now);
  if(following&&(following!==selection||!current)){
    following=null;
    notice('Follow stopped. No current visible position for this aircraft.');
  }
  map.tracked=following?target:null;
  const button=$('follow');
  button.hidden=!target||!isAircraft(target);
  button.disabled=!current;
  button.setAttribute('aria-pressed',String(!!following));
  button.textContent=following?'Stop following':current?'Follow aircraft':'Follow unavailable · no fresh position';
}
function stopFollowing(){
  if(!following)return;
  following=null;
  syncFollow();
}
map.onNavigate=stopFollowing;
map.tools=new MapTools(map,$,()=>isDemo,clearSelection);
$('follow').onclick=()=>{
  following=following?null:selection;
  syncFollow();map.request();
};

const savedViews=new Map();
function viewKey(){return storage+'.bookmarks.'+(isDemo?'demo':'live')}
function readViews(){
  const key=viewKey();
  if(!savedViews.has(key)){
    let data=[];
    try{data=validBookmarks(JSON.parse(localStorage.getItem(key)||'[]'))}catch{}
    savedViews.set(key,data);
  }
  return savedViews.get(key);
}
function storeViews(views){
  savedViews.set(viewKey(),views);
  try{localStorage.setItem(viewKey(),JSON.stringify(views));return true}
  catch{return false}
}
function displayViews(message=''){
  const list=$('viewList'),views=readViews();
  list.replaceChildren();
  txt('viewStatus',message);
  txt('viewHint',(isDemo?'Demo':'Live')+' · '+views.length+' of '+maxBookmarks+' views · stored in this browser');
  if(!views.length){
    const empty=document.createElement('li');
    empty.textContent='Save a map area to return to it later.';
    list.append(empty);
  }
  for(const view of views){
    const li=document.createElement('li'),open=document.createElement('button');
    const name=document.createElement('strong'),meta=document.createElement('small');
    open.type='button';open.className='open-view';
    name.textContent=view.name;
    meta.textContent=view.lat.toFixed(3)+'°, '+view.lon.toFixed(3)+'° · Zoom '+view.zoom.toFixed(2);
    open.append(name,meta);
    open.onclick=()=>{
      map.setView(view.lat,view.lon,view.zoom);
      initialView=true;
      $('bookmarks').close();
      map.root.focus({preventScroll:true});
    };
    const remove=document.createElement('button');
    remove.type='button';remove.textContent='Delete';
    remove.setAttribute('aria-label','Delete '+view.name);
    remove.onclick=()=>{
      if(!window.confirm('Delete the bookmark “'+view.name+'”?'))return;
      const ok=storeViews(views.filter(other=>other!==view));
      displayViews(ok?'Bookmark deleted.':'Deleted for this session only. Browser storage unavailable.');
    };
    li.append(open,remove);list.append(li);
  }
}
$('openViews').onclick=()=>{
  $('viewName').value='';
  displayViews();
  $('bookmarks').showModal();
};
$('closeViews').onclick=()=>$('bookmarks').close();
$('viewForm').onsubmit=e=>{
  e.preventDefault();
  const views=readViews(),name=$('viewName').value.trim();
  if(!name){txt('viewStatus','Enter a name for this view.');return}
  const index=views.findIndex(v=>v.name.toLowerCase()===name.toLowerCase());
  if(index<0&&views.length>=maxBookmarks){txt('viewStatus','Delete a bookmark to make room.');return}
  if(index>=0&&!window.confirm('Update “'+views[index].name+'” with the current view?'))return;
  const view={name,lat:clamp(map.center[0],-85.05,85.05),lon:map.center[1],zoom:map.zoom};
  if(!validBookmarks([view]).length){txt('viewStatus','This position cannot be saved.');return}
  const next=[view,...views.filter((_,i)=>i!==index)];
  const ok=storeViews(next);
  $('viewName').value='';
  displayViews(ok?'View saved.':'Saved for this session only. Browser storage unavailable.');
};

function select(id,focus){
  if(id!==selection)stopFollowing();
  selection=id;
  const a=planes.find(p=>p.hex===id);
  if(focus&&a?.position)map.focus(a);
  renderTable();renderDetail();
  const narrow=window.matchMedia('(max-width:720px)').matches;
  if(narrow&&focus){
    if(a?.position)map.shift(0,map.root.clientHeight*.25);
    $('map').scrollIntoView({block:'nearest'});
  }else if(!focus&&!narrow){
    const row=[...$('rows').children].find(r=>r.dataset.hex===id);
    row?.scrollIntoView({block:'nearest',inline:'nearest'});
  }
}
function renderTable(){const q=$('search').value.toLowerCase().trim(),f=$('filter').value,only=$('positionOnly').checked;filtered=sortAircraft(planes.filter(a=>matchesAircraftSearch(a,q)&&matchesTargetFilter(a,f)&&(!only||a.position)&&trafficMatches(a,advanced)),sort.key,sort.dir);filteredCount=filtered.length;txt('rowCount',filtered.length);txt('tableSubtitle',`${filtered.length} of ${planes.length} recent targets`);const tbody=$('rows'),scroll=tbody.closest('.table-scroll');const top=scroll.scrollTop,left=scroll.scrollLeft;const focused=document.activeElement?.dataset?.hex;const frag=document.createDocumentFragment();for(const a of filtered){const tr=document.createElement('tr');tr.dataset.hex=a.hex;tr.tabIndex=0;tr.setAttribute('aria-selected',String(a.hex===selection));if(a.hex===selection)tr.className='selected';tr.addEventListener('click',()=>select(a.hex,true));tr.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();select(a.hex,true)}});for(const [key] of columns){const td=document.createElement('td');if(key==='flight'){td.className='flight';if(a.disputed_label){td.append('⚠ ');td.title='Unverified transponder identity · '+a.disputed_label}td.append(a.flight||a.r||a.hex);const sub=document.createElement('small');const label=isGroundStation(a)?'Ground station':groundVehicle(a)?.name||(germanUltralight(a)?'UL':a.t);sub.textContent=a.hex+(label?' · '+label:'');td.append(sub)}else if(key==='source'){const pill=document.createElement('span');pill.className='source-pill';pill.style.color=color(a);pill.append(document.createElement('i'),a.source);td.append(pill)}else{td.textContent=cell(a,key);if(td.textContent==='—')td.className='muted'}tr.append(td)}frag.append(tr)}tbody.replaceChildren(frag);scroll.scrollTop=top;scroll.scrollLeft=left;if(focused&&document.hasFocus()) [...tbody.children].find(r=>r.dataset.hex===focused)?.focus({preventScroll:true});$('empty').hidden=!!filtered.length;txt('empty',raw?'No targets match your filters.':'No receiver data. Check the decoder or switch to Demo.');syncFollow();
  map.setData(filtered,station,selection,null,trails.visible(filtered,selection,cfg,Date.now()/1000));
}
function readings(id,fields){
  const list=$(id);
  if(list.childElementCount!==fields.length){
    list.replaceChildren();
    for(const [name] of fields){
      const box=document.createElement('div'), label=document.createElement('dt');
      label.textContent=name;box.append(label,document.createElement('dd'));list.append(box);
    }
  }
  fields.forEach(([,value],i)=>{
    const node=list.children[i].lastElementChild, text=String(value??'—');
    if(node.textContent!==text)node.textContent=text;
  });
}
function expandCard(expanded){
  $('flightBody').hidden=!expanded;
  map.request();
  const b=$('collapseCard');
  b.textContent=expanded?'−':'+';
  b.setAttribute('aria-expanded',String(expanded));
  b.setAttribute('aria-label',(expanded?'Collapse':'Expand')+' aircraft details');
}
const showFlightID=setupFlightIDs();
const spotting=setupSpotting($,getJSON);
function renderDetail(){
  const el=$('selectedCard'),a=planes.find(x=>x.hex===selection);
  if(!a){
    spotting(null,null,null,true);
    el.hidden=true;detailKey=null;displayedInfo=null;lookupSelection.reset();map.setLeg(null);
    return;
  }
  const key=JSON.stringify([isDemo,a.hex,a.flight,a.t,a.r,a.desc,a.model,a.category]);
  if(key!==detailKey){
    detailKey=key;displayedInfo=null;expandCard(true);$('moreFlight').open=false;
    el.hidden=false;el.scrollTop=0;
  }
  const ground=isGroundStation(a);
  const data=ground?(displayedInfo||{status:'station'}):isDemo?(displayedInfo||demoDetails(a)):lookupSelection.read(a);
  const vehicle=groundVehicle(a,data);
  const surface=ground||!!vehicle;
  const route=surface?null:data.route;
  if(displayedInfo!==data){
    displayedInfo=data;
    const title=ground?'Ground station':vehicle?'Ground vehicle':'Aircraft Intelligence';
    txt('selectionTitle',title);
    el.setAttribute('aria-label',title);
    txt('detailLabel',ground?'Receiver details':vehicle?'Vehicle details':'Receiver & flight details');
    $('routeSection').hidden=surface;
    if(ground)lookupSelection.reset();
    if(surface)$('itinerary').replaceChildren();
    else drawItinerary($('itinerary'),data);
    txt('selectedFlight',a.flight||a.r||a.hex);
    const type=ground?'GROUND':displayType(a,data)||(vehicle?a.category:'');
    txt('selectedType',type);$('selectedType').hidden=!type;
    txt('selectedAirline',ground?'Gran Canaria':vehicle?'':data.club||route?.airline||data.operator||'');
    showFlightID(surface?null:data.flight_id,!type&&!a.model&&!data.model);
    const warning=data.identity_warning||(!data.flight_id&&data.callsign_hint)||(data.conflict?'Conflicting aircraft record · using decoder identity':'');
    txt('selectionConflict',warning);
    $('selectionConflict').hidden=!warning;
    $('aircraftCredit').hidden=standalone||ground;
    $('historyAircraft').hidden=standalone||surface||isDemo;
    $('historyAircraft').href='history.html?hex='+encodeURIComponent(a.hex);
    const source=data.updated?'VRS · CC0'+(data.extra?' + OurAirports':'')+' · imported '+new Date(data.updated*1000).toISOString().slice(0,10):'Decoder';
    const credits=[data.reported_nickname||data.reference||data.identity_warning||data.flight_id||data.callsign_hint?'Local reference supplement':'',data.mictronics?'Mictronics · ODC-By 1.0 · imported '+new Date(data.mictronics_updated*1000).toISOString().slice(0,10):'',data.updated?source:''].filter(Boolean);
    txt('aircraftSource',isDemo?'Synthetic example':credits.join(' · ')||'Decoder');
  }
  // A station match can illustrate the rescue service on the card. Only
  // independent type or category evidence controls the marker on the map.
  const target={...a,t:displayType(a,data),model:a.model||data.model};
  spotting(surface||!isAircraft(a)?null:a,data,target.t,isDemo||standalone);
  let profile=markerProfile(target);
  if(profile.kind==='unknown'&&flightIDEntry(data.flight_id)?.group==='Helicopters'){
    profile=markerProfile({category:'A7'});
  }
  const css=getComputedStyle(document.documentElement);
  const colors=markerColors(key=>css.getPropertyValue(key).trim());
  updateSymbolBadge($('selectedSymbol'),profile,markerFill(a,cfg,colors),markerHeading(a));
  const modelName=aircraftName(a,data);
  txt('selectedModel',modelName);
  const engine=[data.engines==='C'?'Combined':data.engines,data.engine].filter(Boolean).join(' × ');
  const family=aircraftFamily(target.t);
  const role=modelName==='Airbus A330 MRTT'?'Tanker / transport':
    modelName.startsWith('Boeing C-32')?'Military transport':data.category||family?.role;
  // Retain a precise label like BD-500-1A10 and show its familiar family as well.
  const familyHint=family&&['Regional jet','Regional turboprop','General aviation','Airliner'].includes(role)
    &&!modelName.toLowerCase().includes(family.name.split(' (')[0].toLowerCase())?family.name:'';
  const specs=vehicle?[a.r||data.registration,a.category&&'Category '+a.category]:
    [a.r||data.registration,a.year||data.year,familyHint,role,engine,
      data.reported_nickname&&'Community report · nickname “'+data.reported_nickname+'”'];
  txt('selectedSpecs',ground?'Fixed transmitter':specs.filter(Boolean).join(' · '));
  const leg=surface?{}:estimateLeg(a,data,fresh,staleAge);
  $('fitLeg').hidden=!leg.points||!cfg.routeLine;
  map.setLeg(leg.points?leg:null);
  $('legMetrics').hidden=!finite(leg.km);
  txt('remaining',finite(leg.km)?val(leg.km,'dist',true)+' left':'');
  if(leg.eta){
    const tomorrow=leg.eta.toISOString().slice(0,10)!==new Date().toISOString().slice(0,10);
    txt('eta','ETA ≈ '+leg.eta.toISOString().slice(11,16)+' UTC'+(tomorrow?' +1d':''));
  }else txt('eta','');
  txt('routeMatch',route?.status==='probable'?(isDemo?'Synthetic':leg.mismatch?'Unverified match':'Probable · callsign'):'');
  txt('routeNote',leg.note||'');
  $('routeNote').classList.toggle('route-warning',!!leg.mismatch);
  $('remaining').classList.toggle('has-leg',!!leg.points&&cfg.routeLine);
  const fields=[
    ['ICAO',a.hex],
    ['Data source',a.source],
    ['Altitude',val(a.altitude,'alt',true)],
    ['GNSS altitude',val(a.alt_geom,'alt',true)],
    ['Ground speed',val(a.gs,'speed',true)],
    ['Vertical rate',val(a.vertical,'vr',true)],
    ['Receiver range',val(a.distance,'dist',true)],
    ['Track',finite(a.track)?number(a.track)+'°':'—'],
    ['RSSI',finite(a.rssi)?number(a.rssi,1)+' dBFS':'—'],
    ['Squawk',a.squawk],
    ['Lat / Lon',a.position?`${a.lat.toFixed(4)}, ${a.lon.toFixed(4)}`:'No valid position'],
    ['Position age',finite(a.seen_pos)?number(a.seen_pos,1)+' s':'—'],
    ['Last message',finite(a.seen)?number(a.seen,1)+' s':'—'],
    ['Messages',number(a.messages)],
    ['Registration',a.r||data.registration||null],
    ['Aircraft type',a.t||data.type||null],
    ...(data.serial?[['Serial number (MSN)',data.serial]]:[]),
    ...(a.identity_source?[['Type / registration source',a.identity_source==='reference'?'Local reference supplement':a.identity_source==='mictronics'?'Mictronics · ODC-By 1.0':'VRS · CC0']]:[]),
    ['IAS / TAS',`${val(a.ias,'speed',true)} / ${val(a.tas,'speed',true)}`],
    ['Selected altitude',val(a.nav_altitude_mcp??a.nav_altitude_fms,'alt',true)],
    ['NIC / NACp',`${a.nic??'—'} / ${a.nac_p??'—'}`],
    ['Emergency',a.emergency??'—']];
  if(surface){
    const primary=vehicle?['Ground speed','Track','Receiver range','RSSI']:['Receiver range','RSSI','Messages','Last message'];
    const details=['ICAO','Data source','Lat / Lon','Position age','Type / registration source'];
    if(vehicle)details.push('Messages','Last message');
    readings('flightLive',fields.filter(([k])=>primary.includes(k)));
    readings('flightData',fields.filter(([k])=>details.includes(k)));
    return;
  }
  const primary=new Set(['Altitude','Ground speed','Vertical rate','Receiver range']);
  readings('flightLive',fields.filter(([k])=>primary.has(k)));
  readings('flightData',fields.filter(([k])=>!primary.has(k)));
}
$('fitLeg').onclick=()=>{
  if(map.leg?.points){
    expandCard(false);
    map.fitLeg();
    $('collapseCard').focus({preventScroll:true});
  }
};
$('closeCard').onclick=clearSelection;
$('collapseCard').onclick=()=>expandCard($('flightBody').hidden);
function clearSelection(){stopFollowing();selection=null;renderTable();renderDetail()}
function update(){const now=Date.now()/1000;station=getStation();terrain.sync(cfg,station);const stamp=finite(raw?.now)?raw.now:null;staleAge=stamp===null?null:now-stamp;fresh=!!raw&&finite(staleAge)&&staleAge>=-10&&staleAge<Math.max(15,cfg.poll*3)&&!lastError;const dataLabel=isDemo?'DEMO · synthetic traffic':fresh?'LIVE · receiver connected':raw?'STALE · retained data':'OFFLINE · no receiver data';txt('connection',dataLabel);$('dot').className='status-dot '+(fresh?'live':raw?'':'offline');txt('stationName',isDemo?'Demo receiver':cfg.name||'Local receiver');txt('mapStatus',isDemo?'DEMO · NOT LIVE':fresh?'Live traffic':raw?'Stale aircraft data':'No live data');txt('demoButton',standalone?'Offline preview':isDemo?'Go live':'Demo');$('analyticsLink').hidden=standalone;$('analyticsLink').href='analytics.html'+(isDemo?'?demo=1'+(cfg.base==='grid'?'&grid=1':''):'');$('historyLink').hidden=standalone;$('historyLink').href='history.html'+(isDemo?'?demo=1'+(cfg.base==='grid'?'&grid=1':''):'');$('gainLink').hidden=standalone;$('gainLink').href='gain.html'+(isDemo?'?demo=1'+(cfg.base==='grid'?'&grid=1':''):'');$('healthLink').hidden=standalone;$('healthLink').href='health.html'+(isDemo?'?demo=1'+(cfg.base==='grid'?'&grid=1':''):'');$('stationsLink').hidden=standalone;$('stationsLink').href='stations.html'+(isDemo?'?demo=1&grid=1':'');txt('mapSubtitle',station?`${station.lat.toFixed(3)}°, ${station.lon.toFixed(3)}° · receiver location`: 'Receiver coordinates not available');txt('rxVersion',receiver.version||'Receiver unknown');
  planes=(Array.isArray(raw?.aircraft)?raw.aircraft:[]).filter(a=>a&&typeof a.hex==='string'&&(!finite(a.seen)||a.seen<=60)).map(a=>normalize(a,station));if(!initialView&&(station||planes.some(p=>p.position))){if(station)map.setView(station.lat,station.lon,7);else{map.setData(planes,station,selection,[]);map.fit()}initialView=true}
  if(fresh)trails.record(planes,stamp);
  const flyingTargets=planes.filter(isAircraft);
  txt('total',raw?number(flyingTargets.length):'—');txt('positionCount',raw?`${flyingTargets.filter(a=>a.position).length} with position`:'— with position');for(const [id,s] of [['adsbCount','ADS-B'],['mlatCount','MLAT'],['modeCount','Mode-S']])txt(id,raw?number(flyingTargets.filter(a=>a.source===s).length):'—');
  let s=stats(rawStats,cfg.period);const statsFresh=finite(rawStats?.latest?.end??s.end)&&now-(rawStats.latest?.end??s.end)<180&&now-(rawStats.latest?.end??s.end)>=-10;const periodLabel={last1min:'last 1 min',last5min:'last 5 min',last15min:'last 15 min',total:'since start'}[cfg.period];metric('gain',number(s.gain,1),'dB');txt('gainSubtitle',!rawStats?'stats.json unavailable':!statsFresh?'Stats stale':s.gain===null?'Not reported by decoder':'Current / latest reported');metric('rate',number(s.rate));txt('rateSubtitle',`All sources · ${periodLabel}${rawStats&&!statsFresh?' · stale':''}`);metric('strongPercent',number(s.percent,2),'%');txt('strongDetails',finite(s.strong)?`${number(s.strong)} msgs${finite(s.strongRate)?' · '+number(s.strongRate,1)+'/s':''} · ${periodLabel}${!statsFresh?' · stale':''}`:`Local SDR · ${periodLabel}`);
  for(const [id,v] of [['signal',s.signal],['noise',s.noise],['peak',s.peak]])txt(id,finite(v)?number(v,1)+' dBFS':'—');txt('localRate',number(s.localRate,1));txt('foot',isDemo?'Synthetic demo only':stamp?`Decoder ${new Date(stamp*1000).toLocaleTimeString()}${fresh?'':' · STALE'}`:'No aircraft.json received');renderTable();renderDetail();}
let radarRevision=0;
async function loadWeather(){
  clearTimeout(weatherTimer);
  const revision=++radarRevision;
  weather=null;
  txt('weatherStatus','');
  mapOptions();
  if(!cfg.rain||isDemo||wxCenter.data?.status==='off')return;
  txt('weatherStatus','Loading radar…');
  const source=cfg.radarSource==='dwd'?'dwd':'rain';
  try{
    const stamp=source==='rain'?(await getJSON('api/radar/frame')).time:Math.floor(Date.now()/600000);
    if(!Number.isSafeInteger(stamp))throw Error('Missing frame');
    if(revision!==radarRevision)return;
    weather={source,url:'api/radar/'+source+'/'+stamp+'/{z}/{x}/{y}.png'};
    txt('weatherStatus',source==='rain'?'Radar frame '+new Date(stamp*1000).toISOString().slice(11,16)+' UTC':'DWD radar · Germany');
    mapOptions();
  }catch{
    if(revision!==radarRevision)return;
    txt('weatherStatus','Radar unavailable');
  }
  weatherTimer=setTimeout(loadWeather,600000);
}
function startWeather(){
  wxCenter.load(isDemo).then(loadWeather);
}

// Preview the exact map paths and draft source colors without saving changes.
function previewSymbols(){
  const examples=[['C172','adsb'],['EC35','mlat'],['AT76','adsb'],['A320','adsb'],['B789','mlat'],['A388','adsb']];
  const container=$('symbolPreview'), scale=iconScale($('iconSize').value);
  const dpr=Math.min(window.devicePixelRatio||1,2);
  if(!container.childElementCount){
    for(const [type,source] of examples){
      const fig=document.createElement('figure'), canvas=document.createElement('canvas'), caption=document.createElement('figcaption');
      caption.textContent=type;
      canvas.setAttribute('aria-hidden','true');
      fig.title=type+' · '+(source==='adsb'?'ADS-B':'MLAT');
      fig.append(canvas,caption);
      container.append(fig);
    }
  }
  const extent=Math.ceil(markerProfile({t:'A388'}).size*scale)+4;
  examples.forEach(([t,source],i)=>{
    const canvas=container.children[i].firstElementChild, profile=markerProfile({t});
    canvas.width=canvas.height=Math.round(extent*dpr);
    canvas.style.width=extent+'px';
    const ctx=canvas.getContext('2d');
    ctx.setTransform(dpr,0,0,dpr,canvas.width/2,canvas.height/2);
    drawSymbol(ctx,profile,profile.size*scale,$(source+'Color').value,0);
  });
}
const profileNames={performance:'Performance',balanced:'Balanced',saver:'SD Card Saver'};
let profileRequest=0;
function profileCommand(){
  const profile=$('storageProfile').value;
  const seconds={performance:0,balanced:60,saver:120}[profile];
  txt('storageHint',seconds?'Save samples together every '+seconds+' s or sooner. A power cut can lose the current batch.':'Save each sample immediately. This has the highest write volume.');
  txt('storageCommand','sudo /opt/skyscope1090/storage-profile.sh '+profile);
  txt('copyProfile','Copy command');
}
async function storageSetup(){
  const request=++profileRequest;
  $('storageProfile').value='balanced';
  $('storageProfile').disabled=true;
  $('storageAction').hidden=true;
  txt('profileStatus',isDemo?'Demo · profile preview only':'Reading receiver settings…');
  if(!isDemo){
    try{
      const data=await getJSON('api/storage');
      if(request!==profileRequest)return;
      if(!Object.hasOwn(profileNames,data.profile))throw Error();
      $('storageProfile').value=data.profile;
      txt('profileStatus','Active on receiver · '+profileNames[data.profile]);
    }catch{
      if(request!==profileRequest)return;
      txt('profileStatus','Active profile unavailable');
    }
  }
  $('storageAction').hidden=isDemo;
  $('storageProfile').disabled=false;
  profileCommand();
}
$('storageProfile').onchange=profileCommand;
$('copyProfile').onclick=async()=>{
  const text=$('storageCommand').textContent;
  try{
    await navigator.clipboard.writeText(text);
    txt('copyProfile','Copied');
  }catch{
    const selection=window.getSelection();
    selection.selectAllChildren($('storageCommand'));
    txt('copyProfile','Press Ctrl/Cmd + C');
  }
};
function openSettings(){
  storageSetup();
  $('trailMode').value=cfg.trailMode;
  $('trailMinutes').value=String(cfg.trailMinutes);
  $('trailMinutes').disabled=cfg.trailMode==='off';
  $('wheelSpeed').value=wheelSpeed(cfg.wheelSpeed);
  txt('wheelLabel',$('wheelSpeed').value+'%');
  for(const [id,key] of [['iconSize','iconSize'],['ofmStyle','ofmStyle'],['omtStyle','omtStyle'],['omtDark','omtDark'],['omtAttribution','omtAttribution'],['fontSize','font'],['adsbColor','adsb'],['mlatColor','mlat'],['otherColor','other'],['accentColor','accent'],['customName','name'],['latitude','lat'],['longitude','lon'],['pollInterval','poll'],['osmUrl','osmUrl'],['customAttribution','attribution'],['esriKey','esriKey'],['aipKey','aipKey']])$(id).value=cfg[key]??'';$('adsbAuto').checked=cfg.adsbAuto;$('adsbColor').value=resolveAdsbColor(cfg.theme,cfg.adsb,cfg.adsbAuto);$('mlatAuto').checked=cfg.mlatAuto;$('mlatColor').value=resolveMlatColor(cfg.theme,cfg.mlat,cfg.mlatAuto);for(const id of ['labels','rings','smartLabels','routeLine'])$(id).checked=!!cfg[id];txt('fontLabel',cfg.font+' px');txt('iconSizeLabel',Math.round(iconScale(cfg.iconSize)*100)+'%');previewSymbols();$('settings').showModal()}
function saveSettings(e){const url=$('osmUrl').value.trim()||defaults.osmUrl;let parsed;try{parsed=new URL(url)}catch{}if(!parsed||!['https:','http:'].includes(parsed.protocol)||!['{z}','{x}','{y}'].every(x=>url.includes(x))){e.preventDefault();notice('Map URL must be an HTTP(S) XYZ template containing {z}, {x}, {y}.');return}if(url!==defaults.osmUrl&&!$('customAttribution').value.trim()){e.preventDefault();notice('Enter the custom map provider attribution.');return}const lat=$('latitude').value===''?null:Number($('latitude').value),lon=$('longitude').value===''?null:Number($('longitude').value);if((lat!==null||lon!==null)&&!coord(lat,lon)){e.preventDefault();notice('Enter both valid coordinates or leave both empty.');return}const omt=$('omtStyle').value.trim(),omtDark=$('omtDark').value.trim(),omtAttribution=$('omtAttribution').value.trim();
if((omt&&!safeStyleURL(omt))||(omtDark&&!safeStyleURL(omtDark))||(omtDark&&!omt)){e.preventDefault();notice('Enter valid HTTP(S) OpenMapTiles style URLs (primary style required).');return}
if(omt&&!omtAttribution){e.preventDefault();notice('Enter attribution for the custom OpenMapTiles server.');return}
Object.assign(cfg,trailSettings({trailMode:$('trailMode').value,trailMinutes:Number($('trailMinutes').value)}));
const oldStation=getStation();for(const [id,key] of [['adsbColor','adsb'],['mlatColor','mlat'],['otherColor','other'],['accentColor','accent'],['customName','name'],['customAttribution','attribution'],['esriKey','esriKey'],['aipKey','aipKey']])cfg[key]=$(id).value.trim();cfg.adsbAuto=$('adsbAuto').checked;cfg.mlatAuto=$('mlatAuto').checked;Object.assign(cfg,{wheelSpeed:Number($('wheelSpeed').value),iconSize:Math.round(iconScale($('iconSize').value)*100),ofmStyle:$('ofmStyle').value,omtStyle:omt,omtDark,omtAttribution,font:Number($('fontSize').value),lat,lon,poll:clamp(Number($('pollInterval').value)||1,1,15),osmUrl:url});for(const id of ['labels','rings','smartLabels','routeLine'])cfg[id]=$(id).checked;persist();apply();let ns=getStation();if(ns&&(!oldStation||ns.lat!==oldStation.lat||ns.lon!==oldStation.lon))map.home();notice('Settings saved.')}
$('adsbColor').addEventListener('input',()=>{$('adsbAuto').checked=false});$('adsbAuto').addEventListener('change',()=>{if($('adsbAuto').checked)$('adsbColor').value=resolveAdsbColor(cfg.theme,null,true)});$('mlatColor').addEventListener('input',()=>{$('mlatAuto').checked=false});$('mlatAuto').addEventListener('change',()=>{if($('mlatAuto').checked)$('mlatColor').value=resolveMlatColor(cfg.theme,null,true)});$('save').addEventListener('click',saveSettings);$('setup').onclick=openSettings;$('fontSize').oninput=e=>txt('fontLabel',e.target.value+' px');$('iconSize').oninput=e=>txt('iconSizeLabel',e.target.value+'%');$('reset').onclick=()=>{cfg={...defaults};persist();$('settings').close();apply();loadWeather();if(station)map.home();notice('Default settings restored.')};$('units').onclick=()=>{cfg.metric=!cfg.metric;persist();apply()};$('theme').onclick=()=>{cfg.theme=cfg.theme==='dark'?'light':'dark';persist();apply()};$('demoButton').onclick=()=>{isDemo=!isDemo;const q=new URL(location.href);if(isDemo)q.searchParams.set('demo','1');else q.searchParams.delete('demo');history.replaceState(null,'',q);restart()};$('base').onchange=e=>{if(e.target.value==='openmaptiles'&&(!safeStyleURL(cfg.omtStyle)||!cfg.omtAttribution)){notice('Enter an OpenMapTiles style JSON URL and provider attribution in Setup first.');e.target.value=cfg.base;openSettings();return}if(e.target.value==='esri'&&!cfg.esriKey){notice('Enter an Esri API token in Setup first.');e.target.value=cfg.base;openSettings();return}cfg.base=e.target.value;persist();mapOptions()};$('aip').onclick=()=>{if(!cfg.aipKey){notice('Enter your OpenAIP API key in Setup first.');openSettings();return}cfg.aip=!cfg.aip;persist();mapOptions()};$('rain').onchange=e=>{cfg.rain=e.target.value!=='off';if(cfg.rain)cfg.radarSource=e.target.value;persist();loadWeather()};$('period').onchange=e=>{cfg.period=e.target.value;persist();update()};$('search').oninput=renderTable;$('filter').onchange=renderTable;$('positionOnly').onchange=renderTable;$('clear').onclick=clearSelection;$('zoomIn').onclick=()=>map.zoomAt(1);$('zoomOut').onclick=()=>map.zoomAt(-1);$('home').onclick=()=>map.home();$('fit').onclick=()=>map.fit();
$('trailMode').onchange=()=>$('trailMinutes').disabled=$('trailMode').value==='off';
$('wheelSpeed').oninput=e=>txt('wheelLabel',e.target.value+'%');
for(const id of ['iconSize','adsbColor','mlatColor'])$(id).addEventListener('input',previewSymbols);
for(const id of ['adsbAuto','mlatAuto'])$(id).addEventListener('change',previewSymbols);
$('retryMap').onclick=()=>map.retryVector();
$('colorMode').onchange=e=>{cfg.colorMode=e.target.value;persist();mapOptions();renderDetail()};
$('toggleTraffic').onclick=()=>{cfg.sidebarHidden=!cfg.sidebarHidden;persist();syncSidebar()};
$('kiosk').onclick=()=>setKiosk(!document.body.classList.contains('kiosk'));
$('fullScreen').onclick=async()=>{
  try{
    if(document.fullscreenElement){await document.exitFullscreen();return}
    if($('workspace').requestFullscreen){await $('workspace').requestFullscreen();return}
  }catch{}
  setKiosk(!document.body.classList.contains('kiosk'));
};
document.addEventListener('keydown',e=>{if(e.key!=='Escape'||$('bookmarks').open||$('settings').open||$('wxDialog').open||$('flightIDs').open)return;
  if(map.tools.measuring){map.tools.setMeasure(false);return}
  if(document.body.classList.contains('kiosk'))setKiosk(false);
  else if(selection)clearSelection()});
for(const id of ['filterType','minAlt','maxAlt','maxDist'])$(id).addEventListener('input',filterAdvanced);
$('clearFilters').onclick=()=>{for(const id of ['filterType','minAlt','maxAlt','maxDist'])$(id).value='';filterAdvanced()};
function csvSafe(v){let s=String(v??'');if(/^[=+@\-\t\r]/.test(s)&&!/^[-+]?\d+(\.\d+)?$/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'}
$('export').onclick=()=>{const cols=['hex','flight','source','type','r','t','alt_baro','alt_geom','gs','baro_rate','geom_rate','track','squawk','lat','lon','distance','rssi','messages','seen','seen_pos'];const head=['ICAO','Callsign','Source','Decoder type','Registration','Aircraft type','Baro altitude ft','GNSS altitude ft','Ground speed kt','Baro rate ft/min','Geom rate ft/min','Track deg','Squawk','Latitude','Longitude','Distance km','RSSI dBFS','Messages','Seen s','Position seen s'];const lines=[['Data mode','Snapshot UTC',...head,'Aircraft reference data credits'].map(csvSafe).join(','),...filtered.map(a=>[isDemo?'DEMO_SYNTHETIC':fresh?'LIVE':'STALE',finite(raw?.now)?new Date(raw.now*1000).toISOString():'',...cols.map(k=>a[k]),isDemo?'Synthetic':AIRCRAFT_DATA_CREDITS].map(csvSafe).join(','))];const blob=new Blob([lines.join('\r\n')],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=`skyscope-${isDemo?'demo':'aircraft'}-${new Date().toISOString().slice(0,10)}.csv`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
if(standalone){for(const id of ['demoButton','base','aip','rain']){$(id).disabled=true;$(id).title='Full map providers and live data require the SkyScope server.'}}
function clock(){txt('clock',new Date().toLocaleString(undefined,{dateStyle:'medium',timeStyle:'medium'}))}clock();setInterval(clock,1000);apply();terrain.load(isDemo,isDemo?demo().receiver:null);startWeather();poll();

async function refreshHealthBadge(){
  const token=epoch, link=$('healthLink');
  if(standalone||isDemo){
    link.textContent='Health';
    link.classList.remove('has-alert');
    link.title='Receiver Health Center and Smart Alerts';
    return;
  }
  try{
    const summary=await getJSON('api/health/summary');
    if(token!==epoch)return;
    link.textContent=summary.active?'Health · '+summary.active:'Health';
    link.classList.toggle('has-alert',summary.active>0);
    link.title=summary.active?summary.active+' active receiver alerts':'Receiver Health Center and Smart Alerts';
  }catch{
    if(token!==epoch)return;
    link.textContent='Health';
    link.classList.remove('has-alert');
    link.title='Receiver monitoring unavailable';
  }
}
if(!standalone){refreshHealthBadge();setInterval(refreshHealthBadge,30000)}
