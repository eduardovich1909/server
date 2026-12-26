'use strict';
// Pure read-only projection. No clock, Date API, timers, storage or events.
(function(){
 const {parseWorld,daysInMonth:monthLength}=typeof module==='object'&&module.exports?require('./state-wire'):window.regalPhoneStateWire;
 function calendarFromWorld(raw){
  const sample=parseWorld(raw);
  if(!sample?.date)return null;
  const day=Number(sample.date.slice(0,2)),month=Number(sample.date.slice(3,5)),year=Number(sample.date.slice(6));
  const daysInMonth=monthLength(year,month);
  const previous=year-1;
  let daysBefore=365*previous+Math.floor(previous/4)-Math.floor(previous/100)+Math.floor(previous/400);
  for(let i=1;i<month;i++)daysBefore+=monthLength(year,i);
  // Proleptic Gregorian 0001-01-01 was Monday. 0=Monday ... 6=Sunday.
  const firstWeekday=daysBefore%7,currentIndex=firstWeekday+day-1,weekday=currentIndex%7;
  const cells=Array(Math.ceil((firstWeekday+daysInMonth)/7)*7).fill(null);
  for(let i=1;i<=daysInMonth;i++)cells[firstWeekday+i-1]=i;
  return Object.freeze({year,month,day,weekday,daysInMonth,firstWeekday,currentIndex,cells:Object.freeze(cells)});
 }
 const api=Object.freeze({calendarFromWorld});
 if(typeof module==='object'&&module.exports)module.exports=api;
 else window.regalPhoneCalendar=api;
})();
