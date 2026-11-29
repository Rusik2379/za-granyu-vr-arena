'use strict';
// The live adapter talks to the provider on the server. Standalone previews retain its embed.
if(!window.ZG_WIDGET_CONFIG?.managed&&!window.ZG_WIDGET_CONFIG?.externalBookingUrl){
  document.write('<script src="https://booking-widget.ru/includes/js/jq.js"><\/script>');
  document.write('<script src="https://booking-widget.ru/4595dfd3c102e2700d59981e85b478abfdabdb86?inline=1&autoShow=1&hideButtonClose=1&hideButtonOpen=1"><\/script>');
}
