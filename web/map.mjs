import {project,unproject,clamp,wrap,rad,destination,converted,markerProfile,iconScale,altitudeColor} from './core.mjs';
import {VectorBasemap,vectorBase} from './vector.mjs';
const px=256;
// Original top-down silhouettes, pointing north, in a 24 x 24 coordinate space.
// Cached Path2D objects keep each redraw cheap even on a small receiver.
const markerPaths = {
  prop:'M0 -12 Q2 -11 2 -7 L2 -4 11 -3 11 0 2 0 1.5 7 5 9 5 10 0 9 -5 10 -5 9 -1.5 7 -2 0 -11 0 -11 -3 -2 -4 -2 -7 Q-2 -11 0 -12 Z',
  generic:'M0 -12 Q2.5 -11 2.5 -6 L2.5 -2 11 4 11 6 2.5 3 2 8 5.5 11 0 10 -5.5 11 -2 8 -2.5 3 -11 6 -11 4 -2.5 -2 -2.5 -6 Q-2.5 -11 0 -12 Z',
  business:'M0 -12 Q2 -11 2 -6 L2 -2 10 4 10 6 2 2 2 6 4 6 4 8 2 9 5 11 0 10 -5 11 -2 9 -4 8 -4 6 -2 6 -2 2 -10 6 -10 4 -2 -2 -2 -6 Q-2 -11 0 -12 Z',
  turboprop:'M0 -12 Q3 -11 3 -6 L3 -3 5 -3 5 -6 7 -6 7 -3 11 -2 11 1 7 1 7 4 5 4 5 1 3 1 2 7 6 10 6 11 0 10 -6 11 -6 10 -2 7 -3 1 -5 1 -5 4 -7 4 -7 1 -11 1 -11 -2 -7 -3 -7 -6 -5 -6 -5 -3 -3 -3 -3 -6 Q-3 -11 0 -12 Z',
  jet:'M0 -12 Q2.6 -11 2.6 -6 L2.6 -2.5 5 -1 5 -4 7 -4 7 0 11 4 11 6 7 4 7 5 5 5 5 3 2.5 2 2 7 6 10 6 11 0 10 -6 11 -6 10 -2 7 -2.5 2 -5 3 -5 5 -7 5 -7 4 -11 6 -11 4 -7 0 -7 -4 -5 -4 -5 -1 -2.6 -2.5 -2.6 -6 Q-2.6 -11 0 -12 Z',
  widebody:'M0 -12 Q3 -11 3 -6 L3 -3 5 -2 5 -5 7.5 -5 7.5 0 12 4 12 6 11 6 7.5 4 7.5 5 5 5 5 3 3 2 2.4 7 6.5 10 6.5 11 0 10 -6.5 11 -6.5 10 -2.4 7 -3 2 -5 3 -5 5 -7.5 5 -7.5 4 -11 6 -12 6 -12 4 -7.5 0 -7.5 -5 -5 -5 -5 -2 -3 -3 -3 -6 Q-3 -11 0 -12 Z',
  jumbo:'M0 -12 Q3 -11 3 -6 L3 -3 4.5 -2 4.5 -5 6.5 -5 6.5 -1 8 0 8 -2 10 -2 10 2 12 4 12 6 10 5 10 6 8 6 8 4 6.5 3 6.5 4 4.5 4 4.5 2.5 3 2 2.5 7 7 10 7 11 0 10 -7 11 -7 10 -2.5 7 -3 2 -4.5 2.5 -4.5 4 -6.5 4 -6.5 3 -8 4 -8 6 -10 6 -10 5 -12 6 -12 4 -10 2 -10 -2 -8 -2 -8 0 -6.5 -1 -6.5 -5 -4.5 -5 -4.5 -2 -3 -3 -3 -6 Q-3 -11 0 -12 Z',
  helicopter:'M0 -10 Q4 -10 4 -5 L4 -3 11 -3 11 -1 4 -1 4 1 Q4 4 1.5 5 L1.5 9 5 9 5 11 -5 11 -5 9 -1.5 9 -1.5 5 Q-4 4 -4 1 L-4 -1 -11 -1 -11 -3 -4 -3 -4 -5 Q-4 -10 0 -10 Z',
  glider:'M0 -11 Q1.7 -10 1.7 -5 L1.7 -2 12 0 12 2 1.7 0.5 1.2 7 4 9 4 10 0 9 -4 10 -4 9 -1.2 7 -1.7 0.5 -12 2 -12 0 -1.7 -2 -1.7 -5 Q-1.7 -10 0 -11 Z',
  vehicle:'M-5 -9 L5 -9 5 9 -5 9 Z',
};
const pathCache = new Map();
function cachedMarkerPath(shape){
  if(!pathCache.has(shape)) pathCache.set(shape,new Path2D(markerPaths[shape]));
  return pathCache.get(shape);
}
export class RadarMap {
  constructor(root,canvas,select,onVectorStatus=()=>{}){this.root=root;this.canvas=canvas;this.ctx=canvas.getContext('2d');this.select=select;this.center=[25,0];this.zoom=3;this.cache=new Map();this.targets=[];this.frame=0;this.planes=[];this.colors={};this.opts={base:'grid'};this.lastError=0;this.vector=new VectorBasemap(root.querySelector('#vectorMap'),state=>{this.request();onVectorStatus(state)});this.resize=new ResizeObserver(()=>this.request());this.resize.observe(root);this.bind();}
  configure(opts){this.opts=opts;this.vector.configure(opts,this.center,this.zoom);this.request()}
  retryVector(){this.vector.retry(this.opts,this.center,this.zoom)}
  setTerrain(rings){this.terrain=Array.isArray(rings)?rings:[];this.request()}
  fitTerrain(origin){
    const rings=this.terrain||[];if(!rings.length)return;
    const anchor=origin?.lon??this.station?.lon??rings[0].points[0][1];
    let west=Infinity,east=-Infinity,north=Infinity,south=-Infinity;
    for(const ring of rings)for(const [lat,lon] of ring.points){
      const [x,y]=project(lat,anchor+wrap(lon-anchor+180,360)-180,0);
      west=Math.min(west,x);east=Math.max(east,x);north=Math.min(north,y);south=Math.max(south,y);
    }
    const w=Math.max(this.root.clientWidth-140,100),h=Math.max(this.root.clientHeight-120,100);
    const z=Math.floor(Math.log2(Math.min(w/Math.max(.0001,east-west),h/Math.max(.0001,south-north))));
    this.setView(...unproject((west+east)/2,(north+south)/2,0),Math.min(z,12));
  }
  drawTerrain(){
    if(!this.terrain?.length)return;
    const ctx=this.ctx,world=256*2**this.zoom;
    ctx.save();ctx.lineJoin='round';ctx.lineCap='round';
    for(const ring of this.terrain){
      const pts=ring.points;ctx.beginPath();
      let previous=null;
      // The shortest wrapped path must not draw a false line across the globe.
      for(let i=0;i<=pts.length;i++){
        const xy=this.screen(...pts[i%pts.length]);
        if(!previous||Math.abs(xy[0]-previous[0])>world/2)ctx.moveTo(...xy);else ctx.lineTo(...xy);
        previous=xy;
      }
      ctx.setLineDash(ring.dash);
      ctx.strokeStyle=this.opts.theme==='light'?'#ffffffba':'#0b111bdd';ctx.lineWidth=4;ctx.stroke();
      ctx.strokeStyle=ring.color;ctx.lineWidth=2;ctx.stroke();
    }
    ctx.restore();
  }
  setCoverage(cells,grid=.1){this.coverage=Array.isArray(cells)?cells:[];this.coverageGrid=grid;this.request()}
  drawCoverage(){
    const cells=this.coverage;
    if(!cells?.length)return;
    const ctx=this.ctx,g=this.coverageGrid;
    const max=Math.max(1,...cells.map(c=>c.hits));
    const cellWidth=256*2**this.zoom*g/360;
    const colors=[[23,109,199],[25,186,179],[243,189,70],[239,93,73]];
    ctx.save();
    for(const c of cells){
      const lat=c.ilat*g,lon=c.ilon*g;
      const [x,bottom]=this.screen(lat,lon),[,top]=this.screen(lat+g,lon);
      if(x+cellWidth<0||x>this.w||bottom<0||top>this.h)continue;
      const level=Math.min(1,Math.log1p(c.hits)/Math.log1p(max))*3;
      const i=Math.min(2,Math.floor(level)),f=level-i;
      const rgb=colors[i].map((v,j)=>Math.round(v+(colors[i+1][j]-v)*f));
      ctx.fillStyle='rgba('+rgb.join(',')+','+(.32+.45*level/3)+')';
      ctx.fillRect(x,top,Math.max(1,cellWidth+.4),Math.max(1,bottom-top+.4));
    }
    ctx.restore();
  }
  setData(planes,station,selected,trail){this.planes=planes;this.station=station;this.selected=selected;this.trail=trail;this.request()}
  setView(lat,lon,z=this.zoom){this.center=[clamp(lat,-85.05,85.05),wrap(lon+180,360)-180];this.zoom=clamp(Math.round(z),2,17);this.request()}
  shift(dx,dy){const [x,y]=project(...this.center,this.zoom);this.center=unproject(x+dx,y+dy,this.zoom);this.request()}
  zoomAt(d,x=this.root.clientWidth/2,y=this.root.clientHeight/2){const z=clamp(this.zoom+d,2,17);if(z===this.zoom)return;const [cx,cy]=project(...this.center,this.zoom);let f=2**(z-this.zoom),dx=x-this.root.clientWidth/2,dy=y-this.root.clientHeight/2;this.center=unproject((cx+dx)*f-dx,(cy+dy)*f-dy,z);this.zoom=z;this.request()}
  home(){if(this.station)this.setView(this.station.lat,this.station.lon,7);else this.fit()}
  fit(){let pts=this.planes.filter(p=>p.position).map(p=>[p.lat,p.lon]);if(this.station)pts.push([this.station.lat,this.station.lon]);if(!pts.length)return;if(pts.length===1){this.setView(...pts[0],8);return}const origin=pts[0][1];const ps=pts.map(([lat,lon])=>project(lat,origin+wrap(lon-origin+180,360)-180,0));const xs=ps.map(p=>p[0]),ys=ps.map(p=>p[1]);let west=Math.min(...xs),east=Math.max(...xs),north=Math.min(...ys),south=Math.max(...ys);let w=Math.max(this.root.clientWidth-110,100),h=Math.max(this.root.clientHeight-120,100);let z=Math.floor(Math.log2(Math.min(w/Math.max(.0001,east-west),h/Math.max(.0001,south-north))));this.setView(...unproject((west+east)/2,(north+south)/2,0),Math.min(z,12))}
  focus(p){if(p?.position)this.setView(p.lat,p.lon,Math.max(this.zoom,7))}
  bind(){let drag=null;const c=this.canvas;
    c.addEventListener('pointerdown',e=>{if(e.button!==0)return;c.setPointerCapture(e.pointerId);drag={id:e.pointerId,x:e.clientX,y:e.clientY,sx:e.clientX,sy:e.clientY,moved:false}});
    c.addEventListener('pointermove',e=>{if(!drag||drag.id!==e.pointerId)return;let dx=e.clientX-drag.x,dy=e.clientY-drag.y;drag.x=e.clientX;drag.y=e.clientY;if(Math.hypot(e.clientX-drag.sx,e.clientY-drag.sy)>4)drag.moved=true;if(drag.moved)this.shift(-dx,-dy)});
    c.addEventListener('pointerup',e=>{if(!drag||drag.id!==e.pointerId)return;if(!drag.moved){let r=c.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;let hits=this.targets.map(t=>({...t,d:Math.hypot(t.x-x,t.y-y)})).filter(t=>t.d<=t.radius).sort((a,b)=>a.d-b.d);if(hits[0])this.select(hits[0].hex)}drag=null});c.addEventListener('pointercancel',()=>drag=null);
    c.addEventListener('dblclick',e=>{let r=c.getBoundingClientRect();this.zoomAt(1,e.clientX-r.left,e.clientY-r.top)});
    let lastWheel=0;c.addEventListener('wheel',e=>{e.preventDefault();if(performance.now()-lastWheel<120)return;lastWheel=performance.now();let r=c.getBoundingClientRect();this.zoomAt(e.deltaY<0?1:-1,e.clientX-r.left,e.clientY-r.top)},{passive:false});
    this.root.addEventListener('keydown',e=>{if(e.target!==this.root)return;let handled=true;switch(e.key){case '+':case '=':this.zoomAt(1);break;case '-':this.zoomAt(-1);break;case 'ArrowLeft':this.shift(-75,0);break;case 'ArrowRight':this.shift(75,0);break;case 'ArrowUp':this.shift(0,-75);break;case 'ArrowDown':this.shift(0,75);break;default:handled=false}if(handled)e.preventDefault()});}
  request(){if(!this.frame)this.frame=requestAnimationFrame(()=>{this.frame=0;this.draw()})}
  image(url){let item=this.cache.get(url);if(item){item.used=performance.now();return item}let img=new Image();item={img,state:'loading',used:performance.now()};this.cache.set(url,item);img.onload=()=>{item.state='ready';this.request()};img.onerror=()=>{item.state='error';this.request()};img.referrerPolicy='strict-origin-when-cross-origin';img.src=url;
    if(this.cache.size>240){const old=[...this.cache.entries()].sort((a,b)=>a[1].used-b[1].used).slice(0,40);old.forEach(([key])=>this.cache.delete(key))}return item}
  layer(template,opacity=1,maxZoom=17,minZoom=2,filter='none'){
    if(!template||this.zoom<minZoom)return {ready:0,errors:0,waiting:0};const ctx=this.ctx,z=Math.min(Math.floor(this.zoom),maxZoom),f=2**(this.zoom-z),size=px*f,n=2**z;
    const [cx,cy]=project(...this.center,this.zoom),x0=cx-this.w/2,y0=cy-this.h/2;let ready=0,errors=0,waiting=0;
    ctx.save();ctx.globalAlpha=opacity;ctx.filter=filter;
    for(let y=Math.max(0,Math.floor(y0/size));y<Math.min(n,Math.ceil((y0+this.h)/size));y++)for(let x=Math.floor(x0/size);x<Math.ceil((x0+this.w)/size);x++){
      const url=template.replaceAll('{z}',z).replaceAll('{x}',wrap(x,n)).replaceAll('{y}',y), item=this.image(url);
      if(item.state==='ready'){ctx.drawImage(item.img,Math.floor(x*size-x0),Math.floor(y*size-y0),Math.ceil(size)+1,Math.ceil(size)+1);ready++}else if(item.state==='error')errors++;else waiting++;
    }ctx.restore();return {ready,errors,waiting};}
  screen(lat,lon){const [cx,cy]=project(...this.center,this.zoom),[x,y]=project(lat,lon,this.zoom),n=256*2**this.zoom;return [this.w/2+wrap(x-cx+n/2,n)-n/2,this.h/2+y-cy]}
  line(points,color,width=1,dash=[]){const ctx=this.ctx;ctx.beginPath();let prev=null;for(const p of points){const xy=this.screen(...p);if(!prev||Math.abs(xy[0]-prev[0])>this.w*1.5)ctx.moveTo(...xy);else ctx.lineTo(...xy);prev=xy}ctx.strokeStyle=color;ctx.lineWidth=width;ctx.setLineDash(dash);ctx.stroke();ctx.setLineDash([])}
  draw(){const c=this.canvas,ctx=this.ctx,w=this.root.clientWidth,h=this.root.clientHeight;if(!w||!h)return;this.w=w;this.h=h;const dpr=Math.min(devicePixelRatio||1,2);if(c.width!==Math.round(w*dpr)||c.height!==Math.round(h*dpr)){c.width=Math.round(w*dpr);c.height=Math.round(h*dpr)}ctx.setTransform(dpr,0,0,dpr,0,0);const css=getComputedStyle(document.documentElement);const get=k=>css.getPropertyValue(k).trim();const text=get('--text'),muted=get('--muted'),accent=get('--accent');let mapBg=get('--mapbg');const camera=this.vector?.sync(this.center,this.zoom,w,h);
    if(camera){this.center=camera.center;this.zoom=camera.zoom}
    const vectorReady=!!camera, vectorRequested=vectorBase(this.opts.base), vectorFailed=vectorRequested&&this.vector?.state==='failed';
    ctx.clearRect?.(0,0,w,h);
    if(!vectorReady){ctx.fillStyle=mapBg;ctx.fillRect(0,0,w,h)}

    // Geographic grid provides an honest offline fallback, not invented land contours.
    if(!vectorReady){let step=this.zoom<=3?20:this.zoom<=5?10:this.zoom<=7?2:this.zoom<=9?1:this.zoom<=11?.25:this.zoom<=13?.05:.01;ctx.save();ctx.strokeStyle=muted;ctx.globalAlpha=.16;ctx.lineWidth=1;
    let span=360/(2**this.zoom)*w/256;let latSpan=360/(2**this.zoom)*h/256;let [clat,clon]=this.center;for(let lon=Math.floor((clon-span/2)/step)*step;lon<clon+span/2+step;lon+=step){const [x]=this.screen(clat,lon);ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,h);ctx.stroke()}for(let lat=Math.max(-85,Math.floor((clat-latSpan/2)/step)*step);lat<Math.min(85,clat+latSpan/2+step);lat+=step){const [,y]=this.screen(lat,clon);ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(w,y);ctx.stroke()}ctx.restore()}
    let baseResult={ready:0,waiting:0,errors:0};if(this.opts.base==='osm'||vectorFailed)baseResult=this.layer(this.opts.osmUrl,1,19,2,get('--tile-filter'));if(this.opts.base==='esri')baseResult=this.layer(this.opts.esriUrl,1,19);if(this.opts.aip&&this.opts.aipUrl)this.layer(this.opts.aipUrl,.85,20,4);if(this.opts.rainUrl)this.layer(this.opts.rainUrl,.57,7,2);
    if((this.opts.base==='osm'||this.opts.base==='esri'||vectorFailed)&&!baseResult.ready){ctx.fillStyle=muted;ctx.font='12px system-ui';ctx.textAlign='center';ctx.fillText(baseResult.waiting?'Loading map tiles…':'Map tiles unavailable · radar grid',w/2,24)}
    this.drawCoverage();
    this.drawTerrain();
    if(this.station){const {lat,lon}=this.station;if(this.opts.rings){const rings=this.opts.metric?[50,100,200,300,400]:[25,50,100,150,200].map(x=>x*1.852);for(let km of rings){let ring=[];for(let a=0;a<=360;a+=4)ring.push(destination(lat,lon,km,a));this.line(ring,accent+'66',1,[5,6]);const p=this.screen(...destination(lat,lon,km,65));if(p[0]>25&&p[0]<w-25&&p[1]>15&&p[1]<h-18){ctx.fillStyle=muted;ctx.font='10px system-ui';ctx.textAlign='center';ctx.fillText(`${Math.round(converted(km,'dist',this.opts.metric))} ${this.opts.metric?'km':'NM'}`,...p)}}}const [sx,sy]=this.screen(lat,lon);ctx.strokeStyle=accent;ctx.fillStyle=mapBg;ctx.lineWidth=2;ctx.beginPath();ctx.arc(sx,sy,7,0,2*Math.PI);ctx.fill();ctx.stroke();ctx.beginPath();ctx.moveTo(sx-11,sy);ctx.lineTo(sx+11,sy);ctx.moveTo(sx,sy-11);ctx.lineTo(sx,sy+11);ctx.stroke();ctx.font='bold 11px system-ui';ctx.textAlign='left';ctx.strokeStyle=mapBg;ctx.lineWidth=4;ctx.strokeText('RX',sx+12,sy+4);ctx.fillStyle=accent;ctx.fillText('RX',sx+12,sy+4)}
    if(this.opts.trail&&Array.isArray(this.trail)&&this.trail.length>1){let segment=[];for(const p of this.trail){if(segment.length&&p.time-segment.at(-1).time>90){this.line(segment.map(q=>[q.lat,q.lon]),accent,2);segment=[]}segment.push(p)}this.line(segment.map(q=>[q.lat,q.lon]),accent,2)}
    this.targets=[];
    const aircraft=this.planes.filter(a=>a.position).sort((a,b)=>Number(a.hex===this.selected)-Number(b.hex===this.selected));
    const fills={'ADS-B':get('--adsb'),MLAT:get('--mlat')}, otherFill=get('--other');
    for(const a of aircraft){
      const [x,y]=this.screen(a.lat,a.lon);
      const profile=markerProfile(a), size=profile.size*iconScale(this.opts.iconSize), radius=size/2+5;
      if(x<-radius||x>w+radius||y<-radius||y>h+radius)continue;
      this.targets.push({hex:a.hex,x,y,radius:Math.max(14,radius)});
      const selected=a.hex===this.selected, fill=this.opts.colorMode==='altitude'?altitudeColor(a.altitude,this.opts.theme):(fills[a.source]??otherFill);
      // Do not infer a direction when the decoder reports neither track nor heading.
      const heading=Number.isFinite(a.track)?a.track:Number.isFinite(a.true_heading)?a.true_heading:null;
      ctx.save();
      ctx.translate(x,y);
      if(selected){
        ctx.strokeStyle=accent;ctx.lineWidth=1.5;ctx.beginPath();
        ctx.arc(0,0,radius,0,Math.PI*2);ctx.stroke();
      }
      ctx.globalAlpha=(a.seen_pos??0)>20?.5:1;
      ctx.fillStyle=fill;ctx.strokeStyle=mapBg;ctx.lineWidth=1.3;ctx.lineJoin='round';
      if(profile.shape==='dot'||(heading===null&&profile.shape!=='vehicle')){
        ctx.beginPath();ctx.arc(0,0,Math.max(4,size*.22),0,Math.PI*2);ctx.fill();ctx.stroke();
      }else{
        if(heading!==null)ctx.rotate(rad(heading));
        const scale=size/24;
        ctx.scale(scale,scale);ctx.lineWidth=1.3/scale;
        const path=cachedMarkerPath(profile.shape);
        ctx.fill(path);ctx.stroke(path);
      }
      ctx.restore();
      if(selected||this.opts.labels){
        const labelX=x+size/2+4, labelY=y-size/2+3;
        ctx.textAlign='left';ctx.font=`${selected?'bold ':''}11px system-ui`;
        ctx.strokeStyle=mapBg;ctx.lineWidth=3.5;const t=a.flight||a.hex;
        ctx.strokeText(t,labelX,labelY);ctx.fillStyle=selected?accent:text;ctx.fillText(t,labelX,labelY);
      }
    }
    let kmPerPixel=Math.cos(rad(this.center[0]))*40075.016/(256*2**this.zoom);let unitPerPixel=converted(kmPerPixel,'dist',this.opts.metric);let target=unitPerPixel*110,m=10**Math.floor(Math.log10(target));let val=[1,2,5,10].map(v=>v*m).filter(v=>v<=target).at(-1)||m;let s=document.querySelector('#scale');s.replaceChildren();let bar=document.createElement('span');bar.style.width=`${Math.round(val/unitPerPixel)}px`;s.append(bar,`${Number(val.toPrecision(3))} ${this.opts.metric?'km':'NM'}`);
  }
}
