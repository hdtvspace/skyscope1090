// Local airport overlay and two-point measurements. No flight procedures.
import {project,unproject,wrap,haversine,destination,converted,units,coord} from './core.mjs';
import {courseTo} from './intelligence.mjs';
import {LabelGrid} from './airspace.mjs';

export function pointAt(map,x,y){
  const [cx,cy]=project(...map.center,map.zoom);
  return unproject(cx+x-map.w/2,cy+y-map.h/2,map.zoom);
}

export function measureLeg(a,b){
  const km=haversine(...a,...b);
  if(km===null)return null;
  const [lat,lon]=a;
  const course=km<.00001||Math.abs(km-Math.PI*6371.0088)<.00001?null:
    wrap(courseTo({lat,lon},{lat:b[0],lon:b[1]}),360);
  const points=[a],steps=Math.ceil(km/35);
  if(course!==null)for(let i=1;i<steps;i++)points.push(destination(lat,lon,i*km/steps,course));
  points.push(b);
  return {km,course,points};
}

export function airportView(map){
  if(map.zoom<7)return null;
  // Include a margin for small pans. Longitudes may wrap across 180 degrees.
  const padX=Math.min(map.w*.28,550),padY=Math.min(map.h*.28,550);
  const [north,west]=pointAt(map,-padX,-padY);
  const [south,east]=pointAt(map,map.w+padX,map.h+padY);
  if(north-south>60||wrap(east-west,360)>90||south>=north)return null;
  // Include nearby runway ends even if the airport reference point is out of frame.
  const margin=map.zoom>=11?.15:0,dx=margin/Math.max(.09,Math.cos(map.center[0]*Math.PI/180));
  return {south:south-margin,north:north+margin,west:wrap(west-dx+180,360)-180,east:wrap(east+dx+180,360)-180,
    detail:map.zoom>=11?2:map.zoom>=9?1:0};

}

export function withinView(view,map){
  if(!view||view.detail!==(map.zoom>=11?2:map.zoom>=9?1:0))return false;
  const [n,w]=pointAt(map,0,0),[s,e]=pointAt(map,map.w,map.h);
  return n<=view.north&&s>=view.south&&wrap(w-view.west,360)+wrap(e-w,360)<=wrap(view.east-view.west,360);
}

const trainingFields=[
  {code:'ZZ01',name:'Synthetic airport',size:3,lat:53.74,lon:9.66,
    runways:[['09',53.74,9.636,'27',53.74,9.684],['14',53.748,9.65,'32',53.732,9.67]]},
  {code:'ZZ02',name:'Synthetic airfield',size:2,lat:54.09,lon:8.42,runways:[['18',54.097,8.42,'36',54.083,8.42]]}
];

export class MapTools{
  constructor(map,get,isDemo,clear){
    this.map=map;this.get=get;this.isDemo=isDemo;this.rows=[];this.hits=[];this.points=[];
    this.enabled=false;this.measuring=false;this.serial=0;
    get('airports').onclick=()=>{
      this.enabled=!this.enabled;this.resetFields();
      this.controls();map.request();
    };
    get('showStrips').onchange=()=>{
      get('showAxes').disabled=!get('showStrips').checked;
      map.request();
    };
    get('showAxes').onchange=()=>map.request();
    get('measure').onclick=()=>{
      if(!this.measuring)clear();
      this.setMeasure(!this.measuring);
    };
    get('endMeasure').onclick=()=>this.setMeasure(false);
    this.controls();
  }
  controls(){
    this.get('airportBar').hidden=!this.enabled;
    this.get('airports').setAttribute('aria-pressed',String(this.enabled));
    this.get('measure').setAttribute('aria-pressed',String(this.measuring));
    this.get('measureBar').hidden=!this.measuring;
    this.map.canvas.classList.toggle('measuring',this.measuring);
  }
  setMeasure(on){
    this.measuring=on;this.points=[];this.leg=null;
    this.controls();this.map.request();
  }
  resetFields(){
    this.serial++;clearTimeout(this.timer);this.controller?.abort();
    this.view=null;this.rows=[];this.hits=[];this.focus=null;this.source='';
    this.get('fieldInfo').textContent='';
  }
  reset(){this.resetFields();this.setMeasure(false)}
  click(x,y){
    if(this.measuring){
      if(this.points.length===2)this.points=[];
      this.points.push(pointAt(this.map,x,y));
      this.leg=this.points.length===2?measureLeg(...this.points):null;
      this.map.request();return true;
    }
    return false;
  }
  selectField(x,y){
    const hit=this.hits.find(p=>x>=p.x-6&&x<p.x+p.w&&Math.abs(y-p.y)<=14);
    if(!hit)return false;
    const a=hit.airport;
    this.focus=a.code;
    this.map.setView(a.lat,a.lon,Math.max(12,this.map.zoom));
    return true;
  }
  async load(view,serial){
    const c=this.controller=new AbortController();
    const timeout=setTimeout(()=>c.abort(),8000);
    try{
      const response=await fetch('api/airports?'+new URLSearchParams(view),{signal:c.signal,cache:'no-store'});
      if(!response.ok)throw Error();
      const data=await response.json();
      if(serial!==this.serial)return;
      this.rows=data.airports;
      this.source=data.source+(data.truncated?' · zoom in for more':'');
    }catch{
      if(serial!==this.serial)return;
      this.rows=[];this.source='Airport data unavailable · toggle to retry';
    }finally{
      clearTimeout(timeout);
      if(serial===this.serial)this.map.request();
    }
  }
  update(){
    const m=this.map,view=airportView(m);
    if(!view){
      if(this.view)this.resetFields();
      if(this.get('fieldInfo').textContent!=='Zoom in to see airports')this.get('fieldInfo').textContent='Zoom in to see airports';
      return false;
    }
    if(this.isDemo()){
      this.rows=trainingFields;this.source='Synthetic airports';
    }else if(!withinView(this.view,m)){
      this.view=view;
      const serial=++this.serial;
      this.controller?.abort();clearTimeout(this.timer);
      this.source='Loading airport data…';
      this.timer=setTimeout(()=>this.load(view,serial),180);
    }
    const a=this.rows.find(f=>f.code===this.focus);
    const info=a?[a.code,a.name,...a.runways.map(r=>r[0]+'/'+r[3])].join(' · '):
      m.zoom<11?'Select a code to zoom in':this.source==='VRS'?'Airport markers only':'Extended axes are illustrative';
    const note=this.source+' · '+info;
    if(this.get('fieldInfo').textContent!==note)this.get('fieldInfo').textContent=note;
    return true;
  }
  strip(row,ink,bg,grid){
    const [le,a,b,he,c,d]=row,m=this.map,ctx=m.ctx;
    if(!coord(a,b)||!coord(c,d))return;
    const p=m.screen(a,b),q=m.screen(c,d);
    const dx=q[0]-p[0],dy=q[1]-p[1],length=Math.hypot(dx,dy);
    if(length<2||Math.abs(dx)>128*2**m.zoom)return;
    const axis=this.get('showAxes').checked;
    ctx.save();ctx.translate(...p);ctx.rotate(Math.atan2(dy,dx));
    const line=(from,to,color,width)=>{
      ctx.beginPath();ctx.moveTo(from,0);ctx.lineTo(to,0);
      ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();
    };
    line(0,length,bg,6);line(0,length,ink,3);
    const extra=Math.min(5*length/haversine(a,b,c,d),Math.max(m.w,m.h)*2);
    for(const dir of [1,-1]){
      ctx.save();
      if(dir<0){ctx.translate(length,0);ctx.rotate(Math.PI)}
      if(axis){
        ctx.setLineDash([6,5]);line(-extra,0,ink,1.5);ctx.setLineDash([]);
        for(let x=-32;x>-extra;x-=60){
          ctx.beginPath();ctx.moveTo(x-6,-4);ctx.lineTo(x,0);ctx.lineTo(x-6,4);ctx.stroke();
        }
      }
      ctx.restore();
    }
    ctx.restore();
    if(length>=27){
      ctx.font='bold 11px system-ui';ctx.textAlign='center';ctx.lineWidth=3;
      ctx.strokeStyle=bg;ctx.fillStyle=ink;
      for(const [code,[x,y]] of [[le,p],[he,q]]){
        const tx=x+dy/length*14,ty=y-dx/length*14;
        grid.reserve(tx-14,ty-9,28,18);
        ctx.strokeText(code,tx,ty+4);ctx.fillText(code,tx,ty+4);
      }
    }
  }
  drawFields(bg){
    this.hits=[];
    if(!this.enabled||!this.update())return;
    const m=this.map,ctx=m.ctx,grid=new LabelGrid(m.w,m.h);
    const ink=m.opts.theme==='light'?'#573491':'#d7beff';
    const strips=m.zoom>=11&&this.get('showStrips').checked;
    ctx.save();
    const visible=[];
    for(const a of this.rows){
      const [x,y]=m.screen(a.lat,a.lon);
      if(x<0||x>m.w||y<0||y>m.h)continue;
      visible.push({a,x,y});
    }
    if(this.focus&&!visible.some(p=>p.a.code===this.focus))this.focus=null;
    if(strips)for(const a of this.rows)for(const strip of a.runways)this.strip(strip,ink,bg,grid);
    ctx.font='bold 11px system-ui';ctx.textAlign='left';
    for(const {a,x:cx,y:cy} of visible){
      const w=ctx.measureText(a.code).width+25;
      let x=cx,top=cy;
      if(strips&&a.runways.length){
        // Keep the airport label to one side of the runway centerlines.
        const axes=a.runways.map(([,a,b,,c,d])=>[m.screen(a,b),m.screen(c,d)]);
        const options=[[0,32],[-w,32],[0,-32],[-w,-32],[w*.4,48],[-w*1.4,48],[-w/2,-55],[0,62]];
        const place=options.map(([dx,dy])=>[cx+dx,cy+dy]).find(([u,v])=>
          u>=6&&u+w<m.w&&v>12&&v<m.h-12&&!grid.rect(u-8,v-12,w+6,25)&&
          axes.every(([[a,b],[c,d]])=>Math.abs((u+w/2-6-a)*(d-b)-(v-b)*(c-a))>
            Math.abs(d-b)*w/2+Math.abs(c-a)*12));
        if(!place)continue;
        [x,top]=place;
      }
      if(grid.rect(x-8,top-12,w+6,25))continue;
      grid.reserve(x-8,top-12,w+6,25);
      ctx.fillStyle=bg;ctx.globalAlpha=.88;ctx.fillRect(x-6,top-10,w,20);
      ctx.globalAlpha=1;ctx.beginPath();ctx.arc(x+2,top,4,0,2*Math.PI);
      ctx.strokeStyle=ink;ctx.lineWidth=1.6;ctx.stroke();
      ctx.fillStyle=ink;ctx.fillText(a.code,x+11,top+4);
      this.hits.push({x,y:top,w,airport:a});
    }
    ctx.restore();
  }
  drawMeasure(bg,color){
    if(!this.measuring)return;
    const m=this.map,ctx=m.ctx,leg=this.leg;
    let hint=this.points.length?'Choose point B':'Choose point A';
    ctx.save();
    if(leg){
      const direction=leg.course===null?'': ' · '+(Math.round(leg.course)%360)+'° true';
      hint='A → B · '+converted(leg.km,'dist',m.opts.metric).toFixed(2)+' '+units(m.opts.metric).dist+direction+' · Click to restart';
      for(const [stroke,width] of [[bg,5],[color,2.5]]){
        ctx.beginPath();ctx.lineWidth=width;ctx.strokeStyle=stroke;
        let last;
        for(const p of leg.points){
          const [x,y]=m.screen(...p);
          if(last===undefined||Math.abs(x-last)>128*2**m.zoom)ctx.moveTo(x,y);
          else ctx.lineTo(x,y);
          last=x;
        }
        ctx.stroke();
      }
    }
    for(const [i,p] of this.points.entries()){
      const [x,y]=m.screen(...p);
      ctx.beginPath();ctx.arc(x,y,10,0,2*Math.PI);ctx.fillStyle=bg;ctx.fill();
      ctx.lineWidth=2;ctx.strokeStyle=color;ctx.stroke();ctx.fillStyle=color;
      ctx.font='bold 12px system-ui';ctx.textAlign='center';ctx.fillText(i?'B':'A',x,y+4);
    }
    ctx.restore();
    if(this.get('measureResult').textContent!==hint)this.get('measureResult').textContent=hint;
  }
}
