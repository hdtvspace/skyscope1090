import {test} from 'node:test';
import assert from 'node:assert/strict';
import {RadarMap,wheelStepper,wheelSpeed} from '../web/map.mjs';

test('map draws class-specific sizes, source colors and orientation; no fabricated track',()=>{
  const paths=[], rotations=[], scales=[], labels=[], arcs=[], origins=[];
  const ctx={
    fillStyle:'',strokeStyle:'',measureText:t=>({width:t.length*6}),
    setTransform(){},fillRect(){},save(){},restore(){},translate(x,y){origins.push([x,y])},
    beginPath(){},moveTo(){},lineTo(){},stroke(){},strokeText(){},
    fill(path){if(path) paths.push({path,fill:this.fillStyle})},
    rotate(heading){rotations.push(heading)},scale(x,y){scales.push([x,y])},
    arc(x,y,r){arcs.push(r)},fillText(t,x,y){labels.push({t,x,y})},
  };
  const globals={
    devicePixelRatio:1,
    Path2D:class {constructor(path){assert.ok(typeof path==='string'&&path.startsWith('M'));this.path=path}},
    getComputedStyle:()=>({getPropertyValue:k=>({'--adsb':'#006b63','--mlat':'#9a4304','--mapbg':'#dce7ee','--accent':'#25c9ca','--text':'#152638','--muted':'#536b82'})[k]||''}),
    document:{documentElement:{},querySelector:()=>({replaceChildren(){},append(){}}),createElement:()=>({style:{}})},
  };
  const previous=Object.fromEntries(Object.keys(globals).map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
  for(const [k,v] of Object.entries(globals))Object.defineProperty(globalThis,k,{value:v,configurable:true});
  try{
    const map=Object.assign(Object.create(RadarMap.prototype),{
      root:{clientWidth:400,clientHeight:250},canvas:{width:400,height:250},ctx,
      center:[0,0],zoom:5,opts:{base:'grid',labels:true},selected:'JUMBO',
      planes:[
        {hex:'SMALL',flight:'SMALL',t:'C172',source:'ADS-B',position:true,lat:50,lon:50,track:90},
        {hex:'JUMBO',flight:'JUMBO',t:'A388',source:'MLAT',position:true,lat:100,lon:150,track:180},
        {hex:'DOT',flight:'DOT',t:'B789',source:'MLAT',position:true,lat:200,lon:250},
      ],
      screen:(lat,lon)=>[lon,lat],
    });
    map.draw();
    assert.equal(paths.length,3); // two bodies plus the large jet detail layer
    assert.notEqual(paths[0].path.path,paths[1].path.path);
    assert.equal(paths[0].fill,'#006b63');
    assert.equal(paths[1].fill,'#9a4304');
    assert.deepEqual(scales,[[18/100,18/100],[39/100,39/100]]);
    assert.deepEqual(rotations,[Math.PI/2,Math.PI]);
    assert.ok(arcs.includes(33*.22)); // heading unavailable: dot
    assert.ok(arcs.includes(39/2+5)); // selected jumbo ring
    assert.ok(map.targets.find(t=>t.hex==='JUMBO').radius>map.targets.find(t=>t.hex==='SMALL').radius);
    assert.equal(labels.find(l=>l.t==='JUMBO').x,150+39/2+5+4); // label clears the selection ring
    assert.equal(map.targets.at(-1).hex,'JUMBO'); // selection rendered on top
    assert.equal(paths[2].fill,'#ffffff'); // light keyline against dark orange
    map.planes=[{hex:'HELI',category:'A7',true_heading:45,source:'MLAT',altitude:4000,position:true,lat:50,lon:50}];
    map.opts={base:'grid',colorMode:'altitude',theme:'dark',iconSize:125};
    map.draw();
    assert.equal(paths[3].fill,'#f6c55d');
    assert.equal(rotations.at(-1),Math.PI/4);
    assert.deepEqual(scales.at(-1),[26*1.25/100,26*1.25/100]);
    assert.equal(map.targets[0].radius,26*1.25/2+5);
    map.planes[0].track=0;
    map.draw();
    assert.equal(rotations.at(-1),0); // a northerly track takes precedence over heading
    assert.strictEqual(paths[3].path,paths[5].path); // reused Path2D
    // Both Airspace and the coverage map can show a receiver without targets.
    map.planes=[];
    map.station={lat:80,lon:123};
    map.draw();
    assert.deepEqual(origins.at(-1),[123,80]);
    assert.deepEqual(scales.at(-1),[.2,.2]);
    assert.equal(paths.at(-1).fill,'#25c9ca');
    assert.ok(arcs.includes(13));
    assert.equal(labels.some(l=>l.t==='RX'),false);
    assert.deepEqual(map.targets,[]);
  }finally{
    for(const [k,desc] of Object.entries(previous)){
      if(desc)Object.defineProperty(globalThis,k,desc);else delete globalThis[k];
    }
  }
});

import {project,unproject} from '../web/core.mjs';

test('wheel units, sensitivity and bounded momentum are independent of event rate',()=>{
  const delta=(deltaY,deltaMode=0,deltaX=0)=>({deltaY,deltaMode,deltaX});
  assert.equal(wheelSpeed(null),100);
  assert.equal(wheelSpeed(-5),25);
  assert.equal(wheelSpeed(400),200);
  const step=wheelStepper();
  assert.equal(step(delta(0,0,20),100,0),0);
  assert.equal(step(delta(3,0,8),100,0),0);
  assert.equal(step(delta(-1),100,0),.0025);
  assert.equal(step(delta(-100),50,250),.125);
  assert.equal(step(delta(3,1),100,500),-.24);
  assert.equal(step(delta(-1,2),100,750),.3);
  assert.equal(step(delta(-800),200,1000),.5);
  assert.ok(Math.abs(step(delta(-800),200,1010)-.025)<1e-10);
  assert.equal(step(delta(800),200,1011),-.5);
  for(const ms of [5,10,20]){
    const scroll=wheelStepper();
    let z=0;
    for(let t=0;t<=1000;t+=ms)z+=scroll(delta(-500),100,t);
    assert.ok(Math.abs(z-3)<1e-9);
  }
});

test('fractional wheel zoom keeps cursor position and respects browser shortcuts and limits',()=>{
  const handlers={};
  const map=Object.assign(Object.create(RadarMap.prototype),{
    root:{clientWidth:800,clientHeight:400,addEventListener(){}},
    canvas:{addEventListener(name,fn){handlers[name]=fn},getBoundingClientRect(){return {left:15,top:25}}},
    request(){},w:800,h:400,zoom:8,center:[53,179.9],opts:{wheelSpeed:100}
  });
  map.bind();
  const [x,y]=project(...map.center,map.zoom);
  const anchor=unproject(x+160,y-80,map.zoom);
  let prevented=0;
  const e={clientX:575,clientY:145,deltaMode:0,deltaX:0,deltaY:-100,preventDefault(){prevented++}};
  handlers.wheel({...e,ctrlKey:true});
  handlers.wheel({...e,metaKey:true});
  assert.equal(prevented,0);
  handlers.wheel(e);
  assert.equal(prevented,1);
  assert.equal(map.zoom,8.25);
  const [u,v]=map.screen(...anchor);
  assert.ok(Math.abs(u-560)<1e-7&&Math.abs(v-120)<1e-7);
  map.focus({position:true,lat:53,lon:9});
  assert.equal(map.zoom,8.25);
  handlers.dblclick(e);
  assert.equal(map.zoom,9.25);
  map.zoomAt(-40);assert.equal(map.zoom,2);
  map.zoomAt(40);assert.equal(map.zoom,17);
});
