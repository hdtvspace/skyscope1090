// Look up only the selected registration and only on an explicit click.
export function photoRegistration(a,data,demo){
  if(demo||a?.disputed_label||data?.conflict||data?.identity_warning||data?.status==='changed')return '';
  const reg=String(a?.r||data?.registration||'').trim().toUpperCase();
  return /^(?=.*[A-Z])[A-Z0-9]{1,5}-?[A-Z0-9]{2,6}$/.test(reg)&&
    !/^(?:UNKN|UNKNOWN|NONE|BLOCKED|NIL|TEST|PRIVATE|N\/A)$/.test(reg)?reg:'';
}
function approvedPhotoURL(raw,thumbnail){
  if(typeof raw!=='string')return false;
  try{
    const u=new URL(raw);
    if(u.protocol!=='https:'||u.port||u.username||u.password)return false;
    // Planespotters returns a separate image CDN. It is not a photo page.
    return thumbnail?['t.plnspttrs.net','cdn.planespotters.net','www.planespotters.net'].includes(u.hostname):
      ['www.planespotters.net','planespotters.net'].includes(u.hostname);
  }catch{return false}
}
export function aircraftPhoto(response){
  const p=response?.photos?.[0];
  if(typeof p?.photographer!=='string'||!p.photographer.trim()||!approvedPhotoURL(p.link,false))return null;
  const src=[p.thumbnail_large?.src,p.thumbnail?.src].find(url=>approvedPhotoURL(url,true));
  return src?{src,link:p.link,credit:p.photographer.trim()}:null;
}

const photoErrors={
  missing:'No photo found for this registration.',
  changed:'Aircraft no longer current or registration unconfirmed. Select a current aircraft.',
  denied:'Planespotters declined the request (403). You can open its site separately.',
  limited:'Request limit reached. Try again later.',
  busy:'Another photo lookup is in progress. Try again shortly.',
  timeout:'Photo lookup timed out.',
  image:'The browser could not load the thumbnail.',
  unexpected:'No usable photo link or credit was returned.',
  network:'The receiver could not reach Planespotters.',
  provider:'The photo service is unavailable.',
  local:'Could not contact the receiver.'
};

export function setupSpotting(get,read){
  const photo=get('photoBox'),button=get('photoLoad'),result=get('photoResult'),badge=get('spotBadge');
  let current='',hex='',request=null,until=0,types=null,loading=false;
  function reset(){
    request?.abort();request=null;
    photo.hidden=true;result.replaceChildren();
    button.disabled=false;current='';hex='';
  }
  button.onclick=async()=>{
    if(!current||request)return;
    const reg=current,controller=new AbortController();
    request=controller;button.disabled=true;
    result.textContent='Looking up '+reg+'…';
    let timer,img;
    function cleanup(){
      clearTimeout(timer);
      if(img)img.onload=img.onerror=null;
    }
    function failure(kind,info){
      if(controller!==request)return;
      cleanup();request=null;
      result.textContent=(Object.hasOwn(photoErrors,kind)?photoErrors[kind]:photoErrors.provider)+' ';
      if(kind!=='changed'){
        const lookup=document.createElement('a');
        lookup.href=info?.link||'https://www.planespotters.net/photos/reg/'+encodeURIComponent(reg);
        lookup.target='_blank';lookup.rel='noopener noreferrer';
        lookup.textContent='Open '+reg+' on Planespotters.net ↗';
        result.append(lookup);
      }
      button.disabled=false;button.textContent='Retry photo · '+reg;
    }
    controller.signal.addEventListener('abort',cleanup,{once:true});
    timer=setTimeout(()=>{failure('timeout');controller.abort()},10000);
    try{
      const response=await fetch('api/photo?hex='+encodeURIComponent(hex),{
        headers:{'X-SkyScope-Photo':reg},mode:'same-origin',cache:'no-store',signal:controller.signal});
      const data=await response.json();
      if(request!==controller)return;
      if(!response.ok){failure(data?.error);return}
      const p=aircraftPhoto(data);
      if(!p){failure('unexpected');return}
      clearTimeout(timer);
      const link=document.createElement('a'),credit=document.createElement('small');
      img=document.createElement('img');
      link.href=p.link;link.target='_blank';link.rel='noopener noreferrer';
      img.alt=reg+' · Planespotters.net';img.referrerPolicy='no-referrer';
      credit.textContent='© '+p.credit+' · Planespotters.net';
      img.onerror=()=>failure('image',p);
      img.onload=()=>{
        if(request!==controller)return;
        cleanup();
        button.textContent='Photo · '+reg;
        link.append(img,credit);result.replaceChildren(link);
      };
      result.textContent='Loading thumbnail…';
      timer=setTimeout(()=>failure('image',p),15000);
      img.src=p.src;
    }catch{failure('local')}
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
        current=reg;hex=a.hex;photo.hidden=false;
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
