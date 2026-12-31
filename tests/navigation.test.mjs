import {test} from 'node:test';
import assert from 'node:assert/strict';
import {airportView,withinView,measureLeg,pointAt,MapTools} from '../web/navigation.mjs';
import {RadarMap} from '../web/map.mjs';

const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-5);
const stub=()=>Object.assign(Object.create(RadarMap.prototype),{
  zoom:7,center:[53.82,9.55],w:800,h:600,request(){},opts:{metric:false},
  canvas:{classList:{toggle(){}}}
});

test('great circle, initial true course, zero length and wrapped date line',()=>{
  const arc=measureLeg([0,179],[0,-179]);
  near(arc.km,222.3901605);
  near(arc.course,90);
  assert.ok(arc.points.every(p=>Math.abs(p[1])>=179));
  near(measureLeg([0,1],[0,0]).course,270);
  near(measureLeg([10,1],[11,1]).course,0);
  assert.equal(measureLeg([30,2],[30,2]).course,null);
  assert.equal(measureLeg([0,0],[0,180]).course,null);
  assert.equal(measureLeg([91,0],[0,180]),null);
});

test('pointer projection, map bounds, zoom levels and view reuse across 180 degrees',()=>{
  const m=stub();
  m.center=[28,179.9];m.zoom=9.4;
  const [lat,lon]=pointAt(m,456,201),[x,y]=m.screen(lat,lon);
  near(x,456);near(y,201);
  const v=airportView(m);assert.ok(v.east<v.west);
  m.center=[28,-179.99];
  assert.ok(withinView(v,m));
  m.zoom=11;
  assert.ok(!withinView(v,m));
  assert.equal(airportView(m).detail,2);
  m.zoom=6;assert.equal(airportView(m),null);
});

function tools(){
  const m=stub(),el={};
  const get=id=>el[id]??={checked:true,setAttribute(k,v){this[k]=v}};
  let draws=0;
  m.ctx=new Proxy({measureText:()=>({width:33}),stroke:()=>draws++},{
    get:(obj,key)=>obj[key]??(()=>{})
  });
  const control=new MapTools(m,get,()=>true,()=>{});
  return {control,el,m,draws:()=>draws};
}

test('demo field click zooms in and shows both strips and optional axes',()=>{
  const {control,el,m,draws}=tools();
  el.airports.onclick();
  control.drawFields('#000');
  const h=control.hits.find(p=>p.airport.code==='ZZ01');
  assert.ok(h&&control.selectField(h.x,h.y));
  assert.equal(m.zoom,12);
  control.drawFields('#000');
  assert.match(el.fieldInfo.textContent,/09\/27/);
  const withAxes=draws();
  el.showAxes.checked=false;
  control.drawFields('#000');
  assert.ok(draws()-withAxes<withAxes);
  el.showStrips.checked=false;el.showStrips.onchange();
  assert.ok(el.showAxes.disabled);
  el.airports.onclick();
  assert.ok(!control.hits.length&&!control.enabled);
});

test('measure consumes two points, changes units, resets and releases map',()=>{
  const {control,el,m}=tools();
  assert.ok(!control.click(1,2));
  el.measure.onclick();
  assert.ok(control.click(210,330)&&control.click(315,330));
  const len=control.leg.km;
  control.drawMeasure('#000','#fff');
  assert.match(el.measureResult.textContent,/NM.*true/);
  m.opts.metric=true;m.zoom++;
  control.drawMeasure('#000','#fff');
  assert.equal(control.leg.km,len);
  assert.match(el.measureResult.textContent,/km/);
  control.click(30,40);assert.equal(control.points.length,1);
  el.endMeasure.onclick();
  assert.ok(!control.measuring&&!control.points.length);
});
