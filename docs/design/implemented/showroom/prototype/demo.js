'use strict';
(() => {
  const colors=[
    {id:'graphite',label:'Графит',hex:'#444548'},
    {id:'silver',label:'Серебро',hex:'#bfc0c1'},
    {id:'black',label:'Чёрный',hex:'#1c1c1d'},
    {id:'carmine',label:'Кармин',hex:'#8f171d'},
    {id:'navy',label:'Тёмно-синий',hex:'#212c43'}
  ];
  const entries=[
    {id:'t',trim:'Touring',price:1240000,specs:{speed:290,trunk:38,fuel:65}},
    {id:'r',trim:'Track',price:1580000,specs:{speed:314,trunk:28,fuel:65}}
  ];
  const note=document.getElementById('demo-note'), back=document.getElementById('demo-reopen');
  const stand='Демонстрация · Тестовые данные';
  let index=0,paint='graphite';
  if(new URLSearchParams(location.search).get('light')==='night')document.documentElement.dataset.light='night';
  function draw() {
    window.RegalShowroom.render({
      ...entries[index], open:true, name:'Vanguard R', selectedPaint:paint, paints:colors,
      navigation:{index:index+1,total:entries.length,previous:true,next:true},capabilities:{exit:true,navigate:true,paint:true,configure:true}
    });
  }
  document.addEventListener('regal:showroom:intent',event=>{
    const {action,value,vehicleId}=event.detail||{};
    if(vehicleId!==entries[index].id)return;
    if(action==='navigate' && ['previous','next'].includes(value)) {
      index=(index+(value==='next'?1:entries.length-1))%entries.length;draw();return;
    }
    if(action==='paint' && colors.some(x=>x.id===value)) {
      paint=value;draw();note.textContent=paint==='graphite'?stand:stand+' · Фото не перекрашивается';return;
    }
    if(action==='exit') { window.RegalShowroom.close();back.hidden=false;back.focus(); }
  });
  back.addEventListener('click',()=>{back.hidden=true;draw();document.getElementById('exit').focus();});
  draw();
})();
