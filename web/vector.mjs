// Optional MapLibre basemap. No aircraft data is passed to the third-party
// renderer; the existing local Canvas stays responsible for all traffic.
export const OFM_STYLES = Object.freeze(['auto','positron','liberty','bright','dark','fiord']);
export function vectorBase(base){return base==='openfree'||base==='openmaptiles'}
export function safeStyleURL(value){
  if(typeof value!=='string'||!value.trim())return '';
  try{const u=new URL(value.trim());return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password?u.href:''}catch{return ''}
}
export function vectorStyle(opts){
  if(opts.base==='openfree'){
    const selected=OFM_STYLES.includes(opts.ofmStyle)?opts.ofmStyle:'auto';
    const style=selected==='auto'?(opts.theme==='light'?'positron':'dark'):selected;
    return 'https://tiles.openfreemap.org/styles/'+style;
  }
  if(opts.base==='openmaptiles')return safeStyleURL(opts.theme==='dark'&&opts.omtDark?opts.omtDark:opts.omtStyle);
  return '';
}
// MapLibre's world is 512*2^z vs the radar's 256*2^z.
export function vectorCamera(center,zoom){return {center:[center[1],center[0]],zoom:zoom-1,bearing:0,pitch:0}}
let libraryPromise;
export function localMapLibre(){
  if(globalThis.maplibregl?.Map)return Promise.resolve(globalThis.maplibregl);
  if(libraryPromise)return libraryPromise;
  libraryPromise=new Promise((resolve,reject)=>{
    const script=document.createElement('script'),css=document.createElement('link');
    script.src='vendor/maplibre-gl.js';script.async=true;
    css.rel='stylesheet';css.href='vendor/maplibre-gl.css';
    let remaining=2;
    const finish=()=>{if(--remaining===0){if(globalThis.maplibregl?.Map)resolve(globalThis.maplibregl);else fail()}};
    const fail=()=>{script.remove();css.remove();reject(new Error('Local MapLibre bundle unavailable'))};
    script.onload=css.onload=finish;script.onerror=css.onerror=fail;
    document.head.append(css,script);
  }).catch(error=>{libraryPromise=null;throw error});
  return libraryPromise;
}

export class VectorBasemap {
  constructor(container,onChange,load=localMapLibre,timeout=14000){
    this.container=container;this.onChange=onChange;this.load=load;this.timeoutMs=timeout;
    this.state='inactive';this.key='';this.generation=0;this.center=[25,0];this.zoom=3;
  }
  report(state){
    this.state=state;
    this.container.dataset.state=state;
    if(state==='ready') this.container.removeAttribute('aria-hidden');
    else this.container.setAttribute('aria-hidden','true');
    this.onChange(state);
  }
  stop(){
    ++this.generation;clearTimeout(this.timeout);this.timeout=null;
    if(this.map){try{this.map.remove()}catch{} this.map=null}
    this.viewKey='';this.dimKey='';
  }
  configure(opts,center,zoom){
    this.center=center;this.zoom=zoom;
    const style=vectorStyle(opts),key=vectorBase(opts.base)?opts.base+'|'+style:'';
    if(key===this.key)return;
    this.stop();this.key=key;
    if(!key){this.report('inactive');return}
    if(!style){this.report('failed');return}
    const gen=this.generation;
    this.report('loading');
    const fail=()=>{if(gen!==this.generation)return;this.stop();this.report('failed')};
    this.timeout=setTimeout(fail,this.timeoutMs);
    this.load().then(lib=>{
      if(gen!==this.generation)return;
      // Pure north-up Mercator: the radar, range rings and raster overlays must
      // retain the same projection regardless of the vector provider's style.
      try{
        const map=new lib.Map({container:this.container,style,interactive:false,attributionControl:false,
          ...vectorCamera(this.center,this.zoom),maxPitch:0,minZoom:0,maxZoom:20,
          renderWorldCopies:true,fadeDuration:0,trackResize:false,
          transformStyle:(_previous,next)=>({...next,projection:{type:'mercator'}})});
        this.map=map;
        let initialError=false;
        map.on('error',()=>{if(gen===this.generation&&this.state==='loading')initialError=true});
        map.on('style.load',()=>{
          if(gen!==this.generation)return;
          if(map.getProjection?.()?.type!=='mercator'){try{map.setProjection({type:'mercator'})}catch{fail()}}
        });
        map.on('webglcontextlost',fail);
        map.once('load',()=>{
          if(gen!==this.generation)return;
          if(initialError){fail();return}
          clearTimeout(this.timeout);this.timeout=null;
          this.report('ready');
        });
        this.sync(this.center,this.zoom,this.container.clientWidth,this.container.clientHeight);
      }catch{fail()}
    }).catch(fail);
  }
  retry(opts,center,zoom){this.key='';this.configure(opts,center,zoom)}
  sync(center,zoom,w,h){
    this.center=center;this.zoom=zoom;
    if(!this.map)return null;
    const dimKey=w+'x'+h,viewKey=center.join(',')+','+zoom;
    if(dimKey!==this.dimKey){this.map.resize();this.dimKey=dimKey;this.viewKey=''}
    if(viewKey!==this.viewKey){this.map.jumpTo(vectorCamera(center,zoom));this.viewKey=viewKey}
    if(this.state!=='ready')return null;
    const ll=this.map.getCenter();
    return {center:[ll.lat,ll.lng],zoom:this.map.getZoom()+1};
  }
}
