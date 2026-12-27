// The local guide searches patterns. Only the server checks them against live evidence.
import flightIDs from './flight-ids.json' with {type:'json'};

const idEntries=flightIDs.entries.map(entry=>({
  ...entry,
  sourceName:flightIDs.sources[entry.source],
  rule:new RegExp('^'+entry.id.replace('-','-?')+flightIDs.patterns[entry.match]+'$'),
}));
const idFormats={flight:'Number, optional final letter',number:'Number',letters:'Three letters',exact:'Exact ID'};

export function flightIDEntry(id){
  return id ? idEntries.find(row=>row.id===id) : undefined;
}

export function findFlightIDs(query='',group=''){
  const text=query.trim().toUpperCase();
  const id=text==='HBAL AERO'?'HBALAERO':text;
  const exact=flightIDEntry(id);
  if(exact?.match==='exact'&&(!group||group===exact.group))return [exact];
  return idEntries.filter(row=>(!group||row.group===group)&&(
    !text||(id.length<=8&&row.rule.test(id)&&(row.id!=='D-O'||id.startsWith('D-O')))||
    [row.id,row.voice,row.label,row.sourceName,row.stationModel].some(value=>value?.toUpperCase().includes(text))
  ));
}

export function setupFlightIDs(){
  const el=id=>document.getElementById(id);
  const modal=el('flightIDs'),search=el('idSearch'),group=el('idGroup'),list=el('idResults');
  function node(tag,text){
    const part=document.createElement(tag);
    part.textContent=text;
    return part;
  }
  function render(){
    const items=findFlightIDs(search.value,group.value);
    const fragment=document.createDocumentFragment();
    for(const entry of items){
      const row=document.createElement('li'),code=document.createElement('div'),detail=document.createElement('div');
      code.append(node('b',entry.id),node('small',entry.group));
      const info=[entry.voice&&'Radio name '+entry.voice,idFormats[entry.match],entry.sourceName];
      detail.append(node('strong',entry.label),node('small',info.filter(Boolean).join(' · ')));
      if(entry.stationModel)detail.append(node('small','Usual station aircraft · '+entry.stationModel+'. Substitutions are possible.'));
      if(entry.examples)detail.append(node('small','Historical examples · '+entry.examples.join(', ')));
      row.append(code,detail);
      fragment.append(row);
    }
    if(!items.length)fragment.append(node('li','No entries found. Try a shorter ID or another group.'));
    list.replaceChildren(fragment);
    list.scrollTop=0;
    el('idCount').textContent=items.length+' of '+idEntries.length;
  }
  function open(query){
    search.value=query;
    group.value='';
    render();
    modal.showModal();
    search.select();
  }
  search.oninput=render;
  group.onchange=render;
  el('openIDs').onclick=()=>open('');
  el('closeIDs').onclick=()=>modal.close();
  const match=el('idMatch');
  return (id,showStationModel=false)=>{
    const row=flightIDEntry(id);
    match.hidden=!row;
    match.replaceChildren();
    match.onclick=null;
    if(!row)return;
    const label=row.stationModel?'Station reference':row.source==='reported'?'Unverified':row.source==='faa'?'Prefix only':'Reference only';
    const kind=['fi','de','ch'].includes(row.source)?'Registration':'Flight ID';
    match.append(node('small',kind+' · '+row.id+' · '+label+' ↗'),node('span',row.label));
    if(row.stationModel&&showStationModel)match.append(node('small','Usual station aircraft · '+row.stationModel));
    match.onclick=()=>open(row.id);
  };
}
