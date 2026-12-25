import {finite,destination} from './core.mjs';
export const HISTORY_PERIODS={ '1h':[3600,60], '6h':[21600,60], '24h':[86400,60], '7d':[604800,300], '30d':[2592000,1800]};
export const BAND_KEYS=['ground','low','mid','high','unknown'];
export function bandNames(metric){
  return metric?{ground:'Ground',low:'< 3,048 m',mid:'3,048–7,619 m',high:'≥ 7,620 m',unknown:'Unknown'}:
    {ground:'Ground',low:'< 10,000 ft',mid:'10,000–24,999 ft',high:'≥ 25,000 ft',unknown:'Unknown'};
}
export const BAND_COLORS={
  dark:{ground:'#a6afb9',low:'#f4b65d',mid:'#35d4c2',high:'#8cabff',unknown:'#bc9bde'},
  light:{ground:'#536373',low:'#a95b04',mid:'#007c73',high:'#3156b5',unknown:'#7943a8'},
};
export function maximum(rows,key){let max=null;for(const r of rows){const v=r[key];if(finite(v))max=max===null?v:Math.max(max,v)}return max}
export function latest(rows,key){for(let i=rows.length-1;i>=0;i--)if(finite(rows[i][key]))return rows[i][key];return null}
export function aggregateMax(rows,key){return maximum(rows,key)}
export function chartSegments(rows,key,bucket){
  const output=[];let current=[],previous=null;
  for(const row of rows){
    if(!finite(row[key])||!finite(row.time)){if(current.length)output.push(current);current=[];previous=null;continue}
    if(previous!==null&&row.time-previous>bucket*1.6){if(current.length)output.push(current);current=[]}
    current.push(row);previous=row.time;
  }
  if(current.length)output.push(current);return output;
}
export function chartExtent(rows,keys,{zero=false,minSpan=1,fixed=null}={}){
  if(fixed)return fixed;
  let min=Infinity,max=-Infinity;
  for(const row of rows)for(const key of keys)if(finite(row[key])){min=Math.min(min,row[key]);max=Math.max(max,row[key])}
  if(!Number.isFinite(min))return zero?[0,minSpan]:[-minSpan,minSpan];
  if(zero)min=Math.min(0,min);
  const mid=(max+min)/2;
  if(max-min<minSpan){min=zero&&min>=0?0:mid-minSpan/2;max=Math.max(max,mid+minSpan/2,min+minSpan)}
  const pad=(max-min)*.09;
  return [zero&&min>=0?0:min-pad,max+pad];
}
export function polarScale(maxKm,metric){
  const value=(maxKm||0)/(metric?1:1.852);
  const options=metric?[50,100,150,200,300,400,500,600,800,1000]:[25,50,100,150,200,250,300,400,500,600];
  const unitMax=options.find(x=>x>=value)||Math.ceil(value/100)*100;
  return {unitMax,km:unitMax*(metric?1:1.852)};
}
export function demoAnalytics(period,source,band,now=Date.now()/1000){
  const [duration,bucket]=HISTORY_PERIODS[period],since=now-duration,stats=[],traffic=[];
  const base=Math.floor(since/bucket)*bucket;
  for(let t=base;t<=now;t+=bucket){
    const x=t/3600,day=(Math.sin(x*Math.PI/12-1.6)+1)/2;
    const gain=x%24<7?43.4:x%24<16?38.6:32.8;
    const rate=220+day*900+60*Math.sin(x*11), local=rate*.93;
    stats.push({time:t,samples:bucket/60,rate,local_rate:local,strong_rate:local*.023,
      strong_pct:2.3+day*.9+.35*Math.sin(x*3),signal:-19+day*3,noise:-34+2*Math.sin(x/3),
      peak:-2+Math.sin(x*5)*.8,gain,gain_min:gain,gain_max:gain,ppm:-4.1+.2*Math.sin(x),dropped:0});
    traffic.push({time:t,samples:bucket/15,total:10+day*74+5*Math.sin(x*7),
      positioned:8+day*64,adsb:7+day*53,mlat:2+day*14,mode_s:1+day*6,max_adsb:220+day*210+20*Math.sin(x*2),max_mlat:145+day*120,peak_total:Math.round(15+day*80)});
  }
  // Deterministic fictional coverage around a generic demo receiver.
  const station={lat:50,lon:8,last_seen:now},cells=new Map(),polar=[];
  for(const [bi,b] of BAND_KEYS.entries()){
    if(band!=='all'&&band!==b)continue;
    for(let sector=0;sector<36;sector++){
      const radius=(b==='ground'?35:b==='low'?150:b==='mid'?280:b==='high'?435:100)*(source==='mlat'?.65:1)*(0.5+.45*(1+Math.sin(sector*.39+bi*.3))/2);
      if(sector%13===0&&b==='low')continue;
      let hits=0;
      for(let j=1;j<=7;j++){
        const [lat,lon]=destination(station.lat,station.lon,radius*j/7,sector*10+5);
        const ilat=Math.floor(lat*10),ilon=Math.floor(lon*10),n=Math.max(1,Math.round((8-j)*24*(1+Math.sin(sector*.6+bi)*.4)));
        const k=ilat+','+ilon,old=cells.get(k);hits+=n;
        cells.set(k,{ilat,ilon,hits:n+(old?.hits||0),max_km:Math.max(radius*j/7,old?.max_km||0)});
      }
      polar.push({band:b,sector,max_km:radius,hits});
    }
  }
  const weather=stats.flatMap((s,i)=>{
    if(s.time%Math.max(600,bucket)!==0)return [];
    const x=s.time/3600;
    return [{station:'DEMO',name:'Synthetic station',time:s.time,period:10,
      temp:14+5*Math.sin(x/4),humidity:72+16*Math.cos(x/3),
      pressure:1014+5*Math.cos(x/9),rain:Math.max(0,1.2*Math.sin(x*1.6)),
      rate:s.rate,ppm:s.ppm,signal:s.signal,range_km:traffic[i].max_adsb}];
  });
  const list=[...cells.values()];
  return {enabled:true,now,since,bucket,period,retention_days:30,coverage_days:7,last_poll:now,last_stats:now,last_traffic:now,
    collector_error:false,stats,traffic,weather,gain_changes:stats.slice(1).flatMap((r,i)=>r.gain!==stats[i].gain?[{time:r.time,previous_gain:stats[i].gain,new_gain:r.gain,observation_gap:bucket}]:[]).reverse().slice(0,50),station,coverage:{source,band,grid:.1,sector_degrees:10,max_range_km:1000,since,first_hour:Math.floor(since/3600)*3600,
      hits:list.reduce((sum,c)=>sum+c.hits,0),cells:list,polar,truncated:false}};
}
