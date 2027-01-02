import aircraftFamilies from './aircraft-types.json' with {type:'json'};
// SkyScope 1090 — decoder normalization and geographic utilities (MIT).
// Identity fields in local data and CSV exports may include these sources.
export const AIRCRAFT_DATA_CREDITS = 'May contain VRS (CC0) and Mictronics Aircraft Database data (ODC-By 1.0): https://github.com/Mictronics/aircraft-database · https://opendatacommons.org/licenses/by/1-0/';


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

// Fixed screen sizes (CSS px). The type designator is readsb's "t" field.
// Keep the broad class separate from the planform: e.g. A340 and A350 are
// both widebodies, with different wings, engine layouts and icon sizes.
const markerProfiles = Object.freeze(Object.fromEntries([
  // Profile, nominal extent, vector shape, optional broader class
  ['light',18,'prop'], ['lightTwin',21,'twinProp','light'],
  ['ultralight',17,'ultralight','light'],
  ['commander',21,'commander','light'],
  ['singleTurbine',21,'singleTurbine','light'], ['small',21,'generic'],
  ['smallBusiness',20,'smallBusiness','business'], ['business',22,'business'],
  ['largeBusiness',25,'largeBusiness','business'],
  ['falcon50',22,'falconTrijet','business'], ['falconTrijet',25,'falconTrijet','business'],
  ['hondaJet',20,'hondaJet','business'], ['visionJet',20,'visionJet','business'],
  ['singleJet',20,'singleJet','business'], ['jetStar',22,'jetStar','business'],
  ['smallTurbo',22,'turboprop','turboprop'],
  ['turboprop',25,'turboprop'], ['transport',32,'transport'],
  ['dash8short',23,'dash8','turboprop'], ['dash8',25,'dash8','turboprop'],
  ['dash8long',27,'dash8long','turboprop'],
  ['regional',24,'regional'], ['rearJet',24,'rearJet','regional'],
  ['rearAirliner',27,'rearJet','narrowbody'], ['narrowbody',27,'jet'],
  ['a220short',25,'a220','narrowbody'], ['a220',27,'a220','narrowbody'],
  ['b757',29,'b757','narrowbody'], ['b757long',31,'b757long','narrowbody'],
  ['kc135',32,'kc135','heavy'],
  ['winglet',27,'winglet','narrowbody'], ['stretch',29,'stretch','narrowbody'],
  ['widebody',32,'widebody'], ['raked',33,'raked','widebody'],
  ['quad',35,'quad','widebody'], ['trijet',33,'trijet','widebody'],
  ['jumbo',37,'jumbo'], ['super',39,'super','jumbo'],
  ['heavy',32,'widebody'], ['large',27,'jet'], ['highVortex',29,'stretch'],
  ['fighter',23,'fighter'], ['canard',23,'canard'], ['delta',23,'delta'],
  ['stealth',24,'stealth'], ['trainer',20,'trainer'], ['attack',22,'attack'],
  ['swingWing',24,'swingWing'], ['bomber',33,'swingWing'], ['awacs',34,'awacs'],
  ['heavyProp',37,'transport'], ['sixJet',41,'sixJet'],
  ['dragonLady',32,'dragonLady'], ['balloon',23,'balloon'],
  ['airlift',34,'airlift','heavy'], ['galaxy',39,'airlift','heavy'],
  ['flyingWing',35,'flyingWing','bomber'], ['stratofortress',38,'stratofortress','bomber'],
  ['stingray',25,'stingray','uas'],
  ['globalHawk',30,'globalHawk','uas'], ['reaper',24,'reaper','uas'],
  ['highPerformance',21,'generic'], ['rotorcraft',26,'helicopter'],
  ['lightRotor',23,'lightRotor','rotorcraft'], ['heavyRotor',30,'heavyRotor','rotorcraft'],
  ['rescueFive',27,'rescueFive','rotorcraft'], ['fiveRotor',30,'fiveRotor','rotorcraft'], ['tandem',32,'tandem','rotorcraft'], ['glider',23,'glider'],
  ['station',29,'mast'], ['vehicle',16,'vehicle'], ['other',14,'dot'], ['unknown',23,'generic'],
  ['service',18,'service','vehicle'], ['emergency',20,'emergency','vehicle'],
].map(([key,size,shape,kind=key])=>[key,Object.freeze({kind,size,shape})])));
const typeGroups = {
  light:'C150 C152 C162 C170 C175 C177 C180 C182 C185 C206 C210 C82S PA18 PA24 PA28 PA32 PA38 P28B P32R SR20 SR22 DA20 DR40 TB10 TB20 RV7 RV8 RV9 BE33 BE35 BE36 M20P M20T P208 PIVI C82R',
  lightTwin:'BE55 BE58 C310 C340 C402 C404 C414 C421 DA42 P68 PA30 PA34 PA44 PA31',
  singleTurbine:'C208 PC12 PC6T P46T TBM7 TBM8 TBM9',
  smallTurbo:'BE9L BE9T BE10 BE20 BE30 B350 B190 C425 C441 P180',
  // Keep legacy decoder labels as marker hints only. Standard codes live in
  // aircraft-types.json (including GALX for the G200 business jet).
  largeBusiness:'G450 G500 G550 G600 G650 GLF7',
  turboprop:'AT43 AT45 AT46 AT72 AT75 AT76 SF34 SB20 F27 F50 JS31 JS32 JS41 DHC6 D328 C295 CN35',
  transport:'L382 P3',
  regional:'E190 E195 E290 E295',
  rearJet:'CRJ1 CRJ2 CRJ7 CRJ9 CRJX E135 E140 E145 J328',
  rearAirliner:'B712 MD81 MD82 MD83 MD87 MD88 MD90 F70 F100 DC91 DC92 DC93 DC94 DC95',
  narrowbody:'A320 A20N B731 B732 B733 B734 B735 B736',
  winglet:'B737 B738 B739 B37M B38M B39M B3XM',
  stretch:'A321 A21N',
  widebody:'A30B A306 A310 A333 A338 A339 B762 B763 B764 B772 B773 B77L B77W B778 B779',
  raked:'A359 A35K B788 B789 B78X',
  quad:'A342 A343 A345 A346 IL86 IL96',
  trijet:'DC10 MD11',
  jumbo:'B741 B742 B743 B744 B748 B74R B74S',
  super:'A388',
  glider:'GLID DG1T DG8T ASW2 ASW3 DUOD DISC',
};
const typeMarkers = new Map(Object.entries(typeGroups).flatMap(([key,types])=>types.split(' ').map(type=>[type,markerProfiles[key]])));
// The local catalog augments the upstream model cache. Codes describe airframes,
// never a callsign, an operator or a route.
const familyIndex=new Map();
for(const family of aircraftFamilies){
  for(const code of family.codes.split(' ')){
    familyIndex.set(code,Object.freeze(family));
    typeMarkers.set(code,markerProfiles[family.profile]);
  }
}
export function aircraftFamily(type){
  return familyIndex.get(String(type??'').trim().toUpperCase());
}
const categoryKinds = new Map(Object.entries({
  A1:'light', A2:'small', A3:'large', A4:'highVortex', A5:'heavy',
  A6:'highPerformance', A7:'rotorcraft', B1:'glider', B2:'other',
  B3:'other', B4:'light', B6:'other',
  C3:'other', C4:'other', C5:'other',
}));
// Identification is deliberately exact. A parked aircraft is still an aircraft.
export function isGroundStation(a={}){
  return [a.flight,a.r].some(id=>typeof id==='string'&&id.trim().toUpperCase()==='7777XCAN');
}
// Keep category codes separate from type designators. Never classify by altitude.
const serviceVehicle={name:'Airport service vehicle',profile:markerProfiles.service};
const emergencyVehicle={name:'Airport emergency vehicle',profile:markerProfiles.emergency};
const vehicles=new Map([['GND',{name:'Ground vehicle',profile:markerProfiles.vehicle}],
  ['SERV',serviceVehicle],['EMER',emergencyVehicle]]);
export function groundVehicle(a={},data={}){
  if(isGroundStation(a))return;
  const category=String(a.category??'').trim().toUpperCase();
  if(category==='C1')return emergencyVehicle;
  if(category==='C2')return serviceVehicle;
  if(!/^C[345]$/.test(category))return vehicles.get(displayType(a,data));
}
export function isAircraft(a){
  return !isGroundStation(a)&&!groundVehicle(a)&&!/^C[345]$/i.test(String(a.category??'').trim());
}
export function matchesTargetFilter(a,filter){
  if(filter==='vehicles')return !!groundVehicle(a);
  if(filter==='aircraft')return isAircraft(a);
  if(filter==='other')return !['ADS-B','MLAT','Mode-S'].includes(a.source);
  return filter==='all'||a.source===filter;
}
// Placeholders carry no model evidence. Keep the original decoder fields intact.
export function displayType(a,data={}){
  const supplied=String(a.t??'').trim().toUpperCase();
  return /^(?:|ZZZZ|UNKN|UNKNOWN|N\/A|-|\?)$/.test(supplied)?String(data.type??'').trim().toUpperCase():supplied;
}
// A registration is only a display hint. Never turn it into a type code,
// infer an identity from a flight ID or override a more specific target.
export function germanUltralight(a,data={}){
  return /^D-?M[A-Z]{3}$/i.test(String(a.r||data.registration||'').trim())&&
    !displayType(a,data)&&!a.disputed_label&&!data.identity_warning&&!data.conflict&&
    !isGroundStation(a)&&/^(?:A[01]|B[04]|C0)?$/i.test(String(a.category||'').trim())&&
    ![a.model,a.desc,data.model].some(v=>/^(?:[HAGST][1-8][JPT]|L[2-8][JPT]|L1J)$/i.test(String(v||'').trim()));
}
export function matchesAircraftSearch(a,query){
  if(!query)return true;
  const q=query.toLowerCase();
  if(/^d-?m[a-z]{3}$/.test(q)&&q.replace('-','')===String(a.r||'').trim().toLowerCase().replace('-',''))return true;
  return [a.flight,a.hex,a.t,a.r,a.squawk,a.disputed_label,a.desc,a.model,
    a.reported_nickname,groundVehicle(a)?.name,aircraftFamily(a.t)?.name,
    germanUltralight(a)?'Ultralight aircraft':''].some(x=>String(x||'').toLowerCase().includes(q));
}
export function h145Variant(type,labels){
  if(type&&!['EC45','H145','BK17','BK117'].includes(type))return '';
  for(const label of labels){
    const found=/\b(?:BK[ -]?117|H[ -]?145)[ -]?D[ -]?([23])\b/i.exec(label||'');
    if(found)return 'D-'+found[1];
  }
  return '';
}
export function markerProfile(a={}){
  if(isGroundStation(a))return markerProfiles.station;
  const vehicle=groundVehicle(a);
  if(vehicle)return vehicle.profile;
  const type=displayType(a);
  const category=String(a.category??'').trim().toUpperCase();
  if(!type||typeMarkers.get(type)?.kind==='rotorcraft'){
    if(h145Variant(type,[a.desc,a.model])==='D-3')return markerProfiles.rescueFive;
    if(!type&&(!category||['A0','B0','A7'].includes(category))){
      for(const field of [a.desc,a.model]){
        if(/^(?:H[1-8][PT]|(?:Airbus(?: Helicopters)? )?(?:EC|H)[ -]?(?:135|145)|(?:MBB[ -]?)?BK[ -]?117[ -]?D[ -]?2)$/i.test(String(field??'').trim()))return markerProfiles.rotorcraft;
      }
    }
  }
  if(!type&&germanUltralight(a))return markerProfiles.ultralight;
  return typeMarkers.get(type)??markerProfiles[categoryKinds.get(category)??'unknown'];
}

export function markerHeading(a){
  return Number.isFinite(a.track)?a.track:Number.isFinite(a.true_heading)?a.true_heading:null;
}
export function markerColors(get){
  return {'ADS-B':get('--adsb'),MLAT:get('--mlat'),other:get('--other')};
}
export function markerFill(a,opts,colors){
  return opts.colorMode==='altitude'?altitudeColor(a.altitude,opts.theme):(colors[a.source]??colors.other);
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
