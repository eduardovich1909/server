'use strict';
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.RegalMapGeometry=factory();})(typeof window==='object'?window:globalThis,function(){
  const finite=n=>Number.isFinite(n)&&Math.abs(n)<=100000;
  const point=p=>p&&[p.x,p.y,p.z].every(finite)&&Number.isSafeInteger(p.dimension)&&p.dimension>=0;
  const validId=id=>typeof id==='string'&&/^[a-zA-Z0-9:_-]{1,64}$/.test(id);
  function validate(points){
    if(!Array.isArray(points)||!points.length||points.length>6)return null;
    const ids=new Set(),dim=points[0]?.dimension,result=[];
    for(const p of points){if(!point(p)||p.dimension!==dim||!validId(p.id)||ids.has(p.id)||typeof p.label!=='string'||p.label.length<1||p.label.length>64)return null;
      ids.add(p.id);result.push({id:p.id,label:p.label,x:p.x,y:p.y,z:p.z,dimension:p.dimension});}
    return result;
  }
  const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
  function fit(points,width,height){
    const checked=validate(points);if(!checked||!Number.isFinite(width)||!Number.isFinite(height)||width<80||height<80)return null;
    const xs=checked.map(p=>p.x),ys=checked.map(p=>p.y);
    const cx=(Math.min(...xs)+Math.max(...xs))/2,cy=(Math.min(...ys)+Math.max(...ys))/2;
    const rx=Math.max(250,(Math.max(...xs)-Math.min(...xs))/2+100),ry=Math.max(250,(Math.max(...ys)-Math.min(...ys))/2+100);
    const bounds={minX:cx-rx,maxX:cx+rx,minY:cy-ry,maxY:cy+ry};
    const scale=Math.min((width-64)/(rx*2),(height-64)/(ry*2));
    return {width,height,cx,cy,scale,minScale:scale,maxScale:scale*8,bounds};
  }
  const project=(v,p)=>({x:(p.x-v.cx)*v.scale+v.width/2,y:(v.cy-p.y)*v.scale+v.height/2});
  const unproject=(v,p)=>({x:(p.x-v.width/2)/v.scale+v.cx,y:v.cy-(p.y-v.height/2)/v.scale});
  function center(v,cx,cy,scale=v.scale){return {...v,cx:clamp(cx,v.bounds.minX,v.bounds.maxX),cy:clamp(cy,v.bounds.minY,v.bounds.maxY),scale};}
  function pan(v,dx,dy){return Number.isFinite(dx)&&Number.isFinite(dy)?center(v,v.cx-dx/v.scale,v.cy+dy/v.scale):v;}
  function zoom(v,factor,cursor){if(!Number.isFinite(factor)||factor<=0||!Number.isFinite(cursor?.x)||!Number.isFinite(cursor?.y))return v;
    const scale=clamp(v.scale*factor,v.minScale,v.maxScale),p=unproject(v,cursor);return center(v,p.x-(cursor.x-v.width/2)/scale,p.y+(cursor.y-v.height/2)/scale,scale);}
  function roadLayer(layer,points){
    if(!layer||!Array.isArray(points))return null;
    const {width,height,minX,maxX,minY,maxY,attribution,sha256}=layer;
    if(![width,height].every(n=>Number.isSafeInteger(n)&&n>=256&&n<=8192)||![minX,maxX,minY,maxY].every(finite)||maxX<=minX||maxY<=minY||
      Math.abs((maxX-minX)/width-(maxY-minY)/height)>1e-8||typeof attribution!=='string'||!attribution.trim()||attribution.length>120||/[\x00-\x1f\x7f]/.test(attribution)||typeof sha256!=='string'||!(/^[a-f0-9]{64}$/).test(sha256))return null;
    if(points.some(p=>!point(p)||p.dimension!==0||p.x<minX||p.x>maxX||p.y<minY||p.y>maxY))return null;
    return {width,height,minX,maxX,minY,maxY,attribution,sha256};
  }
  return {point,validate,fit,project,unproject,pan,zoom,roadLayer};
});
