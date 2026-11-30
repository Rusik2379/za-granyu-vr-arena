'use strict';
(() => {
  const config=window.ZG_WIDGET_CONFIG,model=window.ZGWidgetModel;
  if(config.externalBookingUrl){location.replace(config.externalBookingUrl+location.search);return;}
  const managed=config.managed===true;
  const root=document.querySelector('#reservation-root');
  if(!root)return;
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const one=(selector,scope=document)=>scope.querySelector(selector);
  const all=(selector,scope=document)=>[...scope.querySelectorAll(selector)];
  const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Barnaul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const dateLabel=date=>new Date(date+'T12:00:00Z').toLocaleDateString('ru-RU',{timeZone:'Asia/Barnaul',day:'numeric',month:'long',weekday:'short'});
  const fallback=[{id:'game',name:'Одиночная игра',duration:60,description:'Открытый сеанс. Могут присоединиться другие игроки.',shared:true},{id:'team',name:'Командная игра',duration:60,description:'Арена только для вашей компании. До 10 игроков.'},{id:'basic',name:'Праздник базовый',duration:120,description:'Закрытая арена и лаунж-зона. Игры, торт и подарки.'},{id:'maximum',name:'Праздник максимум',duration:180,description:'Больше времени на игры и отдых всей компанией.'}];
  let providerForm=one('#booking-widget-form'),formatIndex=0,players=1,step=0,date='',time='',slots=[],busy=false,confirmed=false,syncing=false;
  let month=today().slice(0,7), formats=[];
  let managedDates=new Map(),managedSlots=[],loadVersion=0,loading=false,activeHour='',requestId=crypto.randomUUID();
  const original={office:one('#booking-widget-offices'),items:all('.booking-widget-item'),dates:all('.booking-widget-date'),hour:one('#booking-widget-time-hours'),minute:one('#booking-widget-time-minutes'),hours:one('#booking-widget-period-hours'),minutes:one('#booking-widget-period-minutes'),name:one('#booking-widget-client-name'),phone:one('#booking-widget-client-phone'),email:one('#booking-widget-client-email'),comment:one('#booking-widget-comment'),submit:one('#booking-widget-submit'),hidden:providerForm?all('input[type=hidden]',providerForm):[],extra:providerForm?all('input,select,textarea',providerForm):[]};
  const nativeChecks=original.extra.filter(input=>input.type==='checkbox').map(input=>{
    const container=input.labels?.[0]||input.parentElement;
    const caption=container?.textContent?.trim()||input.name||'Дополнительные условия сервиса';
    const link=container?.querySelector('a[href]');
    return {input,caption:caption.length<300?caption:'Дополнительные условия сервиса бронирования',href:link?.href};
  });
  for(const office of original.office?.options||[]) {
    const itemSelect=original.items.find(input=>input.id==='booking-widget-office-item-'+office.value);
    for(const item of itemSelect?.options||[]) {
      if(!item.value)continue;
      const data=window.BOOKING_WIDGET_OFFICES?.[office.value]?.[item.value];
      if(!data)continue;
      const inferred=fallback.find(entry=>item.textContent.toLowerCase().includes(entry.name.toLowerCase().split(' ')[0]));
      formats.push({id:item.value,officeId:office.value,name:item.textContent.trim(),duration:Number(data.step)||inferred?.duration||60,description:inferred?.description||'Игру подберём на арене.',shared:inferred?.shared===true,native:true});
    }
  }
  let ready=!managed&&formats.length>0;
  if(!ready)formats=fallback;
  const params=new URLSearchParams(location.search);
  const preferred=params.get('format'),packageName=params.get('package'),duration=Number(params.get('duration'));
  let preferredIndex=formats.findIndex(entry=>entry.name===packageName||entry.id===preferred);
  if(preferredIndex<0&&preferred==='private')preferredIndex=formats.findIndex(entry=>!entry.shared&&entry.duration===60);
  if(preferredIndex<0&&['birthday','corporate'].includes(preferred))preferredIndex=formats.findIndex(entry=>entry.duration===(duration||120));
  if(preferredIndex>=0)formatIndex=preferredIndex;
  let draft;
  try{draft=JSON.parse(sessionStorage.getItem('zg-booking-handoff')||'null');sessionStorage.removeItem('zg-booking-handoff');}catch{}
  if(!providerForm){providerForm=document.createElement('form');providerForm.noValidate=true;}
  providerForm.noValidate=true;
  providerForm.className='reservation-form';
  providerForm.querySelectorAll('style').forEach(node=>node.remove());
  // Reparent the original provider controls so its event listeners and payload stay intact.
  const nativeControls=document.createElement('div');nativeControls.hidden=true;nativeControls.setAttribute('aria-hidden','true');
  const contactControls=new Set([original.name,original.phone,original.email,original.comment]);
  for(const input of original.extra)if(!contactControls.has(input))nativeControls.append(input);
  if(original.submit)nativeControls.append(original.submit);
  providerForm.innerHTML=`${!ready?'<div class="provider-status">Расписание нового виджета пока не опубликовано. Записаться можно <a href="https://za-granyu22.ru/#booking">через действующую форму</a> или по телефону <a href="tel:+79132570033">+7 (913) 257-00-33</a>.</div>':!config.liveSubmission?'<div class="provider-status">Проверяем новый формат записи. Отправка бронирований здесь пока отключена. <a href="https://za-granyu22.ru/#booking">Перейти к действующей форме</a>.</div>':''}
    <section id="reservation-panel-0" role="tabpanel" aria-labelledby="reservation-tab-0" tabindex="-1"><h2>С КЕМ ВЫХОДИШЬ ЗА ГРАНЬ?</h2><p class="step-lead">Приходи один, с друзьями или забронируй арену целиком.</p><fieldset><legend>Формат посещения</legend><div class="format-options">${formats.map((entry,index)=>`<label class="format-option"><input type="radio" name="zg-format" value="${index}" ${index===formatIndex?'checked':''}><span><span class="format-duration">${entry.duration/60} ${entry.duration===60?'час':'часа'}</span><strong>${esc(entry.name)}</strong><small>${esc(entry.description)}</small></span></label>`).join('')}</div></fieldset><div class="players-block"><div><label for="reservation-players">Количество участников</label><p>До 10 игроков одновременно.<br>Игроки от 7 лет.</p></div><div class="players-control"><button type="button" data-players="-1" aria-label="Уменьшить количество участников">−</button><input id="reservation-players" name="zg-players" type="number" min="1" max="10" step="1" value="1" inputmode="numeric"><button type="button" data-players="1" aria-label="Увеличить количество участников">+</button></div></div><p class="format-note" data-format-note></p><div class="reservation-actions"><button type="button" class="reservation-next" data-next="1">Выбрать дату и время</button></div></section>
    <section id="reservation-panel-1" role="tabpanel" aria-labelledby="reservation-tab-1" tabindex="-1" hidden><h2>КОГДА НАЧИНАЕМ?</h2><p class="step-lead">Выбери удобный день и точное время начала. На арене тебя будет ждать готовый к игре сеанс.</p><button type="button" class="date-choice" data-picker-open aria-haspopup="dialog" aria-controls="reservation-picker"><span class="date-choice-icon" aria-hidden="true">▦</span><span><small>Дата и время посещения</small><strong data-picked-label>Выбрать день и время</strong></span><span class="date-choice-change">Выбрать</span></button><div class="visit-choice-note"><strong data-visit-duration></strong><p>Бронируется один сеанс выбранного формата. Игру подберём на арене.</p></div><dialog id="reservation-picker" class="reservation-picker" aria-labelledby="picker-title"><div class="picker-shell"><header class="picker-header"><button type="button" class="picker-back" data-picker-calendar aria-label="Вернуться к календарю" hidden>‹</button><h2 id="picker-title">Дата посещения</h2><button type="button" class="picker-close" data-picker-close aria-label="Закрыть выбор даты и времени">×</button></header><div class="picker-body"><section data-calendar-pane><p class="picker-zone">Барнаул · UTC+7</p><div class="calendar-top"><h3 data-month></h3><div class="calendar-controls"><button type="button" data-month-step="-1" aria-label="Предыдущий месяц">‹</button><button type="button" data-month-step="1" aria-label="Следующий месяц">›</button></div></div><div class="calendar-weekdays" aria-hidden="true">${['ПН','ВТ','СР','ЧТ','ПТ','СБ','ВС'].map(day=>'<span>'+day+'</span>').join('')}</div><div class="calendar-days" role="group" aria-label="Календарь записи"></div><div class="calendar-legend"><span><i></i>Есть сеансы</span><span><i class="is-full"></i>Нет свободного времени</span></div><p class="picker-hint">Выбери день, чтобы посмотреть свободные места и стоимость.</p></section><section data-times-pane hidden><div class="picker-day"><h3 data-date-heading></h3><button type="button" data-picker-calendar>Изменить дату</button></div><div class="picker-players"><span>Количество участников<strong data-picker-players>1 из 10</strong></span><div><button type="button" data-players="-1" aria-label="Уменьшить количество игроков в расписании">−</button><button type="button" data-players="1" aria-label="Увеличить количество игроков в расписании">+</button></div></div><p class="picker-price-note" data-price-note></p><h3 class="picker-group-title">Выбери час</h3><p class="picker-hint">Затем уточни начало: :00, :15, :30 или :45.</p><div class="hour-groups" role="group" aria-label="Часы начала игры"></div><div class="calendar-empty" data-empty hidden></div><div class="quarter-block" data-quarter-block hidden><h3 class="picker-group-title" data-quarter-title>Точное время начала</h3><div class="quarter-times" role="group" aria-label="Точное время с шагом 15 минут"></div><p class="picker-hint">Остаток мест указан на весь сеанс.</p></div><button type="button" class="refresh-widget" data-refresh>Обновить расписание</button></section></div><footer class="picker-footer"><p data-picker-placeholder>Выбери дату и одно время начала.</p><div class="time-selection" data-selection hidden><div><span>Твой сеанс</span><strong data-selection-time></strong></div><strong data-picker-total></strong></div><button type="button" class="picker-apply" data-picker-apply disabled>Выбрать время</button></footer></div></dialog><div class="reservation-actions"><button type="button" data-next="0">Назад</button><button type="button" class="reservation-next" data-next="2">Ввести контакты</button></div></section>
    <section id="reservation-panel-2" role="tabpanel" aria-labelledby="reservation-tab-2" tabindex="-1" hidden><h2>ПОЧТИ В ИГРЕ</h2><p class="step-lead">Оставь контакты для подтверждения записи.</p><div class="mobile-reservation-summary" data-mobile-summary></div><div class="reservation-fields"><label class="reservation-field" data-field="name">Твоё имя</label><label class="reservation-field" data-field="phone">Номер телефона</label><label class="reservation-field full" data-field="email">Email · необязательно</label><label class="reservation-field full" data-field="comment">Пожелания · необязательно</label></div><label class="reservation-consent"><input type="checkbox" name="zg-terms" required><span>Принимаю <a href="../terms/" target="_blank" rel="noopener">пользовательское соглашение</a>, включая возрастные ограничения и правила посещения.</span></label><label class="reservation-consent"><input type="checkbox" name="zg-consent" required><span>Согласен на обработку и передачу контактных данных сервису Booking Widget для оформления записи в соответствии с <a href="../privacy/" target="_blank" rel="noopener">политикой обработки персональных данных</a>.</span></label><div class="reservation-actions"><button type="button" data-next="1">Назад</button><button type="submit" class="reservation-submit">Забронировать игру</button></div></section><p class="reservation-issue" role="alert" data-issue></p><div id="booking-widget-copyright" class="provider-credit">Бронирование: <a href="https://booking-widget.ru/" target="_blank" rel="noopener">Booking Widget</a></div>`;
  providerForm.append(nativeControls);
  for(const key of ['name','phone','email','comment']) {
    let input=original[key];
    if(!input){input=document.createElement(key==='comment'?'textarea':'input');input.name=key;}
    input.id='booking-widget-client-'+key;
    input.setAttribute('aria-label',{name:'Твоё имя',phone:'Номер телефона',email:'Email · необязательно',comment:'Пожелания · необязательно'}[key]);
    if(key==='name'){input.required=true;input.minLength=2;input.maxLength=80;input.autocomplete='given-name';}
    if(key==='phone'){input.type='tel';input.required=true;input.maxLength=24;input.autocomplete='tel';input.dataset.regexp='\\+?[\\d\\s()-]{10,24}';}
    if(key==='email'){input.type='email';input.autocomplete='email';input.maxLength=254;}
    if(key==='comment')input.maxLength=500;
    if(draft&&['name','phone'].includes(key))input.value=String(draft[key]||'');
    one('[data-field="'+key+'"]',providerForm).append(input);
    original[key]=input;
  }
  root.replaceChildren(providerForm);
  const picker=one('.reservation-picker',providerForm);
  let pickerSnapshot=null;
  picker.addEventListener('cancel',event=>{event.preventDefault();closePicker(false);});
  picker.addEventListener('click',event=>{if(event.target===picker&&event.clientX<picker.getBoundingClientRect().left)closePicker(false);});
  if(managed)one('.provider-status',providerForm).textContent='Получаем актуальное расписание арены…';
  for(const {input,caption,href} of nativeChecks){
    const label=document.createElement('label');label.className='reservation-consent';
    if(input.classList.contains('required'))input.required=true;
    const text=document.createElement('span');text.textContent=caption;
    if(href&&/^https?:\/\//.test(href)){const link=document.createElement('a');link.href=href;link.target='_blank';link.rel='noopener';link.textContent=' Прочитать условия';text.append(link);}
    label.append(input,text);one('#reservation-panel-2 .reservation-actions',providerForm).before(label);
  }
  const issue=message=>{one('[data-issue]',providerForm).textContent=message;};
  const selected=()=>formats[formatIndex];
  const token=()=>{let value=localStorage.getItem('zg-wheel-client-v1');if(!/^[a-f0-9]{64}$/.test(value||'')){value=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');localStorage.setItem('zg-wheel-client-v1',value);}return value;};
  async function api(path,body){
    const response=await fetch(config.apiBase+'/'+path,{method:body?'POST':'GET',credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(28000)});
    const value=await response.json();if(!response.ok){const error=new Error(value.message||'Не удалось обновить запись');error.code=value.error;error.httpStatus=response.status;throw error;}return value;
  }
  const nativeItem=()=>original.items.find(input=>input.id==='booking-widget-office-item-'+selected().officeId);
  const nativeDate=()=>original.dates.find(input=>input.id==='booking-widget-date-'+selected().id);
  function change(input,value){if(!input)return;input.value=String(value);if(window.jQuery)window.jQuery(input).trigger('change');else input.dispatchEvent(new Event('change',{bubbles:true}));}
  function legalPlayers(){return !selected().shared||Number.isInteger(players)&&players>=1&&players<=10;}
  const playersLabel=count=>count+' '+(count===1?'игрок':count<5?'игрока':'игроков');
  const bookingParty=entry=>entry.shared?playersLabel(players):'Арена целиком · до 10 игроков';
  const playerParams=()=>selected().shared?{players:String(players)}:{};
  function summary(){
    const entry=selected();
    const slot=managedSlots.find(row=>row.start===time),discount=draft?.promo?.discountPercent||0;
    const price=slot?new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'}).format((slot.priceMinor-Math.round(slot.priceMinor*discount/100))/100):managed?'Выбери время':'Уточним при подтверждении';
    for(const [key,value] of Object.entries({format:entry.name,players:bookingParty(entry),date:date?dateLabel(date):'Пока не выбрана',time:time?time+' — '+model.clock(model.minutes(time)+entry.duration):'Пока не выбраны',price}))one('[data-summary="'+key+'"]').textContent=value;
    one('[data-summary="players"]').previousElementSibling.textContent=entry.shared?'Участники':'Бронирование';
    one('[data-mobile-summary]',providerForm).innerHTML='<strong>'+esc(entry.name)+' · '+esc(bookingParty(entry))+'</strong><span>'+esc(date?dateLabel(date):'Выбери дату')+' · '+esc(time?time+' — '+model.clock(model.minutes(time)+entry.duration):'Выбери время')+'</span><b>'+esc(price)+'</b>';
    one('[data-format-note]',providerForm).textContent=entry.shared?'Общий сеанс: 10 мест на арене. Другие гости могут записаться на это же время.':'Закрытый сеанс для вашей компании до 10 игроков. Один пакет на всю арену, стоимость за компанию.';
    one('.players-block',providerForm).hidden=!entry.shared;
    one('.picker-players',providerForm).hidden=!entry.shared;
    one('#reservation-players',providerForm).disabled=busy||!entry.shared;
    all('[data-players="-1"]',providerForm).forEach(button=>button.disabled=busy||!entry.shared||players<=1);
    all('[data-players="1"]',providerForm).forEach(button=>button.disabled=busy||!entry.shared||players>=10);
    one('[data-next="2"]',providerForm).disabled=busy||loading||!date||!time;
    one('[data-picker-players]',providerForm).textContent=players+' из 10';
    one('[data-price-note]',providerForm).textContent=entry.shared?'Цены ниже — за всех выбранных игроков.':'Цена закрытой арены указана за компанию.';
    one('[data-picked-label]',providerForm).textContent=date&&time?dateLabel(date)+' · '+time+' — '+model.clock(model.minutes(time)+entry.duration):'Выбрать день и время';
    one('.date-choice-change',providerForm).textContent=time?'Изменить':'Выбрать';
    one('[data-visit-duration]',providerForm).textContent=entry.name+' · '+(entry.duration/60)+' '+(entry.duration===60?'час':'часа');
    one('[data-selection]',providerForm).hidden=!time;
    one('[data-picker-placeholder]',providerForm).hidden=!!time;
    one('[data-selection-time]',providerForm).textContent=time?time+' — '+model.clock(model.minutes(time)+entry.duration):'';
    one('[data-picker-total]',providerForm).textContent=time?price:'';
    one('[data-picker-apply]',providerForm).disabled=busy||loading||!time||!slots.includes(time);
    all('[role=tab]').forEach(tab=>{tab.setAttribute('aria-selected',String(Number(tab.dataset.tab)===step));tab.tabIndex=Number(tab.dataset.tab)===step?0:-1;});
  }
  function showStep(next,focus=true){
    if(busy)return;
    issue('');
    if(next>0&&!legalPlayers()){issue('Выбери количество участников от 1 до 10.');return;}
    if(next>1&&(!date||!time)){issue('Сначала выбери дату и время начала.');return;}
    if(picker.open)closePicker(false);
    step=next;
    all('[role=tabpanel]',providerForm).forEach((panel,index)=>panel.hidden=index!==step);
    summary();if(focus){one('#reservation-panel-'+step).focus({preventScroll:true});one('.reservation-tabs').scrollIntoView({block:'start',behavior:'auto'});}
    if(next===1&&!time)openPicker();
  }
  function publishedDates(){return managed?new Set(managedDates.keys()):new Set([...(nativeDate()?.options||[])].filter(option=>!option.disabled&&/^\d{4}-\d{2}-\d{2}$/.test(option.value)&&option.value>=today()).map(option=>option.value));}
  function calendar(){
    const available=publishedDates(),first=new Date(month+'-01T12:00:00Z'),length=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate();
    const gap=(first.getUTCDay()+6)%7;
    one('[data-month]',providerForm).textContent=first.toLocaleDateString('ru-RU',{month:'long',year:'numeric',timeZone:'UTC'});
    one('[data-month-step="-1"]',providerForm).disabled=month<=today().slice(0,7);
    const last=managed?new Date(Date.now()+60*86400000).toLocaleDateString('en-CA',{timeZone:'Asia/Barnaul',year:'numeric',month:'2-digit',day:'2-digit'}):[...available].sort().at(-1);
    one('[data-month-step="1"]',providerForm).disabled=!last||month>=last.slice(0,7);
    one('.calendar-days',providerForm).innerHTML='<span aria-hidden="true"></span>'.repeat(gap)+Array.from({length},(_,index)=>{const day=month+'-'+String(index+1).padStart(2,'0'),known=managedDates.get(day),hasTimes=managed?known?.slots.some(slot=>slot.canBook):available.has(day);return `<button type="button" class="calendar-day${day===today()?' is-today':''}${hasTimes?' has-times':' no-times'}" data-day="${day}" aria-label="${esc(dateLabel(day))}${day===today()?', сегодня':''}${known?hasTimes?', есть свободное время':', нет свободного времени':''}" aria-pressed="${day===date}" ${available.has(day)&&!loading?'':'disabled'}><span>${index+1}</span>${available.has(day)?'<i aria-hidden="true"></i>':''}</button>`;}).join('');
  }
  function workingIntervals(){
    const table=window.BOOKING_WIDGET_TIMETABLE?.[selected().officeId]?.[selected().id];
    if(!table)return [];
    if(Object.hasOwn(table.dates||{},date))return table.dates[date];
    const day=new Date(date+'T12:00:00Z'),weekday=day.getUTCDay()||7,parity=day.getUTCDate()%2?-1:-2;
    return table.days?.[weekday]||table.days?.[parity]||[];
  }
  function loadTimes(){
    if(managed){void loadManaged();return;}
    slots=[];time='';
    if(ready&&date&&original.hour&&original.minute){
      syncing=true;change(nativeDate(),date);
      const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Barnaul',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date()).map(part=>[part.type,part.value]));
      const lead=Math.max(0,Number(window.BOOKING_WIDGET_OFFICES?.[selected().officeId]?.[selected().id]?.stop_book_before)||0)*60;
      const notBefore=date===today()?Number(parts.hour)*60+Number(parts.minute)+lead+1:0;
      const candidates=new Set(model.starts({intervals:workingIntervals(),duration:selected().duration,step:15,notBefore}));
      for(const option of original.hour.options){
        if(option.disabled)continue;
        change(original.hour,option.value);
        for(const minute of original.minute.options){const start=String(Number(option.value)).padStart(2,'0')+':'+String(Number(minute.value)).padStart(2,'0');if(!minute.disabled&&Number(minute.value)%15===0&&candidates.has(start))slots.push(start);}
      }
      syncing=false;
    }
    slots=[...new Set(slots)].sort();
    one('[data-date-heading]',providerForm).textContent=date?dateLabel(date):'Время начала';
    renderSchedule();
    const empty=one('[data-empty]',providerForm);empty.hidden=!!slots.length;
    empty.textContent=!ready?'Расписание пока не опубликовано. Для записи позвони +7 (913) 257-00-33.':!date?'Выбери день в календаре.':'На этот день нет доступного времени. Выбери другую дату или позвони администратору.';
    one('[data-selection]',providerForm).hidden=true;calendar();summary();
  }
  function selectFormat(){
    time='';date='';activeHour='';
    if(managed){date=today();month=date.slice(0,7);void loadManaged();return;}
    if(ready){syncing=true;change(original.office,selected().officeId);change(nativeItem(),selected().id);syncing=false;const dates=[...publishedDates()].sort();if(dates.length){date=dates[0];month=date.slice(0,7);}}
    calendar();loadTimes();summary();
  }
  function selectTime(value){
    if(managed&&!managedSlots.some(row=>row.start===value&&row.canBook))return;
    if(!slots.includes(value))return;
    time=value;activeHour=value.slice(0,2);
    if(!managed){syncing=true;change(original.hour,Number(time.slice(0,2)));change(original.minute,Number(time.slice(3)));syncing=false;if(original.hours)original.hours.value=Math.floor(selected().duration/60);if(original.minutes)original.minutes.value=selected().duration%60;}
    renderSchedule();summary();
  }
  function pickerView(view){
    picker.dataset.view=view;
    one('[data-calendar-pane]',providerForm).hidden=view!=='calendar';
    one('[data-times-pane]',providerForm).hidden=view!=='times';
    one('.picker-back',providerForm).hidden=view==='calendar';
    one('#picker-title',providerForm).textContent=view==='calendar'?'Дата посещения':'Время начала';
    one('[data-picker-apply]',providerForm).hidden=view==='calendar';
    one('.picker-body',providerForm).scrollTop=0;
  }
  function openPicker(){
    if(busy||picker.open)return;
    pickerSnapshot={date,time,month,activeHour,players};
    pickerView(time?'times':'calendar');picker.showModal();calendar();summary();
  }
  function closePicker(apply){
    if(!picker.open)return;
    if(apply&&(!time||!slots.includes(time)||loading))return;
    const previous=pickerSnapshot;pickerSnapshot=null;picker.close();
    if(!apply&&previous){({date,time,month,activeHour,players}=previous);one('#reservation-players').value=players;loadTimes();}
    summary();
  }
  function renderSchedule(){
    const rows=managed?managedSlots:slots.map(start=>({start,canBook:true})),groups=model.hourGroups(rows);
    if(!groups.some(group=>group.hour===activeHour))activeHour=(groups.find(group=>group.available)||groups[0])?.hour||'';
    const rubles=value=>Number.isFinite(value)?new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',maximumFractionDigits:0}).format(value/100):'';
    one('.hour-groups',providerForm).innerHTML=groups.map(group=>{const row=group.slots.find(slot=>slot.canBook)||group.slots[0],counts=group.slots.filter(slot=>slot.canBook).map(slot=>slot.remaining),sameCount=counts.length&&counts.every(count=>count===counts[0]),capacity=(sameCount?'':'до ')+group.maxRemaining+'/10';return `<button type="button" class="hour-group" data-hour="${group.hour}" aria-pressed="${group.hour===activeHour}" aria-label="${group.hour} часов, доступных начал: ${group.available}" ${group.available?'':'disabled'}><span class="hour-group-top"><strong>${group.hour}:00</strong><span>${managed&&selected().shared?group.maxRemaining?capacity:'Занято':group.available?'Свободно':'Занято'}</span></span>${!group.available?'<small>'+(group.maxRemaining?'Недостаточно мест':'Нет мест')+'</small>':''}${row&&Number.isFinite(row.priceMinor)?'<b>'+rubles(row.priceMinor-Math.round(row.priceMinor*(draft?.promo?.discountPercent||0)/100))+'</b>':''}</button>`;}).join('');
    const group=groups.find(group=>group.hour===activeHour);
    one('[data-quarter-block]',providerForm).hidden=!group;
    one('[data-quarter-title]',providerForm).textContent='Уточни время начала';
    one('.quarter-times',providerForm).innerHTML=group?['00','15','30','45'].map(minute=>{const start=activeHour+':'+minute,row=group.slots.find(slot=>slot.start===start);return `<button type="button" class="quarter-time" data-time="${start}" aria-pressed="${start===time}" aria-label="${start}${row&&managed?', свободно '+row.remaining+' из 10':''}" ${row?.canBook?'':'disabled'}><strong>${start}</strong><small>${!row?'Недоступно':managed&&selected().shared?row.remaining+'/10 мест':row.canBook?'Свободно':'Занято'}</small></button>`;}).join(''):'';
    one('[data-date-heading]',providerForm).textContent=date?dateLabel(date):'Время начала';
  }
  document.addEventListener('click',event=>{
    const tab=event.target.closest('[data-tab]');if(tab){showStep(Number(tab.dataset.tab),false);return;}
    const button=event.target.closest('[data-next],[data-players],[data-day],[data-time],[data-hour],[data-month-step],[data-refresh],[data-picker-open],[data-picker-close],[data-picker-calendar],[data-picker-apply]');if(!button||button.disabled||busy)return;
    issue('');
    if(button.hasAttribute('data-picker-open'))openPicker();
    else if(button.hasAttribute('data-picker-close'))closePicker(false);
    else if(button.hasAttribute('data-picker-calendar'))pickerView('calendar');
    else if(button.hasAttribute('data-picker-apply'))closePicker(true);
    else if(button.hasAttribute('data-next'))showStep(Number(button.dataset.next));
    else if(button.hasAttribute('data-players')){players=Math.max(1,Math.min(10,(Number(one('#reservation-players').value)||1)+Number(button.dataset.players)));one('#reservation-players').value=players;summary();if(managed&&ready)void loadManaged();}
    else if(button.dataset.day){date=button.dataset.day;time='';activeHour='';loadTimes();pickerView('times');}
    else if(button.dataset.time)selectTime(button.dataset.time);
    else if(button.dataset.hour){activeHour=button.dataset.hour;if(time&&!time.startsWith(activeHour+':'))time='';renderSchedule();summary();one('[data-quarter-block]',providerForm).scrollIntoView({block:'nearest',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});}
    else if(button.dataset.monthStep){const value=new Date(month+'-01T12:00:00Z');value.setUTCMonth(value.getUTCMonth()+Number(button.dataset.monthStep));month=value.toISOString().slice(0,7);if(managed){date=month+'-01';time='';void loadManaged();}else calendar();}
    else if(button.hasAttribute('data-refresh')){if(managed)void loadManaged(true);else location.reload();}
  });
  providerForm.addEventListener('change',event=>{if(event.target.name==='zg-format'){formatIndex=Number(event.target.value);selectFormat();}else if(event.target.id==='reservation-players'){players=Number(event.target.value);summary();if(managed&&ready&&legalPlayers())void loadManaged();}});
  providerForm.addEventListener('input',event=>{if(event.target.id==='reservation-players'){players=Number(event.target.value);summary();}});
  one('.reservation-tabs').addEventListener('keydown',event=>{const tab=event.target.closest('[role=tab]');if(!tab||!['ArrowRight','ArrowLeft','Home','End'].includes(event.key))return;event.preventDefault();const index=event.key==='Home'?0:event.key==='End'?2:(Number(tab.dataset.tab)+(event.key==='ArrowRight'?1:2))%3;one('[data-tab="'+index+'"]').focus();showStep(index,false);});
  providerForm.addEventListener('submit',event=>{
    if(managed){event.preventDefault();event.stopImmediatePropagation();void submitManaged();return;}
    const reject=message=>{event.preventDefault();event.stopImmediatePropagation();issue(message);};
    if(busy||confirmed){reject('Запрос уже отправлен. Дождись подтверждения.');return;}
    if(step!==2){event.preventDefault();event.stopImmediatePropagation();showStep(Math.min(2,step+1));return;}
    if(!ready||!config.liveSubmission){reject('Новый виджет пока не принимает записи. Используй действующую форму или позвони +7 (913) 257-00-33.');return;}
    if(!legalPlayers()||!slots.includes(time)){reject('Проверь количество участников и выбери доступное время.');return;}
    const seatInput=config.seatField?original.extra.find(input=>input.name===config.seatField):null;
    if(selected().shared&&players>1&&!seatInput){reject('Для записи нескольких игроков позвони +7 (913) 257-00-33.');return;}
    if(seatInput)seatInput.value=selected().shared?players:1;
    if(!providerForm.reportValidity()){event.preventDefault();event.stopImmediatePropagation();return;}
    const phone=original.phone.value.replace(/\D/g,'').replace(/^8/,'7');
    if(!/^79\d{9}$/.test(phone)){reject('Укажи мобильный номер РФ: +7 9XX XXX-XX-XX.');original.phone.focus();return;}
    original.phone.value='+'+phone;
    const extra=original.comment.value;
    original.comment.value=extra+'\n'+bookingParty(selected())+'. Один сеанс: '+date+', '+time+'–'+model.clock(model.minutes(time)+selected().duration)+'. Согласие с условиями посещения и политикой обработки данных подтверждено.';
    busy=true;
    all('.reservation-tabs button').forEach(button=>button.disabled=true);
  },true);
  const previousCallback=window.bookwgt_updateTimeSelect_callback;
  window.bookwgt_updateTimeSelect_callback=(...args)=>{previousCallback?.(...args);if(!syncing&&!busy)loadTimes();};
  const previousSuccess=window.bookwdg_book_success;
  window.bookwdg_book_success=()=>{previousSuccess?.();confirmed=true;busy=false;root.innerHTML='<div class="reservation-success" role="status"><span class="success-check" aria-hidden="true">✓</span><h2>ЗАПИСЬ СОЗДАНА</h2><p>Ждём на арене «За Гранью».<br>Приходи за 15 минут до начала.</p><a href="../">Вернуться на сайт</a></div>';};
  if(window.jQuery)window.jQuery(document).ajaxComplete((_event,xhr,settings)=>{
    if(!busy||settings.url!==providerForm.action)return;
    if(xhr.responseJSON&&xhr.responseJSON.status!==0){busy=false;all('.reservation-tabs button').forEach(button=>button.disabled=false);issue(xhr.responseJSON.message||'Не удалось оформить запись. Проверь выбранное время.');}
    else if(!xhr.responseJSON){issue('Подтверждение пока не получено. Уточни статус записи по телефону +7 (913) 257-00-33 перед повторной отправкой.');}
  });
  async function loadManaged(refresh=false){
    if(!ready||!legalPlayers()||busy)return;
    const version=++loadVersion,oldTime=time;loading=true;time='';managedSlots=[];slots=[];summary();
    one('.quarter-times',providerForm).setAttribute('aria-busy','true');renderSchedule();calendar();one('[data-empty]',providerForm).hidden=false;one('[data-empty]',providerForm).textContent='Обновляем свободные места…';
    const begin=month+'-01'>today()?month+'-01':today(),end=new Date(Date.parse(month+'-01T12:00:00Z'));end.setUTCMonth(end.getUTCMonth()+1);end.setUTCDate(0);
    const days=Math.round((Date.parse(end.toISOString().slice(0,10))-Date.parse(begin))/86400000)+1;
    try{
      const data=await api('availability?'+new URLSearchParams({format:selected().key||selected().id,...playerParams(),date:begin,days:String(days),refresh:refresh?'1':'0'}));
      if(version!==loadVersion)return;
      managedDates=new Map(data.dates.map(day=>[day.date,day]));
      if(!managedDates.has(date))date=[...managedDates.keys()].sort()[0]||begin;
      managedSlots=managedDates.get(date)?.slots||[];slots=managedSlots.filter(row=>row.canBook).map(row=>row.start);
      renderSchedule();
      const empty=one('[data-empty]',providerForm);empty.hidden=managedSlots.length>0;empty.textContent='На этот день нет доступных сеансов. Выбери другую дату.';
      one('[data-date-heading]',providerForm).textContent=dateLabel(date);
      one('[data-selection]',providerForm).hidden=true;
      if(oldTime&&slots.includes(oldTime))selectTime(oldTime);
    }catch(error){if(version===loadVersion){managedDates=new Map();one('[data-empty]',providerForm).hidden=false;one('[data-empty]',providerForm).textContent=error.message;}}
    finally{if(version===loadVersion){loading=false;one('.quarter-times',providerForm).setAttribute('aria-busy','false');calendar();summary();}}
  }
  let enabledControls=[];
  function lock(value){
    busy=value;
    if(value){enabledControls=all('input,select,textarea,button',providerForm).filter(input=>!input.disabled);enabledControls.forEach(input=>input.disabled=true);}
    else enabledControls.forEach(input=>input.disabled=false);
    all('.reservation-tabs button').forEach(button=>button.disabled=value);
  }
  function success(booking){
    confirmed=true;busy=false;sessionStorage.removeItem('zg-widget-pending-v1');
    root.innerHTML=`<div class="reservation-success" tabindex="-1" role="status"><span class="success-check" aria-hidden="true">✓</span><h2>ВЫ ЗАПИСАНЫ!</h2><p>${esc(booking.service)} · ${esc(booking.arenaExclusive?'Арена целиком · до 10 игроков':playersLabel(booking.guests))}</p><p><strong>${esc(new Date(booking.start).toLocaleDateString('ru-RU',{timeZone:'Asia/Barnaul',day:'numeric',month:'long'}))}<br>${new Date(booking.start).toLocaleTimeString('ru-RU',{timeZone:'Asia/Barnaul',hour:'2-digit',minute:'2-digit'})} — ${new Date(booking.end).toLocaleTimeString('ru-RU',{timeZone:'Asia/Barnaul',hour:'2-digit',minute:'2-digit'})}</strong></p><p>Стоимость: ${esc(booking.quote.totalLabel)}${booking.discountPercent?'<br>Бонус −'+booking.discountPercent+'% передан администратору.':''}</p><p>Приходите за 15 минут до начала.</p><details><summary>Номер заявки</summary><code>${esc(booking.requestId)}</code></details><a href="../">Вернуться на сайт</a></div>`;
    one('[role=status]',root).focus();
  }
  async function track(result){
    for(let attempt=0;attempt<90;attempt++){
      if(result.state==='confirmed'){success(result.booking);return;}
      if(['rejected','cancelled'].includes(result.state)){sessionStorage.removeItem('zg-widget-pending-v1');lock(false);requestId=crypto.randomUUID();issue(result.state==='cancelled'?'Прежняя запись отменена в CRM. Обнови расписание и выбери сеанс для новой заявки.':'Время изменилось или запись не принята. Обнови расписание и выбери сеанс ещё раз.');return;}
      if(['partial','uncertain'].includes(result.state)){issue(result.message);return;}
      issue(selected().shared?'Бронируем места: '+result.confirmedSeats+' из '+result.seats+'. Пожалуйста, дождись подтверждения.':'Бронируем арену для вашей компании. Пожалуйста, дождись подтверждения.');
      await new Promise(resolve=>setTimeout(resolve,2000));
      result=await api('status',{requestId:result.requestId,clientToken:token()});
    }
    issue('Запись ещё обрабатывается. Уточни статус у администратора. Номер заявки: '+requestId);
  }
  async function submitManaged(){
    if(busy||confirmed||loading)return;
    if(step!==2){showStep(Math.min(2,step+1));return;}
    if(!ready||!slots.includes(time)||!legalPlayers()){issue('Выбери доступное время и количество участников.');return;}
    if(!providerForm.reportValidity())return;
    const phone=original.phone.value.replace(/\D/g,'').replace(/^8/,'7');if(!/^79\d{9}$/.test(phone)){issue('Укажи мобильный номер РФ: +7 9XX XXX-XX-XX.');original.phone.focus();return;}
    const input={requestId,clientToken:token(),format:selected().key||selected().id,date,time,...(selected().shared?{players}:{}),name:original.name.value,phone:'+'+phone,email:original.email.value,message:original.comment.value,terms:one('[name=zg-terms]',providerForm).checked,consent:one('[name=zg-consent]',providerForm).checked,promoId:draft?.promo?.id||null};
    lock(true);sessionStorage.setItem('zg-widget-pending-v1',requestId);issue('Отправляем заявку…');
    let accepted=false;
    try{const result=await api('create',input);accepted=true;await track(result);}
    catch(error){
      if(!accepted&&error.code){sessionStorage.removeItem('zg-widget-pending-v1');lock(false);requestId=crypto.randomUUID();summary();}
      issue(error.code?error.message:'Подтверждение пока не получено. Не отправляй заявку повторно — уточни статус по телефону +7 (913) 257-00-33. Номер '+requestId);
    }
  }
  async function restorePending(previous){
    requestId=previous;lock(true);
    let result;
    try{result=await api('status',{requestId:previous,clientToken:token()});}
    catch(error){
      if(error.httpStatus===404&&error.code==='REQUEST'){
        sessionStorage.removeItem('zg-widget-pending-v1');requestId=crypto.randomUUID();lock(false);summary();issue('Выбери дату и время для новой записи.');
      }else issue('Не удалось проверить прежнюю заявку. Не отправляй её повторно — уточни статус по телефону +7 (913) 257-00-33. Номер '+previous);
      return;
    }
    try{await track(result);}
    catch{issue('Подтверждение пока не получено. Не отправляй заявку повторно — уточни статус по телефону +7 (913) 257-00-33. Номер '+previous);}
  }
  async function bootManaged(){
    try{
      const data=await api('catalog');formats=data.formats;ready=true;
      const chosen=formats.findIndex(entry=>entry.key===preferred||entry.name===packageName||(preferred==='private'&&entry.key==='team')||(['birthday','corporate'].includes(preferred)&&entry.duration===(duration||120)));
      formatIndex=chosen<0?0:chosen;
      one('.format-options',providerForm).innerHTML=formats.map((entry,index)=>`<label class="format-option"><input type="radio" name="zg-format" value="${index}" ${index===formatIndex?'checked':''}><span><span class="format-duration">${entry.duration/60} ${entry.duration===60?'час':'часа'}</span><strong>${esc(entry.name)}</strong><small>${esc(entry.description)}</small></span></label>`).join('');
      one('.provider-status',providerForm).hidden=true;
      selectFormat();
      const previous=sessionStorage.getItem('zg-widget-pending-v1');if(previous)await restorePending(previous);
    }catch(error){issue(error.message);one('.provider-status',providerForm).textContent='Не удалось получить расписание. Позвони +7 (913) 257-00-33.';}
  }
  window.addEventListener('load',()=>{if(!managed&&!busy&&!confirmed)selectFormat();},{once:true});
  if(managed)void bootManaged();else selectFormat();showStep(0,false);
})();
