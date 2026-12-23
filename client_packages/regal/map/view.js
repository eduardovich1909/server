'use strict';
(function(){
  const G=window.RegalMapGeometry;
  function create(host,onSelect,onLayer=()=>{}){
    if(!G||!host)return null;
    const make=(tag,cls)=>{const n=document.createElement(tag);n.className=cls;return n;};
    const viewport=make('div','regal-map-viewport'),grid=document.createElementNS('http://www.w3.org/2000/svg','svg');
    grid.setAttribute('class','regal-map-grid');grid.setAttribute('aria-hidden','true');
    const lines=document.createElementNS('http://www.w3.org/2000/svg','path');grid.append(lines);
    const raster=make('img','regal-map-raster');raster.hidden=true;raster.alt='';raster.draggable=false;
    const markers=make('div','regal-map-markers'),controls=make('div','regal-map-controls'),scaleLabel=make('small','regal-map-scale');
    const makeControl=(text,label,handler)=>{const b=make('button','regal-map-control');b.type='button';b.textContent=text;b.setAttribute('aria-label',label);b.addEventListener('click',handler);controls.append(b);return b;};
    let pts=[],selection=null,player=null,view=null,signature='',drag=null,labels={},nodes=new Map(),layer=null,loaded=false;
    const showLayer=()=>{raster.hidden=!loaded;onLayer(loaded?layer:null);};
    function updateLayer(next){
      if(JSON.stringify(next)===JSON.stringify(layer)){showLayer();return;}
      layer=next;loaded=false;raster.removeAttribute('src');showLayer();
      if(next){const url='../map/authorized-map.png?'+next.sha256;
        raster.onload=()=>{if(layer!==next||!raster.getAttribute('src')||raster.naturalWidth!==next.width||raster.naturalHeight!==next.height)return;loaded=true;showLayer();draw();};
        raster.onerror=()=>{if(layer===next){loaded=false;showLayer();}};raster.src=url;}
    }
    function draw(){
      if(!view||host.hidden)return;
      const {width:w,height:h}=view,top=G.unproject(view,{x:0,y:0}),bottom=G.unproject(view,{x:w,y:h});
      grid.setAttribute('viewBox','0 0 '+w+' '+h);
      const step=[25,50,100,200,500,1000,2000,5000,10000,20000].find(n=>n*view.scale>=38)||50000;
      let d='';
      for(let x=Math.ceil(top.x/step)*step;x<=bottom.x;x+=step){const q=G.project(view,{x,y:0});d+='M'+q.x.toFixed(2)+' 0V'+h+' ';}
      for(let y=Math.ceil(bottom.y/step)*step;y<=top.y;y+=step){const q=G.project(view,{x:0,y});d+='M0 '+q.y.toFixed(2)+'H'+w+' ';}
      lines.setAttribute('d',d);scaleLabel.textContent=step>=1000?(step/1000).toLocaleString('ru-RU')+' км':step+' м';scaleLabel.style.width=Math.max(38,step*view.scale)+'px';
      if(loaded&&layer){const q=G.project(view,{x:layer.minX,y:layer.maxY});raster.style.left=q.x+'px';raster.style.top=q.y+'px';raster.style.width=(layer.maxX-layer.minX)*view.scale+'px';raster.style.height=(layer.maxY-layer.minY)*view.scale+'px';}
      const all=[...pts,...(player?[player]:[])];
      for(const p of all){
        const b=nodes.get(p.id),q=G.project(view,p);
        const overlap=all.filter(a=>a.x===p.x&&a.y===p.y),offset=(overlap.findIndex(a=>a.id===p.id)-(overlap.length-1)/2)*28;
        const x=q.x+offset,y=q.y;
        b.style.left=x+'px';b.style.top=y+'px';b.hidden=x<12||y<12||x>w-12||y>h-12;
        if(p.id!=='__player'){b.setAttribute('aria-pressed',String(p.id===selection));b.classList.toggle('is-selected',p.id===selection);}
      }
      host.dataset.zoom=(view.scale/view.minScale).toFixed(2);
      plus.disabled=view.scale>=view.maxScale;minus.disabled=view.scale<=view.minScale;
    }
    function fit(){if(!pts.length)return false;const width=viewport.clientWidth,height=viewport.clientHeight;
      view=G.fit([...pts,...(player?[player]:[])],width,height);if(!view)return false;draw();return true;}
    const centered=()=>({x:view.width/2,y:view.height/2});
    const plus=makeControl('+','Приблизить',()=>{if(view){view=G.zoom(view,1.5,centered());draw();}});
    const minus=makeControl('−','Отдалить',()=>{if(view){view=G.zoom(view,1/1.5,centered());draw();}});
    makeControl('↺','Показать все точки',fit);
    viewport.append(grid,raster,markers,controls,scaleLabel);host.append(viewport);
    function locate(e){const r=viewport.getBoundingClientRect();return {x:(e.clientX-r.left)*viewport.clientWidth/r.width,y:(e.clientY-r.top)*viewport.clientHeight/r.height};}
    viewport.addEventListener('wheel',e=>{if(!view)return;e.preventDefault();view=G.zoom(view,e.deltaY<0?1.25:0.8,locate(e));draw();},{passive:false});
    viewport.addEventListener('pointerdown',e=>{if(!view||e.button!==0||e.target.closest('button'))return;drag={id:e.pointerId,at:locate(e)};viewport.setPointerCapture(e.pointerId);viewport.classList.add('dragging');});
    viewport.addEventListener('pointermove',e=>{if(!view||drag?.id!==e.pointerId)return;const next=locate(e);view=G.pan(view,next.x-drag.at.x,next.y-drag.at.y);drag.at=next;draw();});
    function end(e){if(drag?.id!==e.pointerId)return;drag=null;viewport.classList.remove('dragging');}
    for(const ev of ['pointerup','pointercancel','lostpointercapture'])viewport.addEventListener(ev,end);
    window.addEventListener('resize',()=>{if(!host.hidden&&pts.length)fit();});
    function clear(){updateLayer(null);host.hidden=true;view=null;signature='';pts=[];player=null;nodes.clear();markers.replaceChildren();}
    function set(points,selected,local,shortLabels={},road=null){
      const valid=G.validate(points);if(!valid||valid.some(p=>p.id==='__player')){clear();return false;}
      const here=G.point(local)&&local.dimension===valid[0].dimension&&valid.length<6?{id:'__player',label:'Вы',x:local.x,y:local.y,z:local.z,dimension:local.dimension}:null;
      selection=selected;labels=shortLabels;updateLayer(G.roadLayer(road,[...valid,...(here?[here]:[])]));
      const sig=JSON.stringify([valid,here,labels]);
      host.hidden=false;
      if(sig!==signature){signature=sig;pts=valid;player=here;markers.replaceChildren();nodes.clear();view=null;
        for(const p of [...pts,...(player?[player]:[])]){
          const b=make(p.id==='__player'?'span':'button',p.id==='__player'?'regal-map-player':'regal-map-marker');
          b.setAttribute('aria-label',p.label);b.title=p.label;b.textContent=p.id==='__player'?'':(labels[p.id]||'•');b.classList.toggle('is-label',b.textContent.length>3);
          if(p.id!=='__player'){b.type='button';b.addEventListener('click',()=>onSelect(p.id));}
          markers.append(b);nodes.set(p.id,b);
        }
      }
      if(!view){if(!fit()){clear();return false;}}else draw();
      return true;
    }
    return {set,clear,reset:fit};
  }
  window.RegalMapView={create};
})();
