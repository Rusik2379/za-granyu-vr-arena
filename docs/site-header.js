'use strict';
(() => {
const venuePhone='+79132570033',venuePhoneLabel='+7 (913) 257-00-33';
const vkCommunity='https://vk.ru/club243080516',maxMessenger='https://max.ru/u/f9LHodD0cOJCPRV-QF5r3uK_DL5Ddtkb9bCnqT7ULpSyhcS5xraVspigP0w';
const paths={'phone': '<path d="m7 3 3 5-3 3c2 3 4 5 7 6l3-3 5 3-2 4C10 22 2 14 3 6Z"/>', 'menu': '<path d="M4 6h16M4 12h16M4 18h16"/>'};
const icon=name=>`<svg class="site-icon icon-${name}" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths[name]}</svg>`;
function brand(){return `<a class="brand" href="/za-granyu-vr-arena/" aria-label="За Гранью — на главную"><img src="/za-granyu-vr-arena/assets/logo-480.webp" srcset="/za-granyu-vr-arena/assets/logo-240.webp 240w, /za-granyu-vr-arena/assets/logo-480.webp 480w" sizes="(max-width: 640px) 190px, 222px" alt="За Гранью — VR-арена" width="600" height="200" decoding="async"></a>`}
function socialLinks(cls=''){return `<div class="social-links ${cls}"><a href="${vkCommunity}" target="_blank" rel="noopener noreferrer" aria-label="ВКонтакте"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M5 9h4c.5 6 2.4 9 4 9V9h4v5c1.8-1.3 3.1-3.1 4-5h4c-1 3.2-3 5.5-5 7 2.5 1.3 4.6 3.8 5.5 7h-4.3c-1-2.3-2.2-3.7-4.2-4.4V23h-1C8.8 23 5.6 18.2 5 9Z" fill="currentColor" stroke="none"/></svg><span>ВКонтакте</span></a><a href="${maxMessenger}" target="_blank" rel="noopener noreferrer" aria-label="Написать в MAX"><img class="max-logo" src="/za-granyu-vr-arena/assets/max-logo.png" alt="" width="32" height="32" aria-hidden="true"><span>MAX</span></a></div>`}
function render(page="home"){return `<header class="header"><div class="wrap header-inner">${brand()}<nav class="desktop-nav" aria-label="Главное меню"><a href="/za-granyu-vr-arena/#games">Игры</a><a href="/za-granyu-vr-arena/#events" class="${['birthday','corporate'].includes(page)?'active':''}">Праздники</a><a href="/za-granyu-vr-arena/#prices">Цены</a><a href="/za-granyu-vr-arena/#contacts">Контакты</a></nav>${socialLinks('header-socials')}<div class="header-contact"><a href="tel:${venuePhone}">${venuePhoneLabel}</a><span>Красноармейский, 51а · ТЦ «Гулливер»</span></div><a class="btn" href="/za-granyu-vr-arena/booking/">Забронировать</a><a class="icon-btn header-phone" href="tel:${venuePhone}" aria-label="Позвонить в VR-арену">${icon('phone')}</a><button class="icon-btn menu-toggle" aria-label="Открыть меню" aria-expanded="false" data-action="menu">${icon('menu')}</button></div></header><nav class="mobile-nav" aria-label="Мобильное меню"><a href="/za-granyu-vr-arena/#games">Игры</a><a href="/za-granyu-vr-arena/#prices">Цены и форматы</a><a href="/za-granyu-vr-arena/birthday/">Дни рождения</a><a href="/za-granyu-vr-arena/corporate/">Корпоративы</a><a href="/za-granyu-vr-arena/#contacts">Контакты</a><a class="btn" href="/za-granyu-vr-arena/booking/">Забронировать игру</a><small>Барнаул · Ежедневно 10:00–22:00<br>Красноармейский, 51а · ТЦ «Гулливер»</small></nav>`}
window.ZGSiteHeader=Object.freeze({render,brand,socialLinks});
const mount=document.querySelector('[data-site-header]');
if(mount){
 mount.innerHTML=render('booking');
 const toggle=mount.querySelector('.menu-toggle'),nav=mount.querySelector('.mobile-nav');
 function close(){nav.classList.remove('open');toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-label','Открыть меню');document.body.classList.remove('locked');}
 mount.addEventListener('click',event=>{
  if(event.target.closest('.menu-toggle')){const open=nav.classList.toggle('open');toggle.setAttribute('aria-expanded',String(open));toggle.setAttribute('aria-label',open?'Закрыть меню':'Открыть меню');document.body.classList.toggle('locked',open);}
  if(event.target.closest('.mobile-nav a'))close();
  const link=event.target.closest('a[href]');if(link&&new URL(link.href).pathname===location.pathname&&location.pathname.endsWith('/booking/')){event.preventDefault();close();document.getElementById('main').scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});}
 });
 document.addEventListener('keydown',event=>{if(event.key==='Escape'&&nav.classList.contains('open')){close();toggle.focus();}});
}
})();
