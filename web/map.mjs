import {tileInArea} from './timeline.mjs';
import {drawGeometry} from './layers.mjs';
import {LabelGrid} from './airspace.mjs';
import {drawWeather} from './weather.mjs';
import {project,unproject,clamp,wrap,rad,destination,converted,markerProfile,iconScale,markerHeading,markerColors,markerFill} from './core.mjs';
import {VectorBasemap,vectorBase} from './vector.mjs';
import {drawSymbol,symbolOutline} from './aircraft.mjs';
const px=256;

// A fixed-size station badge stays distinct from transmitters in the traffic feed.
// Its centre is the receiver location and the origin of the range rings.
function drawReceiver(ctx,x,y,accent){
  ctx.save();
  ctx.translate(x,y);
  ctx.beginPath();
  ctx.arc(0,0,13,0,Math.PI*2);
  ctx.fillStyle=symbolOutline(accent);
  ctx.fill();
  ctx.lineWidth=1.5;
  ctx.strokeStyle=accent;
  ctx.stroke();
  drawSymbol(ctx,{shape:'mast'},20,accent,null);
  ctx.restore();
}
// Normalize the unit before reading the deltas. One 100 px wheel movement
// gives a quarter level at 100%. Limit accelerated bursts by elapsed time,
// independently of input frequency, with no delayed zoom after scrolling.
export function wheelSpeed(value){
  return Number.isFinite(value) ? clamp(value,25,200) : 100;
}

export function wheelStepper(){
  let last=-Infinity, budget=.5, direction=0;
  return (event,speed,now)=>{
    const mode=event.deltaMode, dy=event.deltaY;
    if(!Number.isFinite(dy)||dy===0||Math.abs(event.deltaX)>=Math.abs(dy))return 0;
    const pixels=dy*(mode===1?32:mode===2?120:1);
    const sign=Math.sign(dy),dt=Math.max(0,now-last);
    // A direction change is immediately responsive, even during momentum.
    if(sign!==direction||dt>=220)budget=.5;
    else budget=Math.min(.5,budget+dt*.0025);
    last=now;
    direction=sign;
    const amount=Math.min(budget,Math.abs(pixels)*wheelSpeed(speed)/40000);
    budget-=amount;
    return -sign*amount;
  };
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
  setLeg(leg){this.leg=leg;this.request()}
  fitLeg(){
    if(!this.leg?.points)return;
    const origin=this.leg.points[0][1];
    const projected=this.leg.points.map(([lat,lon])=>project(lat,origin+wrap(lon-origin+180,360)-180,0));
    const xs=projected.map(p=>p[0]),ys=projected.map(p=>p[1]);
    const west=Math.min(...xs),east=Math.max(...xs),north=Math.min(...ys),south=Math.max(...ys);
    const w=Math.max(this.root.clientWidth-164,80),h=Math.max(this.root.clientHeight-245,80);
    const zoom=Math.floor(Math.log2(Math.min(w/Math.max(.0001,east-west),h/Math.max(.0001,south-north))));
    this.setView(...unproject((west+east)/2,(north+south)/2,0),Math.min(zoom,12));
  }
  drawLeg(background,ink){
    const leg=this.leg, ctx=this.ctx;
    if(!this.opts.routeLine || !leg?.points || leg.hex!==this.selected ||
       !this.planes.some(p=>p.hex===leg.hex&&p.position))return;
    ctx.save();
    const world=256*2**this.zoom;
    ctx.beginPath();
    let last=null;
    for(const point of leg.points){
      const xy=this.screen(...point);
      if(!last||Math.abs(xy[0]-last[0])>world/2)ctx.moveTo(...xy);
      else ctx.lineTo(...xy);
      last=xy;
    }
    ctx.lineCap='round';
    ctx.setLineDash([8,7]);
    ctx.strokeStyle=background;ctx.lineWidth=4;ctx.stroke();
    ctx.strokeStyle=ink;ctx.lineWidth=2;ctx.stroke();ctx.setLineDash([]);
    const [x,y]=last;
    if(x>-45&&x<this.w+12&&y>-12&&y<this.h+12){
      ctx.fillStyle=background;
      ctx.beginPath();ctx.arc(x,y,5,0,Math.PI*2);ctx.fill();ctx.stroke();
      const label=leg.to.iata||leg.to.icao||leg.to.code;
      ctx.font='bold 12px system-ui';ctx.textAlign='left';
      ctx.strokeStyle=background;ctx.lineWidth=4;ctx.strokeText(label,x+10,y+4);
      ctx.fillStyle=ink;ctx.fillText(label,x+10,y+4);
    }
    ctx.restore();
  }
  setData(planes,station,selected,trail,liveTracks=[]){
    this.planes=planes;this.station=station;this.selected=selected;
    this.trail=trail;this.liveTracks=liveTracks;this.request();
  }
  setView(lat,lon,z=this.zoom){
    this.onNavigate?.();
    this.center=[clamp(lat,-85.05,85.05),wrap(lon+180,360)-180];this.zoom=clamp(z,2,17);this.request();
  }
  shift(dx,dy){
    this.onNavigate?.();
    const [x,y]=project(...this.center,this.zoom);
    this.center=unproject(x+dx,y+dy,this.zoom);this.request();
  }
  centerFollow(w,h){
    const a=this.tracked;
    if(!a)return;
    const card=this.root.querySelector('#selectedCard');
    let dx=0,dy=0;
    if(card&&!card.hidden){
      // Center in the area beside the desktop card or above the mobile sheet.
      const right=card.offsetLeft+card.offsetWidth;
      if(card.offsetTop>h*.25)dy=(h-card.offsetTop)/2;
      else dx=-right/2;
    }
    const [x,y]=project(a.lat,a.lon,this.zoom);
    this.center=unproject(x+dx,y+dy,this.zoom);
  }
  drawTrack(points,color,selected){
    if(points.length<2)return;
    const ctx=this.ctx,world=256*2**this.zoom,halfWorld=world/2;
    const [cx,cy]=project(...this.center,this.zoom);
    ctx.save();ctx.beginPath();
    let lastX,lastTime;
    for(const p of points){
      const [px,py]=project(p.lat,p.lon,this.zoom);
      const x=this.w/2+wrap(px-cx+halfWorld,world)-halfWorld,y=this.h/2+py-cy;
      if(lastX===undefined||p.time-lastTime>90||Math.abs(x-lastX)>halfWorld)ctx.moveTo(x,y);
      else ctx.lineTo(x,y);
      lastX=x;lastTime=p.time;
    }
    ctx.lineWidth=selected?2:1.35;
    ctx.globalAlpha=selected?1:.56;
    ctx.strokeStyle=color;ctx.stroke();ctx.restore();
  }
  drawLabels(items,text,accent,bg){
    if(!items.length)return;
    const ctx=this.ctx,grid=this.opts.smartLabels===false?null:new LabelGrid(this.w,this.h);
    if(grid){
      for(const {x,y,w} of this.tools?.hits||[])grid.reserve(x-7,y-11,w+2,22);
      for(const {x,y,r} of items)grid.reserve(x-r,y-r,2*r,2*r);
      if(this.station){
        const [x,y]=this.screen(this.station.lat,this.station.lon);
        grid.reserve(x-14,y-14,28,28);
      }
      for(const el of this.root.querySelectorAll?.('.map-controls,.map-corner,.legend,#selectedCard,.scale,.attribution')||[]){
        if(el.offsetWidth&&el.offsetHeight)grid.reserve(el.offsetLeft,el.offsetTop,el.offsetWidth,el.offsetHeight);
      }
      // The table can re-sort on each tick. Keep layout priority independent.
      items.sort((a,b)=>Number(b.selected)-Number(a.selected)||a.hex.localeCompare(b.hex));
    }
    ctx.textAlign='left';ctx.strokeStyle=bg;ctx.lineWidth=3.5;
    for(const {x,y,r,caption,selected} of items){
      if(!selected&&(!this.opts.labels||x<0||x>this.w||y<0||y>this.h))continue;
      ctx.font=(selected?'bold ':'')+'11px system-ui';
      const position=grid?grid.place(x,y,r,ctx.measureText(caption).width,selected):[x+r+4,y-r+3];
      if(!position)continue;
      ctx.strokeText(caption,...position);
      ctx.fillStyle=selected?accent:text;ctx.fillText(caption,...position);
    }
  }
  zoomAt(d,x=this.root.clientWidth/2,y=this.root.clientHeight/2){const z=clamp(this.zoom+d,2,17);if(z===this.zoom)return;const [cx,cy]=project(...this.center,this.zoom);let f=2**(z-this.zoom),dx=x-this.root.clientWidth/2,dy=y-this.root.clientHeight/2;this.center=unproject((cx+dx)*f-dx,(cy+dy)*f-dy,z);this.zoom=z;this.request()}
  home(){if(this.station)this.setView(this.station.lat,this.station.lon,7);else this.fit()}
  fit(){let pts=this.planes.filter(p=>p.position).map(p=>[p.lat,p.lon]);if(this.station)pts.push([this.station.lat,this.station.lon]);if(!pts.length)return;if(pts.length===1){this.setView(...pts[0],8);return}const origin=pts[0][1];const ps=pts.map(([lat,lon])=>project(lat,origin+wrap(lon-origin+180,360)-180,0));const xs=ps.map(p=>p[0]),ys=ps.map(p=>p[1]);let west=Math.min(...xs),east=Math.max(...xs),north=Math.min(...ys),south=Math.max(...ys);let w=Math.max(this.root.clientWidth-110,100),h=Math.max(this.root.clientHeight-120,100);let z=Math.floor(Math.log2(Math.min(w/Math.max(.0001,east-west),h/Math.max(.0001,south-north))));this.setView(...unproject((west+east)/2,(north+south)/2,0),Math.min(z,12))}
  focus(p){if(p?.position)this.setView(p.lat,p.lon,Math.max(this.zoom,7))}
  bind(){let drag=null;const c=this.canvas;
    c.addEventListener('pointerdown',e=>{if(e.button!==0)return;c.setPointerCapture(e.pointerId);drag={id:e.pointerId,x:e.clientX,y:e.clientY,sx:e.clientX,sy:e.clientY,moved:false}});
    c.addEventListener('pointermove',e=>{if(!drag||drag.id!==e.pointerId)return;let dx=e.clientX-drag.x,dy=e.clientY-drag.y;drag.x=e.clientX;drag.y=e.clientY;if(Math.hypot(e.clientX-drag.sx,e.clientY-drag.sy)>4)drag.moved=true;if(drag.moved)this.shift(-dx,-dy)});
    c.addEventListener('pointerup',e=>{if(!drag||drag.id!==e.pointerId)return;if(!drag.moved){let r=c.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;if(this.tools?.click(x,y)){drag=null;return}
      let hits=this.targets.map(t=>({...t,d:Math.hypot(t.x-x,t.y-y)})).filter(t=>t.d<=t.radius).sort((a,b)=>a.d-b.d);if(hits[0])this.select(hits[0].hex);
      else if(!this.tools?.selectField(x,y)){
        const airport=this.wxTargets?.find(p=>Math.abs(p.x-x)<=24&&Math.abs(p.y-y)<=12);
        if(airport)this.onAirport?.(airport.id);
      }}drag=null});c.addEventListener('pointercancel',()=>drag=null);
    c.addEventListener('dblclick',e=>{if(this.tools?.measuring)return;let r=c.getBoundingClientRect();this.zoomAt(1,e.clientX-r.left,e.clientY-r.top)});
    const scroll=wheelStepper();
    c.addEventListener('wheel',e=>{
      if(e.ctrlKey||e.metaKey)return; // keep browser zoom and pinch gestures
      e.preventDefault();
      const delta=scroll(e,this.opts.wheelSpeed,performance.now());
      if(!delta)return;
      const r=c.getBoundingClientRect();
      this.zoomAt(delta,e.clientX-r.left,e.clientY-r.top);
    },{passive:false});
    this.root.addEventListener('keydown',e=>{if(e.target!==this.root)return;let handled=true;switch(e.key){case '+':case '=':this.zoomAt(1);break;case '-':this.zoomAt(-1);break;case 'ArrowLeft':this.shift(-75,0);break;case 'ArrowRight':this.shift(75,0);break;case 'ArrowUp':this.shift(0,-75);break;case 'ArrowDown':this.shift(0,75);break;default:handled=false}if(handled)e.preventDefault()});}
  request(){if(!this.frame)this.frame=requestAnimationFrame(()=>{this.frame=0;this.draw()})}
  image(url){let item=this.cache.get(url);if(item&&(item.state!=='error'||performance.now()-item.failed<60000)){item.used=performance.now();return item}let img=new Image();item={img,state:'loading',used:performance.now()};this.cache.set(url,item);img.onload=()=>{item.state='ready';this.request()};img.onerror=()=>{item.state='error';item.failed=performance.now();this.request()};img.referrerPolicy='strict-origin-when-cross-origin';img.src=url;
    if(this.cache.size>240){const old=[...this.cache.entries()].sort((a,b)=>a[1].used-b[1].used).slice(0,40);old.forEach(([key])=>this.cache.delete(key))}return item}
  layer(template,opacity=1,maxZoom=17,minZoom=2,filter='none',area=null){
    if(!template||this.zoom<minZoom)return {ready:0,errors:0,waiting:0};const ctx=this.ctx,z=Math.min(Math.floor(this.zoom),maxZoom),f=2**(this.zoom-z),size=px*f,n=2**z;
    const [cx,cy]=project(...this.center,this.zoom),x0=cx-this.w/2,y0=cy-this.h/2;let ready=0,errors=0,waiting=0;
    ctx.save();ctx.globalAlpha=opacity;ctx.filter=filter;
    for(let y=Math.max(0,Math.floor(y0/size));y<Math.min(n,Math.ceil((y0+this.h)/size));y++)for(let x=Math.floor(x0/size);x<Math.ceil((x0+this.w)/size);x++){
      if(!tileInArea(area,z,wrap(x,n),y))continue;
      const url=template.replaceAll('{z}',z).replaceAll('{x}',wrap(x,n)).replaceAll('{y}',y), item=this.image(url);
      if(item.state==='ready'){
        // Adjacent translucent tiles must share one edge, never two blended strips.
        if(opacity){
          const left=Math.round(x*size-x0),top=Math.round(y*size-y0);
          ctx.drawImage(item.img,left,top,Math.round((x+1)*size-x0)-left,Math.round((y+1)*size-y0)-top);
        }
        ready++;
      }else if(item.state==='error')errors++;else waiting++;
    }ctx.restore();return {ready,errors,waiting};}
  screen(lat,lon){const [cx,cy]=project(...this.center,this.zoom),[x,y]=project(lat,lon,this.zoom),n=256*2**this.zoom;return [this.w/2+wrap(x-cx+n/2,n)-n/2,this.h/2+y-cy]}
  line(points,color,width=1,dash=[]){const ctx=this.ctx;ctx.beginPath();let prev=null;for(const p of points){const xy=this.screen(...p);if(!prev||Math.abs(xy[0]-prev[0])>this.w*1.5)ctx.moveTo(...xy);else ctx.lineTo(...xy);prev=xy}ctx.strokeStyle=color;ctx.lineWidth=width;ctx.setLineDash(dash);ctx.stroke();ctx.setLineDash([])}
  draw(){const c=this.canvas,ctx=this.ctx,w=this.root.clientWidth,h=this.root.clientHeight;if(!w||!h)return;this.w=w;this.h=h;const dpr=Math.min(devicePixelRatio||1,2);if(c.width!==Math.round(w*dpr)||c.height!==Math.round(h*dpr)){c.width=Math.round(w*dpr);c.height=Math.round(h*dpr)}ctx.setTransform(dpr,0,0,dpr,0,0);const css=getComputedStyle(document.documentElement);const get=k=>css.getPropertyValue(k).trim();const text=get('--text'),muted=get('--muted'),accent=get('--accent');let mapBg=get('--mapbg');this.centerFollow(w,h);const camera=this.vector?.sync(this.center,this.zoom,w,h);
    if(camera){this.center=camera.center;this.zoom=camera.zoom}
    const vectorReady=!!camera, vectorRequested=vectorBase(this.opts.base), vectorFailed=vectorRequested&&this.vector?.state==='failed';
    ctx.clearRect?.(0,0,w,h);
    if(!vectorReady){ctx.fillStyle=mapBg;ctx.fillRect(0,0,w,h)}

    // Geographic grid provides an honest offline fallback, not invented land contours.
    if(!vectorReady){let step=this.zoom<=3?20:this.zoom<=5?10:this.zoom<=7?2:this.zoom<=9?1:this.zoom<=11?.25:this.zoom<=13?.05:.01;ctx.save();ctx.strokeStyle=muted;ctx.globalAlpha=.16;ctx.lineWidth=1;
    let span=360/(2**this.zoom)*w/256;let latSpan=360/(2**this.zoom)*h/256;let [clat,clon]=this.center;for(let lon=Math.floor((clon-span/2)/step)*step;lon<clon+span/2+step;lon+=step){const [x]=this.screen(clat,lon);ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,h);ctx.stroke()}for(let lat=Math.max(-85,Math.floor((clat-latSpan/2)/step)*step);lat<Math.min(85,clat+latSpan/2+step);lat+=step){const [,y]=this.screen(lat,clon);ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(w,y);ctx.stroke()}ctx.restore()}
    let baseResult={ready:0,waiting:0,errors:0};if(this.opts.base==='osm'||vectorFailed)baseResult=this.layer(this.opts.osmUrl,1,19,2,get('--tile-filter'));if(this.opts.base==='esri')baseResult=this.layer(this.opts.esriUrl,1,19);
    this.satelliteTrack?.draw(this.satelliteAlpha);
    this.radarTrack?.draw(this.radarAlpha);
    if(this.opts.aip&&this.opts.aipUrl)this.layer(this.opts.aipUrl,this.aipAlpha??.85,20,4);
    if((this.opts.base==='osm'||this.opts.base==='esri'||vectorFailed)&&!baseResult.ready){ctx.fillStyle=muted;ctx.font='12px system-ui';ctx.textAlign='center';ctx.fillText(baseResult.waiting?'Loading map tiles…':'Map tiles unavailable · radar grid',w/2,24)}
    if(this.overlays?.length)drawGeometry(this,this.overlays,text,mapBg);
    this.drawCoverage();
    this.drawTerrain();
    this.tools?.drawFields(mapBg);
    if(this.station){
      const {lat,lon}=this.station;
      if(this.opts.rings){
        const rings=this.opts.metric?[50,100,200,300,400]:[25,50,100,150,200].map(x=>x*1.852);
        for(const km of rings){
          const ring=[];
          for(let a=0;a<=360;a+=4)ring.push(destination(lat,lon,km,a));
          this.line(ring,accent+'66',1,[5,6]);
          const p=this.screen(...destination(lat,lon,km,65));
          if(p[0]>25&&p[0]<w-25&&p[1]>15&&p[1]<h-18){
            ctx.fillStyle=muted;
            ctx.font='10px system-ui';
            ctx.textAlign='center';
            ctx.fillText(Math.round(converted(km,'dist',this.opts.metric))+(this.opts.metric?' km':' NM'),...p);
          }
        }
      }
      const [sx,sy]=this.screen(lat,lon);
      drawReceiver(ctx,sx,sy,accent);
    }
    if(this.weather)drawWeather(this,text,mapBg);
    if(this.leg?.points)this.drawLeg(mapBg,get('--route-ink'));
    const fills=markerColors(get),labels=[];
    // Replay supplies its own time-sliced trail. Live mode supplies only
    // tracks still visible under the current filters.
    if(this.opts.trail&&Array.isArray(this.trail))this.drawTrack(this.trail,accent,true);
    for(const {plane,points} of this.liveTracks||[]){
      const selected=plane.hex===this.selected;
      this.drawTrack(points,selected?accent:markerFill(plane,this.opts,fills),selected);
    }
    this.targets=[];
    const aircraft=this.planes.filter(a=>a.position).sort((a,b)=>Number(a.hex===this.selected)-Number(b.hex===this.selected));
    for(const a of aircraft){
      const [x,y]=this.screen(a.lat,a.lon);
      const profile=markerProfile(a), size=profile.size*iconScale(this.opts.iconSize), radius=size/2+5;
      if(x<-radius||x>w+radius||y<-radius||y>h+radius)continue;
      this.targets.push({hex:a.hex,x,y,radius:Math.max(14,radius)});
      const selected=a.hex===this.selected, fill=markerFill(a,this.opts,fills);
      // Do not infer a direction when the decoder reports neither track nor heading.
      const heading=markerHeading(a);
      ctx.save();
      ctx.translate(x,y);
      if(selected){
        ctx.strokeStyle=accent;ctx.lineWidth=1.5;ctx.beginPath();
        ctx.arc(0,0,radius,0,Math.PI*2);ctx.stroke();
      }
      ctx.globalAlpha=(a.seen_pos??0)>20?.5:1;
      drawSymbol(ctx,profile,size,fill,heading);
      ctx.restore();
      if(this.opts.labels||this.selected)labels.push({hex:a.hex,caption:a.flight||a.r||a.hex,x,y,r:selected?radius:size/2,selected});
    }
    this.drawLabels(labels,text,accent,mapBg);
    this.tools?.drawMeasure(mapBg,accent);
    let kmPerPixel=Math.cos(rad(this.center[0]))*40075.016/(256*2**this.zoom);let unitPerPixel=converted(kmPerPixel,'dist',this.opts.metric);let target=unitPerPixel*110,m=10**Math.floor(Math.log10(target));let val=[1,2,5,10].map(v=>v*m).filter(v=>v<=target).at(-1)||m;let s=document.querySelector('#scale');s.replaceChildren();let bar=document.createElement('span');bar.style.width=`${Math.round(val/unitPerPixel)}px`;s.append(bar,`${Number(val.toPrecision(3))} ${this.opts.metric?'km':'NM'}`);
  }
}
