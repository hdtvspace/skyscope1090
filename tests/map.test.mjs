import {test} from 'node:test';
import assert from 'node:assert/strict';
import {RadarMap} from '../web/map.mjs';

test('map draws class-specific sizes, source colors and orientation; no fabricated track',()=>{
  const paths=[], rotations=[], scales=[], labels=[], arcs=[];
  const ctx={
    fillStyle:'',strokeStyle:'',
    setTransform(){},fillRect(){},save(){},restore(){},translate(){},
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
    assert.equal(paths.length,2);
    assert.notEqual(paths[0].path.path,paths[1].path.path);
    assert.equal(paths[0].fill,'#006b63');
    assert.equal(paths[1].fill,'#9a4304');
    assert.deepEqual(scales,[[16/24,16/24],[37/24,37/24]]);
    assert.deepEqual(rotations,[Math.PI/2,Math.PI]);
    assert.ok(arcs.includes(32*.22)); // heading unavailable: dot
    assert.ok(arcs.includes(37/2+5)); // selected jumbo ring
    assert.ok(map.targets.find(t=>t.hex==='JUMBO').radius>map.targets.find(t=>t.hex==='SMALL').radius);
    assert.equal(labels.find(l=>l.t==='JUMBO').x,150+37/2+4);
    assert.equal(map.targets.at(-1).hex,'JUMBO'); // selection rendered on top
  }finally{
    for(const [k,desc] of Object.entries(previous)){
      if(desc)Object.defineProperty(globalThis,k,desc);else delete globalThis[k];
    }
  }
});
