// SkyScope 1090 — decoder normalization and geographic utilities (MIT).

// Default ADS-B colors are theme-aware. Migrate the original bright turquoise
// stored by 0.1.0/0.1.1 as the automatic choice; preserve other custom colors.
export const ADSB_COLORS = Object.freeze({dark:'#49e0c1',light:'#006b63'});
const validColor = value => typeof value === 'string' && /^#[a-fA-F0-9]{6}$/.test(value);
export function automaticAdsbColor(settings={}){
  if(typeof settings.adsbAuto==='boolean') return settings.adsbAuto;
  return !validColor(settings.adsb) || settings.adsb.toLowerCase()===ADSB_COLORS.dark;
}
export function resolveAdsbColor(theme, configured, automatic=true){
  return !automatic && validColor(configured) ? configured : ADSB_COLORS[theme==='light'?'light':'dark'];
}
// MLAT retains its warm orange in dark mode; dark burnt orange is readable
// against the light basemap. Preserve any explicitly chosen custom color.
export const MLAT_COLORS = Object.freeze({dark:'#f3b85c',light:'#9a4304'});
export function automaticMlatColor(settings={}){
  if(typeof settings.mlatAuto==='boolean') return settings.mlatAuto;
  return !validColor(settings.mlat) || settings.mlat.toLowerCase()===MLAT_COLORS.dark;
}
export function resolveMlatColor(theme, configured, automatic=true){
  return !automatic && validColor(configured) ? configured : MLAT_COLORS[theme==='light'?'light':'dark'];
}

// Original, schematic marker classes. Sizes are CSS pixels, not map-scale
// wingspans. The list is deliberately local and non-exhaustive: use readsb's
// ICAO aircraft type designator (t), never its data-source field (type).
const markerProfiles = Object.freeze(Object.fromEntries([
  ['light',16,'prop'], ['small',20,'generic'], ['business',21,'business'],
  ['turboprop',23,'turboprop'], ['regional',23,'jet'], ['narrowbody',27,'jet'],
  ['widebody',32,'widebody'], ['jumbo',37,'jumbo'], ['heavy',32,'generic'],
  ['large',27,'generic'], ['highVortex',29,'generic'], ['highPerformance',21,'generic'],
  ['rotorcraft',23,'helicopter'], ['glider',21,'glider'], ['vehicle',16,'vehicle'],
  ['other',14,'dot'], ['unknown',23,'generic'],
].map(([kind,size,shape])=>[kind,Object.freeze({kind,size,shape})])));
const typeGroups = {
  light:'C150 C152 C162 C170 C172 C175 C177 C180 C182 C185 C206 C210 C208 PC12 TBM7 TBM8 TBM9 PA18 PA24 PA28 PA32 PA34 PA38 PA44 P28A P28B P28R P28T P32R P46T SR20 SR22 DA20 DA40 DA42 DA62 DR40 TB10 TB20 RV7 RV8 RV9 BE33 BE35 BE36 BE58 M20P M20T',
  business:'C25A C25B C25C C510 C525 C550 C551 C560 C56X C650 C680 C68A C700 C750 CL30 CL35 CL60 LJ31 LJ35 LJ40 LJ45 LJ55 LJ60 E50P E55P E545 E550 G150 G200 G280 GLEX GL5T GL7T G450 G500 G550 G600 G650 F2TH F900 FA7X FA8X',
  turboprop:'BE20 BE30 B350 AT43 AT45 AT46 AT72 AT75 AT76 DH8A DH8B DH8C DH8D SF34 SB20 F27 F50 JS31 JS32 JS41',
  regional:'CRJ1 CRJ2 CRJ7 CRJ9 CRJX E135 E140 E145 E170 E175 E190 E195 E290 E295',
  narrowbody:'A318 A319 A320 A321 A19N A20N A21N BCS1 BCS3 B731 B732 B733 B734 B735 B736 B737 B738 B739 B37M B38M B39M B3XM B752 B753 B712 MD81 MD82 MD83 MD87 MD88 MD90 F70 F100',
  widebody:'A30B A306 A310 A332 A333 A338 A339 A342 A343 A345 A346 A359 A35K B762 B763 B764 B772 B773 B77L B77W B778 B779 B788 B789 B78X DC10 MD11 IL86 IL96',
  jumbo:'A388 B741 B742 B743 B744 B748 B74R B74S',
  rotorcraft:'R22 R44 R66 B06 B407 B412 B429 B505 EC20 EC25 EC30 EC35 EC45 H135 H145 H160 H175 H225 AS32 AS50 AS55 A109 A139 A169 A189 S76 S92',
  glider:'GLID DG1T DG8T ASW2 ASW3 DUOD DISC',
};
const typeMarkers = new Map(Object.entries(typeGroups).flatMap(([kind,types])=>types.split(' ').map(type=>[type,kind])));
const categoryKinds = new Map(Object.entries({
  A1:'light', A2:'small', A3:'large', A4:'highVortex', A5:'heavy',
  A6:'highPerformance', A7:'rotorcraft', B1:'glider', B2:'other',
  B3:'other', B4:'light', B6:'other', C1:'vehicle', C2:'vehicle',
  C3:'other', C4:'other', C5:'other',
}));
export function markerProfile(a={}){
  const type=String(a.t??'').trim().toUpperCase();
  const category=String(a.category??'').trim().toUpperCase();
  return markerProfiles[typeMarkers.get(type)??categoryKinds.get(category)??'unknown'];
}

export const finite = x => typeof x === 'number' && Number.isFinite(x);
export const coord = (lat,lon) => finite(lat)&&finite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180;
export const rad = x => x*Math.PI/180;
export const clamp = (x,a,b) => Math.min(b,Math.max(a,x));
export const wrap = (x,n) => ((x%n)+n)%n;
export const longitude = x => wrap(x+180,360)-180;
export function haversine(a,b,c,d){
  if(!coord(a,b)||!coord(c,d))return null;
  const h=Math.sin(rad(c-a)/2)**2+Math.cos(rad(a))*Math.cos(rad(c))*Math.sin(rad(d-b)/2)**2;
  return 6371.0088*2*Math.asin(Math.sqrt(clamp(h,0,1)));
}
export function project(lat,lon,z){const w=256*2**z, s=Math.sin(rad(clamp(lat,-85.05112878,85.05112878)));return [(lon+180)/360*w,(.5-Math.log((1+s)/(1-s))/(4*Math.PI))*w]}
export function unproject(x,y,z){const w=256*2**z;return [180/Math.PI*Math.atan(Math.sinh(Math.PI*(1-2*clamp(y,0,w)/w))),longitude(x/w*360-180)]}
export function destination(lat,lon,km,angle){const p=rad(lat),l=rad(lon), b=rad(angle),a=km/6371.0088;const q=Math.asin(Math.sin(p)*Math.cos(a)+Math.cos(p)*Math.sin(a)*Math.cos(b));return [q*180/Math.PI,longitude((l+Math.atan2(Math.sin(b)*Math.sin(a)*Math.cos(p),Math.cos(a)-Math.sin(p)*Math.sin(q)))*180/Math.PI)]}
export function source(a){
  const t=String(a.type||'').toLowerCase();
  if(t==='mode_s'||t==='mode_ac')return 'Mode-S';
  if(t==='mlat'||(Array.isArray(a.mlat)&&a.mlat.some(k=>k==='lat'||k==='lon')))return 'MLAT';
  if(t.startsWith('tisb')||(Array.isArray(a.tisb)&&a.tisb.some(k=>k==='lat'||k==='lon')))return 'TIS-B';
  if(t.startsWith('adsr'))return 'ADS-R';
  if(t.startsWith('adsb'))return 'ADS-B';
  if(t==='adsc')return 'ADS-C';
  if(!t&&a.mlat?.length)return 'MLAT';
  if(!t&&coord(a.lat,a.lon))return 'Unknown'; // avoid guessing the source from position alone
  return 'Unknown';
}
export function normalize(a,station){
  const p=coord(a.lat,a.lon)&&(!finite(a.seen_pos)||a.seen_pos<=60)&&(!finite(a.seen)||a.seen<=60);
  return {...a,hex:String(a.hex||'').toUpperCase(),flight:String(a.flight||'').trim(),source:source(a),position:p,
    altitude:a.alt_baro==='ground'?'ground':finite(a.alt_baro)?a.alt_baro:finite(a.alt_geom)?a.alt_geom:null,
    vertical:finite(a.baro_rate)?a.baro_rate:finite(a.geom_rate)?a.geom_rate:null,
    distance:p&&station?haversine(station.lat,station.lon,a.lat,a.lon):null};
}
export function stats(raw,period='last1min'){
  const win=raw?.[period], local=win?.local, arr=local?.accepted;
  const accepted=Array.isArray(arr)&&arr.length&&arr.every(x=>finite(x)&&x>=0)?arr.reduce((a,b)=>a+b,0):null;
  const strong=finite(local?.strong_signals)&&local.strong_signals>=0?local.strong_signals:null;
  const seconds=finite(win?.start)&&finite(win?.end)&&win.end>win.start?win.end-win.start:null;
  const gain=[raw?.gain_db,raw?.latest?.local?.gain_db,raw?.latest?.gain_db,raw?.local?.gain_db,raw?.last1min?.local?.gain_db,raw?.last1min?.gain_db].find(x=>finite(x)&&x>=0)??null;
  return {gain,accepted,strong,percent:finite(accepted)&&accepted>0&&finite(strong)&&strong<=accepted?100*strong/accepted:null,
  rate:seconds&&finite(win?.messages)?win.messages/seconds:null,localRate:seconds&&finite(accepted)?accepted/seconds:null, strongRate:seconds&&finite(strong)?strong/seconds:null,
  signal:finite(local?.signal)?local.signal:null,noise:finite(local?.noise)?local.noise:null,peak:finite(local?.peak_signal)?local.peak_signal:null,
  end:finite(win?.end)?win.end:null};
}
export function units(metric){return metric?{alt:'m',speed:'km/h',vr:'m/s',dist:'km'}:{alt:'ft',speed:'kt',vr:'ft/min',dist:'NM'}}
export function converted(v,kind,metric){if(!finite(v))return v;if(kind==='alt')return metric?v*.3048:v;if(kind==='speed')return metric?v*1.852:v;if(kind==='vr')return metric?v*.3048/60:v;if(kind==='dist')return metric?v:v/1.852;return v}
export function sortAircraft(list,key,dir){return [...list].sort((a,b)=>{let x=a[key],y=b[key];if(key==='altitude'){if(x==='ground')x=-Infinity;if(y==='ground')y=-Infinity}const xn=x==null||x==='',yn=y==null||y==='';if(xn||yn)return xn===yn?a.hex.localeCompare(b.hex):xn?1:-1;const cmp=typeof x==='number'&&typeof y==='number'?(x===y?0:x<y?-1:1):String(x).localeCompare(String(y),undefined,{numeric:true});return cmp*dir||a.hex.localeCompare(b.hex)})}

// Altitude colors are discrete, rather than implying precision where none
// exists. Altitude is the normalized barometric/GNSS field in native feet.
export const ALTITUDE_BANDS = Object.freeze([
  {key:'ground',dark:'#a2abb7',light:'#566370'},
  {key:'low',max:5000,dark:'#f6c55d',light:'#946000'},
  {key:'lower',max:15000,dark:'#f58c5a',light:'#ac4008'},
  {key:'upper',max:30000,dark:'#55c9ef',light:'#006d9c'},
  {key:'high',dark:'#c6a6ff',light:'#7134ab'},
  {key:'unknown',dark:'#a2abb7',light:'#566370'},
]);
export function altitudeBand(alt){
  if(alt==='ground')return ALTITUDE_BANDS[0];
  if(!finite(alt))return ALTITUDE_BANDS[5];
  return ALTITUDE_BANDS.slice(1,5).find(b=>b.max===undefined||alt<b.max);
}
export function altitudeColor(alt,theme){return altitudeBand(alt)[theme==='light'?'light':'dark']}
export function iconScale(value){return clamp(Number(value)||100,65,160)/100}
export function trafficMatches(a,filters={}){
  const type=String(filters.type||'').trim().toUpperCase();
  if(type&&!String(a.t||'').toUpperCase().startsWith(type))return false;
  const alt=a.altitude==='ground'?0:a.altitude;
  if(finite(filters.minAlt)&&(!finite(alt)||alt<filters.minAlt))return false;
  if(finite(filters.maxAlt)&&(!finite(alt)||alt>filters.maxAlt))return false;
  if(finite(filters.maxDist)&&(!finite(a.distance)||a.distance>filters.maxDist))return false;
  return true;
}
