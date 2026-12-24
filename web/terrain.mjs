import {finite,coord,destination,haversine} from './core.mjs';

const TERRAIN_PALETTES={
  dark:['#d8a8ff','#87c8ff','#ff93c2','#f6d67a','#9ee4a7','#e7e9ef'],
  light:['#7041ac','#2459a7','#a22b6c','#886000','#206d46','#475569'],
};
export function terrainAltitudeLabel(m,metric){
  return Math.round(metric?m:m/.3048).toLocaleString('en-US')+' '+(metric?'m':'ft');
}
export function terrainData(raw){
  if(!raw||!Array.isArray(raw.rings)||raw.rings.length>24||!raw.rings.every(r=>r&&finite(r.alt)&&r.alt>=-500&&r.alt<=60000&&Array.isArray(r.points)))throw Error('Invalid terrain data');
  let total=0;
  const rings=raw.rings.filter(r=>Array.isArray(r?.points)&&r.points.length).map(r=>{
    total+=r.points.length;
    if(!finite(r.alt)||r.alt< -500||r.alt>60000||r.points.length<3||r.points.length>4096||total>40000||
      !r.points.every(p=>Array.isArray(p)&&coord(p[0],p[1])))throw Error('Invalid terrain contour');
    const points=r.points.map(p=>p.slice(0,2));
    if(new Set(points.map(p=>p.join(','))).size<3)throw Error('Invalid terrain contour');
    return {alt:r.alt,points};
  }).sort((a,b)=>a.alt-b.alt);
  if(!rings.length)throw Error('No terrain contours');
  return {rings,origin:coord(raw.lat,raw.lon)?{lat:raw.lat,lon:raw.lon}:null};
}
export function terrainRings(data,choice,theme){
  if(!data||choice==='off')return [];
  const heights=[...new Set(data.rings.map(r=>r.alt))],palette=TERRAIN_PALETTES[theme==='light'?'light':'dark'];
  return data.rings.filter(r=>choice==='all'||String(r.alt)===choice)
    .map(r=>({...r,color:palette[heights.indexOf(r.alt)%palette.length],dash:heights.indexOf(r.alt)%2?[9,5]:[3,4]}));
}
export function terrainSiteMismatch(origin,station){
  return !!(origin&&station&&coord(station.lat,station.lon)&&haversine(origin.lat,origin.lon,station.lat,station.lon)>10);
}
export function demoTerrain(station){
  const rings=[3048,6096,9144,12192].map((alt,i)=>({alt,points:Array.from({length:180},(_,j)=>{
    const a=j*2,r=(100+i*105)*(0.78+0.12*Math.sin(a*Math.PI/90+i*.2)+0.1*Math.cos(a*Math.PI/40))*(1-.35*Math.exp(-((a-25)**2)/850));
    return destination(station.lat,station.lon,r,a);
  })}));
  return {lat:station.lat,lon:station.lon,rings};
}

// Independent local file layer, shared by live traffic and receiver analytics.
// No provider calls; mode changes cannot leak real terrain into the fictional demo.
export class TerrainLayer {
  constructor(map){
    this.map=map;this.select=document.getElementById('terrainRange');this.info=document.getElementById('terrainInfo');
    this.fit=document.getElementById('terrainFit');this.choice='all';this.state='loading';this.data=null;
    this.demo=false;this.revision=0;this.token=0;this.key='';this.view={theme:'dark',metric:false};this.station=null;
    this.select.addEventListener('change',()=>{
      this.choice=this.select.value;
      try{localStorage.setItem(this.storageKey(),this.choice)}catch{}
      this.render();
    });
    this.fit.addEventListener('click',()=>this.map.fitTerrain(this.data?.origin));
  }
  storageKey(){return 'skyscope1090.terrain.v1.'+(this.demo?'demo':'live')}
  async load(demo,station){
    const token=++this.token;this.demo=demo;this.choice='all';this.data=null;this.state='loading';this.revision++;
    try{this.choice=localStorage.getItem(this.storageKey())||'all'}catch{}
    this.render();
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),5000);
    try{
      let raw;
      if(demo)raw=demoTerrain(station);
      else {
        const response=await fetch('upintheair.json',{cache:'no-store',signal:controller.signal});
        if(response.status===404){if(token===this.token){this.state='missing';this.revision++;this.render()}return}
        if(!response.ok)throw Error(response.status===422||response.status===413?'invalid':'unavailable');
        raw=await response.json();
      }
      if(token!==this.token)return;
      this.data=terrainData(raw);this.state='ready';
      if(!['all','off',...this.data.rings.map(r=>String(r.alt))].includes(this.choice))this.choice='all';
    }catch(error){if(token!==this.token)return;this.state=error.message==='invalid'||error.message.includes('terrain')?'invalid':'unavailable'}
    finally{clearTimeout(timeout);if(token===this.token){this.revision++;this.render()}}
  }
  sync(cfg,station){
    this.view={theme:cfg.theme,metric:cfg.metric};this.station=station;this.render();
  }
  render(){
    const {theme,metric}=this.view, mismatch=terrainSiteMismatch(this.data?.origin,this.station);
    const unverified=!!(this.data&&(!this.data.origin||!this.station));
    const key=[this.revision,this.choice,theme,metric,mismatch,unverified].join('|');
    if(key===this.key)return;this.key=key;
    this.select.replaceChildren();this.info.replaceChildren();this.info.hidden=true;
    const add=(value,label)=>{const o=document.createElement('option');o.value=value;o.textContent=label;this.select.append(o)};
    if(this.state!=='ready'){
      const names={loading:'Terrain · Loading…',missing:'Terrain · No file',invalid:'Terrain · Invalid file',unavailable:'Terrain · Unavailable'};
      add('off',names[this.state]);this.select.disabled=true;this.fit.hidden=true;
      this.select.title=this.state==='missing'?'Install a local upintheair.json, then reload.':'Terrain not available; live map remains usable.';
      this.map.setTerrain([]);return;
    }
    this.select.disabled=false;
    const heights=[...new Set(this.data.rings.map(r=>r.alt))];
    add('off','Terrain · Off');add('all','Terrain · All heights');
    for(const h of heights)add(String(h),'Terrain · '+terrainAltitudeLabel(h,metric));
    this.select.value=this.choice;
    const selected=terrainRings(this.data,this.choice,theme);
    this.map.setTerrain(mismatch?[]:selected);
    this.fit.hidden=!!mismatch||!selected.length;
    this.select.title='Theoretical terrain line-of-sight contours, not measured reception';
    if(this.choice==='off')return;
    this.info.hidden=false;
    const heading=document.createElement('div');heading.className='terrain-caption';
    if(this.demo)heading.textContent='Synthetic terrain example';
    else {
      heading.append('Theoretical · ');
      const a=document.createElement('a');a.href='https://www.heywhatsthat.com/';a.rel='noopener noreferrer';a.target='_blank';a.textContent='HeyWhatsThat';heading.append(a);
    }
    this.info.append(heading);
    if(mismatch){const message=document.createElement('span');message.className='terrain-warning';message.textContent='Contour hidden: panorama and receiver differ by over 10 km.';this.info.append(message);return}
    const swatches=document.createElement('div');swatches.className='terrain-swatches';
    for(const r of selected.filter((r,i,a)=>a.findIndex(x=>x.alt===r.alt)===i)){
      const chip=document.createElement('span'),line=document.createElement('i');line.style.borderColor=r.color;
      chip.append(line,terrainAltitudeLabel(r.alt,metric));swatches.append(chip);
    }
    this.info.append(swatches);
    if(!this.demo&&unverified){const warning=document.createElement('small');warning.textContent='Check that the panorama belongs to this receiver.';this.info.append(warning)}
  }
}
