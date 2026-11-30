const origin='https://booking-widget.ru';
export class WidgetError extends Error {
  constructor(message, definite=false){super(message);this.definite=definite;}
}
export function createWidgetClient({login,siteNumber=499,siteId='4595dfd3c102e2700d59981e85b478abfdabdb86',officeId='409',itemIds=Array.from({length:10},(_,i)=>String(922+i)),privateItemIds={team:'932',basic:'933',maximum:'934'},transport=fetch}) {
  if(!login)throw new Error('Set BOOKWIDGET_LOGIN');
  if(itemIds.length!==10||new Set(itemIds).size!==10)throw new Error('Configure ten distinct arena seats');
  const privateIds=Object.values(privateItemIds);
  if(new Set([...itemIds,...privateIds]).size!==itemIds.length+privateIds.length)throw new Error('Private rooms must be distinct from arena seats');
  const request=async(url,options={})=>{
    const response=await transport(url,{redirect:'error',signal:AbortSignal.timeout(8000),...options});
    if(!response.ok)throw new WidgetError('Booking Widget временно недоступен');
    return response;
  };
  async function api(action,query={}){
    const url=new URL('/ru/MApi/'+action,origin);url.search=new URLSearchParams({login,site:String(siteNumber),...query});
    const data=await (await request(url,{headers:{Accept:'application/json','Cache-Control':'no-cache'}})).json();
    if(![0,'0'].includes(data.status)||data.data==null)throw new WidgetError('Не удалось получить расписание Booking Widget');
    return data.data;
  }
  let metadataPromise,metadataTime=0;
  async function metadata(force=false){
    if(!force&&metadataPromise&&Date.now()-metadataTime<15000)return metadataPromise;
    metadataTime=Date.now();
    metadataPromise=(async()=>{
      const [items,script]=await Promise.all([api('GetItems'),request(new URL('/'+siteId+'?inline=1&hideButtonOpen=1',origin),{headers:{Referer:'https://za-granyu22.ru/', 'Cache-Control':'no-cache'}}).then(response=>response.text())]);
      const resources=itemIds.map(id=>Object.values(items[officeId]||{}).find(row=>String(row.id)===id));
      if(resources.some(item=>!item||String(item.active)!=='1'||Number(item.book_count)!==1||Number(item.timezone)!==7||Number(item.price)!==0||Number(item.sanitary_time)!==0))throw new WidgetError('Проверьте десять игровых мест, часовой пояс и условия арены в Booking Widget');
      const match=script.match(/var BOOKING_WIDGET_TIMETABLE\s*=\s*(\{[^\r\n]*\}),\s*\r?\n/);
      const form=script.match(/\$code\s*=\s*("(?:\\.|[^"\\])*")/);
      if(!match||!form)throw new WidgetError('Изменился формат расписания Booking Widget');
      // Parse JSON literals; never evaluate the remote script on the server.
      const tables=JSON.parse(match[1])?.[officeId];
      const timetable=tables?.[itemIds[0]];
      const html=JSON.parse(form[1]);
      if(!timetable||itemIds.some(id=>JSON.stringify(tables[id])!==JSON.stringify(timetable)))throw new WidgetError('Расписание десяти игровых мест должно совпадать');
      function publishedDates(id){
        const select=html.match(new RegExp('<select[^>]+id="booking-widget-date-'+id+'"[^>]*>([\\s\\S]*?)<\\/select>'));
        if(!select)throw new WidgetError('Нет опубликованного расписания игрового места');
        return [...select[1].matchAll(/<option\b[^>]*value="(\d{4}-\d{2}-\d{2})"/g)].map(match=>match[1]);
      }
      const published=itemIds.map(publishedDates);
      const dates=published[0].filter(date=>published.every(list=>list.includes(date)));
      const privateRooms={};
      for(const [format,id] of Object.entries(privateItemIds)){
        const resource=Object.values(items[officeId]||{}).find(row=>String(row.id)===id);
        if(!resource||String(resource.active)!=='1'||Number(resource.book_count)!==1||Number(resource.timezone)!==7||Number(resource.price)!==0||Number(resource.sanitary_time)!==0||!tables[id])throw new WidgetError('Проверьте кабинет закрытого тарифа в Booking Widget');
        privateRooms[format]={id,dates:publishedDates(id),timetable:tables[id],leadMinutes:Math.max(0,Number(resource.stop_book_before)||0)*60};
      }
      return {itemIds:[...itemIds],privateRooms,officeId:String(officeId),capacity:10,timezone:'Asia/Barnaul',leadMinutes:Math.max(...resources.map(item=>Math.max(0,Number(item.stop_book_before)||0)*60)),dates,timetable};
    })().catch(error=>{metadataPromise=null;throw error;});
    return metadataPromise;
  }
  async function books(from,till){
    const data=await api('GetBooks',{from,till});
    if(typeof data!=='object'||data===null)throw new WidgetError('Некорректные данные занятости');
    const office=data?.[officeId];
    if(Array.isArray(data)&&data.length===0)return [];
    if(!office){
      if(Object.keys(data).length===0||(!Object.hasOwn(data,officeId)&&Object.values(data).every(value=>value&&typeof value==='object')))return [];
      throw new WidgetError('Некорректные данные занятости');
    }
    if(typeof office!=='object')throw new WidgetError('Некорректные данные занятости');
    const result=[];
    for(const itemId of [...itemIds,...privateIds]){
    const item=office[itemId];if(item==null)continue;
    if(typeof item!=='object')throw new WidgetError('Некорректные данные занятости');
    for(const [date,rows] of Object.entries(item)){
      if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Array.isArray(rows))throw new WidgetError('Некорректные данные занятости');
      for(const row of rows){
        if(!Array.isArray(row)||!Number.isInteger(Number(row[0]))||!Number.isInteger(Number(row[1]))||Number(row[0])<0||Number(row[0])>=1440||Number(row[1])<1)throw new WidgetError('Некорректные данные занятости');
        const start=Number(row[0]);result.push({itemId,date,start:String(Math.floor(start/60)).padStart(2,'0')+':'+String(start%60).padStart(2,'0'),duration:Number(row[1]),quantity:privateIds.includes(itemId)?10:1});
      }
    }
    }
    return result;
  }
  async function reserve(input){
    const config=await metadata();
    const booked=await books(input.date,input.date),begin=Number(input.time.slice(0,2))*60+Number(input.time.slice(3)),end=begin+input.duration;
    const overlaps=row=>row.date===input.date&&Number(row.start.slice(0,2))*60+Number(row.start.slice(3))<end&&Number(row.start.slice(0,2))*60+Number(row.start.slice(3))+row.duration>begin;
    if(input.arenaExclusive&&booked.some(overlaps))throw new WidgetError('Для закрытого пакета вся арена должна быть свободна',true);
    if(!input.arenaExclusive&&booked.some(row=>privateIds.includes(row.itemId)&&overlaps(row)))throw new WidgetError('На это время арена уже забронирована целиком',true);
    const itemId=input.arenaExclusive?config.privateRooms[input.format]?.id:itemIds.find(id=>!booked.some(row=>row.itemId===id&&overlaps(row)));
    if(!itemId)throw new WidgetError('Все игровые места на это время заняты',true);
    const fields={id_site:siteId,id_office:String(officeId),['id_item['+officeId+']']:String(itemId),['date['+itemId+']']:input.date,
      hour:String(Number(input.time.slice(0,2))),minute:String(Number(input.time.slice(3))),period_hours:String(Math.floor(input.duration/60)),period_minutes:String(input.duration%60),
      name:input.name,phone:input.phone,email:input.email||'',comment:input.comment,app:'false',rules:'on'};
    let response;
    try{response=await request(new URL('/ru/MBooking/Book',origin),{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8',Referer:'https://za-granyu22.ru/booking/'},body:new URLSearchParams(fields)});}catch{throw new WidgetError('Подтверждение места пока не получено');}
    let data;try{data=await response.json();}catch{throw new WidgetError('Подтверждение места пока не получено');}
    if(!Number.isInteger(data.status)&&!(typeof data.status==='string'&&/^\d+$/.test(data.status)))throw new WidgetError('Неизвестный ответ Booking Widget');
    if(Number(data.status)!==0)throw new WidgetError('Booking Widget не подтвердил выбранное место. Обновите расписание',true);
    return {confirmed:true,itemId};
  }
  return {metadata,books,reserve};
}
