import {finite, converted, units} from './core.mjs';

export const startOfDayWindow = now => Math.floor(now/3600)*3600-86400;
export function comparable(station, now) {
  const history=station.data?.history;
  return station.status==='ok' && history?.start===startOfDayWindow(now) ? history : null;
}

export function state(row) {
  const errors={
    connecting:'Connecting', offline:'Offline', clock:'Check clock', upgrade:'Check version or port',
    http:'HTTP error', invalid:'Invalid response'
  };
  if(row.status!=='ok') return errors[row.status] || 'Unavailable';
  const live=row.data.live;
  if(!finite(live.aircraft)) return finite(live.rate)?'Stats only':'No fresh traffic';
  return finite(live.rate)?'Live':'Traffic only';
}

export function command(local, peers, self) {
  const names=new Set(), origins=new Set([self]);
  function label(name) {
    name=name.trim();
    if(!/^[\p{L}\p{N}_][\p{L}\p{N}_ .()-]{0,47}$/u.test(name))
      throw Error('Use 1–48 letters, digits, spaces, dots, parentheses, underscores or hyphens. Start with a letter, digit or underscore.');
    if(names.has(name.toLowerCase())) throw Error('Use a different name for each station.');
    names.add(name.toLowerCase());
    return "'"+name+"'";
  }
  if(peers.length>7) throw Error('Add up to seven remote receivers.');
  let result='sudo python3 /opt/skyscope1090/stations.py --local '+label(local);
  for(const peer of peers) {
    const name=label(peer.name), raw=peer.url.trim();
    let url;
    try { url=new URL(raw); } catch {}
    if(!url || url.port==='0' || raw.length>300 ||
      !/^https?:\/\/(?:[a-zA-Z0-9][a-zA-Z0-9.-]*|\[[a-fA-F0-9:]+\])(?::\d{1,5})?\/?$/.test(raw))
      throw Error('Enter the SkyScope address with http:// or https:// and an optional port. Omit paths and credentials.');
    url.hostname=url.hostname.replace(/\.$/,'');
    if(origins.has(url.origin)) throw Error('Use a different address for each receiver, including this one.');
    origins.add(url.origin);
    result+=" --station "+name+" '"+url.origin+"'";
  }
  return result;
}

export function csv(rows, now, metric) {
  const header=['checked_utc','station','status','aircraft','positioned','adsb','mlat','mode_s',
    'messages_s','local_s','range_'+units(metric).dist,'gain_db','strong_pct','signal_dbfs','noise_dbfs','cpu_c','alerts'];
  const quote=s=>'"'+String(s).replace(/^[\s]*[=+@-]/,"'$&").replaceAll('"','""')+'"';
  const lines=rows.map(row=>{
    const v=row.status==='ok'?row.data.live:{};
    return [new Date(now*1000).toISOString(),quote(row.name),state(row),v.aircraft,v.positioned,
      v.adsb,v.mlat,v.mode_s,v.rate,v.local_rate,converted(v.range_km,'dist',metric)?.toFixed(2),
      v.gain,v.strong_pct,v.signal,v.noise,v.cpu_c,v.alerts].join(',');
  });
  return [header.join(','),...lines].join('\r\n')+'\r\n';
}
