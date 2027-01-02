// Local aircraft selection, conservative route estimates and presentation (MIT).
import {flightIDEntry} from './flight-ids.mjs';
import {aircraftFamily,isGroundStation,groundVehicle,displayType,germanUltralight,markerProfile,h145Variant,coord,finite,haversine,rad,longitude,destination,clamp} from './core.mjs';

export class SelectionLookup {
  constructor(fetchJSON, changed) {
    this.fetchJSON=fetchJSON;
    this.changed=changed;
    this.reset();
  }
  reset(){this.current=null}
  read(a, now=Date.now()){
    const key=JSON.stringify([a.hex,a.flight,a.t,a.r,a.desc,a.model,a.category]);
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

export function courseTo(a,b){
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
  A20N:'Airbus A320neo',A21N:'Airbus A321neo',
  A320:'Airbus A320',A321:'Airbus A321',
  A333:'Airbus A330-300',A339:'Airbus A330-900',
  A359:'Airbus A350-900',A35K:'Airbus A350-1000',A388:'Airbus A380-800',
  B38M:'Boeing 737 MAX 8 family',B39M:'Boeing 737 MAX 9',
  B738:'Boeing 737-800',B739:'Boeing 737-900',B744:'Boeing 747-400',B748:'Boeing 747-8',
  B77W:'Boeing 777-300ER',B788:'Boeing 787-8',B789:'Boeing 787-9',B78X:'Boeing 787-10'
}));

// Only refine a shared designator from explicit, compatible model evidence.
// Do not use the callsign for variants, labels, silhouettes or type alerts.
function specificModel(type,labels){
  if(type==='B752'||type==='K35R'){
    const tanker=type==='K35R';
    const pattern=tanker?/\bKC[- ]?135[- ]?([RT])\b(?:\s*\/\s*([RT])\b)?/gi:
      /\bC[- ]?32[- ]?([AB])\b(?:\s*\/\s*([AB])\b)?/gi;
    const variants=new Set();
    for(const [,first,second] of labels.join('\n').matchAll(pattern)){
      variants.add(first.toUpperCase());
      if(second)variants.add(second.toUpperCase());
    }
    if(variants.size>1)return aircraftFamily(type).name;
    if(variants.size===1){
      const [suffix]=variants;
      return tanker?'Boeing KC-135'+suffix+' Stratotanker':'Boeing C-32'+suffix+' (757-200)';
    }
  }
  for(const label of labels){
    const value=String(label||'').trim();
    if(type==='FA8X'){
      const avionics=/\b(?:Falcon\s*8X|FA8X|8X)\s+EASy\s+(III|IV)\b/i.exec(value);
      if(avionics)return 'Dassault Falcon 8X EASy '+avionics[1].toUpperCase();
    }
    if(type==='U2'){
      if(value.toUpperCase()==='U2')continue;
      if(/\bER[- ]?2\b/i.test(value))return 'Lockheed ER-2';
      const variant=/\b(T?U)[- ]?2([RS]?)\b/i.exec(value);
      if(variant)return 'Lockheed '+variant[1].toUpperCase()+'-2'+variant[2].toUpperCase()+' Dragon Lady';
    }
    if(type==='P28A'&&/\bArcher[\s-]*LX\b/i.test(value))return 'Piper PA-28-181 Archer LX';
    if(type==='A332'&&/\b(?:MRTT|KC[- ]?30A?|KC[- ]?330)\b/i.test(value))return 'Airbus A330 MRTT';
    if(type==='P8A'||(type==='P8'&&/\bP[- ]?8A\b/i.test(value)))return 'Boeing P-8A Poseidon';
    if(type==='Q4'||type==='RQ4'){
      if(/\bRQ[- ]?4D\b/i.test(value))return 'Northrop Grumman RQ-4D Phoenix';
      if(/\bRQ[- ]?4[AB]?\b/i.test(value)&&/Global Hawk/i.test(value))return 'Northrop Grumman RQ-4 Global Hawk';
    }
    if(['Q9','MQ9'].includes(type)&&/\bReaper\b/i.test(value))return 'General Atomics MQ-9 Reaper';
    if(type==='K50'){
      const variant=/\bFA[- ]?50[- ]?(GF|PL)\b/i.exec(value);
      if(variant)return 'KAI FA-50'+variant[1].toUpperCase();
    }
    if(type==='M346'&&/\bM[- ]?346[- ]?FA\b/i.test(value))return 'Leonardo M-346FA';
    if(type==='L39'&&/\bL[- ]?39[- ]?NG\b|\bSkyfox\b/i.test(value))return 'Aero L-39NG Skyfox';
    if(type==='L159'&&/\bL[- ]?159A\b/i.test(value))return 'Aero L-159A ALCA';
    if(type==='HAWK'){
      const variant=/\bHawk\s+(?:Mk\.?\s*)?(51A?|66)\b/i.exec(value);
      if(variant)return 'BAE Hawk '+variant[1].toUpperCase();
    }
    if(type==='F4'&&/\bF[- ]?4E\b/i.test(value))return 'McDonnell Douglas F-4E Phantom II';
    if(type==='F5'&&/\bF[- ]?5M\b/i.test(value))return 'Northrop F-5M';
    if(['F18','F18H','EF18'].includes(type)){
      const variant=/\bEF[- ]?18([ABM])\b/i.exec(value);
      if(variant)return 'McDonnell Douglas EF-18'+variant[1].toUpperCase()+' Hornet';
    }
    if(type==='MG29'&&/\bMiG[- ]?35\b/i.test(value))return 'Mikoyan MiG-35';
    if(type==='SU27'&&/\bSu[- ]?30\b/i.test(value))return 'Sukhoi Su-30';
  }
  return '';
}

export function aircraftName(a,data={}){
  if(isGroundStation(a))return 'ADS-B ground station';
  const vehicle=groundVehicle(a,data);
  if(vehicle)return vehicle.name;
  const type=displayType(a,data);
  const catalog=aircraftFamily(type);
  if((data.identity_warning||a.disputed_label)&&(!type||['ZZZZ','UNKN'].includes(type)))return 'Unverified aircraft identity';
  const variant=h145Variant(type,[a.desc,a.model,data.model]);
  if(variant)return 'Airbus H145 ('+variant+')';
  const business=catalog?.role==='Business jet';
  // Only an individual record can distinguish a military variant of a shared type.
  const modelHint=catalog&&data.model_from_type?'':data.model;
  const specific=specificModel(type,[a.desc,a.model,modelHint]);
  if(specific)return specific;
  // A20N also includes other engine variants. Require a specific airframe record.
  if(type==='A20N'){
    for(const label of [a.desc,a.model,data.model]){
      const variant=/\bA[- ]?320[- ]?(25[123]|27[123])N\b/i.exec(label||'');
      if(variant)return 'Airbus A320-'+variant[1]+'N (A320neo)';
    }
  }
  if(['AT75','AT76','E295'].includes(type))return modelFamilies.get(type);
  if(type==='A400'||type==='A400M')return catalog.name;
  const usable=v=>typeof v==='string'&&v.trim()&&v.trim().toUpperCase()!==type&&
    !(business&&/^(?:business jet|bizjet|jet|\d+)$/i.test(v.trim()))&&
    !/^(?:(?:aircraft type )?unknown|unkn|n\/a|zzzz|[-?]|[LHA][1-8][JPT])$/i.test(v.trim());
  if(catalog?.role==='Helicopter'&&![a.desc,a.model,data.model].some(text=>usable(text)&&!/^helicopter$/i.test(text.trim())))return catalog.name;
  if(!data.reference){
    for(const text of [a.desc,a.model])if(usable(text))return text.trim();
  }
  if(catalog&&(!usable(modelHint)||/^(P-?2006T|DA-?62|P-?8 Poseidon|Rafale|Typhoon|Tornado|MiG-?31|FA-?18 Hornet)$/i.test(modelHint)))return catalog.name;
  const maker=data.maker||'';
  const model=maker==='Airbus'?data.model?.replace(/^A-(\d)/,'A$1'):data.model;
  if(!type&&!usable(model)){
    if(flightIDEntry(data.flight_id)?.group==='Helicopters')return 'Rescue helicopter · callsign match';
    if(markerProfile({...a,model:a.model||data.model}).kind==='rotorcraft')return 'Helicopter';
    if(germanUltralight(a,data))return 'Ultralight aircraft';
  }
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
    disputed:'No route shown · unverified identity',
    'general-aviation':'No verified route · general aviation'
  };
  container.replaceChildren();
  if(route?.status!=='probable'){
    const status=['general-aviation','disputed'].includes(route?.status)?route.status:data.status||route?.status;
    const rescue=flightIDEntry(data.flight_id)?.group==='Helicopters';
    container.textContent=missing[status]||(rescue?'No scheduled route listed for this rescue callsign':'No known route for this callsign');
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
