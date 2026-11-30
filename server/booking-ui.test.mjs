import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

test('submit remains clickable for native field validation after choosing a time, but locks during requests',()=>{
 const source=readFileSync(new URL('../dist/booking.js',import.meta.url),'utf8');
 const summary=source.slice(source.indexOf('    function summary()'),source.indexOf('    function updateQuantity()'));
 const fields=Object.fromEntries(['name','phone','quantity','terms','consent','website','email'].map(key=>[key,{value:'',checked:false,willValidate:true,validity:{valid:true},disabled:false}]));
 fields.quantity.value='1';
 const nodes={};const submit={disabled:true};
 const context=vm.createContext({field:key=>fields[key],element:{elements:Object.values(fields),querySelector:key=>nodes[key]||= {}},submit,
   service:{},selectedRange:{priceMinor:120000},opts:{},settings:{},busy:false,locked:false,slotsLoading:false,calendarLoading:false});
 vm.runInContext(summary,context);
 const update=()=>vm.runInContext('summary()',context);
 update();assert.equal(submit.disabled,false);
 // Incomplete contacts and unchecked required consents must expose validation on click.
 fields.phone.value='+7 555 444-33-32';update();assert.equal(submit.disabled,false);
 fields.terms.checked=true;fields.consent.checked=true;update();assert.equal(submit.disabled,false);
 context.busy=true;update();assert.equal(submit.disabled,true);
 context.busy=false;context.slotsLoading=true;update();assert.equal(submit.disabled,true);
 context.slotsLoading=false;context.calendarLoading=true;update();assert.equal(submit.disabled,true);
 context.calendarLoading=false;context.locked=true;update();assert.equal(submit.disabled,true);
 context.locked=false;context.settings.preview=true;update();assert.equal(submit.disabled,true);
 context.settings.preview=false;context.selectedRange=null;update();assert.equal(submit.disabled,true);
});


test('missing saved request unlocks the form; an ambiguous failure preserves the pending request',async()=>{
 const source=readFileSync(new URL('../dist/booking/flow.js',import.meta.url),'utf8');
 const implementation=source.slice(source.indexOf('  async function restorePending('),source.indexOf('  async function bootManaged('));
 for(const failure of [{httpStatus:404,code:'REQUEST'},new Error('Network unavailable'),{httpStatus:503,code:'REQUEST'}]){
  const saved=new Map([['zg-widget-pending-v1','old-request']]),tracked=[];
  const context=vm.createContext({requestId:'fresh',crypto:{randomUUID:()=> 'new-request'},busy:false,sessionStorage:{removeItem:key=>saved.delete(key)},summary(){},issue(){},token:()=> 'client-token',lock(value){context.busy=value;},api:async(path,input)=>{assert.equal(path,'status');assert.equal(input.requestId,'old-request');throw failure;},track:async value=>tracked.push(value)});
  vm.runInContext(implementation,context);await vm.runInContext("restorePending('old-request')",context);
  const missing=failure.httpStatus===404;
  assert.equal(context.busy,!missing);assert.equal(saved.has('zg-widget-pending-v1'),!missing);assert.equal(context.requestId,missing?'new-request':'old-request');assert.equal(tracked.length,0);
 }
});

test('restoring an existing request checks status without creating another booking',async()=>{
 const source=readFileSync(new URL('../dist/booking/flow.js',import.meta.url),'utf8');
 const implementation=source.slice(source.indexOf('  async function restorePending('),source.indexOf('  async function bootManaged('));
 const result={state:'confirmed',booking:{requestId:'existing'}},tracked=[],calls=[];
 const context=vm.createContext({requestId:'fresh',token:()=> 'client-token',lock(){},issue(){},api:async(path)=>{calls.push(path);return result;},track:async value=>tracked.push(value)});
 vm.runInContext(implementation,context);await vm.runInContext("restorePending('existing')",context);
 assert.deepEqual(calls,['status']);assert.equal(tracked[0],result);
});
