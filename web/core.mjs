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
