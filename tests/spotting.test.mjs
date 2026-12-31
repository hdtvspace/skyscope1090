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
  globalThis.fetch=(url,options)=>{
    calls++;
    assert.equal(url,'api/photo?hex=AAAAAA');
    assert.equal(options.headers['X-SkyScope-Photo'],'D-TEST');
    assert.equal(options.mode,'same-origin');
    return new Promise(resolve=>send=resolve);
  };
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

test('official thumbnail CDN is accepted only for image URLs',()=>{
  const src='https://t.plnspttrs.net/12345_abcd.jpg?key=1';
  const sample=overrides=>aircraftPhoto({photos:[{...valid,thumbnail_large:{src},...overrides}]});
  assert.equal(sample({}).src,src);
  assert.equal(sample({link:src}),null);
  for(const candidate of ['https://t.plnspttrs.net.invalid/x','https://plnspttrs.net/x',
    'https://other.plnspttrs.net/x','https://a@t.plnspttrs.net/x','http://t.plnspttrs.net/x']){
    assert.equal(sample({thumbnail_large:{src:candidate},thumbnail:null}),null);
  }
  assert.equal(sample({thumbnail_large:{src:'invalid'}}).src,valid.thumbnail.src);
});

test('manual lookup shows a specific failure, supports retry and credits the loaded thumbnail',async()=>{
  const node=()=>({dataset:{},children:[],append(...v){this.children.push(...v)},replaceChildren(...v){this.children=v}});
  const el=Object.fromEntries(['photoBox','photoLoad','photoResult','spotBadge'].map(id=>[id,node()]));
  const oldFetch=globalThis.fetch,doc=globalThis.document;
  let img;
  globalThis.document={createElement:tag=>tag==='img'?(img=node()):node()};
  try{
    const show=setupSpotting(id=>el[id],async()=>({types:[]}));
    show({hex:'ABCDEF',r:'D-TEST'},{},'A388',false);
    globalThis.fetch=async()=>({ok:false,json:async()=>({error:'denied'})});
    await el.photoLoad.onclick();
    assert.match(el.photoResult.textContent,/403/);
    assert.equal(el.photoLoad.disabled,false);
    assert.equal(el.photoResult.children[0].href,'https://www.planespotters.net/photos/reg/D-TEST');
    globalThis.fetch=async()=>({ok:true,json:async()=>({photos:[valid]})});
    await el.photoLoad.onclick();
    img.onerror();
    assert.match(el.photoResult.textContent,/thumbnail/);
    assert.equal(el.photoResult.children.at(-1).href,valid.link);
    await el.photoLoad.onclick();
    img.onload();
    const a=el.photoResult.children[0];
    assert.equal(a.href,valid.link);
    assert.equal(a.children[0].src,valid.thumbnail.src);
    assert.match(a.children[1].textContent,/© Example/);
    show(null,null,'',true);
    assert.equal(el.photoResult.children.length,0);
  }finally{globalThis.fetch=oldFetch;if(doc)globalThis.document=doc;else delete globalThis.document}
});
