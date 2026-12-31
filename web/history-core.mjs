// History uses only sampled observations. No extrapolation or route prediction.
import {AIRCRAFT_DATA_CREDITS,finite,coord,clamp,project,unproject,wrap} from './core.mjs';

export const HISTORY_PERIODS={ '1h':3600,'6h':21600,'24h':86400,'7d':604800,'30d':2592000 };
export const SOURCE_NAMES={adsb:'ADS-B',mlat:'MLAT',other:'Other'};
export function sources(mask){
  return Object.entries({adsb:1,mlat:2,other:4}).filter(([,bit])=>mask&bit).map(([k])=>SOURCE_NAMES[k]).join(' / ')||'—';
}
export function elapsed(seconds){
  if(!finite(seconds)||seconds<0)return '—';
  const n=Math.floor(seconds),h=Math.floor(n/3600),m=Math.floor(n%3600/60),s=n%60;
  return h?h+'h '+String(m).padStart(2,'0')+'m':m?m+'m '+String(s).padStart(2,'0')+'s':s+'s';
}
export function observationAt(points,time,maxGap=90){
  if(!points.length||!finite(time))return {index:-1,point:null,age:null};
  let lo=0,hi=points.length;
  while(lo<hi){const mid=(lo+hi)>>1;if(points[mid].t<=time)lo=mid+1;else hi=mid}
  const index=lo-1,age=index<0?null:time-points[index].t;
  return {index,point:index>=0&&age<=maxGap?points[index]:null,age};
}
export function advanceTime(time,durationMs,speed,start,end){
  return clamp(time+Math.max(0,durationMs)/1000*speed,start,end);
}
export function validTrack(data){
  if(!data?.session||!Array.isArray(data.points)||!data.points.length)return false;
  return data.points.every((p,i)=>finite(p.t)&&coord(p.lat,p.lon)&&(!i||p.t>data.points[i-1].t));
}
export function trackView(points,width,height){
  if(!points.length)return null;
  if(points.length===1)return [points[0].lat,points[0].lon,9];
  const anchor=points[0].lon;
  let west=Infinity,east=-Infinity,north=Infinity,south=-Infinity;
  for(const p of points){
    const [x,y]=project(p.lat,anchor+wrap(p.lon-anchor+180,360)-180,0);
    west=Math.min(west,x);east=Math.max(east,x);north=Math.min(north,y);south=Math.max(south,y);
  }
  const zoom=clamp(Math.floor(Math.log2(Math.min(Math.max(80,width-110)/Math.max(.0001,east-west),
    Math.max(80,height-110)/Math.max(.0001,south-north)))),2,13);
  return [...unproject((west+east)/2,(north+south)/2,0),zoom];
}
export function csvCell(value){
  if(value===null||value===undefined)return '';
  let s=String(value);
  // CSV opened in a spreadsheet must not execute a decoder-supplied formula.
  if(typeof value==='string'&&/^[\s]*[=+@\-\t\r]/.test(s))s="'"+s;
  return '"'+s.replaceAll('"','""')+'"';
}
const utc=t=>finite(t)?new Date(t*1000).toISOString():'';
function csv(rows){return rows.map(r=>r.map(csvCell).join(',')).join('\r\n')+'\r\n'}
export function logbookCSV(rows,demo=false){
  return csv([['Mode','Session ID','ICAO24','Callsign','Registration','Aircraft type','First observation UTC','Last observation UTC','Position sources','Samples','Max altitude (ft)','Max receiver range (km)','Aircraft reference data credits'],
    ...rows.map(s=>[demo?'DEMO_SYNTHETIC':'LOCAL_HISTORY',s.id,s.hex,s.flight,s.reg,s.type,utc(s.first),utc(s.last),
      sources(s.sources),s.samples,s.max_alt_ft,s.max_range_km,demo?'Synthetic':AIRCRAFT_DATA_CREDITS])]);
}
export function trackCSV(data,demo=false){
  const s=data.session;
  return csv([['Mode','Session ID','ICAO24','Callsign','Registration','Aircraft type','Observation UTC','Latitude','Longitude','Altitude (ft)','Ground','Ground speed (kt)','Track (deg)','Vertical rate (ft/min)','RSSI (dBFS)','Receiver range (km)','Position source','Aircraft reference data credits'],
    ...data.points.map(p=>[demo?'DEMO_SYNTHETIC':'LOCAL_HISTORY',s.id,s.hex,s.flight,s.reg,s.type,utc(p.t),p.lat,p.lon,p.alt_ft,
      p.ground?'yes':'no',p.gs_kt,p.track,p.vr_fpm,p.rssi_dbfs,p.range_km,SOURCE_NAMES[p.source]||p.source,demo?'Synthetic':AIRCRAFT_DATA_CREDITS])]);
}
// Independent, unmistakably synthetic tracks. The viewer never reads receiver
// history or live JSON in demo mode.
export function demoHistory(now=Math.floor(Date.now()/1000)){
  const specs=[
    ['DEMO01','B789','X-DEMO','Boeing 787-9',1,220,1],
    ['DEMO02','AT76','X-TEST','ATR 72-600',1,150,2],
    ['DEMO03','P68','X-TWIN','Partenavia P.68',2,96,3],
    ['DEMO04','E295','X-JET','Embraer E195-E2',3,170,7],
    ['DEMO05','C206','X-PROP','Cessna 206',1,50,12],
    ['DEMO29','FA8X','X-FAL','',1,160,14]
  ];
  return specs.map(([flight,type,reg,description,mask,count,hours],i)=>{
    const start=now-hours*3600,items=[];
    for(let n=0;n<count;n++){
      const u=n/(count-1),t=start+n*15+(i===2&&n>=45?180:0);
      const alt=Math.round((i===2||i===4?5000:i===1?15000:36000)*Math.sin(Math.PI*(.1+.8*u)));
      const lat=28.05+i*.22+u*(i%2?.6:-.9)+.1*Math.sin(u*5),lon=-16.1+i*.12+u*(i%2?1.4:-2.8);
      items.push({t,lat,lon,alt_ft:alt,ground:0,gs_kt:Math.round((i===2||i===4?100:i===1?225:435)+25*Math.sin(u*4)),
        track:i%2?65:248,vr_fpm:Math.round(1200*Math.cos(Math.PI*u)),rssi_dbfs:-7-17*u,
        range_km:20+u*350,source:mask===2||mask===3&&n>count/2?'mlat':'adsb'});
    }
    const session={id:i+1,hex:'DE'+String(i+1).padStart(4,'0'),flight,type,reg,description,first:items[0].t,last:items.at(-1).t,
      samples:items.length,sources:mask,max_alt_ft:Math.max(...items.map(p=>p.alt_ft)),max_range_km:Math.max(...items.map(p=>p.range_km))};
    return {session,points:items,interval:15};
  });
}
export function demoListing(tracks,period,q,source,page,now){
  const mask={adsb:1,mlat:2,other:4}[source],query=q.trim().toUpperCase();
  const sessions=tracks.map(t=>t.session).filter(s=>s.last>=now-HISTORY_PERIODS[period]&&(!mask||s.sources&mask)&&
    (/^TYPE:[0-9A-Z]{2,5}$/.test(query)?s.type===query.slice(5):
      [s.hex,s.flight,s.type,s.reg,s.description.toUpperCase()].some(v=>v.includes(query)))).sort((a,b)=>b.last-a.last);
  const points=tracks.reduce((n,t)=>n+t.points.length,0);
  return {now,period,page,page_size:50,total:sessions.length,unique_aircraft:new Set(sessions.map(s=>s.hex)).size,
    points,oldest:Math.min(...tracks.map(t=>t.session.first)),last_snapshot:now,days:7,interval:15,max_points:500000,
    bytes:0,capacity_limited:false,sessions:sessions.slice((page-1)*50,page*50)};
}
