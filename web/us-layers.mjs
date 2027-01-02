// Published US airspace references, independent of receiver location and weather.
import {unproject,project,clamp} from './core.mjs';

export const usTypes={
  artcc:{title:'ARTCC boundaries',note:'Lower or upper airspace',color:'#649df4',opacity:83},
  sua:{title:'Special Use Airspace',note:'Published areas · activation unknown',color:'#df9845',opacity:68},
  tfr:{title:'Temporary Flight Restrictions (TFR)',note:'FAA list and mapped notices',color:'#f26672',opacity:90}
};
const usCode=/^[0-9]\/[0-9]{4}$/;
const usDate=t=>Number.isSafeInteger(t)&&t>0&&t<1e11?new Date(t*1000).toISOString().slice(0,16).replace('T',' ')+' UTC':'Unknown';
export function usPeriod(data,id){
  if(data?.id!==id||!usCode.test(id))throw Error('Different notice');
  return 'Notice window · '+usDate(data.start)+' – '+usDate(data.end);
}
export function usBounds(shapes){
  if(!shapes.length)return null;
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  for(const s of shapes){
    const shift=256*Math.round((shapes[0].left-s.left)/256);
    left=Math.min(left,s.left+shift);right=Math.max(right,s.right+shift);
    top=Math.min(top,s.top);bottom=Math.max(bottom,s.bottom);
  }
  return {left,right,top,bottom};
}
export function usView(bounds,width,height){
  const {left,right,top,bottom}=bounds;
  const zoom=Math.log2(Math.min(Math.max(100,width-88)/Math.max(.0001,right-left),
    Math.max(100,height-110)/Math.max(.0001,bottom-top)));
  return [...unproject((left+right)/2,(top+bottom)/2,0),clamp(zoom,2,12)];
}
export function usDataset(id,data,parse){
  if(data?.source!==id||data.type!=='FeatureCollection'||!Array.isArray(data.features)||
    !Number.isInteger(data.refreshIn)||data.refreshIn<1||data.refreshIn>(id==='tfr'?300:86400)||
    usDate(data.fetched)==='Unknown')throw Error('Invalid airspace record');
  const shapes=id==='tfr'&&!data.features.length?[]:parse(data,true);
  const notices=new Map();
  if(id==='tfr'){
    if(!Array.isArray(data.notices)||data.notices.length>2000||usDate(data.generated)==='Unknown'||
       data.fetched-data.generated+data.refreshIn>600||data.generated-data.fetched>120)throw Error('Invalid TFR index');
    for(const n of data.notices){
      if(!usCode.test(n.id)||notices.has(n.id))throw Error('NOTAM ID missing');
      notices.set(n.id,{...n,parts:[]});
    }
    for(const part of shapes){
      const notice=notices.get(part.group);
      if(!notice)throw Error('Unlisted polygon');
      notice.parts.push(part);
    }
  }
  return {shapes,notices,stamp:usDate(id==='tfr'?data.generated:data.fetched)};
}

async function usRead(path,ctrl,timeout){
  const timer=setTimeout(()=>ctrl.abort(),timeout);
  try{
    const response=await fetch('api/us-airspace/'+path,{signal:ctrl.signal,cache:'no-store'});
    if(!response.ok)throw Error('Unavailable');
    return await response.json();
  }finally{clearTimeout(timer)}
}

// Each enabled layer has one expiry timer. Disabling a layer cancels requests
// and invalidates completed work, including any selected notice details.
class USOverlay{
  constructor(center,row,parse,focus){
    this.center=center;this.row=row;this.parse=parse;this.focus=focus;
    const {id}=row,el=center.el;
    this.tools=el(id+'Tools');row.box.after(this.tools);
    this.picker=el(id+'Picker');
    this.picker.onchange=()=>{
      if(id==='tfr')this.showNotice();
      else{
        center.state(row).filter=this.picker.value;
        center.save();this.filter();center.refresh();
      }
    };
    if(id==='tfr'){
      el('tfrZoom').onclick=()=>{
        const bounds=usBounds(this.data?.notices.get(this.picker.value)?.parts||[]);
        if(bounds)this.focus(bounds);
      };
    }
    document.addEventListener('visibilitychange',()=>{
      if(!document.hidden&&row.toggle.checked&&!row.pending&&Date.now()>=this.due)this.expire();
    });
  }
  expire(){
    clearTimeout(this.timer);this.detail?.abort();this.detail=null;
    this.data=null;this.row.shapes=null;this.row.error=false;
    this.center.refresh();
  }
  sync(){
    const row=this.row,on=row.toggle.checked;
    if(!on){
      clearTimeout(this.timer);this.detail?.abort();this.detail=null;
      row.pending?.abort();row.pending=null;row.error=false;row.shapes=null;this.data=null;
    }else if(!row.pending&&!row.error&&!this.data)this.load();
    this.tools.hidden=!on||!this.data;
    if(row.id==='tfr'){
      const status=this.center.el('tfrStatus');
      status.hidden=!on;
      if(on)status.textContent=row.error?'TFR data unavailable · check FAA':!this.data?'Loading FAA restrictions…':
        'TFR · map as of '+this.data.stamp+' · check schedules';
    }
    return this.data?this.note:usTypes[row.id].note;
  }
  async load(){
    const row=this.row,ctrl=new AbortController();
    row.pending=ctrl;
    let delay=row.id==='tfr'?60:300;
    try{
      const data=await usRead(row.id,ctrl,40000);
      if(row.pending!==ctrl)return;
      this.data=usDataset(row.id,data,this.parse);
      if(row.id==='tfr')this.list();
      else{
        const saved=this.center.state(row).filter;
        this.picker.value=Array.from(this.picker.options).some(o=>o.value===saved)?saved:this.picker.options[0].value;
        this.filter();
      }
      delay=data.refreshIn;
    }catch{
      if(row.pending!==ctrl)return;
      row.error=true;row.shapes=null;this.data=null;
    }finally{
      if(row.pending===ctrl){
        row.pending=null;
        this.due=Date.now()+delay*1000;
        this.timer=setTimeout(()=>{
          if(!document.hidden)this.expire();
        },delay*1000);
        this.center.refresh();
      }
    }
  }
  filter(){
    if(!this.data)return;
    const code=this.picker.value,shapes=this.data.shapes;
    this.row.shapes=code?shapes.filter(s=>s.group===code):shapes;
    this.note=this.row.shapes.length+' areas · fetched '+this.data.stamp;
  }
  list(){
    const selected=this.picker.value,items=this.data.notices;
    const options=[new Option('Choose an FAA notice…','')];
    let mapped=0;
    for(const item of items.values()){
      if(item.parts.length)mapped++;
      const label=[item.id,item.state,item.kind,item.parts.length?'':'No shape'].filter(Boolean).join(' · ');
      options.push(new Option(label,item.id));
    }
    this.picker.replaceChildren(...options);
    this.picker.value=items.has(selected)?selected:'';
    this.picker.disabled=!items.size;
    this.row.shapes=this.data.shapes;
    this.note=mapped+' of '+items.size+' mapped · '+this.data.stamp;
    this.showNotice();
  }
  async showNotice(){
    this.detail?.abort();this.detail=null;
    const item=this.data?.notices.get(this.picker.value),el=this.center.el;
    el('tfrZoom').disabled=!item?.parts.length;
    el('noticeTitle').textContent=item?.title||'';
    const period=el('noticePeriod');
    const link=el('noticeLink');
    link.href='https://tfr.faa.gov/tfr3/?page=list';
    if(!item){period.textContent='';return}
    const key=item.id.replace('/','_');
    link.href='https://tfr.faa.gov/tfr3/?page=detail_'+key;
    const ctrl=this.detail=new AbortController();
    period.textContent='Checking notice window…';
    try{
      const raw=await usRead('notam/'+key,ctrl,15000);
      if(this.detail===ctrl)period.textContent=usPeriod(raw,item.id);
    }catch{if(this.detail===ctrl)period.textContent='Window unavailable · check FAA notice'}
  }
}

export function setupUS(center,parse){
  const {el,map}=center;
  function focus(bounds){
    map.setView(...usView(bounds,map.root.clientWidth,map.root.clientHeight));
    el('layerCenter').close();
    map.root.scrollIntoView({block:'nearest'});
  }
  el('focusUS').onclick=()=>{
    const [left,top]=project(50,-125,0),[right,bottom]=project(24,-66,0);
    focus({left,top,right,bottom});
  };
  el('tfrStatus').onclick=()=>{
    el('usLayers').open=true;el('openLayers').click();
    el('layer-tfr').scrollIntoView({block:'center'});
  };
  for(const id of ['tfr','sua','artcc']){
    const {title,note,color,opacity}=usTypes[id];
    const row=center.addRow('usLayers',id,title,note,color,null,opacity);
    row.us=new USOverlay(center,row,parse,focus);
  }
}
