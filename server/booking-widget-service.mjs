import {DatabaseSync} from 'node:sqlite';
import {createHmac} from 'node:crypto';
import {normalizePhone,PromoError} from './promo-core.mjs';
import {slotToUtc} from './booking-service.mjs';
import {bookingQuote} from './booking-price.mjs';
import {bookingNotification} from './booking-notifications.mjs';
import model from '../dist/booking/model.js';

const formats=[
  {key:'game',name:'Одиночная игра',duration:60,shared:true,rates:[90000,120000],description:'Общий сеанс. Другие гости могут присоединиться.'},
  {key:'team',name:'Командная игра',duration:60,shared:false,rates:[800000,1100000],description:'Арена только для вашей компании. До 10 игроков.'},
  {key:'basic',name:'Праздник базовый',duration:120,shared:false,rates:[1200000,1600000],description:'Закрытая арена и лаунж-зона. Игры, торт и подарки.'},
  {key:'maximum',name:'Праздник максимум',duration:180,shared:false,rates:[1700000,2300000],description:'Больше времени на игры и отдых всей компанией.'}
];
const fail=(status,code,message)=>{throw new PromoError(status,code,message);};
const uuid=value=>/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value||'');
const dateAt=instant=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Barnaul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(instant));
const offset=(date,days)=>new Date(Date.parse(date+'T12:00:00Z')+days*86400000).toISOString().slice(0,10);

export function widgetBookingComment(payload){
  const date=payload.date.split('-').reverse().join('.');
  const period=`${date} ${payload.time}–${model.clock(model.minutes(payload.time)+payload.duration)}`;
  const amount=payload.discountPercent?`${payload.quote.baseLabel}; к оплате: ${payload.quote.totalLabel}`:payload.quote.totalLabel;
  const service=payload.format==='game'?`${payload.service} · игроков: ${payload.players}`:payload.format?`${payload.service} · арена целиком, до 10 игроков`:payload.service;
  return [service,period,`Сумма: ${amount}`,`Скидка: ${payload.discountPercent||0}%`].join('\n');
}

export function createWidgetService({client,databasePath,secret,promo,notifications,legacy,now=Date.now,autoWork=true,recoverSending=true}){
  if(!secret||secret.length<32)throw new Error('Set the server-only booking secret');
  const db=new DatabaseSync(databasePath),hash=value=>createHmac('sha256',secret).update(value).digest('hex');
  db.exec(`PRAGMA journal_mode=WAL;PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS widget_requests(request_id TEXT PRIMARY KEY,owner_hash TEXT NOT NULL,fingerprint TEXT NOT NULL,
      promo_id TEXT,state TEXT NOT NULL,progress INTEGER NOT NULL DEFAULT 0,payload TEXT NOT NULL,result TEXT,created_at INTEGER NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS widget_current_request ON widget_requests(fingerprint) WHERE state NOT IN ('rejected','cancelled');
    DROP INDEX IF EXISTS widget_active_request;
    CREATE UNIQUE INDEX IF NOT EXISTS widget_active_promo ON widget_requests(promo_id) WHERE state!='rejected';
    CREATE TABLE IF NOT EXISTS widget_legacy(source_id TEXT PRIMARY KEY,request_id TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS widget_exclusive_reservations(request_id TEXT PRIMARY KEY,item_id TEXT NOT NULL,
      date TEXT NOT NULL,start TEXT NOT NULL,duration INTEGER NOT NULL,created_at INTEGER NOT NULL);`);
  db.exec(`CREATE TABLE IF NOT EXISTS widget_group_reservations(request_id TEXT PRIMARY KEY,item_id TEXT NOT NULL,
    date TEXT NOT NULL,start TEXT NOT NULL,duration INTEGER NOT NULL,created_at INTEGER NOT NULL,
    seats INTEGER NOT NULL CHECK(seats BETWEEN 1 AND 10));`);
  if(recoverSending)db.exec("UPDATE widget_requests SET state='uncertain' WHERE state='sending'");
  let working=null,closing=false;
  function validateDate(date){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date||'')||!Number.isFinite(Date.parse(date+'T12:00:00Z'))||offset(date,0)!==date||date<dateAt(now())||date>dateAt(now()+60*86400000))fail(400,'DATE','Выбери дату в ближайшие 60 дней');
  }
  function definition(key){const row=formats.find(row=>row.key===key);if(!row)fail(400,'FORMAT','Выбери формат посещения');return row;}
  function publicRow(row){
    return {requestId:row.request_id,state:row.state,confirmedSeats:row.progress,seats:JSON.parse(row.payload).seats,...(row.state==='confirmed'?{booking:JSON.parse(row.result)}:{}),
      ...(['uncertain','partial'].includes(row.state)?{message:`Подтверждено мест: ${row.progress}. Не отправляй заявку повторно — уточни запись по телефону +7 (913) 257-00-33. Номер ${row.request_id}`}:{})};
  }
  function status({requestId,clientToken}){
    const row=db.prepare('SELECT * FROM widget_requests WHERE request_id=?').get(requestId);
    if(!row||row.owner_hash!==hash(String(clientToken)))fail(404,'REQUEST','Запись не найдена');
    return publicRow(row);
  }
  function holds(exclude){
    return db.prepare("SELECT * FROM widget_requests WHERE state IN ('queued','sending','partial','uncertain')").all().filter(row=>row.request_id!==exclude).map(row=>{
      const payload=JSON.parse(row.payload);return {date:payload.date,start:payload.time,duration:payload.duration,
        quantity:definition(payload.format).shared&&!payload.singleReservation?Math.max(1,payload.seats-row.progress):payload.seats};
    });
  }
  async function source(from,till,force=false,excludeSourceId){
    const [metadata,bookings,old]=await Promise.all([client.metadata(force),client.books(offset(from,-1),till),legacy?legacy(from,till):[]]);
    if(metadata.capacity!==10||metadata.timezone!=='Asia/Barnaul')throw new Error('Arena configuration mismatch');
    const migrated=new Set(db.prepare('SELECT source_id FROM widget_legacy').all().map(row=>row.source_id));
    // One native reservation anchors a private package. Expand it only in our
    // availability model; never create nine more reservations for the company.
    // Existing packages made of ten rows keep their original occupancy.
    const exclusive=db.prepare(`SELECT e.*,10 AS seats FROM widget_exclusive_reservations e JOIN widget_requests r
      ON r.request_id=e.request_id WHERE r.state='confirmed' AND e.date>=? AND e.date<=?`).all(from,till);
    exclusive.push(...db.prepare(`SELECT e.* FROM widget_group_reservations e JOIN widget_requests r
      ON r.request_id=e.request_id WHERE r.state='confirmed' AND e.date>=? AND e.date<=?`).all(from,till));
    // Older packages and imports may have been reduced to one CRM row before
    // resource anchors were introduced. Their saved format still owns the arena.
    const retire=db.prepare("UPDATE widget_requests SET state='cancelled' WHERE request_id=? AND state='confirmed'");
    const untracked=db.prepare(`SELECT r.request_id,r.payload,r.created_at FROM widget_requests r WHERE r.state='confirmed'
      AND NOT EXISTS(SELECT 1 FROM widget_exclusive_reservations e WHERE e.request_id=r.request_id)`).all();
    for(const row of untracked){
      const payload=JSON.parse(row.payload);
      if(definition(payload.format).shared||payload.date<from||payload.date>till)continue;
      const anchor=bookings.find(booking=>booking.itemId&&booking.date===payload.date&&booking.start===payload.time&&booking.duration===payload.duration);
      if(anchor)exclusive.push({item_id:anchor.itemId,date:payload.date,start:payload.time,duration:payload.duration,created_at:0,seats:10});
      else if(now()-row.created_at>=30000)retire.run(row.request_id);
    }
    const occupied=[...bookings];
    for(const reservation of exclusive){
      const index=occupied.findIndex(row=>row.itemId===reservation.item_id&&row.date===reservation.date&&
        row.start===reservation.start&&row.duration===reservation.duration);
      if(index!==-1)occupied[index]={date:reservation.date,start:reservation.start,duration:reservation.duration,quantity:reservation.seats};
      // A just-acknowledged reservation may not yet appear in the provider feed.
      // After the grace period, removal in the CRM releases the interval again.
      else if(now()-reservation.created_at<30000)occupied.push({date:reservation.date,start:reservation.start,duration:reservation.duration,quantity:reservation.seats});
      // Once absence is observed, never attach this company to a later manual
      // reservation that happens to reuse the same resource and interval.
      else if(reservation.request_id)retire.run(reservation.request_id);
    }
    const privateIds=Object.values(metadata.privateRooms||{}).map(room=>room.id);
    return {metadata,bookings:[...occupied.map(row=>privateIds.includes(row.itemId)?{date:row.date,start:row.start,duration:row.duration,quantity:10}:row),...old.filter(row=>!migrated.has(row.sourceId)&&row.sourceId!==excludeSourceId)]};
  }
  function daySlots(date,format,players,data,exclude){
    const {metadata,bookings}=data;
    const schedule=metadata.privateRooms?.[format.key]||metadata;
    if(!metadata.dates.includes(date)||!schedule.dates.includes(date))return [];
    const day=new Date(date+'T12:00:00Z'),weekday=day.getUTCDay()||7,parity=day.getUTCDate()%2?-1:-2;
    const raw=Object.hasOwn(schedule.timetable.dates||{},date)?schedule.timetable.dates[date]:schedule.timetable.days?.[weekday]||schedule.timetable.days?.[parity]||[];
    // Provider intervals describe permitted start times, not venue closing times.
    const intervals=raw.map(([from,last])=>[from.slice(0,5),model.clock(Math.min(22*60,model.minutes(last.slice(0,5))+format.duration))]);
    const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Barnaul',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(now())).map(part=>[part.type,part.value]));
    const notBefore=date===dateAt(now())?Number(parts.hour)*60+Number(parts.minute)+Math.max(metadata.leadMinutes,schedule.leadMinutes)+1:0;
    const occupied=[...bookings,...holds(exclude)].filter(row=>row.date===date);
    const required=format.shared?players:10;
    // date is the visit date in Barnaul (YYYY-MM-DD).
    const holiday=date>='2027-01-01'&&date<='2027-01-10';
    const weekendRate=holiday||[0,5,6].includes(day.getUTCDay());
    return model.starts({intervals,duration:format.duration,step:15,notBefore}).map(start=>{
      const remaining=model.remaining({start,duration:format.duration,bookings:occupied,capacity:10,resourceIds:metadata.itemIds});
      if(remaining===null)throw new Error('Incomplete occupancy feed');
      return {start,end:model.clock(model.minutes(start)+format.duration),remaining,capacity:10,canBook:remaining>=required,priceMinor:format.rates[Number(weekendRate)]*(format.shared?players:1)};
    });
  }
  async function availability(input,exclude,excludeSourceId){
    validateDate(input.date);
    const format=definition(input.format),players=format.shared?Number(input.players||1):1,days=Number(input.days||1);
    if(!Number.isInteger(players)||players<1||players>10)fail(400,'PLAYERS','Выбери от 1 до 10 участников');
    if(!Number.isInteger(days)||days<1||days>31)fail(400,'DAYS','Неверный период календаря');
    const last=offset(input.date,days-1),data=await source(input.date,last,input.refresh==='1',excludeSourceId);
    return {timezone:'Asia/Barnaul',stepMinutes:15,dates:Array.from({length:days},(_,i)=>offset(input.date,i)).filter(date=>date<=dateAt(now()+60*86400000)&&data.metadata.dates.includes(date)).map(date=>({date,slots:daySlots(date,format,players,data,exclude)}))};
  }
  async function catalog(){await client.metadata();return {provider:'Booking Widget',capacity:10,timezone:'Asia/Barnaul',formats:formats.map(row=>({...row,id:row.key}))};}
  async function enqueue(input,{importSourceId}={}){
    if(!uuid(input.requestId)||!/^[a-f0-9]{64}$/.test(input.clientToken||''))fail(400,'REQUEST','Обнови страницу и попробуй снова');
    const ownerHash=hash(input.clientToken),previous=db.prepare('SELECT * FROM widget_requests WHERE request_id=?').get(input.requestId);
    if(previous){if(previous.owner_hash!==ownerHash)fail(409,'DUPLICATE','Такая запись уже отправлена');return publicRow(previous);}
    if(!importSourceId&&(input.consent!==true||input.terms!==true||input.website))fail(400,'CONSENT','Подтверди условия посещения и обработку записи');
    const phone=normalizePhone(input.phone),name=String(input.name||'').trim(),email=String(input.email||'').trim(),message=String(input.message||'').trim();
    const format=definition(input.format),players=format.shared?Number(input.players):null;
    if(name.length<2||name.length>80||/[<>\x00-\x1f]/.test(name))fail(400,'NAME','Укажи имя от 2 до 80 символов');
    if(email&&(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))fail(400,'EMAIL','Проверь адрес email');
    if(message.length>500||/[\x00-\x08]/.test(message))fail(400,'MESSAGE','Сократи пожелания до 500 символов');
    if(format.shared&&(!Number.isInteger(players)||players<1||players>10))fail(400,'PLAYERS','Выбери от 1 до 10 участников');
    if(!/^\d{2}:(?:00|15|30|45)$/.test(input.time||''))fail(400,'TIME','Выбери время с шагом 15 минут');
    const slot=(await availability({...input,players},input.requestId,importSourceId)).dates[0]?.slots.find(row=>row.start===input.time);
    if(!slot?.canBook)fail(409,'CAPACITY','На это время недостаточно свободных мест. Обнови расписание');
    const start=slotToUtc(input.date,input.time,'Asia/Barnaul'),end=slotToUtc(input.date,slot.end,'Asia/Barnaul');
    const offer=input.promoId&&promo?promo.forBooking({id:input.promoId,clientToken:input.clientToken,phone}):null;
    if(input.promoId&&!offer)fail(400,'PROMO','Скидка недоступна');
    if(offer&&Date.parse(start)>Date.parse(offer.expiresAt))fail(400,'PROMO_DATE','Выбери посещение до окончания действия скидки');
    if(offer&&db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='site_bookings'").get()&&db.prepare("SELECT request_id FROM site_bookings WHERE promo_id=? AND state!='rejected'").get(offer.id))fail(409,'PROMO_USED','Скидка уже использована');
    const quote=bookingQuote(slot.priceMinor,1,offer?.discountPercent||0);
    const payload={requestId:input.requestId,format:format.key,service:format.name,duration:format.duration,date:input.date,time:input.time,players,seats:format.shared?players:10,
      name,phone,email,message,callback:input.callback===true,quote,start,end,discountPercent:offer?.discountPercent||0,promoId:offer?.id||null,importSourceId,singleReservation:true};
    const fingerprint=hash([phone,input.date,input.time,format.key].join('|'));
    db.exec('BEGIN IMMEDIATE');
    try{
      // A retry of the same request is idempotent, even if another request finished while availability was loading.
      const retry=db.prepare('SELECT * FROM widget_requests WHERE request_id=?').get(input.requestId);
      if(retry){
        if(retry.owner_hash!==ownerHash)fail(409,'DUPLICATE','Такая запись уже отправлена');
        db.exec('COMMIT');return publicRow(retry);
      }
      const existing=db.prepare("SELECT * FROM widget_requests WHERE fingerprint=? AND state NOT IN ('rejected','cancelled')").get(fingerprint);
      if(existing){
        // A completely free arena proves the old booking no longer occupies this interval.
        // Partial occupancy cannot prove whose seats remain: keep the duplicate guard in that case.
        if(existing.state!=='confirmed'||slot.remaining!==10)fail(409,'DUPLICATE','На это время уже есть заявка с этим телефоном. Уточни её у администратора.');
        db.prepare("UPDATE widget_requests SET state='cancelled' WHERE request_id=? AND state='confirmed'").run(existing.request_id);
      }
      if(offer&&db.prepare("SELECT request_id FROM widget_requests WHERE promo_id=? AND state!='rejected'").get(offer.id))fail(409,'PROMO_USED','Скидка уже использована');
      db.prepare('INSERT INTO widget_requests(request_id,owner_hash,fingerprint,promo_id,state,payload,created_at) VALUES(?,?,?,?,?,?,?)').run(input.requestId,ownerHash,fingerprint,offer?.id||null,'queued',JSON.stringify(payload),now());
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
    if(autoWork)wake();return status(input);
  }
  async function deliver(){
    while(!closing){
      const row=db.prepare("SELECT * FROM widget_requests WHERE state='queued' ORDER BY created_at LIMIT 1").get();if(!row)return;
      const payload=JSON.parse(row.payload);
      let attempted=false;
      const claimed=db.prepare("UPDATE widget_requests SET state='sending' WHERE request_id=? AND state='queued'").run(row.request_id);
      if(!claimed.changes)continue;
      try{
        const slot=(await availability({...payload,format:payload.format,players:payload.players},row.request_id,payload.importSourceId)).dates[0]?.slots.find(slot=>slot.start===payload.time);
        if(!slot?.canBook){db.prepare("UPDATE widget_requests SET state='rejected' WHERE request_id=?").run(row.request_id);continue;}
        const shared=definition(payload.format).shared,compact=!shared||payload.singleReservation===true,reservations=compact?1:payload.seats;
        const comment=payload.importSourceId?`Перенос из BookNow ${payload.importSourceId}.\n${widgetBookingComment(payload)}`:widgetBookingComment(payload);
        for(let seat=0;seat<reservations;seat++){
          attempted=true;const confirmation=await client.reserve({...payload,comment,arenaExclusive:!shared});
          if(compact){
            const metadata=await client.metadata();
            if(!confirmation?.itemId||![...metadata.itemIds,...Object.values(metadata.privateRooms||{}).map(room=>room.id)].includes(confirmation.itemId))throw new Error('Missing reservation resource');
            db.exec('BEGIN IMMEDIATE');
            try{
              if(shared)db.prepare('INSERT INTO widget_group_reservations VALUES(?,?,?,?,?,?,?)')
                .run(row.request_id,confirmation.itemId,payload.date,payload.time,payload.duration,now(),payload.seats);
              else db.prepare('INSERT INTO widget_exclusive_reservations VALUES(?,?,?,?,?,?)')
                .run(row.request_id,confirmation.itemId,payload.date,payload.time,payload.duration,now());
              db.prepare('UPDATE widget_requests SET progress=? WHERE request_id=?').run(payload.seats,row.request_id);
              db.exec('COMMIT');
            }catch(error){db.exec('ROLLBACK');throw error;}
          }else db.prepare('UPDATE widget_requests SET progress=? WHERE request_id=?').run(seat+1,row.request_id);
        }
        const result={id:row.request_id,requestId:row.request_id,provider:'Booking Widget',service:payload.service,start:payload.start,end:payload.end,timezone:'Asia/Barnaul',durationMinutes:payload.duration,
          slotsCount:1,quantity:payload.seats,guests:definition(payload.format).shared?payload.players:null,arenaExclusive:!definition(payload.format).shared,discountPercent:payload.discountPercent,promoId:payload.promoId,quote:payload.quote,priceLabel:payload.quote.totalLabel};
        db.exec('BEGIN IMMEDIATE');
        try{
          db.prepare("UPDATE widget_requests SET state='confirmed',result=? WHERE request_id=?").run(JSON.stringify(result),row.request_id);
          if(payload.importSourceId)db.prepare('INSERT OR REPLACE INTO widget_legacy VALUES(?,?)').run(payload.importSourceId,row.request_id);
          else notifications?.enqueue(row.request_id,bookingNotification({...payload,guests:payload.players},result),db);
          db.exec('COMMIT');
        }catch(error){db.exec('ROLLBACK');throw error;}
        notifications?.wake();
      }catch(error){
        const current=db.prepare('SELECT progress FROM widget_requests WHERE request_id=?').get(row.request_id);
        db.prepare('UPDATE widget_requests SET state=? WHERE request_id=?').run(!attempted?'rejected':error.definite?(current.progress?'partial':'rejected'):'uncertain',row.request_id);
      }
    }
  }
  function flush(){if(closing)return Promise.resolve();if(working)return working;working=deliver().finally(()=>{working=null;if(closing)db.close();});return working;}
  function wake(){queueMicrotask(()=>void flush().catch(()=>console.error('Widget booking queue unavailable')));}
  function close(){closing=true;if(!working)db.close();}
  return {catalog,availability,enqueue,status,flush,wake,close};
}
