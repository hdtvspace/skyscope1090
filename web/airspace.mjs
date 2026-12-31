// Browser-only live state. No receiver writes, interpolation or cross-mode history.
import {coord,finite,isAircraft,clamp} from './core.mjs';

export const trailDurations=[1,5,10,15,30];
export function trailSettings(settings){
  const mode=['off','selected','all'].includes(settings.trailMode)
    ?settings.trailMode:settings.trail===false?'off':'selected';
  return {trailMode:mode,trailMinutes:trailDurations.includes(settings.trailMinutes)?settings.trailMinutes:5};
}

export function recentFix(plane,age=0){
  return !!plane?.position&&isAircraft(plane)&&coord(plane.lat,plane.lon)&&
    finite(plane.seen_pos)&&plane.seen_pos>=0&&plane.seen_pos+Math.max(0,age)<=20;
}

export class SessionTracks {
  constructor(limit=1024){
    this.limit=limit;
    this.clear();
  }
  clear(){this.tracks=new Map();this.last=null}
  record(planes,stamp){
    if(!finite(stamp))return;
    if(this.last!==null&&stamp<this.last-30)this.clear();
    if(this.last!==null&&stamp<=this.last)return;
    this.last=stamp;
    for(const [hex,row] of this.tracks){
      if(stamp-row.last>1800)this.tracks.delete(hex);
    }
    for(const a of planes){
      if(!isAircraft(a)){this.tracks.delete(a.hex);continue}
      if(!recentFix(a))continue;
      const time=stamp-a.seen_pos;
      let row=this.tracks.get(a.hex);
      if(row&&time<=row.last)continue;
      if(!row||['r','flight','t'].some(k=>a[k]&&row[k]&&a[k]!==row[k])){
        row={points:[]};
      }
      for(const key of ['r','flight','t'])if(a[key])row[key]=a[key];
      const points=row.points,prev=points.at(-1);
      const fix={lat:a.lat,lon:a.lon,time};
      // Keep at most one observation per five-second bucket, plus the
      // newest fix. Never join observations across a reception gap.
      if(prev&&time-prev.time<=90){
        const earlier=points.at(-2);
        const stationary=prev.lat===fix.lat&&prev.lon===fix.lon;
        const sameBucket=earlier&&Math.floor(prev.time/5)===Math.floor(earlier.time/5);
        // Keep the last point before a gap, even if it shares a bucket.
        if((stationary||sameBucket)&&(!earlier||prev.time-earlier.time>90||time-earlier.time<=90))points.pop();
      }
      points.push(fix);
      while(points.length>362||time-points[0].time>1800)points.shift();
      row.last=time;
      this.tracks.delete(a.hex);
      this.tracks.set(a.hex,row);
      if(this.tracks.size>this.limit)this.tracks.delete(this.tracks.keys().next().value);
    }
  }
  visible(planes,selected,settings,now){
    const {trailMode,trailMinutes}=trailSettings(settings);
    if(trailMode==='off')return [];
    const result=[];
    for(const a of planes){
      if(!a.position||!isAircraft(a)||(trailMode==='selected'&&a.hex!==selected))continue;
      const row=this.tracks.get(a.hex);
      if(!row)continue;
      const start=row.points.findIndex(fix=>fix.time>=now-trailMinutes*60);
      if(start<0||start>=row.points.length-1)continue;
      result.push({plane:a,points:row.points.slice(start)});
    }
    return result.sort((a,b)=>Number(a.plane.hex===selected)-Number(b.plane.hex===selected));
  }
}

// Only names and camera coordinates enter browser storage. Discard unknown
// fields when reading malformed or older data, including any provider options.
export const maxBookmarks=24;
export function validBookmarks(raw){
  if(!Array.isArray(raw))return [];
  const views=[];
  for(const item of raw){
    const name=typeof item?.name==='string'?item.name.trim():'';
    if(!name||name.length>40||!coord(item.lat,item.lon)||Math.abs(item.lat)>85.05||
      !finite(item.zoom)||item.zoom<2||item.zoom>17||views.some(v=>v.name.toLowerCase()===name.toLowerCase()))continue;
    views.push({name,lat:item.lat,lon:item.lon,zoom:item.zoom});
    if(views.length===maxBookmarks)break;
  }
  return views;
}

// Simple spatial index. Check only nearby marks and labels for each candidate.
export class LabelGrid {
  constructor(width,height){
    this.w=width;this.h=height;this.cells=new Map();
  }
  rect(x,y,w,h,add=false){
    for(let i=Math.floor(x/64);i<=Math.floor((x+w)/64);i++){
      for(let j=Math.floor(y/64);j<=Math.floor((y+h)/64);j++){
        const key=i+':'+j,cell=this.cells.get(key);
        if(add){
          if(!cell)this.cells.set(key,[]);
          this.cells.get(key).push({x,y,w,h});
        }else if(cell?.some(b=>x<b.x+b.w&&x+w>b.x&&y<b.y+b.h&&y+h>b.y))return true;
      }
    }
    return false;
  }
  reserve(x,y,width,height){this.rect(x,y,width,height,true)}
  place(x,y,r,width,priority=false){
    const w=width+4,h=17,side=r+4;
    const right=x+side,left=x-side-width,center=x-width/2;
    const above=y-r+3,below=y+r+6;
    const options=[[right,above],[left,above],[right,below],[left,below],
      [center,y-r-7],[center,y+r+14],[right,y+4],[left,y+4]];
    for(const [tx,ty] of options){
      if(tx<2||ty<12||tx+width+2>this.w||ty+5>this.h||this.rect(tx-2,ty-12,w,h))continue;
      this.reserve(tx-2,ty-12,w,h);
      return [tx,ty];
    }
    if(!priority)return null;
    // Keep the selected callsign even in a dense cluster.
    const tx=clamp(right+width+2<=this.w?right:left,2,Math.max(2,this.w-width-2));
    const ty=clamp(above,12,Math.max(12,this.h-5));
    this.reserve(tx-2,ty-12,w,h);
    return [tx,ty];
  }
}
