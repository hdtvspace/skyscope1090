import {finite,clamp,units,converted} from './core.mjs';

const $=id=>document.getElementById(id);
const txt=(id,text)=>$(id).textContent=text;
const qs=new URLSearchParams(location.search),demo=qs.get('demo')==='1';
const mode=demo?'?demo=1'+(qs.get('grid')==='1'?'&grid=1':''):'';
const storage='skyscope1090.settings.v1';
let settings={},data=null,timer;
try{settings=JSON.parse(localStorage.getItem(storage)||'{}')||{}}catch{}
const format=(v,unit='',digits=1)=>finite(v)?Number(v.toFixed(digits))+(unit?' '+unit:''):'—';
const range=km=>format(converted(km,'dist',settings.metric),units(settings.metric).dist);
const time=(stamp,full=false)=>new Date(stamp*1000).toISOString().slice(full?0:11,full?16:19).replace('T',' ');
const age=seconds=>!finite(seconds)?'No timestamp':seconds<0?format(-seconds,'s')+' ahead':
  seconds<60?format(seconds,'s')+' ago':format(seconds/60,'min',0)+' ago';
function make(tag,text,css){
  const node=document.createElement(tag);
  if(text!==undefined)node.textContent=text;
  if(css)node.className=css;
  return node;
}
for(const [id,path] of [['liveLink','/'],['analyticsLink','analytics.html'],['historyLink','history.html'],
                        ['gainLink','gain.html'],['analyze','gain.html']])$(id).href=path+mode;
$('demoLink').href='health.html'+(demo?'':'?demo=1&grid=1');
txt('demoLink',demo?'Go live':'Try demo');
txt('stationName',demo?'Demo receiver':settings.name||'Local receiver');

function theme(save=false){
  const root=document.documentElement;
  root.dataset.theme=settings.theme==='light'?'light':'dark';
  root.style.setProperty('--font',clamp(Number(settings.font)||13,11,18)+'px');
  root.style.setProperty('--accent',root.dataset.theme==='light'?'#087f75':'#25c9ca');
  txt('theme',root.dataset.theme==='light'?'☾':'☀');
  txt('units',settings.metric?'Metric · km / m':'Aviation · NM / ft');
  if(save)try{
    const old=JSON.parse(localStorage.getItem(storage)||'{}');
    localStorage.setItem(storage,JSON.stringify({...old,theme:settings.theme,metric:settings.metric}));
  }catch{}
  if(data)render();
}
function row(parent,title,detail,status,tone=''){
  const line=make('div',undefined,'health-row'),label=make('div');
  label.append(make('strong',title));
  if(detail)label.append(make('small',detail));
  line.append(label,make('span',status,'pill '+tone));
  parent.append(line);
}
function resource(label,reading,note,v,attention=false){
  const box=make('div',undefined,'resource'+(attention?' attention':''));
  box.append(make('small',label),make('strong',reading));
  if(finite(v)){
    const track=make('div',undefined,'track'),fill=make('i');
    fill.style.width=clamp(v,0,100)+'%';
    track.append(fill);box.append(track);
  }
  box.append(make('small',note));$('resources').append(box);
}
function byteSize(value){
  if(!finite(value))return '—';
  const unit=Math.max(0,Math.min(4,Math.floor(Math.log2(Math.abs(value)||1)/10)));
  return format(value/1024**unit,['B','KiB','MiB','GiB','TiB'][unit],2);
}
function periodText(window,seconds){
  if(!window)return 'Collecting…';
  if(window.seconds>=seconds)return byteSize(window.bytes);
  const duration=window.seconds<60?window.seconds+' s':Math.floor(window.seconds/60)+' min';
  return byteSize(window.bytes)+' in '+duration;
}
function renderStorage(){
  const s=data.storage;
  $('storagePanel').hidden=!s;
  if(!s)return;
  const names={performance:'Performance',balanced:'Balanced',saver:'SD Card Saver'};
  const labels={analytics:'Analytics',history:'Flight history',aircraft:'VRS',mictronics:'Mictronics',airports:'Airports and runways'};
  txt('profileName',names[s.profile]||'—');
  const metrics=$('writeMetrics');
  metrics.replaceChildren();
  for(const [label,prefix] of [['SkyScope','process'],[s.device||'Device','device']]){
    const all=s[prefix+'_bytes'];
    const line=make('tr');
    line.append(make('th',label));
    for(const [period,seconds] of [['hour',3600],['day',86400]]){
      const window=s[prefix+'_'+period];
      line.append(make('td',finite(all)?periodText(window,seconds):'—'));
    }
    const total=make('td',byteSize(all));
    total.append(make('small',prefix==='process'?'since start':'since device start'));
    line.append(total);
    metrics.append(line);
  }
  const limit=data.rules.writes_mib;
  txt('writeNotice','Short windows show measured totals for the time available. '+
    (limit?'SkyScope alert at '+limit+' MiB over a full hour.':'SkyScope write alert off.'));
  const streams=$('storageStreams'),sizes=$('dbSizes');
  streams.replaceChildren();sizes.replaceChildren();
  for(const [id,rec] of Object.entries(s.recorders)){
    const state=rec.error?'Write error':rec.skipped?rec.skipped+' skipped':rec.pending+' buffered';
    row(streams,labels[id],'Sample '+rec.sample_s+' s · save '+rec.commit_s+' s · '+
      (rec.last_commit?'last save '+time(rec.last_commit)+' UTC':'first save pending'),
      state,rec.error||rec.skipped?'warning':'good');
  }
  if(!streams.childElementCount)streams.append(make('p','No active recorders.'));
  for(const [id,size] of Object.entries(s.databases))row(sizes,labels[id],'',byteSize(size));
  const growth=s.growth;
  row(sizes,'Size change',growth&&growth.seconds<3600?'Over '+growth.seconds+' s':'Last hour',
    (growth?.bytes>0?'+':'')+byteSize(growth?.bytes));
  row(sizes,'Free space','Recorder volume',byteSize(s.free));
}
function resources(){
  const {host:h,clock:c,rules:r}=data;
  $('resources').replaceChildren();
  resource('CPU temperature',format(h.cpu_c,'°C'),'Alert at '+r.temp_c+' °C',h.cpu_c,h.cpu_c>=r.temp_c);
  resource('Memory used',format(h.ram_pct,'%'),'Alert at '+r.ram_pct+'%',h.ram_pct,h.ram_pct>=r.ram_pct);
  resource('Storage used',format(h.disk_pct,'%'),finite(h.free_gib)?format(h.free_gib,'GiB')+' free':'Unavailable',h.disk_pct,h.disk_pct>=r.disk_pct);
  const up=h.uptime;
  resource('Host uptime',finite(up)?Math.floor(up/86400)+'d '+Math.floor(up%86400/3600)+'h':'—',
    finite(up)?Math.floor(up%3600/60)+'m · since boot':'Unavailable');
  const sync=c.synced===true?'Synchronized':c.synced===false?'Unsynchronized':'Sync unknown';
  resource('Chrony offset',(c.offset_ms>0?'+':'')+format(c.offset_ms,'ms',3),sync+' · ±'+r.clock_ms+' ms',
    null,c.synced===false||Math.abs(c.offset_ms)>=r.clock_ms);
}
const probeMessages={
  missing:'SkyScope could not find systemctl on this host.',
  'no-systemd':'This environment did not boot with systemd. Check services on the receiver host.',
  denied:'SkyScope was denied access to the system service manager.',
  bus:'SkyScope could not reach the system bus.',
  timeout:'The systemd query timed out. SkyScope will retry in about a minute.',
  failed:'The systemd query failed. Service states are unknown.',
  'no-units':'Systemd responded but found no supported services. Check the service names on this host.',
  helper:'Service states come from the local SkyScope helper.',
  'list-units':'Service states come from the systemd unit list.'
};
function receiver(){
  const x=data.receiver;
  $('feeds').replaceChildren();
  for(const [name,ok,seconds] of [['aircraft.json',x.aircraft_ok,x.age],['stats.json',x.stats_ok,x.stats_age]]){
    row($('feeds'),name,age(seconds),ok?'Current':finite(seconds)?'Stale or invalid':'Unavailable',ok?'good':'warning');
  }
  $('readings').replaceChildren();
  const metrics=[['Aircraft',format(x.aircraft)],['MLAT',format(x.mlat)],['Local rate',format(x.rate,'msg/s')],
    ['SDR gain',format(x.gain,'dB')],['Strong > −3 dBFS',format(x.strong_pct,'%',2)],['Noise',format(x.noise,'dBFS')],
    ['Dropped blocks',format(x.dropped)],['ADS-B range',range(x.range_km)],['Range record',range(data.record_km)]];
  for(const [label,value] of metrics){
    const pair=make('div');
    const over=label==='Strong > −3 dBFS'&&data.rules.strong_pct&&x.accepted>=1000&&x.strong_pct>=data.rules.strong_pct;
    pair.append(make('dt',label),make('dd',value,over?'warning':''));$('readings').append(pair);
  }
  txt('probed','Checked '+time(data.service_time??data.probe_time)+' UTC');
  const list=$('services');
  list.replaceChildren();
  for(const s of data.services){
    const m=s.mlat;
    let detail=s.group;
    if(m)detail+=' · '+m.peer_count+' peers · '+m.sync+' · '+format(m.outlier_percent,'%',2)+' outliers · '+age(data.now-m.now);
    else if(s.group==='MLAT')detail+=' · Peer and sync data unavailable';
    const problem=['failed','inactive'].includes(s.status)||['bad sync','no peers'].includes(m?.sync);
    row(list,s.name,detail,s.status,problem?'warning':s.status==='active'?'good':'');
  }
  const note=probeMessages[data.service_source]||(!data.services.length?'No service information available.':'');
  if(note)list.append(make('p',note));
  const missingPeers=data.services.some(s=>s.group==='MLAT'&&!s.mlat);
  if(!demo&&(!data.services.length||missingPeers||data.services.some(s=>s.status==='unknown'))){
    const help=make('a','Check service access and MLAT reports ↗');
    help.href='https://github.com/hdtvspace/skyscope1090#services-and-mlat-troubleshooting';
    help.target='_blank';help.rel='noopener noreferrer';
    list.append(help);
  }
}
const kinds={fault:'Fault',recovery:'Recovery',type:'Type',favorite:'Favorite',range:'Range'};
function events(target,items,empty){
  const node=$(target);
  node.replaceChildren();
  for(const item of items){
    const line=make('div',undefined,'event'),desc=make('div'),stamp=make('time',time(item.time,true));
    stamp.dateTime=new Date(item.time*1000).toISOString();stamp.title=stamp.dateTime;
    desc.append(make('b',item.title),make('p',item.detail));
    const tone=item.kind==='fault'?'warning':item.kind==='recovery'?'good':'match';
    line.append(stamp,make('span',kinds[item.kind],'pill '+tone),desc);
    node.append(line);
  }
  if(!items.length&&empty)node.append(make('p',empty));
}
function timeline(){
  if(!data)return;
  const kind=$('filter').value;
  const items=data.events.filter(e=>!kind||e.kind===kind);
  events('timeline',items,'No events for this selection.');
  txt('logTitle','Event log · '+items.length+' · UTC');
}
function reception(){
  const s=data.reception||{},limit=data.rules.range_drop_pct;
  const valid=s.status==='ready';
  $('rangeBody').hidden=!valid;
  txt('rangeWindow',valid?time(s.hour,true)+' UTC · '+s.minutes+' recorded minutes':'');
  if(!valid){
    txt('rangeSummary',({site:'Set receiver coordinates on the server to compare directions.',
      stale:'Waiting for fresh receiver data.',disabled:'Enable Analytics to compare past observations.'})[s.status]||
      'Comparison unavailable. Check the Analytics database.');
    return;
  }
  const rows=s.sectors,losses=rows.filter(r=>r.status==='drop');
  const comparable=rows.filter(r=>r.change!==null);
  const worst=[...comparable].sort((a,b)=>a.change-b.change)[0];
  const angle=r=>r.start+'–'+(r.start+10)+'°';
  const note={quiet:'Light traffic',learning:'Needs 3 days',short:'Needs 40 min'};
  txt('rangeSummary',comparable.length+' of 36 sectors comparable · '+
    (!limit?'Alerts off':!comparable.length?'Waiting for enough traffic and history':
    !losses.length?'No drops beyond '+limit+'%':losses.length+' below threshold · largest drop '+
    angle(worst)+' ('+worst.change+'%)'));
  const root=$('rangePlot'),table=$('rangeRows');
  root.replaceChildren();table.replaceChildren();
  const peak=Math.max(1,...rows.flatMap(r=>[r.current||0,r.reference||0]));
  const svg=(tag,attrs,text)=>{
    const n=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);
    if(text)n.textContent=text;
    root.append(n);return n;
  };
  for(const size of [25,50,75,100])svg('circle',{r:size,fill:'none',stroke:'var(--border)'});
  for(const [x,y,t] of [[0,-108,'N'],[112,4,'E'],[0,117,'S'],[-112,4,'W']])
    svg('text',{x,y,fill:'var(--muted)','text-anchor':'middle','font-size':12},t);
  const lossColor=settings.theme==='light'?'#ab4000':'#ffb05a';
  for(const r of rows){
    const desc=note[r.status]||(r.change>0?'+':'')+r.change+'%';
    const color=r.status==='drop'?lossColor:r.status==='ok'?'var(--adsb)':'var(--muted)';
    const wedge=(km,fill,opacity)=>{
      const h=100*km/peak,w=h*.08;
      const shape=svg('path',{d:'M0 0 L'+(-w)+' '+(-h)+' H'+w+' Z',fill,opacity,
        transform:'rotate('+(r.start+5)+')'});
      const title=document.createElementNS(root.namespaceURI,'title');
      title.textContent=angle(r)+' · '+range(r.current)+' / '+range(r.reference)+' · '+desc;
      shape.append(title);
    };
    if(r.reference)wedge(r.reference,'var(--muted)',.32);
    if(r.current)wedge(r.current,color,r.change===null?.35:.95);
    const tr=make('tr');
    for(const value of [angle(r),range(r.current),range(r.reference),r.days,r.hits,desc])tr.append(make('td',value));
    tr.lastChild.style.color=color;
    table.append(tr);
  }
  txt('rangeScale','Outer ring · '+range(peak));
  txt('rangeFocus',worst&&worst.change<0?angle(worst)+' · '+range(worst.current)+' vs '+range(worst.reference):
    'Each wedge spans 10° from true north.');
}

function render(){
  const {active,pending,receiver:x,rules:r}=data;
  const partial=!x.aircraft_ok||!x.stats_ok||data.clock.synced===null||!data.services.length||
    Object.values(data.host).includes(null)||!finite(data.clock.offset_ms)||
    data.services.some(s=>s.status==='unknown'||s.group==='MLAT'&&(!s.mlat||s.mlat.sync==='peers only'));
  const attention=active.length||pending.length||partial;
  const status=active.length?active.length+' active alert'+(active.length===1?'':'s'):pending.length?'Checking readings':
    partial?'Partial data':'No active alerts';
  txt('collectorStatus',(demo?'DEMO · ':'')+status);
  $('statusDot').className='status-dot'+(attention?'':' live');
  txt('subtitle',(demo?'Synthetic example':'Updated')+' · '+time(data.now)+' UTC · Refresh every 15 s');
  const messages=[];
  if(demo)messages.push('Demo only. Synthetic readings and alerts. No messages sent.');
  if(data.invalid.length)messages.push('Invalid rules using defaults: '+data.invalid.join(', ')+'.');
  if(!demo&&!data.persistent)messages.push('In-memory history only. Events and records may be lost on restart.');
  txt('banner',messages.join(' '));$('banner').hidden=!messages.length;
  $('overview').classList.toggle('attention',!!attention);
  txt('summary',status);
  events('faults',active,'');
  const notes=[];
  if(pending.length){
    const labels={range_loss:'directional range',writes_mib:'SkyScope writes',history:'flight history',aircraft:'decoder feed',analytics:'analytics',stats:'decoder statistics',temp_c:'CPU temperature',
      ram_pct:'RAM',disk_pct:'storage',clock:'clock',strong_pct:'strong signals',min_rate:'local rate',dropped:'dropped blocks'};
    notes.push('Awaiting a second reading · '+pending.map(k=>labels[k]||k.replace(':',' ')).join(', ')+'.');
  }
  if(partial)notes.push('Some checks are unavailable. A dash means no reading.');
  if(!attention)notes.push('No confirmed faults in the latest checks.');
  txt('pending',notes.join(' '));
  resources();renderStorage();receiver();reception();
  txt('retention',demo?'Synthetic history':data.persistent?'Up to 200 events · 30 days':'Current session only');
  const watch=$('watch');watch.replaceChildren();
  row(watch,'Aircraft types',r.types.join(', ')||'No type filters',r.types.length+' selected');
  row(watch,'Favorites',r.favorites.join(', ')||'No aircraft filters',r.favorites.length+' selected');
  row(watch,'Directional range',r.range_drop_pct?'Drop of at least '+r.range_drop_pct+'%':'Comparison only',r.range_drop_pct?'Enabled':'Off');
  row(watch,'Range records',r.record_km?'From '+range(r.record_km)+' · first observation sets the baseline':'Recording only',r.record_km?'Enabled':'Off');
  const channels=Object.entries(data.channels);
  txt('channels',channels.length?'External delivery · '+channels.map(([k,v])=>k+' — '+v).join(' · '):
    'Local alerts only. External delivery is off.');
  timeline();
}
async function refresh(){
  clearTimeout(timer);
  $('refresh').disabled=true;
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),8000);
  try{
    const response=await fetch('api/health'+(demo?'?demo=1':''),{cache:'no-store',signal:controller.signal});
    if(!response.ok)throw Error();
    data=await response.json();
    if(data.demo!==demo)throw Error();
    render();
    $('dashboard').hidden=false;$('configure').disabled=false;
  }catch{
    data=null;
    $('dashboard').hidden=true;$('configure').disabled=true;
    $('statusDot').className='status-dot offline';
    txt('collectorStatus','Unavailable');
    txt('subtitle','Waiting for fresh data');
    txt('banner','Health monitor unavailable. Check that SkyScope is running with monitoring enabled. Retrying in 15 seconds.');
    $('banner').hidden=false;
  }finally{
    clearTimeout(timeout);$('refresh').disabled=false;timer=setTimeout(refresh,15000);
  }
}

const fields=[
  ['temp_c','CPU temperature (°C)',40,110],['ram_pct','RAM used (%)',50,100],
  ['writes_mib','SkyScope writes (MiB per hour)',0,1048576],
  ['disk_pct','Storage used (%)',50,100],['clock_ms','Clock error (ms)',1,60000],
  ['strong_pct','Strong signals (%)',0,100],['min_rate','Minimum local msg/s',0,10000],
  ['range_drop_pct','Sector range drop (%)',0,100],
  ['record_km','Range record minimum (km)',0,1000]
];
for(const [id,title,min,max] of fields){
  const label=make('label',title),input=make('input');
  Object.assign(input,{id,type:'number',min,max,step:'any',required:true});
  label.append(input);$('thresholds').append(label);
}
const lists=['types','favorites'];
$('configure').onclick=()=>{
  for(const [key,value] of Object.entries(data.rules)){
    $(key).value=Array.isArray(value)?value.join(', '):value;
    $(key).setCustomValidity('');
  }
  txt('ruleMessage',demo?'This file starts with example rules. Replace them before use.':'');
  $('editor').showModal();
};
$('close').onclick=()=>$('editor').close();
$('ruleForm').oninput=e=>{e.target.setCustomValidity('');txt('ruleMessage','')};
$('ruleForm').onsubmit=e=>{
  e.preventDefault();
  const lines=fields.map(([id])=>'SKYSCOPE_HEALTH_'+id.toUpperCase()+'='+String($(id).valueAsNumber));
  for(const id of lists){
    const input=$(id);
    const terms=[...new Set(input.value.trim().toUpperCase().split(/[,\s]+/).filter(Boolean))];
    if(terms.length>50||terms.some(t=>!/^[A-Z0-9-]{1,12}$/.test(t))){
      input.setCustomValidity('Use up to 50 codes, each 1–12 letters, numbers or hyphens.');
      input.reportValidity();return;
    }
    lines.push('SKYSCOPE_HEALTH_'+id.toUpperCase()+'='+terms.join(','));
  }
  const link=make('a');
  link.href=URL.createObjectURL(new Blob([lines.join('\n')+'\n'],{type:'text/plain'}));
  link.download='health.env';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  txt('ruleMessage','Download requested. Install the file on the receiver to apply these rules.');
  $('editor').querySelector('details').open=true;
};
$('filter').onchange=timeline;
$('refresh').onclick=refresh;
$('theme').onclick=()=>{settings.theme=settings.theme==='light'?'dark':'light';theme(true)};
$('units').onclick=()=>{settings.metric=!settings.metric;theme(true)};
theme();refresh();

document.getElementById('stationsLink').href='stations.html'+(new URLSearchParams(location.search).get('demo')==='1'?'?demo=1&grid=1':'');
