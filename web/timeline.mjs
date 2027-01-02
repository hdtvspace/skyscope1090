// Weather time belongs to the image. Traffic and station data stay live.
import {project} from './core.mjs';

export const weatherProducts={
  satellite:{title:'Infrared',area:[-180,-60,180,60],credit:'NOAA · IR',link:'https://www.ospo.noaa.gov/products/imagery/gmgsi/'},
  rain:{title:'RainViewer',credit:'Weather data by RainViewer',link:'https://www.rainviewer.com/'},
  dwd:{title:'DWD radar',area:[3,46,17,56],credit:'Radar · © Deutscher Wetterdienst',link:'https://www.dwd.de/'},
  noaa:{title:'NOAA radar',area:[-130,20,-60,55],credit:'Radar · NOAA nowCOAST',link:'https://nowcoast.noaa.gov/'},
  nexrad:{title:'NEXRAD',area:[-130,20,-60,55],credit:'NEXRAD · Iowa Environmental Mesonet',link:'https://mesonet.agron.iastate.edu/'}
};
export function validTimes(source,data){
  if(data?.source!==source||!Array.isArray(data.times)||!data.times.length||data.times.length>13||
    data.times.some((v,i)=>!Number.isSafeInteger(v)||v<1||v>99999999999||(i&&v<=data.times[i-1])))
    throw Error('Invalid image sequence');
  return data.times;
}
export function tileInArea(area,z,x,y){
  if(!area)return true;
  const [west,south,east,north]=area;
  const [left,top]=project(north,west,z),[right,bottom]=project(south,east,z);
  return x*256<right&&(x+1)*256>left&&y*256<bottom&&(y+1)*256>top;
}
export function weatherZoom({w,h,zoom}){
  let z=Math.min(7,Math.floor(zoom));
  // Limit the number of images in each frame, even on large displays.
  while(z>2){
    const side=256*2**(zoom-z);
    if((Math.ceil(w/side)+1)*(Math.ceil(h/side)+1)<=12)break;
    z--;
  }
  return z;
}
export function weatherTime(stamp){
  const date=new Date(stamp*1000);
  return date.toUTCString().slice(5,11)+' '+date.toISOString().slice(11,16)+' UTC';
}

export class WeatherTrack{
  constructor(map,box,kind,read){
    this.map=map;this.read=read;this.kind=kind;
    this.el=box;this.title=box.querySelector('strong');this.status=box.querySelector('small');
    this.play=box.querySelector('.wx-play');this.last=box.querySelector('.wx-latest');
    this.slider=box.querySelector('input');this.clock=box.querySelector('time');
    this.times=[];this.source='';
    this.play.onclick=()=>{
      if(this.playing)this.pause();
      else{
        this.playing=true;this.play.textContent='Ⅱ';this.play.setAttribute('aria-label','Pause '+this.kind);
        this.advance();
      }
    };
    this.slider.oninput=()=>{
      this.pause();clearTimeout(this.seek);
      const value=this.times[Number(this.slider.value)];
      this.seek=setTimeout(()=>this.show(value),110);
    };
    this.last.onclick=()=>{
      this.pause();
      if(this.times.length)this.show(this.times.at(-1));
      else this.refresh();
    };
    document.addEventListener('visibilitychange',()=>{
      if(document.hidden)this.pause();
      else if(this.source){this.map.request();if(Date.now()>=this.due)this.refresh()}
    });
    this.pause();
  }
  pause(){
    clearTimeout(this.timer);clearTimeout(this.seek);
    this.playing=false;this.play.textContent='▶';this.play.setAttribute('aria-label','Play '+this.kind);
  }
  select(source){
    if(source===this.source)return;
    this.pause();clearTimeout(this.refreshTimer);this.request?.abort();
    this.source=source;this.due=0;this.el.hidden=!source;this.times=[];this.drawn=this.wanted=null;
    this.clock.textContent='';this.status.textContent='';
    this.slider.value=0;this.slider.disabled=this.play.disabled=true;
    if(source){
      this.title.textContent=weatherProducts[source].title;
      this.last.textContent='Latest';
      this.refresh();
    }
    this.map.request();
  }
  async refresh(){
    clearTimeout(this.refreshTimer);
    const source=this.source;
    if(!source||document.hidden)return;
    this.request?.abort();
    const req=this.request=new AbortController();
    const timeout=setTimeout(()=>req.abort(),16000);
    this.last.disabled=true;
    if(!this.times.length)this.status.textContent='Loading images…';
    let delay=source==='satellite'?600000:300000;
    try{
      const data=await this.read('api/radar/frames/'+source,req.signal);
      if(req!==this.request||source!==this.source)return;
      const times=validTimes(source,data);
      const keep=this.wanted!==this.times.at(-1)&&times.includes(this.wanted);
      this.times=times;
      this.slider.max=times.length-1;
      this.slider.disabled=this.play.disabled=times.length<2;
      if(times.length<2)this.pause();
      this.last.textContent='Latest';
      clearTimeout(this.seek);
      this.show(keep?this.wanted:times.at(-1));
    }catch{
      if(req!==this.request||source!==this.source)return;
      this.pause();this.times=[];this.wanted=this.drawn=null;
      this.slider.disabled=this.play.disabled=true;this.clock.textContent='';
      this.status.textContent='Unavailable';this.last.textContent='Retry';
      delay=60000;this.map.request();
    }finally{
      clearTimeout(timeout);
      if(req===this.request&&source===this.source){
        this.last.disabled=false;this.due=Date.now()+delay;
        this.refreshTimer=setTimeout(()=>this.refresh(),delay);
      }
    }
  }
  show(stamp){
    if(!stamp||!this.times.includes(stamp))return;
    clearTimeout(this.timer);this.timer=null;
    this.wanted=stamp;this.slider.value=this.times.indexOf(stamp);
    this.slider.setAttribute('aria-valuetext',weatherTime(stamp));
    this.map.request();
  }
  advance(){
    if(!this.playing||!this.times.length)return;
    this.show(this.times[(this.times.indexOf(this.wanted)+1)%this.times.length]);
  }
  draw(alpha){
    if(!this.source||!this.wanted||document.hidden)return;
    const map=this.map,source=this.source,area=weatherProducts[source].area;
    if(!alpha){this.pause();this.status.textContent='Transparent';this.clock.textContent='';return}
    const z=weatherZoom(map);
    if(area){
      const [west,south,east,north]=area;
      const [x,y]=project(...map.center,map.zoom);
      const [left,top]=project(north,west,map.zoom),[right,bottom]=project(south,east,map.zoom);
      const world=256*2**map.zoom;
      const longitudeHit=[x-world,x,x+world].some(mid=>mid+map.w/2>=left&&mid-map.w/2<=right);
      if(!longitudeHit||y+map.h/2<top||y-map.h/2>bottom){
        this.pause();this.status.textContent='Outside coverage';this.clock.textContent='';this.drawn=null;return;
      }
    }
    const paint=(stamp,opacity)=>map.layer('api/radar/'+source+'/'+stamp+'/{z}/{x}/{y}.png',
      opacity,z,2,'none',area);
    // Keep the previous image and its own time visible while the next loads.
    const pending=this.drawn&&this.drawn!==this.wanted;
    const result=paint(this.wanted,pending?0:alpha);
    let status='';
    if(!result.ready&&!result.waiting&&!result.errors){
      this.pause();status='Outside coverage';this.drawn=null;
    }else if(result.waiting){
      if(pending)paint(this.drawn,alpha);
      status='Loading…';
    }else if(!result.ready){
      this.pause();this.drawn=null;status='Image unavailable';
    }else{
      if(pending)paint(this.wanted,alpha);
      this.drawn=this.wanted;
      status=result.errors?'Partial image':(1+this.times.indexOf(this.drawn))+' / '+this.times.length;
      if(this.playing&&!this.timer)this.timer=setTimeout(()=>this.advance(),this.drawn===this.times.at(-1)?1500:850);
    }
    const clock=this.drawn?weatherTime(this.drawn):'';
    if(this.status.textContent!==status)this.status.textContent=status;
    if(this.clock.textContent!==clock)this.clock.textContent=clock;
  }
}
