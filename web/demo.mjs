// Synthetic positions, including examples of real callsign formats.
export function demo(now=Date.now()/1000){const station={lat:53.82,lon:9.55,version:'Synthetic decoder',refresh:1000};const types=['A320','B738','A21N','B789','E190','A359','C172','AT76','A388','R44','C56X','DA42','B748','GLID','A346','EC35','A400','H47','MD11','CRJ7','S92','A333','PC12','EC45'];const aircraft=[];for(let i=0;i<42;i++){const t=now/240+i*2.399963, r=.12+(i%13)*.115;let pos=i<35;let type=i<29?'adsb_icao':i<35?'mlat':i<40?'mode_s':'other';aircraft.push({hex:`~${(0xd00000+i).toString(16)}`,flight:`DEMO${String(i+1).padStart(2,'0')}`,t:types[i%types.length],type, ...(pos?{lat:station.lat+Math.cos(t)*r,lon:station.lon+Math.sin(t)*r*1.6,seen_pos:i%5,track:(t*180/Math.PI+270)%360}:{}),alt_baro:i===3?'ground':1000+((i*2475)%37000),gs:120+(i*53)%365,baro_rate:(i%5-2)*640,rssi:-5-(i*7%342)/10,squawk:'1200',seen:i%7/2,messages:130+i*19,category:({C172:'A1',DA42:'A1',PC12:'A1',C56X:'A2',R44:'A7',EC35:'A7',EC45:'A7',S92:'A7',H47:'A7',GLID:'B1',A388:'A5',B748:'A5',A359:'A5',B789:'A5',A346:'A5',MD11:'A5',A333:'A5',A400:'A5'})[types[i%types.length]]||'A3',nic:8,nac_p:8});}
  // A deterministic southbound sample near the departure airport.
  const part=(now%360)/360;
  Object.assign(aircraft[2],{lat:53.58-part*.30,lon:9.93-part*.46,track:222,gs:268,alt_baro:9200,baro_rate:900});
  Object.assign(aircraft[3],{t:'BCS1',desc:'BD-500-1A10',category:'A3',lat:53.632,lon:9.993,track:145,gs:0,baro_rate:0});
  // The examples demonstrate a prefix, a shared drone callsign and a balloon type.
  Object.assign(aircraft[23],{flight:'RCH042',t:'C17',category:'A5'});
  Object.assign(aircraft[24],{flight:'FORTE42',t:'Q4',category:'B6'});
  Object.assign(aircraft[25],{flight:'HBAL042',t:'BALL',category:'B2',alt_baro:58500,gs:19,baro_rate:80});
  // A7 only vs an independently supplied BK117 D-3 model. No real tracks.
  Object.assign(aircraft[26],{flight:'CHX42',t:'',category:'A7',alt_baro:1100,gs:124,baro_rate:0});
  Object.assign(aircraft[27],{flight:'CHXE5',t:'EC45',desc:'MBB-BK117 D-3',category:'A7',alt_baro:1500,gs:117,baro_rate:0});
  // Only the first sample supplies avionics. The others exercise code-only labels.
  Object.assign(aircraft[28],{t:'FA8X',desc:'Dassault Falcon 8X EASy III',category:'A3',alt_baro:41000,gs:460});
  Object.assign(aircraft[29],{t:'HDJT',category:'A2',alt_baro:28000,gs:365});
  Object.assign(aircraft[30],{t:'GA7C',category:'A3',alt_baro:43000,gs:492});
  Object.assign(aircraft[31],{t:'SF50',category:'A1',alt_baro:16000,gs:258});
  Object.assign(aircraft[34],{t:'FA6X',category:'A3',alt_baro:39000,gs:450});
  // Keep the 42 aircraft and add three synthetic airport targets. The
  // service vehicle is identified by category, the generic one by type.
  for(const [hex,flight,t,category,lat,lon,track] of [
    ['~d10001','FIRE01','EMER','C1',53.629,9.990,45],
    ['~d10002','OPS02','','C2',53.635,9.978,150],
    ['~d10003','RAMP03','GND','',53.631,9.996,null],
  ]){
    aircraft.push({hex,flight,t,category,lat,lon,track,type:'adsb_icao',alt_baro:'ground',
      gs:0,seen:0,seen_pos:0,rssi:-18,messages:60});
  }
  const period=(seconds)=>({start:now-seconds,end:now,messages:Math.round(687*seconds),local:{accepted:[Math.round(640*seconds),Math.round(18*seconds)],strong_signals:Math.round(12.4*seconds),signal:-17.8,peak_signal:-1.6,noise:-34.2,gain_db:38.6}});return {receiver:station,aircraft:{now,messages:Math.floor(now*687),aircraft},stats:{gain_db:38.6,latest:period(15),last1min:period(60),last5min:period(300),last15min:period(900),total:period(3600)}}}

// Synthetic routes only. Airport codes and rounded coordinates are public data.
export function demoDetails(a){
  const ham={icao:'EDDH',iata:'HAM',country:'DE',name:'Hamburg Airport',lat:53.6304,lon:9.9882};
  const lpa={icao:'GCLP',iata:'LPA',country:'ES',name:'Gran Canaria Airport',lat:27.9319,lon:-15.3866};
  const fue={icao:'GCFV',iata:'FUE',country:'ES',name:'Fuerteventura Airport',lat:28.4527,lon:-13.8638};
  if(a.flight==='DEMO03'||a.flight==='DEMO01'){
    const direct=a.flight==='DEMO03';
    return {maker:'Airbus',model:direct?'A321neo':'A320',year:direct?'2021':'2016',
      registration:direct?'DEMO-03':'DEMO-01',engines:'2',engine:'Jet',
      route:{status:'probable',airline:'SkyScope Demo',stops:direct?[ham,lpa]:[ham,lpa,fue,ham]}};
  }
  const id=({RCH042:'RCH',FORTE42:'FORTE',HBAL042:'HBAL',CHX42:'CHX42',CHXE5:'CHXE5'})[a.flight];
  return {route:{status:'unknown'},flight_id:id};
}
