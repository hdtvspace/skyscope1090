import test from 'node:test';
import assert from 'node:assert/strict';
import {command,csv,comparable,state,startOfDayWindow} from '../web/stations-core.mjs';

test('configuration builds only a quoted local admin command',()=>{
  const peer={name:'South field',url:'http://receiver-b:8089/'};
  assert.equal(command('Höhe',[peer]),"sudo python3 /opt/skyscope1090/stations.py --local 'Höhe' --station 'South field' 'http://receiver-b:8089'");
  for(const url of ['http://box/path','http://box?secret','http://user@box','file:///etc','http://box:0','http://box;ls'])
    assert.throws(()=>command('One',[{...peer,url}]));
  assert.throws(()=>command("Name'; reboot",[]));
  assert.throws(()=>command('One',[peer],'http://receiver-b:8089'));
  assert.throws(()=>command('One',[peer,{...peer,name:'West'}]));
});
test('only compare matching UTC windows for reachable stations',()=>{
  const now=1000000,history={start:startOfDayWindow(now)};
  const row={status:'ok',data:{history,live:{aircraft:0,rate:0}}};
  assert.equal(comparable(row,now),history);
  assert.equal(state(row),'Live');
  assert.equal(comparable(row,now+3600),null);
  row.status='offline';
  assert.equal(comparable(row,now),null);
  assert.equal(state(row),'Offline');
});
test('CSV preserves zeros, converts distance, escapes names and excludes offline values',()=>{
  const row={name:'=sum(1)',status:'ok',data:{live:{aircraft:0,rate:0,range_km:185.2,gain:0}}};
  const text=csv([row,{...row,status:'offline'}],12345,false).split('\r\n');
  assert.match(text[0],/range_NM/);
  assert.ok(text[1].includes('"\'=sum(1)",Live,0,'));
  assert.ok(text[1].includes(',100.00,0,'));
  assert.match(text[2],/Offline,+$/);
});
