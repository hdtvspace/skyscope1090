import {finite,clamp,units,converted} from './core.mjs';
import {state,comparable,command,csv,startOfDayWindow} from './stations-core.mjs';

const $=id=>document.getElementById(id);
const demo=new URLSearchParams(location.search).get('demo')==='1';
const storage='skyscope1090.settings.v1';
let settings={},data,timer;
try { settings=JSON.parse(localStorage.getItem(storage)||'{}')||{}; } catch {}
const fmt=(n,d=1)=>finite(n)?Number(n.toFixed(d)).toLocaleString('en-US'):'—';
const dist=n=>converted(n,'dist',settings.metric);
const utc=(n,full=false)=>new Date(n*1000).toISOString().slice(full?0:11,full?16:19).replace('T',' ');
function make(tag,text,cls) {
  const node=document.createElement(tag);
  if(text!==undefined) node.textContent=text;
  if(cls) node.className=cls;
  return node;
}
function appearance(save=false) {
  const root=document.documentElement, light=settings.theme==='light';
  root.dataset.theme=light?'light':'dark';
  root.style.setProperty('--font',clamp(Number(settings.font)||13,11,18)+'px');
  root.style.setProperty('--accent',light?'#087f75':'#25c9ca');
  $('theme').textContent=light?'☾':'☀';
  $('units').textContent=settings.metric?'Metric · km / m':'Aviation · NM / ft';
  if(save) try {
    const old=JSON.parse(localStorage.getItem(storage)||'{}');
    localStorage.setItem(storage,JSON.stringify({...old,theme:settings.theme,metric:settings.metric}));
  } catch {}
  if(data) render();
}

function card(row,index) {
  const parent=make('article',undefined,'analysis-card'), head=make('div',undefined,'analysis-card-head');
  const label=make('div'), status=state(row);
  const kind=demo?'Simulated':index?'Remote':'Local';
  label.append(make('h3',row.name),make('small',kind+(row.data?' · '+(row.status==='ok'?'Checked '+utc(row.data.now):'Last response '+utc(row.data.now,true))+' UTC':'')));
  head.append(label,make('span',status,'badge'+(status==='Live'?' ready':'')));
  parent.append(head);
  if(row.status==='ok') {
    const v=row.data.live, grid=make('div',undefined,'metrics'), sub=make('div',undefined,'footline');
    function metric(name,value,unit,detail) {
      const item=make('div'), number=make('strong',fmt(value));
      if(unit && finite(value)) number.append(make('span',' '+unit));
      item.append(make('small',name),number,make('small',detail));
      grid.append(item);
    }
    metric('Aircraft',v.aircraft,'',fmt(v.positioned)+' with position');
    metric('Messages / second',v.rate,'',fmt(v.local_rate)+' local / s');
    metric('ADS-B range',dist(v.range_km),units(settings.metric).dist,'Fresh positions');
    metric('SDR gain',v.gain,'dB','Latest reported');
    metric('Above −3 dBFS',v.strong_pct,'%','Local messages');
    metric('Noise floor',v.noise,'dBFS','Signal '+fmt(v.signal)+' dBFS');
    for(const text of ['ADS-B '+fmt(v.adsb),'MLAT '+fmt(v.mlat),'Mode-S '+fmt(v.mode_s),
      'CPU '+fmt(v.cpu_c)+' °C','Active alerts '+fmt(v.alerts)]) sub.append(make('span',text));
    parent.append(grid,sub);
  } else {
    const hints={connecting:'Waiting for the receiver…',offline:'Check the private network, port and SkyScope service.',
      upgrade:'Update the remote SkyScope installation and verify its address.',clock:'Synchronize the clocks on both receivers.',
      invalid:'The response is not a valid SkyScope summary.',http:'The station returned an HTTP error. Check its address and access rules.'};
    parent.append(make('p',hints[row.status]));
  }
  if(!demo) {
    const nav=make('nav');
    for(const [text,path] of [['Live traffic','/'],['Analytics','/analytics.html'],['Health','/health.html']]) {
      const link=make('a',text+(index?' ↗':''));
      link.href=(row.url||'')+path;
      if(index) { link.target='_blank'; link.rel='noopener noreferrer'; }
      nav.append(link);
    }
    parent.append(nav);
  }
  return parent;
}

function shape(parent,tag,attrs,text) {
  const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [k,v] of Object.entries(attrs)) el.setAttribute(k,v);
  if(text!==undefined) el.textContent=text;
  parent.append(el);
  return el;
}
function chart(id,width,height,label) {
  $(id).replaceChildren();
  return shape($(id),'svg',{viewBox:'0 0 '+width+' '+height,role:'img','aria-label':label});
}
const series=i=>i?'b':'a';
const letter=i=>i?'B':'A';
function trend(values,unit,stamp) {
  const available=values.flat().filter(finite);
  if(!available.length) { $('trend').textContent='No samples for this metric'; return; }
  const compact=$('trend').clientWidth<520, step=compact?14:26, width=step*24, x=54;
  const svg=chart('trend',width+66,260,'Hourly comparison in '+unit);
  const top=Math.max(1,Math.ceil(Math.max(...available)*1.05));
  for(let i=0;i<=4;i++) {
    const y=224-i*50;
    shape(svg,'line',{x1:x,x2:x+width,y1:y,y2:y});
    shape(svg,'text',{x:x-8,y:y+4,'text-anchor':'end'},fmt(top*i/4,top>10?0:2));
  }
  shape(svg,'text',{x,y:14},unit);
  for(let j=0;j<24;j++) {
    const hour=utc(stamp+j*3600).slice(0,5), left=x+step*j;
    if(j%(compact?4:3)===0) shape(svg,'text',{x:left,y:247},hour);
    values.forEach((list,i)=>{
      const v=list[j];
      if(!finite(v)) return;
      const h=Math.max(1,200*v/top);
      const bar=shape(svg,'rect',{x:left+step*(.08+i*.44),y:224-h,width:step*.38,height:h,rx:1,class:series(i)});
      shape(bar,'title',{},letter(i)+' · '+hour+' UTC · '+fmt(v,2)+' '+unit);
    });
  }
}
function polar(values,unit) {
  const available=values.flat().filter(finite);
  $('radius').textContent='';
  if(!available.length) { $('bearings').textContent='No ADS-B coverage samples'; return; }
  const svg=chart('bearings',360,310,'ADS-B distance by bearing in '+unit);
  const top=Math.max(25,Math.ceil(Math.max(...available)/25)*25);
  $('radius').textContent='Outer ring · '+top+' '+unit;
  const point=(angle,r)=>[180+Math.sin(angle*Math.PI/180)*r,155-Math.cos(angle*Math.PI/180)*r];
  for(let r=32;r<=128;r+=32) shape(svg,'circle',{cx:180,cy:155,r});
  ['N','NE','E','SE','S','SW','W','NW'].forEach((label,i)=>{
    const [x,y]=point(i*45,147), [x2,y2]=point(i*45,128);
    shape(svg,'line',{x1:180,y1:155,x2,y2});
    shape(svg,'text',{x,y:y+4,'text-anchor':'middle'},label);
  });
  values.forEach((list,i)=>list.forEach((v,j)=>{
    if(!finite(v)) return;
    const r=Math.max(1,v/top*128), start=j*10+.4+i*5;
    const arc=shape(svg,'path',{class:series(i),d:'M'+point(start,r)+' A'+r+' '+r+' 0 0 1 '+point(start+4.2,r)});
    shape(arc,'title',{},letter(i)+' · '+(j*10)+'–'+(j*10+10)+'° · '+fmt(v)+' '+unit);
  }));
}
function table(title,rows,labels) {
  const box=make('div');
  for(const name of [title,'A','B']) box.append(make('b',name));
  labels.forEach((label,j)=>box.append(make('span',label),...rows.map(r=>make('span',fmt(r[j],2)))));
  return box;
}
function compare() {
  $('compare').hidden=!data||data.stations.length<2;
  if($('compare').hidden) return;
  const indexes=[$('first').selectedIndex,$('second').selectedIndex];
  Array.from($('cards').children).forEach((el,i)=>{
    el.classList.toggle('a',indexes[0]===i);
    el.classList.toggle('b',indexes[1]===i);
  });
  const start=startOfDayWindow(data.now), histories=indexes.map(i=>comparable(data.stations[i],data.now));
  $('period').textContent='24 hours · '+utc(start,true)+' – '+utc(start+86400,true)+' UTC';
  const key=$('metric').value, distance=units(settings.metric).dist;
  const unit={rate:'msg/s',aircraft:'aircraft',gain:'dB',range_km:distance,strong_pct:'%'}[key];
  const hours=histories.map(h=>Array.from({length:24},(_,j)=>{
    const n=h?.hours[j][key];
    return key==='range_km'?dist(n):n;
  }));
  const sectors=histories.map(h=>Array.from({length:36},(_,j)=>dist(h?.sectors[j])));
  trend(hours,unit,start);
  polar(sectors,distance);
  $('coverage').textContent=hours.map((r,i)=>letter(i)+' · '+r.filter(finite).length+'/24 hours').join('     /     ')+
    (histories.includes(null)?' · Check receiver connectivity and Analytics.':'');
  if($('values').parentElement.open) $('values').replaceChildren(
    table('UTC · '+unit,hours,hours[0].map((_,j)=>utc(start+j*3600).slice(0,5))),
    table('Sector · '+distance,sectors,sectors[0].map((_,j)=>j*10+'–'+(j*10+10)+'°')));
}

function render() {
  const rows=data.stations, connected=rows.filter(s=>s.status==='ok').length;
  rows[0].name ||= settings.name || 'Local receiver';
  $('summary').textContent=connected+' of '+rows.length+' reachable';
  $('statusDot').className='status-dot'+(connected===rows.length?' live':'');
  $('subtitle').textContent='Updated '+utc(data.now)+' UTC · Auto refresh every 10 s';
  $('banner').hidden=!data.config_error&&!demo;
  $('banner').textContent=demo?'Demo · Synthetic readings only. No receivers are contacted.':
    'Cannot read stations.json. Check the file format and permissions on this receiver.';
  $('configure').disabled=demo||data.config_error;
  $('csv').disabled=false;
  $('intro').hidden=rows.length!==1||data.config_error;
  // Keep keyboard focus on station links across automatic updates.
  const links=Array.from($('cards').querySelectorAll('a')), focus=links.indexOf(document.activeElement);
  $('cards').replaceChildren(...rows.map(card));
  if(focus>=0) $('cards').querySelectorAll('a')[focus]?.focus({preventScroll:true});
  for(const [i,el] of [$('first'),$('second')].entries()) {
    if(el.options.length===rows.length && rows.every((r,j)=>r.name===el.options[j].text)) continue;
    const prev=el.value;
    el.replaceChildren(...rows.map(r=>new Option(r.name,r.name)));
    el.selectedIndex=rows.some(r=>r.name===prev)?rows.findIndex(r=>r.name===prev):i;
  }
  if(rows.length>1&&$('first').selectedIndex===$('second').selectedIndex) $('second').selectedIndex=$('first').selectedIndex===0?1:0;
  compare();
}

async function refresh() {
  clearTimeout(timer);
  $('refresh').disabled=true;
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),8000);
  try {
    const response=await fetch('/api/stations'+(demo?'?demo=1':''),{cache:'no-store',signal:controller.signal});
    if(!response.ok) throw Error();
    data=await response.json();
    if(data.demo!==demo||!data.stations?.length) throw Error();
    render();
  } catch {
    data=null;
    $('summary').textContent='Unavailable';
    $('statusDot').className='status-dot offline';
    $('subtitle').textContent='Retrying in 10 s';
    $('banner').hidden=false;
    $('banner').textContent='Cannot load station data. Check this receiver and update SkyScope if needed.';
    $('cards').replaceChildren();
    $('intro').hidden=$('compare').hidden=$('csv').disabled=$('configure').disabled=true;
  } finally {
    clearTimeout(timeout);
    $('refresh').disabled=false;
    timer=setTimeout(refresh,data?.stations.some(row=>row.polling)?1000:10000);
  }
}

function preview() {
  const rows=Array.from($('peers').children,row=>({name:row.querySelector('input').value,url:row.querySelector('input[type=url]').value}));
  $('add').disabled=rows.length>=7;
  $('copy').textContent='Copy command';
  $('warning').textContent='';
  try {
    $('command').value=command($('local').value,rows,location.origin);
    $('copy').disabled=false;
    if(!rows.length) $('warning').textContent='Local only. This removes all remote stations.';
  } catch(error) {
    $('command').value='';
    $('copy').disabled=true;
    $('warning').textContent=error.message;
  }
}
function addPeer(peer={}) {
  const row=make('div'),remove=make('button','Remove');
  for(const [name,type,title,placeholder] of [['name','text','Remote name','Island coast'],['url','url','SkyScope address','http://receiver-b:8089']]) {
    const label=make('label',title), input=make('input');
    input.type=type;
    input.maxLength=type==='text'?48:300;
    input.autocomplete='off';
    input.value=peer[name]||'';
    input.placeholder=placeholder;
    label.append(input);
    row.append(label);
  }
  remove.onclick=()=>{row.remove();preview();};
  row.append(remove);
  $('peers').append(row);
}
$('configure').onclick=()=>{
  $('local').value=data.stations[0].name;
  $('peers').replaceChildren();
  data.stations.slice(1).forEach(addPeer);
  if(data.stations.length===1) addPeer();
  preview();
  $('editor').showModal();
};
$('close').onclick=()=>$('editor').close();
$('add').onclick=()=>{ addPeer(); preview(); $('peers').lastChild.querySelector('input').focus(); };
$('editor').oninput=preview;
$('copy').onclick=async()=>{
  try {
    await navigator.clipboard.writeText($('command').value);
    $('copy').textContent='Copied';
  } catch {
    $('command').focus();
    $('command').select();
    $('warning').textContent='Command selected. Press Ctrl+C or ⌘C to copy.';
  }
};
$('csv').onclick=()=>{
  const link=make('a');
  link.href=URL.createObjectURL(new Blob([csv(data.stations,data.now,settings.metric)],{type:'text/csv;charset=utf-8'}));
  link.download='skyscope-stations'+(demo?'-demo':'')+'-'+data.now+'.csv';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
};
for(const [el,other] of [[$('first'),$('second')],[$('second'),$('first')]]) el.onchange=()=>{
  if(el.selectedIndex===other.selectedIndex) other.selectedIndex=el.selectedIndex===0?1:0;
  compare();
};
$('values').parentElement.ontoggle=compare;
$('metric').onchange=compare;
window.addEventListener('resize',compare);
$('refresh').onclick=refresh;
$('theme').onclick=()=>{settings.theme=settings.theme==='light'?'dark':'light';appearance(true);};
$('units').onclick=()=>{settings.metric=!settings.metric;appearance(true);};
if(demo) {
  $('mode').textContent='Demo · Simulated data';
  document.querySelectorAll('.headbuttons a').forEach(el=>el.href+='?demo=1&grid=1');
  $('demoLink').href='stations.html';
  $('demoLink').textContent='Go live';
  $('configure').hidden=true;
}
appearance();
refresh();
