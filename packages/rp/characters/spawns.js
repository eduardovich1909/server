'use strict';
const spots=new Map([
  ['airport',Object.freeze({label:'Аэропорт Лос-Сантоса',hint:'Точка прибытия',x:-1037.9,y:-2737.7,z:20.2})],
  ['legion',Object.freeze({label:'Площадь Легиона',hint:'Центр города',x:195.17,y:-933.82,z:30.69})]
]);
function publicPoints() {
  return Array.from(spots,([id,{label,hint}])=>({id,label,hint}));
}
module.exports={publicPoints,has:id=>typeof id==='string' && spots.has(id),position:id=>spots.get(id ?? 'airport')};
