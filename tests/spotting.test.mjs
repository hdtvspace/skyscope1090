import {test} from 'node:test';
import assert from 'node:assert/strict';
import {aircraftPhoto,photoRegistration,setupSpotting} from '../web/spotting.mjs';
import {demoHistory,demoListing} from '../web/history-core.mjs';

const valid={photographer:'Example',link:'https://www.planespotters.net/photo/1',
  thumbnail:{src:'https://cdn.planespotters.net/test.jpg?x=1'}};

test('photos require a plausible registration and an eligible live identity',()=>{
  assert.equal(photoRegistration({r:' d-abcd '},{},false),'D-ABCD');
  assert.equal(photoRegistration({},{registration:'N123AB'},false),'N123AB');
  for(const reg of ['','../../x','ABC?','N123\nBAD','000000','BLOCKED','UNKNOWN'])
    assert.equal(photoRegistration({r:reg},{},false),'');
  assert.equal(photoRegistration({r:'D-ABCD'},{},true),'');
  assert.equal(photoRegistration({r:'D-ABCD'},{conflict:true},false),'');
  assert.equal(photoRegistration({r:'D-ABCD',disputed_label:'x'},{},false),'');
});

test('photo link and credit are mandatory and returned URLs remain intact',()=>{
  assert.deepEqual(aircraftPhoto({photos:[valid]}),{link:valid.link,src:valid.thumbnail.src,credit:valid.photographer});
  assert.equal(aircraftPhoto({photos:[]}),null);
  for(const overrides of [{photographer:''},{link:'https://planespotters.net.invalid/test'},
    {link:'javascript:void(0)'},{thumbnail:{src:'http://cdn.planespotters.net/x'}}])
    assert.equal(aircraftPhoto({photos:[{...valid,...overrides}]}),null);
});

test('a late photo cannot appear on the next aircraft and selections never auto-fetch',async()=>{
  const el=Object.fromEntries(['photoBox','photoLoad','photoResult','spotBadge'].map(id=>[id,{dataset:{},replaceChildren(){this.textContent=''}}]));
  let calls=0,send;
  const previous=globalThis.fetch;
  globalThis.fetch=url=>{calls++;assert.ok(url.endsWith('/reg/D-TEST'));return new Promise(resolve=>send=resolve)};
  try{
    const show=setupSpotting(id=>el[id],async()=>({types:[]}));
    show({hex:'AAAAAA',r:'D-TEST'},{},'FA8X',false);
    assert.equal(calls,0);
    const pending=el.photoLoad.onclick();
    assert.equal(calls,1);
    show({hex:'BBBBBB',r:'N12345'},{},'B738',false);
    send({ok:true,json:async()=>({photos:[valid]})});await pending;
    assert.equal(el.photoResult.textContent,'');
    assert.equal(el.photoLoad.textContent,'Load photo · N12345');
    show(null,null,'',true);
    assert.equal(el.photoBox.hidden,true);
  }finally{globalThis.fetch=previous}
});

test('linked type filters match only exact codes in demo replay',()=>{
  const now=150000,rows=demoHistory(now);
  assert.equal(demoListing(rows,'30d','type:FA8X','all',1,now).sessions[0].flight,'DEMO29');
  assert.equal(demoListing(rows,'30d','type:FA8','all',1,now).total,0);
});
