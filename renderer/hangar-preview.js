'use strict';
// Local illustrations are keyed by both registration and aircraft type.
// A specific configured livery image takes precedence; these never alter
// a livery association, hangar data, availability or the server.
(function(root,factory){const api=factory();if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.HangarPreview=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 const photos=Object.freeze({
  'F-HLAV':Object.freeze({type:'A319',src:'assets/identity-envol-a319-f-hlav.webp'}),
  'F-HLAT':Object.freeze({type:'A320',src:'assets/identity-envol-a320.webp'}),
  'F-ATRC':Object.freeze({type:'A320',src:'assets/identity-envol-a320-f-atrc.webp'}),
  'F-ATRI':Object.freeze({type:'A359',src:'assets/identity-prestige-a350.webp'}),
  'F-ATRB':Object.freeze({type:'A359',src:'assets/identity-ecume-a350-f-atrb.webp'}),
  'F-HLAU':Object.freeze({type:'B77W',src:'assets/identity-envol-777.webp'})
 });
 function choose(reg,type,configured){
  const photo=Object.hasOwn(photos,reg)?photos[reg]:null;
  const local=photo?.type===type?photo.src:'';
  const image=typeof configured==='string'?configured.trim():'';
  return {src:image||local,local:!image&&!!local,fallback:image&&image!==local?local:''};
 }
 function failed(image){
  if(!image?.matches?.('img[data-hg-preview]'))return false;
  const container=image.parentElement,label=container?.querySelector('.hg-preview-source'),empty=container?.querySelector('.hg-no-preview');
  if(image.dataset.fallback&&image.dataset.previewLocal!=='true'){
   const safe=Object.values(photos).some(p=>p.src===image.dataset.fallback);
   if(safe){image.dataset.previewLocal='true';image.alt='Illustration de la flotte LAT';if(label){label.hidden=false;label.textContent='Illustration LAT · hors ligne';}image.src=image.dataset.fallback;return true;}
  }
  image.hidden=true;if(label)label.hidden=true;if(empty)empty.hidden=false;return true;
 }
 return {choose,failed,photos};
});
