'use strict';
// Shared display-only GTA date for native HUD, phone Calendar and CEF wire.
// No wall-clock date, timezone, locale coercion or network request.
(function(){
 function daysInMonth(year,month){
  if(!Number.isInteger(year)||year<1||year>9999||!Number.isInteger(month)||month<1||month>12)return 0;
  const leap=year%4===0&&(year%100!==0||year%400===0);
  return [31,leap?29:28,31,30,31,30,31,31,30,31,30,31][month-1];
 }
 function validWorldDate(v){
  if(typeof v!=='string'||v.length!==10||!/^(0[1-9]|[12][0-9]|3[01])\.(0[1-9]|1[0-2])\.[0-9]{4}$/.test(v))return false;
  return Number(v.slice(0,2))<=daysInMonth(Number(v.slice(6)),Number(v.slice(3,5)));
 }
 function readWorldDate(game){
  // GTA native clock month is zero-based. Identical getters to Calendar.
  try{
   const c=game.clock,d=c.getDayOfMonth(),m=c.getMonth(),y=c.getYear();
   if(Number.isInteger(d)&&d>=1&&d<=31&&Number.isInteger(m)&&m>=0&&m<=11&&Number.isInteger(y)&&y>=1&&y<=9999){
    const date=String(d).padStart(2,'0')+'.'+String(m+1).padStart(2,'0')+'.'+String(y).padStart(4,'0');
    if(validWorldDate(date))return date;
   }
  }catch(_){}
 }
 const api=Object.freeze({daysInMonth,validWorldDate,readWorldDate});
 if(typeof module==='object'&&module.exports)module.exports=api;
 else window.regalWorldDate=api;
})();
