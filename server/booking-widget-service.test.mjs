import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {createWidgetService,widgetBookingComment} from './booking-widget-service.mjs';
import {WidgetError} from './booking-widget-client.mjs';
import {createSiteServer} from './site-server.mjs';

function setup(t,extra={}){
  const directory=mkdtempSync(join(tmpdir(),'zg-widget-')),calls=[],rows=[];
  const dates=['2026-11-29','2026-11-30','2026-12-01'];
  const itemIds=Array.from({length:10},(_,i)=>String(922+i));
  let instant=Date.parse('2026-11-29T03:00:00Z');
  const client={async metadata(){return {capacity:10,itemIds,timezone:'Asia/Barnaul',leadMinutes:0,dates,timetable:{dates:{},days:Object.fromEntries([1,2,3,4,5,6,7].map(day=>[day,[['10:00:00','21:00:00']]]))}};},async books(){return [...rows];},async reserve(payload){
    const begin=Number(payload.time.slice(0,2))*60+Number(payload.time.slice(3));
    const itemId=itemIds.find(id=>!rows.some(row=>row.itemId===id&&row.date===payload.date&&Number(row.start.slice(0,2))*60+Number(row.start.slice(3))<begin+payload.duration&&Number(row.start.slice(0,2))*60+Number(row.start.slice(3))+row.duration>begin));
    assert(itemId);calls.push(payload);rows.push({itemId,date:payload.date,start:payload.time,duration:payload.duration,quantity:1});return {confirmed:true,itemId};}};
  const options={client,databasePath:join(directory,'booking.sqlite'),secret:'test-widget-secret-'.repeat(3),now:()=>instant,autoWork:false,...extra};
  let service=createWidgetService(options);
  t.after(()=>{service.close();rmSync(directory,{recursive:true,force:true});});
  const input=()=>({requestId:randomUUID(),clientToken:'b'.repeat(64),format:'game',date:'2026-11-30',time:'15:15',players:2,name:'ТЕСТ записи',phone:'+79991112233',terms:true,consent:true});
  return {client,calls,rows,input,databasePath:options.databasePath,advance(ms){instant+=ms;},get service(){return service;},restart(){service.close();service=createWidgetService(options);}};
}

test('New Year 2027 uses weekend rates by visit date for every format, before discounts',async t=>{
 const f=setup(t,{promo:{forBooking:()=>({id:randomUUID(),discountPercent:5,expiresAt:'2027-01-12T00:00:00Z'})}});
 const read=f.client.metadata;
 const dates=['2026-12-31',...Array.from({length:11},(_,i)=>'2027-01-'+String(i+1).padStart(2,'0')),'2027-01-15'];
 f.client.metadata=async()=>({...await read(),dates});
 for(const [format,regular,weekend] of [['game',1800,2400],['team',8000,11000],['basic',12000,16000],['maximum',17000,23000]]){
  const result=await f.service.availability({format,players:2,date:dates[0],days:16});
  assert.deepEqual(result.dates.map(d=>d.date),dates);
  for(const {date,slots} of result.dates){
   const expected=['2026-12-31','2027-01-11'].includes(date)?regular:weekend;
   assert.equal(slots[0].priceMinor,expected*100,format+' '+date);
  }
 }
 const input={...f.input(),date:'2027-01-04',promoId:randomUUID()};
 await f.service.enqueue(input);await f.service.flush();
 assert.match(f.calls[0].comment,/2\s400,00.*2\s280,00/);
});

test('an existing private package without an anchor blocks shared play and follows CRM removal',async t=>{
 const f=setup(t),input={...f.input(),format:'maximum'};
 await f.service.enqueue(input);await f.service.flush();
 const db=new DatabaseSync(f.databasePath);db.exec('DELETE FROM widget_exclusive_reservations');db.close();
 f.advance(30001);f.restart();
 for(const players of [1,2,3]){
  const slot=(await f.service.availability({...input,format:'game',players})).dates[0].slots.find(s=>s.start==='16:00');
  assert.equal(slot.remaining,0);assert.equal(slot.canBook,false);
 }
 f.rows.length=0;
 assert.equal((await f.service.availability({...input,format:'game',players:1})).dates[0].slots.find(s=>s.start==='16:00').remaining,10);
});

test('three shared players leave seven seats but exclude a private booking',async t=>{
 const f=setup(t),input={...f.input(),players:3};
 await f.service.enqueue(input);await f.service.flush();
 const shared=(await f.service.availability({...input,players:7})).dates[0].slots.find(s=>s.start===input.time);
 assert.equal(shared.remaining,7);assert.equal(shared.canBook,true);
 const privateSlot=(await f.service.availability({...input,format:'team'})).dates[0].slots.find(s=>s.start===input.time);
 assert.equal(privateSlot.canBook,false);
 await assert.rejects(f.service.enqueue({...input,requestId:randomUUID(),format:'team',phone:'+79991112244'}),{code:'CAPACITY'});
 assert.equal(f.calls.length,1);
});

test('a manual reservation in a dedicated private room blocks every website format until removed',async t=>{
 const f=setup(t),read=f.client.metadata;
 f.client.metadata=async()=>{const base=await read();return {...base,privateRooms:Object.fromEntries([['team','932'],['basic','933'],['maximum','934']].map(([key,id])=>[key,{id,dates:base.dates,timetable:base.timetable,leadMinutes:0}]))};};
 f.rows.push({itemId:'934',date:'2026-11-30',start:'15:00',duration:180,quantity:10});
 for(const [format,players] of [['game',1],['game',2],['game',3],['team',1],['basic',1],['maximum',1]]){
  const input={...f.input(),time:'16:00',format,players};
  const slot=(await f.service.availability(input)).dates[0].slots.find(s=>s.start==='16:00');
  assert.equal(slot.remaining,0);assert.equal(slot.canBook,false);
  await assert.rejects(f.service.enqueue(input),{code:'CAPACITY'});
 }
 assert.equal(f.calls.length,0);f.rows.length=0;
 assert.equal((await f.service.availability(f.input())).dates[0].slots.find(s=>s.start==='16:00').remaining,10);
});

test('one common timetable limits every package to the arena closing time',async t=>{
 const f=setup(t),read=f.client.metadata;
 f.client.metadata=async()=>{const base=await read();return {...base,privateRooms:Object.fromEntries([['team','932'],['basic','933'],['maximum','934']].map(([key,id])=>[key,{id,dates:base.dates,timetable:base.timetable,leadMinutes:0}]))};};
 for(const [format,last] of [['game','21:00'],['team','21:00'],['basic','20:00'],['maximum','19:00']]){
  const day=(await f.service.availability({...f.input(),format})).dates[0];
  assert.equal(day.slots.at(-1).start,last);
  await assert.rejects(f.service.enqueue({...f.input(),format,time:'21:15'}));
 }
 assert.equal(f.calls.length,0);
});

test('private services use their own published days and last start time',async t=>{
 const f=setup(t),read=f.client.metadata;
 f.client.metadata=async()=>{const base=await read();return {...base,privateRooms:{basic:{id:'933',dates:['2026-11-30'],leadMinutes:0,timetable:{days:{1:[['10:00','18:00']]}}}}};};
 const day=(await f.service.availability({...f.input(),format:'basic'})).dates[0];
 assert.equal(day.slots.at(-1).start,'18:00');
 const unpublished=(await f.service.availability({...f.input(),format:'basic',date:'2026-12-01'})).dates[0];assert.equal(unpublished.slots.length,0);
});

test('five players create one CRM row, persist after restart, and add to a second group without overbooking',async t=>{
 const f=setup(t),first={...f.input(),players:5};
 await f.service.enqueue(first);await f.service.flush();
 assert.equal(f.calls.length,1);assert.equal(f.service.status(first).booking.quote.baseMinor,450000);
 assert.match(f.calls[0].comment,/Одиночная игра · игроков: 5/);
 f.restart();
 const second={...f.input(),players:3,phone:'+79991112244'};
 await f.service.enqueue(second);await f.service.flush();assert.equal(f.calls.length,2);
 let slot=(await f.service.availability({...f.input(),players:2})).dates[0].slots.find(s=>s.start===first.time);
 assert.equal(slot.remaining,2);assert.equal(slot.canBook,true);
 await assert.rejects(f.service.enqueue({...f.input(),players:3,phone:'+79991112255'}),{code:'CAPACITY'});
 await f.service.enqueue(first);await f.service.flush();assert.equal(f.calls.length,2);
 f.rows.shift();f.advance(30001);f.restart();
 slot=(await f.service.availability({...f.input(),players:7})).dates[0].slots.find(s=>s.start===first.time);
 assert.equal(slot.remaining,7);assert.equal(slot.canBook,true);
});

test('a removed company anchor never revives on a later manual single-seat reservation',async t=>{
 for(const format of ['team','game']){
  const f=setup(t),input={...f.input(),format,players:6};
  await f.service.enqueue(input);await f.service.flush();
  const old={...f.rows[0]};f.rows.length=0;f.advance(30001);
  assert.equal((await f.service.availability({...input,format:'game',players:1})).dates[0].slots.find(s=>s.start===input.time).remaining,10);
  assert.equal(f.service.status(input).state,'cancelled');
  f.rows.push(old);f.restart();
  const slot=(await f.service.availability({...input,format:'game',players:1})).dates[0].slots.find(s=>s.start===input.time);
  assert.equal(slot.remaining,9);assert.equal(slot.canBook,true);
 }
});

test('a failed shared confirmation retains the whole company capacity and is never posted again',async t=>{
 const f=setup(t,{notifications:{enqueue(){throw new Error('Storage interrupted');}}}),input={...f.input(),players:5};
 await f.service.enqueue(input);await f.service.flush();assert.equal(f.service.status(input).state,'uncertain');
 f.advance(30001);f.restart();
 const slot=(await f.service.availability({...f.input(),players:6})).dates[0].slots.find(s=>s.start===input.time);
 assert(slot.remaining<=5);assert.equal(slot.canBook,false);
 await f.service.enqueue(input);await f.service.flush();assert.equal(f.calls.length,1);
});

test('a company of two consumes two seats at the same start and leaves eight',async t=>{
 const f=setup(t),input=f.input();
 assert.equal((await f.service.enqueue(input)).state,'queued');await f.service.flush();
 const status=f.service.status(input);assert.equal(status.state,'confirmed');assert.equal(status.booking.guests,2);assert.equal(status.booking.slotsCount,1);
 assert.equal(status.booking.quote.baseMinor,180000); // Monday, 900 per player.
 assert.equal(f.calls.length,1);assert.deepEqual(f.calls.map(row=>[row.time,row.duration]),[['15:15',60]]);
 const slot=(await f.service.availability({...input,format:'game',players:8})).dates[0].slots.find(row=>row.start==='15:15');
 assert.equal(slot.remaining,8);assert.equal(slot.canBook,true);
 const tooMany=(await f.service.availability({...input,format:'game',players:9})).dates[0].slots.find(row=>row.start==='15:15');assert.equal(tooMany.canBook,false);
 await assert.rejects(f.service.enqueue({...input,requestId:randomUUID()}),{code:'DUPLICATE'});await f.service.flush();assert.equal(f.calls.length,1);
});

test('a three-hour private package occupies all ten seats in one continuous interval',async t=>{
 const f=setup(t),input={...f.input(),format:'maximum',players:3};
 await f.service.enqueue(input);await f.service.flush();
 assert.equal(f.calls.length,1);assert.ok(f.calls.every(row=>row.time==='15:15'&&row.duration===180));
 const result=f.service.status(input).booking;assert.equal(result.quantity,10);assert.equal(result.guests,null);assert.equal(result.arenaExclusive,true);assert.equal(result.durationMinutes,180);
 const day=(await f.service.availability({...input,format:'game',players:1})).dates[0];
 for(const start of ['15:00','15:15','16:00','17:30','18:00'])assert.equal(day.slots.find(row=>row.start===start).remaining,0);
 assert.equal(day.slots.find(row=>row.start==='18:15').remaining,10);
 f.restart();
 assert.equal((await f.service.availability({...input,format:'game',players:1})).dates[0].slots.find(row=>row.start==='16:00').remaining,0);
 await assert.rejects(f.service.enqueue({...f.input(),phone:'+79991112244',time:'16:00'}),{code:'CAPACITY'});
 await f.service.enqueue(input);await f.service.flush();assert.equal(f.calls.length,1);
});

test('private occupancy survives a delayed provider feed, then follows removal in the CRM',async t=>{
 const f=setup(t),input={...f.input(),format:'team'};
 await f.service.enqueue(input);await f.service.flush();
 f.rows.length=0;
 let slot=(await f.service.availability({...f.input(),players:1})).dates[0].slots.find(row=>row.start===input.time);
 assert.equal(slot.remaining,0);
 f.advance(30001);
 slot=(await f.service.availability({...f.input(),players:1})).dates[0].slots.find(row=>row.start===input.time);
 assert.equal(slot.remaining,10);
});

test('a private booking with an acknowledged reservation and failed confirmation still holds all ten places',async t=>{
 const f=setup(t,{notifications:{enqueue(){throw new Error('Temporary notification storage failure');}}}),input={...f.input(),format:'basic'};
 await f.service.enqueue(input);await f.service.flush();
 assert.equal(f.service.status(input).state,'uncertain');assert.equal(f.calls.length,1);
 f.advance(30001);f.restart();
 const slot=(await f.service.availability({...f.input(),players:1})).dates[0].slots.find(row=>row.start===input.time);
 assert.equal(slot.remaining,0);
 await f.service.enqueue(input);await f.service.flush();assert.equal(f.calls.length,1);
});

test('CRM comments contain only the service, interval, amount and discount',()=>{
 const input={service:'Праздник базовый',date:'2026-11-30',time:'10:00',duration:120,message:'Тест',requestId:randomUUID(),discountPercent:5,quote:{baseLabel:'12 000 ₽',totalLabel:'11 400 ₽'}};
 assert.equal(widgetBookingComment(input),'Праздник базовый\n30.11.2026 10:00–12:00\nСумма: 12 000 ₽; к оплате: 11 400 ₽\nСкидка: 5%');
 assert.equal(widgetBookingComment({...input,discountPercent:0,quote:{totalLabel:'12 000 ₽'}}),'Праздник базовый\n30.11.2026 10:00–12:00\nСумма: 12 000 ₽\nСкидка: 0%');
});

test('one private reservation sends one notification and retries create neither a reservation nor a notification',async t=>{
 const delivered=[],f=setup(t,{notifications:{enqueue(id,payload){delivered.push({id,payload});},wake(){}}}),input={...f.input(),format:'team'};
 await f.service.enqueue(input);await f.service.flush();
 assert.equal(f.calls.length,1);assert.equal(delivered.length,1);assert.equal(delivered[0].payload.service,'Командная игра');
 await f.service.enqueue(input);await f.service.flush();assert.equal(f.calls.length,1);assert.equal(delivered.length,1);
});

test('existing packages stored as ten provider rows still block the whole arena',async t=>{
 const f=setup(t),input=f.input();
 f.rows.push(...Array.from({length:10},(_,i)=>({itemId:String(922+i),date:input.date,start:input.time,duration:120,quantity:1})));
 const day=(await f.service.availability({...input,players:1})).dates[0];
 for(const start of ['15:00','15:15','16:00','17:00'])assert.equal(day.slots.find(s=>s.start===start).remaining,0);
 assert.equal(day.slots.find(s=>s.start==='17:15').remaining,10);
 assert.equal(f.calls.length,0);
});

for(const [format,duration,total] of [['team',60,800000],['basic',120,1200000],['maximum',180,1700000]])test(format+' is one private package without a guest count and still blocks the complete arena',async t=>{
 const f=setup(t),input={...f.input(),format};delete input.players;
 await f.service.enqueue(input);await f.service.flush();
 const result=f.service.status(input).booking;
 assert.equal(result.arenaExclusive,true);assert.equal(result.guests,null);assert.equal(result.slotsCount,1);
 assert.equal(result.quote.baseMinor,total);assert.equal(result.durationMinutes,duration);assert.equal(f.calls.length,1);
 assert.ok(f.calls.every(row=>row.players===null&&row.comment.startsWith(result.service+' · арена целиком, до 10 игроков\n')&&!row.comment.includes('Участников:')));
 const slot=(await f.service.availability({...f.input(),players:1})).dates[0].slots.find(row=>row.start===input.time);
 assert.equal(slot.remaining,0);
 // An old client sending its previous player counter must not change the package or create another job.
 const duplicate=await f.service.enqueue({...input,players:8});
 assert.equal(duplicate.state,'confirmed');await f.service.flush();assert.equal(f.calls.length,1);
});

test('shared play still requires a valid explicit participant count',async t=>{
 const f=setup(t),input=f.input();delete input.players;
 await assert.rejects(f.service.enqueue(input),{code:'PLAYERS'});
 await assert.rejects(f.service.enqueue({...input,players:11}),{code:'PLAYERS'});
 assert.equal(f.calls.length,0);
});

test('a stale private-package counter does not affect price or the number of blocked seats',async t=>{
 const f=setup(t),input={...f.input(),format:'team',players:99};
 await f.service.enqueue(input);await f.service.flush();
 const result=f.service.status(input).booking;
 assert.equal(result.guests,null);assert.equal(result.quote.baseMinor,800000);assert.equal(f.calls.length,1);
});

test('a fresh request recreates a private test removed from the CRM instead of returning an old confirmation',async t=>{
 const f=setup(t),input={...f.input(),format:'basic'};delete input.players;
 await f.service.enqueue(input);await f.service.flush();assert.equal(f.calls.length,1);
 f.rows.length=0; // Operator removed the whole previous package in the CRM.
 f.advance(30001);
 const next={...input,requestId:randomUUID()};
 const accepted=await f.service.enqueue(next);
 assert.equal(accepted.requestId,next.requestId);assert.equal(accepted.state,'queued');
 await f.service.flush();assert.equal(f.calls.length,2);assert.equal(f.service.status(next).state,'confirmed');
 assert.equal(f.service.status(input).state,'cancelled');
 f.restart();assert.equal(f.service.status(next).state,'confirmed');
});

test('an uncertain request cannot be recreated even if the provider now reports no bookings',async t=>{
 const f=setup(t),input=f.input();f.client.reserve=async payload=>{f.calls.push(payload);throw new WidgetError('Lost response');};
 await f.service.enqueue(input);await f.service.flush();assert.equal(f.service.status(input).state,'uncertain');
 await assert.rejects(f.service.enqueue({...input,requestId:randomUUID()}),{code:'DUPLICATE'});
 assert.equal(f.calls.length,1);assert.equal(f.service.status(input).state,'uncertain');
});

test('quarter-hour starts include the provider last-start boundary and remove elapsed starts',async t=>{
 const f=setup(t);
 const day=(await f.service.availability({...f.input(),date:'2026-11-29',players:1})).dates[0];
 assert.equal(day.slots[0].start,'10:15');assert.equal(day.slots.at(-1).start,'21:00');
 const long=(await f.service.availability({...f.input(),format:'maximum'})).dates[0];assert.equal(long.slots.at(-1).start,'19:00');
 await assert.rejects(f.service.enqueue({...f.input(),time:'15:10'}),{code:'TIME'});
});

test('pending seats participate in capacity checks and duplicate retries do not reserve again',async t=>{
 const f=setup(t),input={...f.input(),players:9};
 await f.service.enqueue(input);
 await assert.rejects(f.service.enqueue({...f.input(),phone:'+79991112244'}),{code:'CAPACITY'});
 await f.service.flush();assert.equal(f.calls.length,1);f.restart();
 assert.equal((await f.service.enqueue(input)).state,'confirmed');await f.service.flush();assert.equal(f.calls.length,1);
 await assert.rejects(f.service.enqueue({...f.input(),players:1}),{code:'DUPLICATE'});
});

test('a lost response becomes uncertain and is never retried automatically',async t=>{
 const f=setup(t);f.client.reserve=async payload=>{f.calls.push(payload);f.rows.push({date:payload.date,start:payload.time,duration:payload.duration,quantity:1});throw new WidgetError('Lost response');};
 const input=f.input();await f.service.enqueue(input);await f.service.flush();assert.equal(f.service.status(input).state,'uncertain');
 f.restart();await f.service.flush();await f.service.enqueue(input);assert.equal(f.calls.length,1);
 assert.throws(()=>f.service.status({...input,clientToken:'c'.repeat(64)}),{code:'REQUEST'});
});

test('partial provider rejection is reported as partial, never as a complete company booking',async t=>{
 const f=setup(t),reserve=f.client.reserve;f.client.reserve=async payload=>{if(f.calls.length)throw new WidgetError('Full',true);return reserve(payload);};
 const input=f.input();await f.service.enqueue(input);const db=new DatabaseSync(f.databasePath);const row=db.prepare('SELECT payload FROM widget_requests WHERE request_id=?').get(input.requestId);db.prepare('UPDATE widget_requests SET payload=? WHERE request_id=?').run(JSON.stringify({...JSON.parse(row.payload),singleReservation:false}),input.requestId);db.close();await f.service.flush();const result=f.service.status(input);
 assert.equal(result.state,'partial');assert.equal(result.confirmedSeats,1);assert.equal(result.booking,undefined);await f.service.flush();assert.equal(f.calls.length,1);
});

test('a legacy import is counted once after migration and never transmits customer contacts',async t=>{
 const sourceId=randomUUID(),old={sourceId,date:'2026-11-30',start:'15:15',duration:60,quantity:2};
 const f=setup(t,{legacy:async()=>[old]}),input={...f.input(),phone:'+79132570033',name:'Служебный перенос',terms:false,consent:false};
 assert.equal((await f.service.availability(input)).dates[0].slots.find(slot=>slot.start==='15:15').remaining,8);
 await f.service.enqueue(input,{importSourceId:sourceId});await f.service.flush();
 assert.equal(f.service.status(input).state,'confirmed');assert.equal(f.calls.length,1);assert.ok(f.calls.every(call=>call.phone==='+79132570033'&&call.comment.includes(sourceId)));
 assert.equal((await f.service.availability(input)).dates[0].slots.find(slot=>slot.start==='15:15').remaining,8);
});

test('the HTTP adapter exposes sanitized availability and accepts only consented same-origin jobs',async t=>{
 const f=setup(t),server=createSiteServer({widgetClient:f.client,databasePath:':memory:',secret:'http-widget-test-'.repeat(4),origins:['https://arena.example']});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port;
 const config=await(await fetch(base+'/booking/config.js')).text();assert.match(config,/"managed":true/);assert.doesNotMatch(config,/Stariy|LOGIN|token/);
 const catalog=await(await fetch(base+'/api/widget/catalog')).json();assert.equal(catalog.formats.length,4);
 const input={...f.input(),date:new Date(Date.now()+86400000).toISOString().slice(0,10),terms:false};
 const result=await fetch(base+'/api/widget/create',{method:'POST',headers:{Origin:'https://arena.example','Content-Type':'application/json'},body:JSON.stringify(input)});
 assert.equal(result.status,400);assert.equal(f.calls.length,0);
});
