'use strict';
// Shared pure geometry contract. The numbers are conservative locality
// bounds, not a claim about GTA geometry, vehicle dimensions or clear sight.
const id=v=>typeof v==='string'&&/^[a-z][a-z0-9_-]{0,31}$/.test(v);
const keys=(v,expected)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===expected.length&&expected.every(k=>Object.prototype.hasOwnProperty.call(v,k));
const point=(p,extra=[])=>keys(p,['x','y','z','dimension',...extra])&&p.dimension===0&&[p.x,p.y,p.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000);
const range=(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max;
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const xy=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
function normalizeScene(raw,dealer){
 if(!dealer||!id(dealer.id)||!point(dealer.point)||!keys(raw,['id','preview','camera','target'])||raw.id!==dealer.id)return null;
 const {preview,camera,target}=raw,origin=dealer.point;
 if(!point(preview,['heading'])||!point(camera,['fov'])||!point(target)||(!Number.isFinite(preview.heading)||preview.heading<0||preview.heading>=360)||!range(camera.fov,25,65))return null;
 if(!range(distance(preview,origin),8,18)||xy(preview,origin)<7.5||Math.abs(preview.z-origin.z)>3||
    !range(distance(camera,preview),4,14)||xy(camera,preview)<3.5||Math.abs(camera.z-preview.z)>6||
    !range(distance(camera,origin),5,28)||distance(target,preview)>2.5||distance(camera,target)<3)return null;
 const clean=(p,extra={})=>Object.freeze({x:p.x,y:p.y,z:p.z,dimension:0,...extra});
 return Object.freeze({id:dealer.id,preview:clean(preview,{heading:preview.heading}),camera:clean(camera,{fov:camera.fov}),target:clean(target)});
}
module.exports={normalizeScene};
