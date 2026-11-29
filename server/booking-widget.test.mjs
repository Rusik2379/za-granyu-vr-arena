import test from 'node:test';
import assert from 'node:assert/strict';
import model from '../dist/booking/model.js';

test('15-minute starts respect opening intervals and the complete service duration',()=>{
  const slots=model.starts({intervals:[['10:00','12:00'],['13:00','22:00']],duration:60});
  assert.deepEqual(slots.slice(0,5),['10:00','10:15','10:30','10:45','11:00']);
  assert.equal(slots.includes('11:15'),false);
  assert.equal(slots.at(-1),'21:00');
  assert.equal(model.starts({intervals:[['10:00','22:00']],duration:180}).at(-1),'19:00');
  assert.equal(model.starts({intervals:[['10:00','22:00']],duration:60,notBefore:10*60+7})[0],'10:15');
});

test('two occupied seats leave eight across the full requested interval',()=>{
  assert.equal(model.remaining({start:'15:00',duration:60,bookings:[{start:'15:00',duration:60,quantity:2}]}),8);
  assert.equal(model.remaining({start:'15:15',duration:60,bookings:[{start:'15:00',duration:60,quantity:2},{start:'15:30',duration:60,quantity:3}]}),5);
  assert.equal(model.remaining({start:'15:00',duration:180,bookings:[{start:'16:00',duration:60,quantity:10}]}),0);
});

test('adjacent reservations do not consume places simultaneously',()=>{
  assert.equal(model.remaining({start:'15:00',duration:120,bookings:[{start:'15:00',duration:60,quantity:2},{start:'16:00',duration:60,quantity:3}]}),7);
  assert.equal(model.remaining({start:'16:00',duration:60,bookings:[{start:'15:00',duration:60,quantity:10}]}),10);
});

test('missing quantities never become invented free seats',()=>{
  assert.equal(model.remaining({start:'15:00',duration:60,bookings:[{start:'15:00',duration:60}]}),null);
  assert.equal(model.remaining({start:'25:00',duration:60,bookings:[]}),null);
});


test('a headset must be free for the complete session, even when simultaneous occupancy is low',()=>{
 const resourceIds=Array.from({length:10},(_,i)=>String(922+i));
 const bookings=resourceIds.map((itemId,i)=>({itemId,start:i<5?'15:00':'15:30',duration:30,quantity:1}));
 assert.equal(model.remaining({start:'15:00',duration:60,capacity:10,bookings,resourceIds}),0);
 assert.equal(model.remaining({start:'15:30',duration:60,capacity:10,bookings,resourceIds}),5);
});

test('hour groups retain exact quarter starts and distinguish capacity from bookability',()=>{
 const groups=model.hourGroups([
  {start:'15:00',remaining:8,canBook:false},{start:'15:15',remaining:10,canBook:true},
  {start:'15:30',remaining:8,canBook:false},{start:'15:45',remaining:9,canBook:true},
  {start:'16:00',remaining:8,canBook:false},{start:'16:10',remaining:10,canBook:true}
 ]);
 assert.deepEqual(groups.map(group=>[group.hour,group.available,group.maxRemaining]),[['15',2,10],['16',0,8]]);
 assert.deepEqual(groups[0].slots.map(slot=>slot.start),['15:00','15:15','15:30','15:45']);
});

test('the final opening hour does not invent quarter-hour starts beyond closing',()=>{
 const group=model.hourGroups([{start:'21:00',remaining:10,canBook:true}])[0];
 assert.equal(group.available,1);assert.deepEqual(group.slots.map(slot=>slot.start),['21:00']);
});
