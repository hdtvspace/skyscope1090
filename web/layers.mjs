// SkyScope reference overlays. Only declarative geometry and short names are read.
import {project,wrap,clamp} from './core.mjs';
import {setupUS} from './us-layers.mjs';

export const layerSource='https://github.com/wiedehopf/tar1090/tree/2658c46d962361cba11df30083af5d77ae73c21b/html/geojson';
const rawLayers=layerSource.replace('github.com','raw.githubusercontent.com').replace('/tree/','/');
export const europeanLayers=[
  ['de','DE · AWACS orbits','DE_Mil_AWACS_Orbits',2023,'#ec9b36'],
  ['nl','NL · AWACS orbits','NL_Mil_AWACS_Orbits',2023,'#cd804a'],
  ['pl','PL · AWACS orbits','PL_Mil_AWACS_Orbits',2023,'#df719a'],
  ['uk','UK · AWACS orbits','UK_Mil_AWACS_Orbits',2020,'#b993ec'],
  ['corridors','UK · Radar corridors','UK_Mil_RC',2022,'#44b89b'],
  ['aar','UK · A2A refueling','UK_Mil_AAR_Zones',2020,'#588fde']
];
export function layerOpacity(value,def=75){
  return Number.isFinite(value)?clamp(Math.round(value),0,100):def;
}
export function readGeometry(doc,faa=false){
  const shapes=[];
  const maxShapes=faa?6000:1000;
  let budget=faa?180000:30000,group='';
  const fail=()=>{throw Error('Use GeoJSON in longitude / latitude, up to 30,000 points and 1,000 shapes.')};
  function shape(paths,kind,label){
    if(!Array.isArray(paths)||!paths.length||shapes.length>=maxShapes)fail();
    let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
    const coordinates=paths.map(path=>{
      if(!Array.isArray(path)||path.length<(kind==='area'?4:kind==='line'?2:1))fail();
      let previous=Number.isFinite(left)?(left+right)/2:null;
      const points=path.map(pair=>{
        if(--budget<0||!Array.isArray(pair))fail();
        const [lon,lat]=pair;
        if(!Number.isFinite(lon)||!Number.isFinite(lat)||Math.abs(lon)>180||Math.abs(lat)>90)fail();
        let [x,y]=project(lat,lon,0);
        if(previous!==null)x=previous+wrap(x-previous+128,256)-128;
        previous=x;
        left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
        return [x,y];
      });
      if(kind==='area'&&(path[0][0]!==path.at(-1)[0]||path[0][1]!==path.at(-1)[1]))fail();
      return points;
    });
    if(right-left>256)fail();
    shapes.push({coordinates,kind,label,group,left,right,top,bottom});
  }
  function geometry(g,label,depth=0){
    if(!g||depth>5)fail();
    const c=g.coordinates;
    if(g.type==='GeometryCollection'&&Array.isArray(g.geometries)){
      for(const child of g.geometries)geometry(child,label,depth+1);
      return;
    }
    if(!Array.isArray(c)||!c.length)fail();
    switch(g.type){
      case 'Point':return shape([[c]],'point',label);
      case 'LineString':return shape([c],'line',label);
      case 'Polygon':return shape(c,'area',label);
      case 'MultiPolygon':case 'MultiPoint':case 'MultiLineString':
        for(const part of c)geometry({type:g.type.slice(5),coordinates:part},label,depth+1);
        return;
      default:fail();
    }
  }
  const features=doc?.type==='FeatureCollection'?doc.features:[doc];
  if(!Array.isArray(features)||features.length>maxShapes)fail();
  for(const entry of features){
    group=faa?entry?.properties?.code||'':'';
    if(entry?.type!=='Feature'){geometry(entry,'');continue}
    const name=entry.properties?.name;
    if(entry.geometry!==null)geometry(entry.geometry,typeof name==='string'?name.trim().slice(0,55):'');
  }
  if(!shapes.length)fail();
  return shapes;
}

// Work in projected pixels so antimeridian crossings stay short, including holes.
export function drawGeometry(map,sets,ink,halo){
  if(!sets.length)return;
  const {w,h,zoom,ctx}=map, scale=2**zoom;
  const [cx,cy]=project(...map.center,0),dy=h/2-cy*scale;
  const labels=[];
  ctx.save();
  ctx.lineJoin='round';
  for(const {shapes,color,opacity,us} of sets){
    if(!opacity)continue;
    ctx.lineWidth=us==='tfr'?2.4:us==='sua'?1.1:1.6;
    ctx.setLineDash?.(us==='artcc'?[6,4]:[]);
    const minZoom=us==='tfr'?5:us==='artcc'?4:us==='sua'?7:6;
    ctx.strokeStyle=ctx.fillStyle=color;
    for(const {coordinates,kind,label,left,right,top,bottom} of shapes){
      const mid=(left+right)/2,dx=w/2+(wrap(mid-cx+128,256)-128-mid)*scale;
      if(right*scale+dx<-8||left*scale+dx>w+8||bottom*scale+dy<-8||top*scale+dy>h+8)continue;
      ctx.beginPath();
      for(const path of coordinates){
        for(let i=0;i<path.length;i++){
          const x=path[i][0]*scale+dx,y=path[i][1]*scale+dy;
          if(kind==='point')ctx.arc(x,y,4,0,Math.PI*2);
          else if(!i)ctx.moveTo(x,y);
          else ctx.lineTo(x,y);
        }
        if(kind==='area')ctx.closePath();
      }
      if(kind!=='line'&&us!=='artcc'){
        ctx.globalAlpha=opacity*(kind==='point'?1:us==='sua'?.09:us==='tfr'?.24:.16);
        ctx.fill('evenodd');
      }
      ctx.globalAlpha=opacity;ctx.stroke();
      const x=mid*scale+dx,y=(top+bottom)*scale/2+dy+(kind==='point'?16:0);
      if(label&&zoom>=minZoom&&x>0&&x<w&&y>0&&y<h){
        const hit=labels.findIndex(l=>Math.abs(x-l.x)<138&&Math.abs(y-l.y)<18);
        if(hit<0&&labels.length<24)labels.push({x,y,label,opacity,us});
        else if(us==='tfr'){
          const i=hit<0?labels.findIndex(l=>l.us!=='tfr'):hit;
          if(i>=0&&labels[i].us!=='tfr')labels[i]={x,y,label,opacity,us};
        }
      }
    }
  }
  ctx.setLineDash?.([]);
  ctx.textAlign='center';ctx.font='600 11px system-ui';ctx.lineWidth=3;
  ctx.strokeStyle=halo;ctx.fillStyle=ink;
  for(const {x,y,label,opacity} of labels){
    ctx.globalAlpha=opacity;ctx.strokeText(label,x,y,132);ctx.fillText(label,x,y,132);
  }
  ctx.restore();
}

export class LayerCenter{
  constructor(map,config,demo,save,refresh){
    this.map=map;this.config=config;this.demo=demo;this.save=save;this.refresh=refresh;
    this.rows=[];this.visible=[];this.localCount=0;
    const el=id=>document.getElementById(id);
    this.el=el;
    el('openLayers').onclick=()=>{this.sync();el('layerCenter').showModal()};
    el('closeLayers').onclick=()=>el('layerCenter').close();
    el('layerFile').onchange=async e=>{
      const file=e.target.files[0];e.target.value='';
      if(!file)return;
      const status=el('importStatus'),region=el('layerRegion').value;
      try{
        if(file.size>2*1024*1024)throw Error('Choose a file up to 2 MiB.');
        const shapes=readGeometry(JSON.parse(await file.text()));
        if(this.rows.filter(r=>r.local).length>=4)throw Error('Remove a local layer before adding another.');
        const id='import'+(++this.localCount);
        const row=this.addRow(region,id,file.name,'Local · this tab','#24b4cc',null);
        row.shapes=shapes;row.local={enabled:true,opacity:80};
        status.textContent='Added '+file.name;
        el(region).open=true;this.refresh();
      }catch(error){status.textContent=error instanceof SyntaxError?'Invalid JSON file.':error.message}
    };
    this.addRow('worldLayers','aip','OpenAIP','Zoom 4+','#3bb999',null,85);
    this.addRow('worldLayers','satellite','NOAA infrared','Clouds · 60° S to 60° N','#a997ea',null,48);
    this.addRow('worldLayers','rain','RainViewer','Radar · up to two hours','#679ed7',null,57);
    const germany=this.addRow('euLayers','dwd','DWD radar','Germany · five-minute intervals','#45b398',null,57);
    el('euLayers').querySelector('summary').after(germany.box);
    this.addRow('usLayers','nexrad','NEXRAD','Iowa Environmental Mesonet','#5f9bea',null,62);
    this.addRow('usLayers','noaa','NOAA radar','nowCOAST reflectivity','#b392e3',null,62);
    setupUS(this,readGeometry);
    for(const [id,title,file,year,color] of europeanLayers)
      this.addRow('euLayers',id,title,'Reference · '+year,color,file);
    el('disableLayers').onclick=()=>{
      const cfg=config();
      for(const row of this.rows)this.state(row).enabled=false;
      cfg.aip=cfg.rain=cfg.satellite=false;
      this.save();el('rain').value='off';el('rain').dispatchEvent(new Event('change'));
    };
  }
  state(row){
    if(row.local)return row.local;
    const cfg=this.config();
    if(!cfg.layers||typeof cfg.layers!=='object'||Array.isArray(cfg.layers))cfg.layers={};
    const s=cfg.layers[row.id];
    if(!s||typeof s!=='object'||Array.isArray(s))cfg.layers[row.id]={};
    return cfg.layers[row.id];
  }
  opacity(id,def){return layerOpacity(this.config().layers?.[id]?.opacity,def)/100}
  addRow(region,id,title,note,color,file,def=75){
    const create=tag=>document.createElement(tag),box=create('div'),label=create('label');
    const toggle=create('input'),name=create('strong'),meta=create('small'),slider=create('input'),pct=create('span');
    const row={id,title,note,color,file,def,box,toggle,slider,meta,pct};
    box.className='overlay-row';box.style.setProperty('--swatch',color);
    toggle.type='checkbox';toggle.id='layer-'+id;name.textContent=title;
    slider.type='range';slider.min=0;slider.max=100;slider.setAttribute('aria-label',title+' opacity');
    label.append(toggle,name,meta);box.append(label,slider,pct);
    toggle.onchange=()=>{
      if(id==='aip'){this.el('aip').click();return}
      if(id==='satellite'){this.config().satellite=toggle.checked;this.save();this.refresh();return}
      if(['rain','dwd','noaa','nexrad'].includes(id)){
        const select=this.el('rain');
        select.value=toggle.checked?id:'off';
        select.dispatchEvent(new Event('change'));return;
      }
      row.error=false;this.state(row).enabled=toggle.checked;
      if(!row.local)this.save();
      this.refresh();
    };
    slider.oninput=()=>{
      this.state(row).opacity=Number(slider.value);
      this.sync();this.map.request();
    };
    slider.onchange=()=>{if(!row.local)this.save()};
    if(id.startsWith('import')){
      const remove=create('button');
      remove.textContent='×';remove.setAttribute('aria-label','Remove '+title);
      remove.onclick=()=>{this.rows=this.rows.filter(r=>r!==row);box.remove();this.el('importStatus').textContent='';this.refresh()};
      box.append(remove);
    }
    this.rows.push(row);this.el(region).append(box);
    return row;
  }
  async load(row){
    const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),12000);
    row.pending=ctrl;
    try{
      const response=await fetch(rawLayers+'/'+row.file+'.geojson',{signal:ctrl.signal,credentials:'omit',referrerPolicy:'no-referrer'});
      if(!response.ok)throw Error();
      const data=await response.text();
      if(data.length>200000)throw Error();
      const shapes=readGeometry(JSON.parse(data));
      if(row.pending===ctrl)row.shapes=shapes;
    }catch{if(row.pending===ctrl)row.error=true}
    finally{
      clearTimeout(timer);
      if(row.pending===ctrl){row.pending=null;this.refresh()}
    }
  }
  sync(){
    const cfg=this.config(),el=this.el;
    this.visible=[];
    let active=0,failed=0;
    for(const row of this.rows){
      const {id,toggle,slider,meta}=row,state=this.state(row);
      const isRadar=['rain','dwd','noaa','nexrad'].includes(id),isAip=id==='aip';
      if(isRadar||id==='satellite')toggle.disabled=el('rain').disabled;
      else if(isAip)toggle.disabled=!cfg.aipKey||el('aip').disabled;
      else toggle.disabled=!!(row.file||row.us)&&this.demo();
      toggle.checked=!toggle.disabled&&(isRadar?cfg.rain&&cfg.radarSource===id:isAip?cfg.aip:id==='satellite'?cfg.satellite===true:state.enabled===true);
      slider.value=layerOpacity(state.opacity,row.def);row.pct.textContent=slider.value+'%';
      slider.disabled=toggle.disabled;
      const info=row.us?.sync();
      if(toggle.checked){
        active++;
        if(row.file&&!row.shapes&&!row.pending&&!row.error)this.load(row);
        if(row.error)failed++;
        if(row.shapes)this.visible.push({shapes:row.shapes,color:row.color,opacity:Number(slider.value)/100,source:row.file,us:row.us?id:null});
      }else if(row.pending){row.pending.abort();row.pending=null}
      meta.textContent=toggle.disabled?(isAip?'Add API key in Setup':this.demo()?'Available in live mode':'Disabled on receiver'):
        toggle.checked&&row.error?'Unavailable · toggle to retry':row.pending?'Loading…':
        info??(row.note+(row.shapes?' · '+row.shapes.length+' shapes':''));
      row.box.classList.toggle('overlay-active',toggle.checked);
    }
    el('layerCount').textContent=failed?'!':active||'';
    el('layerCount').hidden=!active;
    el('openLayers').title=failed?'A reference layer is unavailable':'Map Layer Center';
    el('disableLayers').disabled=!active;
    const order={artcc:-2,sua:-1,tfr:1};
    this.visible.sort((a,b)=>(order[a.us]||0)-(order[b.us]||0));
    this.map.overlays=this.visible;
    this.map.aipAlpha=this.opacity('aip',85);
    this.map.satelliteAlpha=this.opacity('satellite',48);
    this.map.radarAlpha=this.opacity(cfg.radarSource,['nexrad','noaa'].includes(cfg.radarSource)?62:57);
  }
}
