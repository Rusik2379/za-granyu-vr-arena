import test from 'node:test';
import assert from 'node:assert/strict';
import {createWidgetClient} from './booking-widget-client.mjs';
import {createLegacyReader} from './booking-widget-legacy.mjs';

const ids=Array.from({length:10},(_,i)=>String(922+i));
const allIds=[...ids,'932','933','934'];
const items=Object.fromEntries(allIds.map(id=>[id,{id,active:'1',book_count:'1',timezone:'7',price:'0',sanitary_time:'0',stop_book_before:'0'}]));
const script='var BOOKING_WIDGET_TIMETABLE = '+JSON.stringify({409:Object.fromEntries(allIds.map(id=>[id,{dates:{},days:{1:[['10:00:00',id==='933'?'20:00:00':id==='934'?'19:00:00':'21:00:00']]}}]))})+',\n$code = '+JSON.stringify(allIds.map(id=>'<select id="booking-widget-date-'+id+'"><option value="2026-11-30">30 ноября</option></select>').join(''))+';';

test('provider metadata uses the published date list and keeps native last-start intervals',async()=>{
 const client=createWidgetClient({login:'test',transport:async url=>String(url).includes('GetItems')?Response.json({status:0,data:{409:items}}):new Response(script)});
 const data=await client.metadata();assert.equal(data.capacity,10);assert.deepEqual(data.dates,['2026-11-30']);assert.deepEqual(data.timetable.days[1],[['10:00:00','21:00:00']]);
});

test('the full booking feed counts duplicate tuples as distinct seats and fails closed on malformed rows',async()=>{
 let data={409:{922:{'2026-11-30':[[915,60]]},923:{'2026-11-30':[[915,60]]}}};
 const client=createWidgetClient({login:'test',transport:async()=>Response.json({status:0,data})});
 const rows=await client.books('2026-11-30','2026-11-30');assert.equal(rows.length,2);assert.ok(rows.every(row=>row.start==='15:15'&&row.quantity===1));
 data={409:{922:{'2026-11-30':[[915,'unknown']]}}};await assert.rejects(client.books('2026-11-30','2026-11-30'));
 data='unavailable';await assert.rejects(client.books('2026-11-30','2026-11-30'));
 data=[];assert.deepEqual(await client.books('2026-11-30','2026-11-30'),[]);
});

test('native booking posts exactly one place at the chosen quarter and never retries an ambiguous response',async()=>{
 const calls=[];let reply={status:'0'};
 const client=createWidgetClient({login:'server-only',transport:async(url,options)=>{if(String(url).includes('GetItems'))return Response.json({status:0,data:{409:items}});if(String(url).includes('GetBooks'))return Response.json({status:0,data:{409:{922:{'2026-11-30':[[915,60]]}}}});if(options.method!=='POST')return new Response(script);calls.push({url:String(url),options});return Response.json(reply);}});
 const input={date:'2026-11-30',time:'15:15',duration:180,name:'Тест',phone:'+79991112233',comment:'Место 1 из 10'};
 assert.deepEqual(await client.reserve(input),{confirmed:true,itemId:'923'});
 const body=calls[0].options.body;assert.equal(body.get('minute'),'15');assert.equal(body.get('period_hours'),'3');assert.equal(body.get('id_item[409]'),'923');assert.equal(body.get('date[923]'),input.date);assert.equal(body.get('quantity'),null);assert.equal(body.get('login'),null);
 reply={};await assert.rejects(client.reserve(input),error=>error.definite===false);assert.equal(calls.length,2);
 reply={status:1};await assert.rejects(client.reserve(input),error=>error.definite===true);assert.equal(calls.length,3);
 await assert.rejects(client.reserve({...input,arenaExclusive:true}),error=>error.definite===true);assert.equal(calls.length,3);
});

test('legacy occupancy omits customer contacts and uses BookNow timestamps without milliseconds',async()=>{
 let path;
 const reader=createLegacyReader({seats:{old:2},client:{async list(query){path=query;return [{uuid:'old',start_time:'2026-11-29T08:15:00Z',end_time:'2026-11-29T09:15:00Z',name:'Private',phone:'Private'},{uuid:'canceled',is_canceled:true}];}}});
 const rows=await reader('2026-11-29','2026-11-30');assert.deepEqual(rows,[{sourceId:'old',date:'2026-11-29',start:'15:15',duration:60,quantity:2}]);
 assert.doesNotMatch(decodeURIComponent(path),/\.000Z/);
});

test('manual private-room bookings occupy ten places and prevent both shared and private POSTs',async()=>{
 let posts=0;
 const client=createWidgetClient({login:'test',transport:async(url,options={})=>{
  if(String(url).includes('GetItems'))return Response.json({status:0,data:{409:items}});
  if(String(url).includes('GetBooks'))return Response.json({status:0,data:{409:{934:{'2026-11-30':[[1140,180]]}}}});
  if(options.method==='POST'){posts++;return Response.json({status:0});}return new Response(script);
 }});
 assert.deepEqual(await client.books('2026-11-30','2026-11-30'),[{itemId:'934',date:'2026-11-30',start:'19:00',duration:180,quantity:10}]);
 for(const input of [{format:'game',duration:60},{format:'basic',duration:120,arenaExclusive:true}])
  await assert.rejects(client.reserve({...input,date:'2026-11-30',time:'20:00'}),error=>error.definite===true);
 assert.equal(posts,0);
});

test('closed tariffs reserve their own room, while shared games use the original seat pool',async()=>{
 const posted=[];
 const client=createWidgetClient({login:'test',transport:async(url,options={})=>{
  if(String(url).includes('GetItems'))return Response.json({status:0,data:{409:items}});
  if(String(url).includes('GetBooks'))return Response.json({status:0,data:[]});
  if(options.method==='POST'){posted.push(options.body);return Response.json({status:0});}return new Response(script);
 }});
 for(const [format,id,duration] of [['team','932',60],['basic','933',120],['maximum','934',180],['game','922',60]]){
  const result=await client.reserve({format,arenaExclusive:format!=='game',date:'2026-11-30',time:'15:00',duration,name:'Тест',phone:'+79991112233',comment:'Тест'});
  assert.equal(result.itemId,id);assert.equal(posted.at(-1).get('id_item[409]'),id);assert.equal(posted.at(-1).get('date['+id+']'),'2026-11-30');
 }
 const metadata=await client.metadata();assert.equal(metadata.privateRooms.basic.timetable.days[1][0][1],'20:00:00');
});
