// Local aircraft selection, conservative route estimates and presentation (MIT).
import {isGroundStation,coord,finite,haversine,rad,longitude,destination,clamp} from './core.mjs';

export class SelectionLookup {
  constructor(fetchJSON, changed) {
    this.fetchJSON=fetchJSON;
    this.changed=changed;
    this.reset();
  }
  reset(){this.current=null}
  read(a, now=Date.now()){
    const key=JSON.stringify([a.hex,a.flight,a.t,a.r]);
    if(this.current?.key===key && this.current.until>now)return this.current.value;
    const slot={key,until:Infinity,value:{status:'loading'}};
    this.current=slot;
    this.fetchJSON('api/intelligence?hex='+encodeURIComponent(a.hex)).then(data=>{
      if(this.current!==slot)return;
      if((!data.status||data.hex) && (data.hex!==a.hex || data.flight!==a.flight.toUpperCase())){
        // The decoder changed between the UI snapshot and the server read.
        slot.value={status:'changed'};
        slot.until=Date.now()+2500;
      }else{
        slot.value=data;
        slot.until=Date.now()+(data.status?30000:300000);
      }
    },()=>{
      slot.value={status:'unavailable'};
      slot.until=Date.now()+30000;
    }).then(()=>{if(this.current===slot)this.changed()});
    return slot.value;
  }
}

function courseTo(a,b){
  const delta=rad(b.lon-a.lon), p=rad(a.lat), q=rad(b.lat);
  return Math.atan2(Math.sin(delta)*Math.cos(q),
    Math.cos(p)*Math.sin(q)-Math.sin(p)*Math.cos(q)*Math.cos(delta))*180/Math.PI;
}

export function estimateLeg(a,data,fresh,age=0,now=Date.now()){
  const route=data?.route;
  if(route?.status!=='probable'||!Array.isArray(route.stops))return {};
  if(route.stops.length!==2)return {note:'Multiple legs · current destination unknown'};
  const [from,to]=route.stops;
  if(!coord(from.lat,from.lon)||!coord(to.lat,to.lon))return {note:'Airport position unavailable'};
  if(!fresh||!a.position||!coord(a.lat,a.lon)||!finite(a.seen_pos)||a.seen_pos<0||
     a.seen_pos+Math.max(0,age)>30)return {note:'Waiting for a fresh position'};
  if(a.altitude==='ground'||a.alt_baro==='ground')return {note:'On the ground'};
  if(data.updated&&now/1000-data.updated>7*86400)return {note:'Cache over 7 days old · estimate paused'};
  const length=haversine(from.lat,from.lon,to.lat,to.lon);
  const km=haversine(a.lat,a.lon,to.lat,to.lon);
  const flown=haversine(from.lat,from.lon,a.lat,a.lon);
  const bearing=courseTo(a,to);
  // A generous corridor allows normal vectors. Reject evident detours, a
  // reversed flight or a reused callsign on a geographically unrelated leg.
  const cross=Math.abs(Math.asin(clamp(Math.sin(flown/6371.0088)*
    Math.sin(rad(courseTo(from,a)-courseTo(from,to))),-1,1))*6371.0088);
  const slack=clamp(length*.09,65,320);
  if(length<1||km>length+slack||flown>length+slack||cross>slack||
     (finite(a.track)&&Math.abs(longitude(a.track-bearing))>100))
    return {note:'Position or track inconsistent with route',mismatch:true};
  if(km<1)return {km,note:'Near destination'};
  const minutes=finite(a.gs)&&a.gs>=50&&a.gs<=900?60*km/(a.gs*1.852):Infinity;
  const eta=minutes<=24*60?new Date(now+minutes*60000):null;
  const points=[[a.lat,a.lon]];
  const steps=Math.ceil(km/60);
  for(let i=1;i<steps;i++)points.push(destination(a.lat,a.lon,km*i/steps,bearing));
  points.push([to.lat,to.lon]);
  return {km,eta,points,to,hex:a.hex,note:eta?'Direct distance · ETA at current ground speed':'Direct distance · ETA unavailable'};
}

// Broad families for common designators with multiple active VRS model names.
// Display no specific subvariant, owner or airline based solely on a type.
const modelFamilies=new Map(Object.entries({
  C206:'Cessna 206 Stationair',P208:'Tecnam P2008',P68:'Partenavia P.68',PIVI:'Pipistrel Virus family',
  AT75:'ATR 72-500',AT76:'ATR 72-600',E295:'Embraer E195-E2',
  A400:'Airbus A400M Atlas',A400M:'Airbus A400M Atlas',
  A19N:'Airbus A319neo',A20N:'Airbus A320neo',A21N:'Airbus A321neo',
  A318:'Airbus A318',A319:'Airbus A319',A320:'Airbus A320',A321:'Airbus A321',
  A332:'Airbus A330 family',A333:'Airbus A330-300',A339:'Airbus A330-900',
  A359:'Airbus A350-900',A35K:'Airbus A350-1000',A388:'Airbus A380-800',
  B38M:'Boeing 737 MAX 8 family',B39M:'Boeing 737 MAX 9',
  B738:'Boeing 737-800',B739:'Boeing 737-900',B744:'Boeing 747-400',B748:'Boeing 747-8',
  B77W:'Boeing 777-300ER',B788:'Boeing 787-8',B789:'Boeing 787-9',B78X:'Boeing 787-10'
}));

export function aircraftName(a,data={}){
  if(isGroundStation(a))return 'ADS-B ground station';
  const type=String(a.t||data.type||'').trim().toUpperCase();
  // A20N also includes other engine variants. Require a specific airframe record.
  if(type==='A20N'){
    for(const label of [a.desc,a.model,data.model]){
      const variant=/\bA[- ]?320[- ]?(25[123]|27[123])N\b/i.exec(label||'');
      if(variant)return 'Airbus A320-'+variant[1]+'N (A320neo)';
    }
  }
  if(['AT75','AT76','E295','A400','A400M'].includes(type))return modelFamilies.get(type);
  if(typeof a.desc==='string' && a.desc.trim() && !/^(?:aircraft type )?unknown$|^n\/a$|^[-?]$/i.test(a.desc.trim()) && !data.reference)return a.desc.trim();
  const maker=data.maker||'';
  const model=maker==='Airbus'?data.model?.replace(/^A-(\d)/,'A$1'):data.model;
  if(model)return !maker||model.toUpperCase().startsWith(maker.toUpperCase())?model:maker+' '+model;
  const family=modelFamilies.get(type);
  if(family&&(!maker||family.toUpperCase().startsWith(maker.toUpperCase())))return family;
  return [maker,type].filter(Boolean).join(' ')||'Aircraft type unknown';
}

export function airportFlag(country){
  return /^[A-Z]{2}$/.test(country||'')?String.fromCodePoint(...[...country].map(c=>127397+c.charCodeAt(0))):'';
}

function airportNode(airport){
  const side=document.createElement('div'), label=document.createElement('strong');
  label.textContent=[airportFlag(airport.country),airport.iata||airport.icao||airport.code].filter(Boolean).join(' ');
  const code=document.createElement('small'), name=document.createElement('span');
  code.textContent=[airport.icao||airport.code,airport.country].filter(Boolean).join(' · ');
  name.textContent=airport.name||airport.city||'Unknown airport';
  side.title=[airport.city,airport.name].filter(Boolean).join(' · ');
  side.append(label,code,name);
  return side;
}

export function drawItinerary(container, data){
  const route=data.route;
  const missing={
    loading:'Looking up local data…', pending:'Local database pending · retrying automatically',
    disabled:'Local route data not configured', unavailable:'Local lookup unavailable',
    changed:'Flight identification changed', ambiguous:'Ambiguous callsign · no route shown',
    'general-aviation':'No verified route · general aviation'
  };
  container.replaceChildren();
  if(route?.status!=='probable'){
    container.textContent=missing[route?.status==='general-aviation'?route.status:data.status||route?.status]||'No known route for this callsign';
    return;
  }
  const ends=document.createElement('div'), connector=document.createElement('span');
  ends.className='flight-ends';
  connector.className='flight-arrow';
  connector.textContent='→';
  ends.append(airportNode(route.stops[0]),connector,airportNode(route.stops.at(-1)));
  container.append(ends);
  if(route.stops.length>2){
    const stops=document.createElement('ol');
    stops.className='flight-stops';
    for(const ap of route.stops.slice(1,-1)){
      const item=document.createElement('li');
      item.textContent=['Via',airportFlag(ap.country),ap.iata,ap.icao||ap.code,ap.name||ap.city].filter(Boolean).join(' ');
      stops.append(item);
    }
    container.append(stops);
  }
}
