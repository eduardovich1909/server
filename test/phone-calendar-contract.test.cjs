'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {calendarFromWorld}=require('../client_packages/regal/phone/calendar-contract');
const world=date=>JSON.stringify({date});
test('calendar derives exact Gregorian month and Monday-first weekday from confirmed world date only',()=>{
 const c=calendarFromWorld(world('26.12.2013'));
 assert.deepEqual({year:c.year,month:c.month,day:c.day,weekday:c.weekday,daysInMonth:c.daysInMonth,firstWeekday:c.firstWeekday,currentIndex:c.currentIndex},
  {year:2013,month:12,day:26,weekday:3,daysInMonth:31,firstWeekday:6,currentIndex:31});
 assert.deepEqual(c.cells.slice(0,7),[null,null,null,null,null,null,1]);
 assert.equal(c.cells[c.currentIndex],26);assert.equal(c.cells.length,42);
 assert.ok(Object.isFrozen(c)&&Object.isFrozen(c.cells));
});
test('leap centuries, early years, boundaries and changes are deterministic',()=>{
 const leap=calendarFromWorld(world('29.02.2000'));assert.equal(leap.daysInMonth,29);assert.equal(leap.weekday,1);
 const ordinary=calendarFromWorld(world('28.02.1900'));assert.equal(ordinary.daysInMonth,28);
 assert.equal(calendarFromWorld(world('01.01.0001')).weekday,0);
 assert.equal(calendarFromWorld(world('31.12.9999')).weekday,4);
 const old=calendarFromWorld(world('31.12.2013')),next=calendarFromWorld(world('01.01.2014'));
 assert.equal(old.weekday,1);assert.equal(next.weekday,2);assert.equal(next.day,1);assert.equal(next.month,1);
 assert.equal(old.month,12);assert.equal(old.cells[old.currentIndex],31);
});
test('unknown, malformed and non-Gregorian native dates never invent grid data',()=>{
 for(const raw of [undefined,null,'{}','{"clock":"03:30"}','{"weather":"clear"}','{"date":"31.02.2024"}',world('29.02.1900'),world('31.04.2026'),world('00.01.2026'),world('01.01.0000'),world('01.13.2026'),world('01.01.10000'),world('1.01.2026'),world('01.01.2026\n'),'{"date":"26.12.2013","weather":"invented"}', '{"date":"26.12.2013","source":"wall-clock"}'])assert.equal(calendarFromWorld(raw),null);
 const c=calendarFromWorld(JSON.stringify({date:'01.02.2021',clock:'23:59',weather:'rain'}));assert.equal(c.cells.length,28);assert.deepEqual(c.cells,[...Array(28)].map((_,i)=>i+1));
});

test('shared world wire rejects impossible Gregorian dates; valid leap date is accepted',()=>{
 const {parseWorld}=require('../client_packages/regal/phone/state-wire');
 assert.equal(parseWorld(world('31.02.2024')),null);assert.equal(parseWorld(world('29.02.1900')),null);
 assert.deepEqual(parseWorld(world('29.02.2000')),{date:'29.02.2000'});
});
