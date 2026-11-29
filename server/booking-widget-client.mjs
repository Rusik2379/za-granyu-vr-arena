const origin='https://booking-widget.ru';
export class WidgetError extends Error {
  constructor(message, definite=false){super(message);this.definite=definite;}
}
export function createWidgetClient({login,siteNumber=499,siteId='4595dfd3c102e2700d59981e85b478abfdabdb86',officeId='409',itemId='922',transport=fetch}) {
  if(!login)throw new Error('Set BOOKWIDGET_LOGIN');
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
      const item=Object.values(items[officeId]||{}).find(row=>String(row.id)===String(itemId));
      if(!item||String(item.active)!=='1'||Number(item.book_count)!==10||Number(item.timezone)!==7||Number(item.price)!==0||Number(item.sanitary_time)!==0)throw new WidgetError('Проверьте вместимость, часовой пояс и условия арены в Booking Widget');
      const match=script.match(/var BOOKING_WIDGET_TIMETABLE\s*=\s*(\{[^\r\n]*\}),\s*\r?\n/);
      const form=script.match(/\$code\s*=\s*("(?:\\.|[^"\\])*")/);
      if(!match||!form)throw new WidgetError('Изменился формат расписания Booking Widget');
      // Parse JSON literals; never evaluate the remote script on the server.
      const timetable=JSON.parse(match[1])?.[officeId]?.[itemId];
      const html=JSON.parse(form[1]);
      const select=html.match(new RegExp('<select[^>]+id="booking-widget-date-'+itemId+'"[^>]*>([\\s\\S]*?)<\\/select>'));
      if(!timetable||!select)throw new WidgetError('Нет опубликованного расписания арены');
      const dates=[...select[1].matchAll(/<option\b[^>]*value="(\d{4}-\d{2}-\d{2})"/g)].map(match=>match[1]);
      return {itemId:String(itemId),officeId:String(officeId),capacity:10,timezone:'Asia/Barnaul',leadMinutes:Math.max(0,Number(item.stop_book_before)||0)*60,dates,timetable};
    })().catch(error=>{metadataPromise=null;throw error;});
    return metadataPromise;
  }
  async function books(from,till){
    const data=await api('GetBooks',{from,till});
    if(typeof data!=='object'||data===null)throw new WidgetError('Некорректные данные занятости');
    const office=data?.[officeId];
    const item=office?.[itemId];
    if(Array.isArray(data)&&data.length===0)return [];
    if(!office||!item){
      if(Object.keys(data).length===0||(office&&typeof office==='object'&&!Object.hasOwn(office,itemId))||(!Object.hasOwn(data,officeId)&&Object.values(data).every(value=>value&&typeof value==='object')))return [];
      throw new WidgetError('Некорректные данные занятости');
    }
    if(typeof item!=='object')throw new WidgetError('Некорректные данные занятости');
    const result=[];
    for(const [date,rows] of Object.entries(item)){
      if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Array.isArray(rows))throw new WidgetError('Некорректные данные занятости');
      for(const row of rows){
        if(!Array.isArray(row)||!Number.isInteger(Number(row[0]))||!Number.isInteger(Number(row[1]))||Number(row[0])<0||Number(row[0])>=1440||Number(row[1])<1)throw new WidgetError('Некорректные данные занятости');
        const start=Number(row[0]);result.push({date,start:String(Math.floor(start/60)).padStart(2,'0')+':'+String(start%60).padStart(2,'0'),duration:Number(row[1]),quantity:1});
      }
    }
    return result;
  }
  async function reserve(input){
    const fields={id_site:siteId,id_office:String(officeId),['id_item['+officeId+']']:String(itemId),['date['+itemId+']']:input.date,
      hour:String(Number(input.time.slice(0,2))),minute:String(Number(input.time.slice(3))),period_hours:String(Math.floor(input.duration/60)),period_minutes:String(input.duration%60),
      name:input.name,phone:input.phone,email:input.email||'',comment:input.comment,app:'false',rules:'on'};
    let response;
    try{response=await request(new URL('/ru/MBooking/Book',origin),{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8',Referer:'https://za-granyu22.ru/booking/'},body:new URLSearchParams(fields)});}catch{throw new WidgetError('Подтверждение места пока не получено');}
    let data;try{data=await response.json();}catch{throw new WidgetError('Подтверждение места пока не получено');}
    if(!Number.isInteger(data.status)&&!(typeof data.status==='string'&&/^\d+$/.test(data.status)))throw new WidgetError('Неизвестный ответ Booking Widget');
    if(Number(data.status)!==0)throw new WidgetError('Booking Widget не подтвердил выбранное место. Обновите расписание',true);
    return {confirmed:true};
  }
  return {metadata,books,reserve};
}
