// Pure window, comparison and export helpers. Dates in the controls are UTC.
import {finite,converted,units} from './core.mjs';
import {csvCell} from './history-core.mjs';

export const fields=['name','sdr','antenna','lna','filter','cable','notes'];

// Templates describe equipment only. Dates always come from the user's window.
const v3='RTL-SDR Blog V3',mini='Airspy Mini',blue='ADSBexchange Blue';
const preamp='Uputronics 1090 MHz',cavity='Sysmocom 1090 MHz cavity filter';
export const components={
  sdr:[v3,'RTL-SDR Blog V4',mini,'AirNav FlightStick',blue,'Nooelec V5','FlightAware Pro Stick Plus'],
  lna:['No external LNA',preamp,'RTL-SDR Blog Wideband LNA V2','TQP3M9037','TQP3M9009'],
  filter:['No external filter',cavity,'1090 MHz SAW filter','1090 MHz bandpass filter']
};
export const hardwareTemplates=[
  ...components.sdr.map(sdr=>({name:sdr,sdr})),
  {name:v3+' + Uputronics',sdr:v3,lna:preamp},
  {name:mini+' + Uputronics',sdr:mini,lna:preamp},
  {name:blue+' + cavity filter',sdr:blue,filter:cavity}
].map(item=>({...item,id:'template-'+item.name.toLowerCase().replace(/[^a-z0-9]+/g,'-')}));

const dateString=t=>new Date(t*1000).toISOString();
export const utcInput=t=>dateString(t).slice(0,16);
export const utcLabel=t=>utcInput(t).replace('T',' ');
export const parseUTC=value=>/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)?Date.parse(value+'Z')/1000:NaN;
export const delta=(a,b)=>finite(a)&&finite(b)?b-a:null;

export function duration(seconds){
  if(!finite(seconds)||seconds<=0)return '—';
  if(seconds<60)return Math.round(seconds)+' s';
  const m=Math.floor(seconds/60);
  return m>=60?Math.floor(m/60)+' h '+(m%60)+' min':m+' min';
}
export function checkWindows(windows,now){
  for(const w of windows){
    if(!Number.isInteger(w.start)||!Number.isInteger(w.end)||w.start<0||w.end<=w.start)
      return 'Choose a start before the end of each UTC window.';
    if(w.end>now+60)return 'Choose a window that has already ended.';
    if(w.end-w.start>30*86400)return 'Each measurement window can span up to 30 days.';
  }
  const [a,b]=windows;
  if(b&&a.start<b.end&&b.start<a.end)return 'A and B overlap. Choose separate measurement windows.';
  return '';
}
export function loadProfiles(raw){
  const values=JSON.parse(raw||'[]');
  if(!Array.isArray(values))throw Error('Invalid saved profiles');
  return values.filter(p=>p&&typeof p.id==='string'&&p.id.startsWith('profile-')&&
    fields.every(f=>typeof p[f]==='string'&&p[f].length<=160)&&p.name.trim()&&
    Number.isInteger(p.start)&&Number.isInteger(p.end)&&p.start>0&&p.start<p.end&&p.end<1e10);
}
export function assessment(level,s){
  if(level.gain===s.gain)return 'Test candidate';
  if(!level.seconds)return 'No stable window';
  if(level.paired<s.minimum)return 'Short sample';
  if(level.strong_pct>s.limit||level.matched?.strong_pct>s.limit)return 'Over ceiling';
  return level.matched?'Matched':'Awaiting match';
}
export function maximum(coverage){
  return coverage.sectors.length?Math.max(...coverage.sectors.map(x=>x.km)):null;
}
export function comparisonRows(data,metric){
  const [a,b]=data.windows;
  const rows=[
    ['Measured time','s',w=>w.total.seconds],['Local rate','msg/s',w=>w.total.rate],
    ['Strong signals','%',w=>w.total.strong_pct],['Mean gain','dB',w=>w.total.gain],
    ['Mean signal','dBFS',w=>w.total.signal],['Noise floor','dBFS',w=>w.total.noise],
    ['Peak signal','dBFS',w=>w.total.peak],['Hours with ADS-B positions','h',w=>w.coverage.hours],
    ['Maximum ADS-B range',units(metric).dist,w=>converted(maximum(w.coverage),'dist',metric)]
  ];
  return rows.map(([label,unit,get])=>{
    const x=get(a),y=get(b);
    const diff=data.different_sites&&label==='Maximum ADS-B range'?null:delta(x,y);
    return {label,unit,x,y,diff};
  });
}
export function bearingRows(data,metric){
  const [a,b]=data.windows.map(w=>new Map(w.coverage.sectors.map(v=>[v.sector,v])));
  return Array.from({length:36},(_,i)=>{
    const x=converted(a.get(i)?.km,'dist',metric),y=converted(b.get(i)?.km,'dist',metric);
    return [i*10,x,y,data.different_sites?null:delta(x,y),a.get(i)?.hits,b.get(i)?.hits];
  });
}
export function warnings(data){
  const [a,b]=data.windows, messages=[];
  if(!a.total.samples||!b.total.samples)messages.push('Receiver history is missing for at least one window.');
  if(a.end-a.start!==b.end-b.start)messages.push('Window lengths differ.');
  if([a,b].some(w=>w.total.seconds<(w.end-w.start)*.8))messages.push('Less than 80% of a window has receiver measurements.');
  if(data.different_sites)messages.push('Receiver locations differ. Range differences are hidden.');
  if([a,b].some(w=>w.coverage.mixed))messages.push('Multiple receiver locations in one window. Its range is hidden.');
  if(a.coverage.hours!==b.coverage.hours)messages.push('The number of hours with ADS-B positions differs.');
  return messages.join(' ');
}
export function exportCSV(data,profiles=[],metric=false){
  const mode=data.demo?'DEMO_SYNTHETIC':'LOCAL_HISTORY', rows=[];
  const meta=['mode','window','start_utc','end_utc',...fields];
  function prefix(w,i){
    return [mode,data.windows.length===1?'Gain':i?'B':'A',dateString(w.start),dateString(w.end),...fields.map(k=>profiles[i]?.[k])];
  }
  if(data.windows.length===1){
    const w=data.windows[0];
    rows.push([...meta,'gain_db','stable_s','paired_s','local_msg_s','accepted','strong_pct','signal_dbfs','noise_dbfs',
               'peak_dbfs','matched_msg_s','matched_s','matched_strong_pct','ceiling_pct','assessment','shared_hours','test_candidate_db']);
    for(const g of w.gains)rows.push([...prefix(w,0),g.gain,g.seconds,g.paired,g.rate,g.accepted,g.strong_pct,g.signal,g.noise,
      g.peak,g.matched?.rate,g.matched?.seconds,g.matched?.strong_pct,w.suggestion.limit,assessment(g,w.suggestion),w.suggestion.hours,w.suggestion.gain]);
  }else{
    const unit=units(metric).dist;
    const columns=comparisonRows(data,metric),sectors=bearingRows(data,metric);
    rows.push([...meta,'measurement','unit','value','difference_B_minus_A','difference_unit','position_samples','warnings']);
    data.windows.forEach((w,i)=>{
      const start=prefix(w,i);
      for(const row of columns)rows.push([...start,row.label,row.unit,i?row.y:row.x,i?row.diff:null,row.unit==='%'?'pp':row.unit,null,warnings(data)]);
      for(const row of sectors)rows.push([...start,'Sector '+row[0]+'–'+(row[0]+10)+' deg',unit,row[1+i],i?row[3]:null,unit,row[4+i],null]);
    });
  }
  return rows.map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n';
}
