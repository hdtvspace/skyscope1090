// Look up only the selected registration and only on an explicit click.
export function photoRegistration(a,data,demo){
  if(demo||a?.disputed_label||data?.conflict||data?.identity_warning||data?.status==='changed')return '';
  const reg=String(a?.r||data?.registration||'').trim().toUpperCase();
  return /^(?=.*[A-Z])[A-Z0-9]{1,5}-?[A-Z0-9]{2,6}$/.test(reg)&&
    !/^(?:UNKN|UNKNOWN|NONE|BLOCKED|NIL|TEST|PRIVATE|N\/A)$/.test(reg)?reg:'';
}
export function aircraftPhoto(response){
  const photo=response?.photos?.[0],src=photo?.thumbnail_large?.src||photo?.thumbnail?.src;
  if(typeof photo?.photographer!=='string'||!photo.photographer.trim())return null;
  try{
    for(const url of [src,photo.link]){
      const u=new URL(url);
      if(u.protocol!=='https:'||u.port||u.username||u.password||
        !/^(?:[a-z0-9-]+\.)*planespotters\.net$/.test(u.hostname))return null;
    }
  }catch{return null}
  return {src,link:photo.link,credit:photo.photographer.trim()};
}

export function setupSpotting(get,read){
  const photo=get('photoBox'),button=get('photoLoad'),result=get('photoResult'),badge=get('spotBadge');
  let current='',request=null,until=0,types=null,loading=false;
  function reset(){
    request?.abort();request=null;
    photo.hidden=true;result.replaceChildren();
    button.disabled=false;current='';
  }
  button.onclick=async()=>{
    if(!current||request)return;
    const reg=current,controller=new AbortController();
    request=controller;button.disabled=true;
    const timer=setTimeout(()=>controller.abort(),8000);
    result.textContent='Looking up '+reg+'…';
    const failure=()=>{
      if(controller!==request)return;
      result.textContent='Photo unavailable. ';
      const lookup=document.createElement('a');
      lookup.href='https://www.planespotters.net/photos/reg/'+encodeURIComponent(reg);
      lookup.target='_blank';lookup.rel='noopener noreferrer';
      lookup.textContent='Check '+reg+' on Planespotters.net';
      result.append(lookup);button.disabled=false;request=null;
    };
    try{
      const response=await fetch('https://api.planespotters.net/pub/photos/reg/'+encodeURIComponent(reg),
        {credentials:'omit',cache:'no-store',signal:controller.signal,referrerPolicy:'strict-origin'});
      if(!response.ok)throw Error();
      const p=aircraftPhoto(await response.json());
      if(request!==controller)return;
      if(!p)throw Error();
      const link=document.createElement('a'),img=document.createElement('img'),credit=document.createElement('small');
      link.href=p.link;link.target='_blank';link.rel='noopener noreferrer';
      img.alt=reg+' · Planespotters.net';img.referrerPolicy='no-referrer';
      img.onerror=failure;img.src=p.src;
      credit.textContent='© '+p.credit+' · Planespotters.net';
      link.append(img,credit);result.replaceChildren(link);
    }catch{failure()}finally{clearTimeout(timer)}
  };
  let shown='';
  function renderBadge(){
    const row=types?.get(shown);
    badge.hidden=!row;
    if(!row)return;
    badge.textContent=[row.recent?'First in log · last 24 h':'',row.rare?'Rare locally':'',
      row.sessions+' session'+(row.sessions===1?'':'s')].filter(Boolean).join(' · ');
    badge.href='history.html?type='+encodeURIComponent(shown);
    badge.title='First in retained history · '+new Date(row.first*1000).toISOString().slice(0,16).replace('T',' ')+' UTC';
  }
  return (a,data,type,demo)=>{
    const reg=a?photoRegistration(a,data,demo):'';
    const key=reg?a.hex+'/'+reg:'';
    if(key!==photo.dataset.selection){
      reset();photo.dataset.selection=key;
      if(reg){
        current=reg;photo.hidden=false;
        button.textContent='Load photo · '+reg;
      }
    }
    const next=a&&!demo&&/^[A-Z0-9]{2,5}$/.test(type)?type:'';
    if(next!==shown){shown=next;renderBadge()}
    if(!shown||loading||Date.now()<until)return;
    loading=true;
    read('api/history/types').then(value=>{
      types=new Map(value.types.map(row=>[row.type,row]));
    }).catch(()=>{types=null}).finally(()=>{
      loading=false;until=Date.now()+60000;renderBadge();
    });
  };
}
