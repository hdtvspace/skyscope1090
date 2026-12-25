// Receiver-local weather. Airport reports use knots, observation winds use km/h.
import {finite,converted,units} from './core.mjs';

const wxColors={VFR:'#15803d',MVFR:'#1d60cb',IFR:'#be243a',LIFR:'#9723a3'};
const wxTime=stamp=>finite(stamp)?new Date(stamp*1000).toISOString().slice(11,16)+' UTC':'—';
const wxDate=stamp=>finite(stamp)?new Date(stamp*1000).toISOString().slice(5,16).replace('T',' ')+' UTC':'—';
const wxNum=(v,unit='',places=0)=>finite(v)?v.toFixed(places)+unit:'—';
const wxDir=dir=>finite(dir)?String(Math.round(dir)).padStart(3,'0')+'°':'—';
const wxEl=(tag,cls,value)=>{
  const el=document.createElement(tag);el.className=cls||'';
  if(value!=null)el.textContent=value;
  return el;
};

export function wxFresh(report,now=Date.now()/1000){
  return finite(report?.time)&&now-report.time<=5400&&now-report.time>=-120;
}
export function wxSpeed(v,metric,inKnots=false){
  return finite(v)?wxNum(converted(inKnots?v:v/1.852,'speed',metric),' '+units(metric).speed):'—';
}
export function wxVisibility(m,metric){
  if(!finite(m?.visibility))return '—';
  return (m.minimum?'≥ ':'')+wxNum(converted(m.visibility/1000,'dist',metric),' '+units(metric).dist,1);
}

export function wxDemo(now=Date.now()/1000){
  const time=Math.floor(now/600)*600;
  const observation={id:'DEMO',name:'Demo station',time,lat:53.82,lon:9.55,temp:12.4,humidity:77,
    pressure:1018,wind:17,direction:240,gust:31,rain:.6,period:60};
  const airports=['VFR','MVFR','IFR','LIFR'].map((category,i)=>{
    const id='ZZZ'+String.fromCharCode(65+i), ceiling=[4000,2100,700,300][i];
    return {id,name:'Sample airfield '+(i+1),lat:53.82+[.54,.48,-.64,-.42][i],lon:9.55+[.41,-1.23,.77,-.96][i],
      metar:{time,category,visibility:[10000,7000,3200,1200][i],minimum:i===0,dew:8,temp:12,pressure:1018,
        wind:10,direction:240,gust:18,ceiling,clouds:[{cover:'BKN',base:ceiling}],
        raw:'DEMO '+id+' 24010G18KT '+['9999','7000','3200','1200'][i]+' BKN'+String(ceiling/100).padStart(3,'0')+' 12/08 Q1018'},
      taf:{time,raw:'SYNTHETIC TAF · 24010KT 9999 SCT030 TEMPO 5000 -SHRA BKN014'}};
  });
  return {status:'demo',region:'demo',updated:time,alerts:[{title:'Demo · wind gusts',text:'Fictional alert for the offline example.',end:time+3600,
    polygon:[[54.19,9.21],[54.39,9.69],[54.24,10.03],[54.09,9.44]]}],
    alertTime:time,sigmetTime:time,observation,airports,errors:{},
    forecast:{name:'Synthetic hourly outlook',rows:Array.from({length:8},(_,i)=>({
      time:time+3600*(i+1),temp:12.4-i*.6,wind:17+i,rain:i<3?.4:0}))}};
}

function wxArrow(ctx,x,y,direction,ink,outline){
  if(!finite(direction))return;
  ctx.save();ctx.translate(x,y);
  // A wind direction is reported FROM. The arrow shows the motion of the air.
  ctx.rotate((direction+180)*Math.PI/180);
  ctx.beginPath();ctx.moveTo(0,9);ctx.lineTo(0,-9);ctx.moveTo(-5,-3);ctx.lineTo(0,-9);ctx.lineTo(5,-3);
  ctx.lineWidth=5;ctx.strokeStyle=outline;ctx.stroke();
  ctx.lineWidth=2.3;ctx.strokeStyle=ink;ctx.stroke();ctx.restore();
}

export function drawWeather(map,ink,background){
  const data=map.weather,opts=map.opts,ctx=map.ctx;
  map.wxTargets=[];
  if(!data)return;
  ctx.save();
  if(opts.wxAlerts)for(const alert of data.alerts||[]){
    if(!alert.polygon?.length||alert.end<Date.now()/1000)continue;
    ctx.beginPath();
    alert.polygon.forEach(([lat,lon],i)=>{
      const point=map.screen(lat,lon);
      if(i)ctx.lineTo(...point);else ctx.moveTo(...point);
    });
    ctx.closePath();ctx.fillStyle='#ff97251e';ctx.fill();
    ctx.strokeStyle=opts.theme==='light'?'#9b4800':'#ffb44d';ctx.lineWidth=2;
    ctx.setLineDash([6,4]);ctx.stroke();ctx.setLineDash([]);
  }
  const obs=data.observation;
  if(opts.wxWind&&wxFresh(obs)&&obs.wind>0){
    const [x,y]=map.screen(obs.lat,obs.lon);
    wxArrow(ctx,x,y,obs.direction,ink,background);
  }
  for(const a of data.airports||[]){
    const [x,y]=map.screen(a.lat,a.lon);
    if(x<-60||x>map.w+60||y<-40||y>map.h+40)continue;
    const m=wxFresh(a.metar)?a.metar:null;
    const color=wxColors[m?.category]||'#526176';
    if(opts.wxWind&&m?.wind>0&&!m.variable)wxArrow(ctx,x,y-22,m.direction,ink,background);
    if(!opts.wxAirports)continue;
    ctx.fillStyle=color;ctx.strokeStyle=background;ctx.lineWidth=2;
    ctx.beginPath();if(ctx.roundRect)ctx.roundRect(x-23,y-10,46,20,6);else ctx.rect(x-23,y-10,46,20);ctx.fill();ctx.stroke();
    ctx.fillStyle='#fff';ctx.font='bold 11px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.fillText(a.id,x,y+.5);
    map.wxTargets.push({x,y,id:a.id});
  }
  ctx.restore();
}

export class WeatherCenter {
  constructor(map,read,save,getJSON){
    this.map=map;this.read=read;this.save=save;this.getJSON=getJSON;
    this.$=id=>document.getElementById(id);
    const $=this.$;
    this.which=null;this.data=null;this.revision=0;
    this.map.onAirport=code=>this.open(code);
    $('wxOpen').onclick=()=>this.open(null);
    $('wxClose').onclick=()=>$('wxDialog').close();
    $('wxAgain').onclick=()=>this.load(this.demo);
    $('wxAirfield').onchange=()=>{this.which=$('wxAirfield').value;this.renderAirport()};
    for(const id of ['wxAirports','wxAlerts','wxWind']){
      $(id).onchange=()=>{
        this.read()[id]=$(id).checked;this.save();this.render();
      };
    }
    $('wxNative').onclick=()=>{
      const img=$('wxRadarImage');
      img.hidden=true;
      $('wxNativeHint').textContent='Loading AEMET radar…';
      img.onload=()=>{img.hidden=false;$('wxNativeHint').textContent='© AEMET · Regional image · see image timestamp'};
      img.onerror=()=>{$('wxNativeHint').textContent='AEMET radar unavailable'};
      img.src='api/radar/canary?frame='+Math.floor(Date.now()/600000);
    };
  }
  open(code){
    this.which=code||this.which;
    this.render();
    const dialog=this.$('wxDialog');
    if(!dialog.open)dialog.showModal();
    dialog.scrollTop=0;
    if(code)this.$('wxAirport').scrollIntoView({block:'nearest'});
  }
  async load(demo){
    clearTimeout(this.timer);
    const ticket=++this.revision;
    if(this.demo!==demo){
      this.data=null;this.which=null;
      this.$('wxRadarImage').hidden=true;
      this.$('wxRadarImage').removeAttribute('src');this.$('wxNativeHint').textContent='';
    }
    this.demo=demo;
    if(!this.data)this.render();
    let data;
    try{data=demo?wxDemo():await this.getJSON('api/weather')}
    catch{data={status:'offline',airports:[]}}
    if(ticket!==this.revision)return;
    this.data=data;
    this.render();
    // Only read the Pi cache. The server controls the actual provider schedule.
    this.timer=setTimeout(()=>this.load(demo),data.status==='loading'?10000:60000);
  }
  render(){
    const $=this.$,d=this.data||{status:'loading'},o=d.observation,cfg=this.read(),metric=cfg.metric;
    const waiting={loading:'Updating…',unconfigured:'Choose a weather region on the Pi',off:'Weather disabled on server',offline:'Weather cache unavailable'};
    const status=waiting[d.status]||'Observation unavailable';
    const fresh=wxFresh(o),alerts=d.alerts||[];
    this.map.weather=d;this.map.request();
    for(const id of ['wxAirports','wxWind','wxAlerts'])$(id).checked=!!cfg[id];
    $('wxSite').textContent=o?.name||status;
    $('wxOpen').title='Weather Center · '+(o?.name||status);
    $('wxNumbers').textContent=o?[
      wxNum(o.temp,' °C',1),o.wind!=null?[o.direction!=null?wxDir(o.direction):'',wxSpeed(o.wind,metric)].join(' ').trim():'',
      wxNum(o.pressure,' hPa'),wxNum(o.humidity,'%'),o.rain==null?'':wxNum(o.rain,' mm',1)
    ].filter(x=>x&&x!=='—').join('   ·   '):'';
    $('wxStamp').textContent=o?(fresh?'':'Stale · ')+wxTime(o.time):'';
    $('wxStamp').classList.toggle('wx-warn',!!o&&!fresh);
    const badge=$('wxCount');
    badge.hidden=!cfg.wxAlerts||!alerts.length;
    badge.textContent=alerts.length+' alert'+(alerts.length===1?'':'s');
    $('wxHeading').textContent=o?.name||status;
    const notices=[];
    if(demoStatus(d))notices.push('Synthetic examples · no live weather');
    if(d.status==='off'||d.status==='unconfigured')notices.push('Select a profile with weather-setup.sh on the receiver.');
    if(d.region==='canary'&&!d.keyConfigured)notices.push('Maspalomas station requires a local AEMET key. Run weather-setup.sh canary on the receiver.');
    if(o&&!fresh)notices.push('Stale observation · check timestamp');
    const names={station:'Station',airportStation:'Airport station',alerts:'Weather warnings',forecast:'Forecast',metar:'METAR',taf:'TAF',sigmets:'SIGMET'};
    for(const [k,v] of Object.entries(d.errors||{}))notices.push((names[k]||k)+' · '+v);
    $('wxIssue').textContent=notices.join('   /   ');
    $('wxIssue').hidden=!notices.length;
    $('wxObserved').textContent=o?'Observed '+wxDate(o.time):'';
    this.measurements('wxValues',o?[
      ['Temperature',wxNum(o.temp,' °C',1)],['Humidity',wxNum(o.humidity,'%')],
      ['Wind from',wxDir(o.direction)],['Wind',wxSpeed(o.wind,metric)],
      ['Gusts',wxSpeed(o.gust,metric)],['Pressure',wxNum(o.pressure,' hPa',1)],
      ['Rain · '+o.period+' min',wxNum(o.rain,' mm',1)]
    ]:[]);
    $('wxForecastTitle').textContent=[d.forecast?.name||'Local forecast',
      d.forecast?.issued?'Issued '+d.forecast.issued.replace('T',' '):''].filter(Boolean).join(' · ');
    const cards=$('wxOutlook');cards.replaceChildren();
    for(const r of d.forecast?.rows||[]){
      const col=wxEl('div','wx-hour');
      col.append(wxEl('small','',r.date||wxTime(r.time)),wxEl('strong','',(finite(r.high)?'Max ':'')+wxNum(r.temp??r.high,' °C',1)),
                 wxEl('span','',r.sky||wxSpeed(r.wind,metric)),wxEl('span','',r.breeze||wxNum(r.rain,' mm',1)));
      cards.append(col);
    }
    if(!cards.childElementCount)cards.textContent='Forecast unavailable';
    const choose=$('wxAirfield');
    choose.replaceChildren();
    for(const a of d.airports||[]){
      const opt=wxEl('option','',a.id+' · '+a.name);opt.value=a.id;choose.append(opt);
    }
    $('wxAirport').hidden=!choose.childElementCount;
    this.renderAirport();
    $('wxAemetLinks').hidden=d.region!=='canary';
    $('wxNative').hidden=d.region!=='canary'||!d.keyConfigured;
    $('wxNotices').hidden=!cfg.wxAlerts;
    const warnings=$('wxWarnings');warnings.replaceChildren();
    const feeds=d.region==='north'?'DWD · Steinburg':d.region==='canary'?'AEMET · Este, sur y oeste de Gran Canaria':demoStatus(d)?'Demo':'Local';
    $('wxScope').textContent=feeds+' · '+wxTime(d.alertTime)+' / regional SIGMET · '+wxTime(d.sigmetTime);
    for(const warning of alerts){
      const item=wxEl('div','wx-alert');
      item.append(wxEl('strong','',warning.title),wxEl('div','',warning.text));
      if(warning.published)item.append(wxEl('small','','Published '+warning.published));
      if(warning.end)item.append(wxEl('small','',(warning.start?wxDate(warning.start)+' – ':'Until ')+wxDate(warning.end)));
      warnings.append(item);
    }
    if(!alerts.length){
      const current=[d.alertTime,d.sigmetTime].every(t=>finite(t)&&Date.now()/1000-t<1800);
      warnings.textContent=current?'No matching warnings in the latest reports.':'Warning data incomplete or unavailable.';
    }
    $('wxCredits').textContent=demoStatus(d)?'Synthetic data':d.region?
      (d.region==='north'?'© Deutscher Wetterdienst':'Fuente: AEMET · © AEMET')+' · NOAA Aviation Weather Center · checked '+wxDate(d.updated):'Receiver weather';
  }
  measurements(id,fields){
    const parent=this.$(id);parent.replaceChildren();
    for(const [name,value] of fields){
      const box=wxEl('div');box.append(wxEl('dt','',name),wxEl('dd','',value));parent.append(box);
    }
  }
  renderAirport(){
    const $=this.$,d=this.data,metric=this.read().metric;
    const airport=d?.airports?.find(a=>a.id===this.which)||d?.airports?.[0];
    if(!airport)return;
    this.which=airport.id;
    $('wxAirfield').value=airport.id;
    const obs=d.airportStation;
    $('wxAirportStation').textContent=airport.id==='GCLP'&&obs?
      ['AEMET · '+obs.id,wxDate(obs.time),wxNum(obs.temp,' °C',1),wxSpeed(obs.wind,metric),wxNum(obs.humidity,'%')].join(' · '):'';
    const m=airport.metar,category=wxFresh(m)?m.category:null;
    $('wxCategory').textContent=category||(m&&!wxFresh(m)?'Stale':'Unknown');
    $('wxCategory').style.background=wxColors[category]||'#526176';
    $('wxMetarTime').textContent=m?wxDate(m.time):'';
    const height=ft=>wxNum(converted(ft,'alt',metric),' '+units(metric).alt);
    this.measurements('wxFlightValues',m?[
      ['Wind from',m.variable?'VRB':wxDir(m.direction)],['Wind',wxSpeed(m.wind,metric,true)],
      ['Gusts',wxSpeed(m.gust,metric,true)],['Visibility',wxVisibility(m,metric)],
      ['Ceiling',finite(m.ceiling)?height(m.ceiling):m.cavok?'CAVOK':'—'],
      ['QNH',wxNum(m.pressure,' hPa')],['Temperature',wxNum(m.temp,' °C',1)],['Dew point',wxNum(m.dew,' °C',1)]
    ]:[]);
    $('wxClouds').textContent=[m?.conditions,...(m?.clouds||[]).map(c=>c.cover+(finite(c.base)?' '+height(c.base):''))].filter(Boolean).join(' · ');
    $('wxRaw').textContent=m?.raw||'No METAR available';
    $('wxTaf').textContent=airport.taf?.raw||'No TAF available';
    $('wxTafTime').textContent=airport.taf?'Issued '+wxDate(airport.taf.time):'';
  }
}
function demoStatus(data){return data.status==='demo'}
