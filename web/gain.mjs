import {finite,clamp,units} from './core.mjs';
import {fields,components,hardwareTemplates,utcInput,utcLabel,parseUTC,duration,checkWindows,loadProfiles,assessment,
        comparisonRows,bearingRows,warnings,exportCSV} from './gain-core.mjs';

const $=id=>document.getElementById(id);
const txt=(id,value)=>$(id).textContent=value;
const qs=new URLSearchParams(location.search),demo=qs.get('demo')==='1';
const mode=demo?'?demo=1'+(qs.get('grid')==='1'?'&grid=1':''):'';
const storage='skyscope1090.settings.v1',profileKey='skyscope1090.hardware.v1'+(demo?'.demo':'');
const now=()=>Math.floor(Date.now()/1000);
const format=(v,d=1)=>finite(v)?v.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d}):'—';
const signed=(v,d)=>finite(v)?(v>0?'+':'')+format(v,d):'—';
const value=(v,unit,d=1)=>finite(v)?format(v,d)+' '+unit:'—';
const periodText=w=>utcLabel(w.start)+' – '+utcLabel(w.end)+' UTC';
const profilesById=id=>profiles.find(p=>p.id===id);
const templates=demo?[]:hardwareTemplates;
const setupById=id=>profilesById(id)||templates.find(t=>t.id===id);
let settings={},profiles=[],hardware=false,data=null,active=[],controller=null,editing=null,loadError='';
let hover=-1,chartX=null;
try{settings=JSON.parse(localStorage.getItem(storage)||'{}')||{}}catch{}
const lastHour=Math.floor(now()/3600)*3600;
const defaults=[{start:lastHour-172800,end:lastHour-86400},{start:lastHour-86400,end:lastHour}];
try{profiles=loadProfiles(localStorage.getItem(profileKey))}catch{loadError='Saved profiles could not be read. Browser storage may be unavailable.'}
if(demo&&!profiles.length){
  profiles=defaults.map((w,i)=>({...w,id:'profile-demo'+i,name:i?'Filtered receiver':'Baseline receiver',
    sdr:'Example SDR',antenna:'1090 MHz vertical',lna:i?'Inline LNA':'None',filter:i?'1090 MHz bandpass':'None',cable:'3 m',notes:'Synthetic'}));
}
for(const [id,path] of [['liveLink','/'],['analyticsLink','analytics.html'],['historyLink','history.html'],['healthLink','health.html']])$(id).href=path+mode;
$('demoLink').href='gain.html'+(demo?'':'?demo=1&grid=1');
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
function banner(message=''){
  const text=[loadError,message].filter(Boolean).join(' ');
  txt('banner',text);$('banner').hidden=!text;
}
function status(text,error=false){
  txt('collectorStatus',demo?'DEMO · synthetic measurements':text);
  $('statusDot').className='status-dot'+(demo?'':error?' offline':data?' live':'');
}
function invalidate(){
  controller?.abort();controller=null;data=null;
  $('export').disabled=true;$('refresh').disabled=false;
  $('gainView').hidden=$('comparison').hidden=true;
  banner();status('Select measurement windows');
}
function row(parent,values){
  const tr=document.createElement('tr');
  for(const v of values){const td=document.createElement('td');td.textContent=v;tr.append(td)}
  parent.append(tr);return tr;
}
function metric(id,v,u,d){
  const el=$(id);el.textContent=format(v,d);
  if(finite(v)){const small=document.createElement('span');small.className='unit';small.textContent=' '+u;el.append(small)}
}
function choice(s){
  const recommended=finite(s.gain);
  $('candidate').classList.toggle('pending',!recommended);
  if(recommended){
    metric('candidate',s.gain,'dB',1);
    txt('reason',value(s.rate,'local msg/s')+' across shared hours. Highest matched rate within the selected strong signal ceiling.');
  }else{
    txt('candidate',s.status==='tie'?'Similar rates':'No recommendation');
    txt('reason',s.status==='tie'?'The leading rates match to 0.1 msg/s. Repeat the test over a longer period.':
      s.status==='unmatched'?'Too little time in common. Test each gain in the same hours or select a longer window.':
      'Two settings need at least 30 min each with valid counts and strong signals within the ceiling on both full and matched samples.');
  }
  txt('matched',s.eligible+' eligible gain levels · '+s.hours+' shared UTC hours');
}
function inspect(index){
  if(!data||hardware)return;
  const w=data.windows[0],g=w.gains[index];
  txt('inspect',g?format(g.gain)+' dB · '+value(g.rate,'msg/s')+' · '+value(g.strong_pct,'%',2)+' strong · '+value(g.noise,'dBFS')+' noise · '+duration(g.seconds):
    'SDR gain (dB) · '+w.gains.length+' observed settings · '+duration(w.stable)+' stable');
}
function gainView(){
  const w=data.windows[0],s=w.suggestion;
  $('gainView').hidden=false;
  txt('subtitle',periodText(w));
  metric('rate',w.total.rate,'msg/s',1);metric('strong',w.total.strong_pct,'%',2);
  metric('noise',w.total.noise,'dBFS',1);
  txt('stable',duration(w.stable));txt('stableHint',w.total.seconds?'Of '+duration(w.total.seconds)+' measured':'No measured time');
  choice(s);
  txt('gainCount',w.gains.length+' observed');
  const body=$('levels');body.replaceChildren();
  w.gains.forEach((g,i)=>{
    const tr=row(body,[format(g.gain),duration(g.seconds),format(g.rate),format(g.strong_pct,2),
      format(g.signal),format(g.noise),format(g.peak),format(g.matched?.rate),assessment(g,s)]);
    if(g.gain===s.gain)tr.classList.add('pick');
    if(g.strong_pct>s.limit)tr.children[3].className='toneB';
    tr.onpointerenter=()=>setHover(i);tr.onpointerleave=()=>setHover(-1);
  });
  if(!w.gains.length){
    const tr=row(body,[w.seen?'Gain was not reported by the decoder.':'No complete receiver intervals in this window.']);
    tr.firstChild.colSpan=9;
  }
  txt('excluded',format(w.seen,0)+' reports · excluded from gain rows: '+format(w.unstable,0)+' changing or unconfirmed, '+
      format(w.overlap,0)+' overlapping, '+format(w.missing,0)+' without gain.');
  inspect(hover);drawResponse();
}
function compareView(){
  const [a,b]=data.windows, m=settings.metric,unit=units(m).dist;
  const warning=warnings(data);
  $('comparison').hidden=false;$('caution').hidden=!warning;txt('caution',warning);
  const target=$('differences');target.replaceChildren();
  for(const {label,unit:u,x,y,diff} of comparisonRows(data,m)){
    const d=u==='%'?2:u==='h'||u==='s'?0:1;
    const show=n=>u==='s'?duration(n):format(n,d);
    const difference=u==='s'?(finite(diff)?diff===0?'0 min':(diff>0?'+':'−')+duration(Math.abs(diff)):'—'):
      signed(diff,d)+(u==='%'&&finite(diff)?' pp':'');
    row(target,[label+(u==='s'?'':' ('+u+')'),show(x),show(y),difference]);
  }
  const sectors=$('sectors');sectors.replaceChildren();
  for(const [deg,x,y,diff,an,bn] of bearingRows(data,m))
    row(sectors,[deg+'–'+(deg+10)+'°',format(x),format(y),signed(diff,1),format(an,0),format(bn,0)]);
  txt('aUnit','A ('+unit+')');txt('bUnit','B ('+unit+')');txt('rangeUnit','ADS-B · '+unit);
  txt('legendA','A · '+(active[0]?.name||'Window A'));txt('legendB','B · '+(active[1]?.name||'Window B'));
  txt('rangeNote','Maximum per 10° sector · '+a.coverage.hours+' / '+b.coverage.hours+' UTC hours with positions. Only full hours within each window. Positions may include network feeds. A gap means no samples.');
  drawRose();
}
function render(){
  if(!data)return;
  txt('retention',data.demo?'Synthetic example · no live data':'Receiver history '+data.retention+' days · coverage up to '+data.coverage_days+' days');
  const empty=data.windows.every(w=>!w.total.samples);
  status(data.collector_error?'Collector warning':empty?'No receiver measurements':'Recorded history · UTC',data.collector_error);
  const stale=!hardware&&data.windows[0].last&&data.now-data.windows[0].last>180&&!$('period').value.startsWith('profile-');
  banner(data.collector_error?'Collector warning. Showing stored measurements.':stale?'Last receiver report at '+utcLabel(data.windows[0].last)+' UTC. Showing stored history.':empty?'No complete receiver intervals. Check Receiver Analytics and the selected dates.':'');
  if(hardware)compareView();else gainView();
  $('export').disabled=hardware?empty&&data.windows.every(w=>!w.coverage.hours):!data.windows[0].gains.length;
}

// Shared plot setup. Numeric equivalents remain available in the tables.
function setup(id){
  const canvas=$(id),w=canvas.clientWidth,h=canvas.clientHeight,scale=Math.min(3,devicePixelRatio||1);
  if(!w||!h)return null;
  canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);
  const c=canvas.getContext('2d');c.scale(scale,scale);
  const css=getComputedStyle(document.body),color=key=>css.getPropertyValue('--'+key).trim();
  c.font=clamp(parseFloat(css.fontSize)*.86,10,14)+'px system-ui';c.textBaseline='middle';
  const label=(v,x,y,align='center',ink=color('muted'))=>{c.fillStyle=ink;c.textAlign=align;c.fillText(v,x,y)};
  const line=(x,y,x2,y2,stroke=color('border'),width=1)=>{
    c.strokeStyle=stroke;c.lineWidth=width;c.beginPath();c.moveTo(x,y);c.lineTo(x2,y2);c.stroke();
  };
  return {c,w,h,label,line,color,a:color('tone-a'),b:color('tone-b')};
}
function drawResponse(){
  if(!data||hardware)return;
  const w=data.windows[0],levels=w.gains,noise=$('metric').value==='noise';
  const plot=setup('response');if(!plot)return;
  const {c,w:width,h,label,line,a,b,color}=plot;
  const left=noise?'signal':'rate',right=noise?'noise':'strong_pct';
  txt('barKey',noise?'Signal · dBFS':'Local msg/s');txt('lineKey',noise?'Noise · dBFS':'Strong signals · %');
  const values=levels.flatMap(g=>[g[left],g[right]]).filter(finite);
  $('emptyChart').hidden=!!values.length;
  chartX=null;
  if(!values.length){
    txt('emptyChart',w.stable?'No measurements for this metric.':'Waiting for stable gain intervals.');return;
  }
  const x0=width<420?38:49,xEnd=width-(noise?12:42),y0=14,yEnd=h-29;
  const step=(xEnd-x0)/levels.length;
  chartX={x0,step,n:levels.length};
  const base=noise?Math.floor(Math.min(...values)/10)*10-5:0;
  const max=noise?Math.ceil(Math.max(...values)/5)*5+5:Math.max(4,Math.ceil(Math.max(...levels.map(g=>g.rate||0))/4/10)*40);
  const upper=noise?max:Math.max(1,Math.ceil(Math.max(...levels.map(g=>g.strong_pct||0))/4)*4);
  const x=i=>x0+(i+.5)*step, y=(v,hi)=>yEnd-(yEnd-y0)*(v-base)/(hi-base);
  for(let i=0;i<=4;i++){
    const py=yEnd-(yEnd-y0)*i/4;
    line(x0,py,xEnd,py);
    label(format(base+(max-base)*i/4,noise?1:0),x0-6,py,'right',a);
    if(!noise)label(format(upper*i/4,upper===1?2:0)+'%',xEnd+6,py,'left',b);
  }
  const stride=Math.ceil(39/step);
  for(const [i,g] of levels.entries()){
    if(i===hover){
      c.fillStyle=color('panel2');c.fillRect(x0+i*step,y0,step,yEnd-y0);
    }
    const bar=Math.min(56,step*.63);
    if(finite(g[left])){
      const top=y(g[left],max);
      c.fillStyle=a;c.globalAlpha=i===hover||g.gain===w.suggestion.gain?1:.63;
      c.beginPath();c.roundRect(x(i)-bar/2,top,bar,yEnd-top,[Math.min(5,bar/2),Math.min(5,bar/2),0,0]);c.fill();c.globalAlpha=1;
    }
    if(i%stride===0)label(format(g.gain),x(i),yEnd+16,'center',g.gain===w.suggestion.gain?a:color('muted'));
  }
  for(const [i,g] of levels.entries()){
    if(!finite(g[right]))continue;
    const py=y(g[right],upper),prev=levels[i-1]?.[right];
    if(finite(prev))line(x(i-1),y(prev,upper),x(i),py,b,2);
    c.beginPath();c.arc(x(i),py,i===hover?5:3.3,0,Math.PI*2);c.fillStyle=b;c.fill();
  }
}
function setHover(index){
  if(index===hover)return;
  hover=index;inspect(index);drawResponse();
}
$('response').onpointermove=e=>{
  if(!chartX)return;
  const i=Math.floor((e.offsetX-chartX.x0)/chartX.step);
  setHover(i>=0&&i<chartX.n?i:-1);
};
$('response').onpointerleave=()=>setHover(-1);
function drawRose(){
  if(!data||!hardware)return;
  const plot=setup('rose');if(!plot)return;
  const {w,h,c,label,color,line,a,b}=plot,rows=bearingRows(data,settings.metric);
  const distances=rows.flatMap(r=>r.slice(1,3)).filter(finite);
  const hide=!distances.length||data.different_sites;
  $('emptyRose').hidden=!hide;
  if(hide){
    txt('emptyRose',data.different_sites?'Choose windows from the same receiver location.':'No full UTC hours with ADS-B positions for these windows.');return;
  }
  const max=Math.max(4,Math.ceil(Math.max(...distances)/40)*40),cx=w/2,cy=h/2,R=Math.min(w,h)/2-28;
  c.lineWidth=1;c.strokeStyle=color('border');
  for(let i=1;i<=4;i++){
    c.beginPath();c.arc(cx,cy,R*i/4,0,Math.PI*2);c.stroke();
  }
  ['N','NE','E','SE','S','SW','W','NW'].forEach((name,i)=>{
    const angle=i*Math.PI/4,x=Math.sin(angle),y=-Math.cos(angle);
    line(cx,cy,cx+x*R,cy+y*R);label(name,cx+x*(R+16),cy+y*(R+16));
  });
  for(const [degree,x,y] of rows){
    for(const [dist,ink,width] of [[x,a,5],[y,b,2.5]]){
      if(!finite(dist))continue;
      c.strokeStyle=ink;c.lineWidth=width;c.beginPath();
      c.arc(cx,cy,R*dist/max,(degree-89.5)*Math.PI/180,(degree-80.5)*Math.PI/180);c.stroke();
    }
  }
  for(let i=1;i<=4;i++)label(max*i/4,cx+R*i/4-3,cy-9,'right');
}

// Hardware profiles label a chosen interval. No hardware names leave the browser.
for(const [field,values] of Object.entries(components)){
  for(const name of values)$(field).list?.append(new Option(name,name));
}
const slots=['A','B'].map(letter=>{
  const panel=$('profileSlot').content.firstElementChild.cloneNode(true);
  panel.querySelector('h3').textContent='Setup '+letter;
  const select=panel.querySelector('select'),start=panel.querySelector('.start'),end=panel.querySelector('.end');
  select.setAttribute('aria-label','Hardware for setup '+letter);
  const slot={panel,select,start,end,letter};
  select.onchange=()=>{
    const saved=profilesById(select.value);
    if(saved)fillSlot(slot,saved);
    else describe(slot);
    invalidate();
  };
  for(const input of [start,end])input.oninput=()=>{invalidate();describe(slot)};
  panel.querySelector('button').onclick=()=>openEditor(slot);
  $('slots').append(panel);return slot;
});
function slotWindow(slot){
  return {start:parseUTC(slot.start.value),end:parseUTC(slot.end.value)};
}
function describe(slot){
  const p=setupById(slot.select.value),w=slotWindow(slot);
  const saved=p?.start!==undefined;
  const changed=saved&&(p.start!==w.start||p.end!==w.end);
  slot.panel.querySelector('button').textContent=saved?'Edit profile':'Save profile';
  slot.panel.querySelector('.components').textContent=p?
    [saved?'':'Template',p.sdr,p.antenna,p.lna,p.filter,p.cable,p.notes,changed?'Window changed · unsaved':''].filter(Boolean).join(' · ')||'No hardware details entered':
    demo?'Select a demo profile or save your own example.':'Choose a hardware template or use Save profile to enter your own setup.';
}
function fillSlot(slot,w){
  slot.select.value=w.id||'';
  slot.start.value=utcInput(w.start);slot.end.value=utcInput(w.end);
  describe(slot);
}
function options(){
  const previous=$('period').value;
  const group=$('savedWindows');
  group.replaceChildren();group.disabled=!profiles.length;
  for(const profile of profiles)group.append(new Option(profile.name,profile.id));
  $('period').value=previous.startsWith('profile-')&&!profilesById(previous)?'24h':previous;
  for(const slot of slots){
    const id=slot.select.value;
    slot.select.replaceChildren(new Option('Custom window',''));
    for(const [label,items] of [['Saved profiles',profiles],['Hardware templates',templates]]){
      if(!items.length)continue;
      const choices=document.createElement('optgroup');
      choices.label=label;
      for(const p of items)choices.append(new Option(p.name,p.id));
      slot.select.append(choices);
    }
    slot.select.value=setupById(id)?id:'';
    describe(slot);
  }
}
function openEditor(slot){
  const w=slotWindow(slot),message=checkWindows([w],now());
  if(message){banner(message);return}
  editing=slot;
  const p=setupById(slot.select.value),saved=p?.start!==undefined;
  for(const k of fields)$(k).value=p?.[k]||'';
  $('remove').hidden=$('duplicate').hidden=!saved;
  txt('editorTitle',(saved?'Edit':'Save')+' setup '+slot.letter);
  txt('saveWindow',periodText(w));txt('formError','');
  $('editor').showModal();$('name').focus();
}
function saveChanges(next,selected){
  try{localStorage.setItem(profileKey,JSON.stringify(next))}
  catch{txt('formError','Cannot save. Check browser storage permissions and available space.');return}
  profiles=next;
  options();
  if(selected)fillSlot(editing,selected);
  $('editor').close();invalidate();
  status('Ready to compare');
}
$('profileForm').onsubmit=e=>{
  e.preventDefault();
  const id=e.submitter===$('duplicate')?'':profilesById(editing.select.value)?.id||'';
  const updated=Object.fromEntries(fields.map(k=>[k,$(k).value.trim()]));
  if(!updated.name){txt('formError','Enter a profile name.');return}
  if(profiles.some(p=>p.id!==id&&p.name.toLowerCase()===updated.name.toLowerCase())){
    txt('formError','Choose a different profile name.');return;
  }
  updated.id=id||'profile-'+Date.now();
  Object.assign(updated,slotWindow(editing));
  saveChanges([updated,...profiles.filter(p=>p.id!==id)],updated);
};
$('remove').onclick=()=>{
  const id=profilesById(editing.select.value)?.id;
  if(id&&confirm('Delete this browser profile? Receiver history will be kept.'))
    saveChanges(profiles.filter(p=>p.id!==id),null);
};
$('close').onclick=()=>$('editor').close();

async function load(){
  invalidate();hover=-1;
  const params=new URLSearchParams({demo:demo?'1':'0',limit:$('limit').value});
  if(hardware){
    const windows=slots.map(slotWindow),error=checkWindows(windows,now());
    if(error){banner(error);return}
    const [a,b]=windows;
    for(const [k,v] of Object.entries({start:a.start,end:a.end,startB:b.start,endB:b.end}))params.set(k,v);
    active=slots.map(slot=>setupById(slot.select.value));
  }else{
    const period=$('period').value,p=profilesById(period);
    if(p){params.set('start',p.start);params.set('end',p.end)}
    else params.set('period',period);
    active=[p];
  }
  const request=new AbortController();controller=request;
  const timer=setTimeout(()=>request.abort(),25000);
  $('refresh').disabled=true;status('Loading measurements…');
  try{
    const res=await fetch('api/gain?'+params,{signal:request.signal,cache:'no-store'});
    const result=await res.json();
    if(controller!==request)return;
    if(!res.ok||result.demo!==demo||result.windows.length!==(hardware?2:1))
      throw Error(result.error||'Unexpected receiver response');
    data=result;render();
  }catch(err){
    if(controller!==request)return;
    banner(err.name==='AbortError'?'Receiver analysis timed out. Try a shorter period.':err.message||'Receiver analysis unavailable.');
    status('Measurements unavailable',true);
  }finally{
    clearTimeout(timer);
    if(controller===request){$('refresh').disabled=false;controller=null}
  }
}
function view(){
  hardware=location.hash==='#hardware';
  $('gainTab').removeAttribute('aria-current');$('hardwareTab').removeAttribute('aria-current');
  $(hardware?'hardwareTab':'gainTab').setAttribute('aria-current','page');
  $('hardwareView').hidden=!hardware;$('period').hidden=hardware;
  txt('pageTitle',hardware?'Hardware comparison':'Gain Analyzer');
  txt('subtitle',hardware?'Compare two setups on this receiver · UTC':'Local SDR measurements');
  $('demoLink').hash=hardware?'hardware':'gain';
  load();
}
$('compareForm').onsubmit=e=>{e.preventDefault();load()};
$('refresh').onclick=load;
$('limit').onchange=$('period').onchange=load;
$('metric').onchange=drawResponse;
$('theme').onclick=()=>{settings.theme=settings.theme==='light'?'dark':'light';theme(true)};
$('units').onclick=()=>{settings.metric=!settings.metric;theme(true)};
$('export').onclick=()=>{
  if(!data)return;
  const csv=exportCSV(data,active,settings.metric);
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');link.href=url;
  link.download='skyscope-'+(hardware?'hardware':'gain')+(demo?'-demo':'')+'-'+utcInput(data.now).slice(0,10)+'.csv';
  link.click();setTimeout(()=>URL.revokeObjectURL(url),1200);
};
options();
slots.forEach((s,i)=>fillSlot(s,(demo&&profilesById('profile-demo'+i))||defaults[i]));
const observer=new ResizeObserver(()=>hardware?drawRose():drawResponse());
observer.observe($('response'));observer.observe($('rose'));
window.addEventListener('hashchange',view);
theme();view();

document.getElementById('stationsLink').href='stations.html'+(new URLSearchParams(location.search).get('demo')==='1'?'?demo=1&grid=1':'');
