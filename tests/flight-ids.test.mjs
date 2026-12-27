import {test} from 'node:test';
import assert from 'node:assert/strict';
import {findFlightIDs} from '../web/flight-ids.mjs';
import {SelectionLookup} from '../web/intelligence.mjs';
import {demo,demoDetails} from '../web/demo.mjs';

test('local ID guide has unique, bounded entries and named sources',()=>{
  const rows=findFlightIDs();
  assert.equal(new Set(rows.map(r=>r.id)).size,rows.length);
  for(const row of rows){
    for(const example of row.examples||[])assert.deepEqual(findFlightIDs(example),[row]);
    assert.match(row.id,row.match==='exact'?/^[A-Z][A-Z0-9-]{1,7}$/:/^[A-Z-]{2,8}$/);
    assert.ok(row.label&&row.sourceName&&['Military','Drones','Helicopters','Balloons'].includes(row.group));
    assert.ok(row.rule.test(row.id+({exact:'',number:'1',flight:'1',letters:'XYZ'})[row.match]));
  }
  for(const a of demo(1000).aircraft.aircraft){
    const id=demoDetails(a).flight_id;
    if(id)assert.equal(findFlightIDs(a.flight)[0].id,id);
  }
});

test('ID guide matches full IDs, names, prefixes and filters without inferring an aircraft',()=>{
  for(const [text,expected] of [[' rch12a ','RCH'],['german air force','GAF'],['ASCOT','RRR'],
      ['FORTE12','FORTE'],['MAGMA10','MAGMA'],['HBAL001','HBAL'],['hbAl aero','HBALAERO'],
      ['OHFIN','OH-FIN'],['D-OABC','D-O'],['RFR12','RFR'],['NATO10','NATO']]){
    assert.deepEqual(findFlightIDs(text).map(row=>row.id),[expected]);
  }
  for(const text of ['FORTE1X','HBALX','DOVER','MAGMA1111','RCH12345','GAF/foo','HBAL.*','<script>'])
    assert.deepEqual(findFlightIDs(text),[]);
  assert.equal(findFlightIDs('RFR','Drones').length,0);
  assert.equal(findFlightIDs('NATO01','Drones').length,0);
  assert.ok(findFlightIDs('','Balloons').every(row=>row.group==='Balloons'));
});

test('the card rechecks ID evidence when the decoder refines a target',async()=>{
  const plane={hex:'ABCDEF',flight:'HBAL11'};
  const lookup=new SelectionLookup(async()=>({...plane,flight_id:'HBAL'}),()=>{});
  lookup.read(plane);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(lookup.read(plane).flight_id,'HBAL');
  assert.equal(lookup.read({...plane,category:'A1'}).status,'loading');
  assert.equal(lookup.read({...plane,desc:'Airliner'}).status,'loading');
});

test('rescue searches prefer exact stations, with no station implied for the CHX prefix',()=>{
  assert.deepEqual(findFlightIDs(' chx42 ').map(row=>row.id),['CHX42']);
  assert.deepEqual(findFlightIDs('chx421').map(row=>row.id),['CHX']);
  assert.deepEqual(findFlightIDs('chx42A'),[]);
  assert.deepEqual(findFlightIDs('chx42','Military'),[]);
  for(const query of ['H145','DRF Luftrettung']){
    assert.deepEqual(findFlightIDs(query,'Helicopters').map(row=>row.id),['CHX42','CHXE5']);
  }
  assert.equal(findFlightIDs('CHX14')[0].stationModel,undefined);
});
