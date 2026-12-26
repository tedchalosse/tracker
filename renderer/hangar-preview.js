'use strict';
// Local illustrations are keyed by both registration and aircraft type.
// A specific configured livery image normally takes precedence; explicitly
// superseded legacy cover URLs are replaced by the corresponding approved
// local illustration. These never alter
// a livery association, hangar data, availability or the server.
(function(root,factory){const api=factory();if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.HangarPreview=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 const photos=Object.freeze({
  'F-HLAV':Object.freeze({type:'A319',src:'assets/identity-envol-a319-f-hlav.webp'}),
  'F-HLAT':Object.freeze({type:'A320',src:'assets/identity-envol-a320.webp'}),
  'F-ATRC':Object.freeze({type:'A320',src:'assets/identity-envol-a320-f-atrc.webp'}),
  'F-ATRI':Object.freeze({type:'A359',src:'assets/identity-prestige-a350.webp'}),
  'F-ATRB':Object.freeze({type:'A359',src:'assets/identity-ecume-a350-f-atrb.webp'}),
  'F-HLAU':Object.freeze({type:'B77W',src:'assets/identity-envol-fhlau-107.webp'}),
  'F-HLAW':Object.freeze({type:'B38M',src:'assets/identity-envol-fhlaw-108.webp'})
 });
 // The former catalogue's two 777 covers are legacy illustrations, not
 // evidence of the installed livery. These exact IDs/URLs are the only
 // superseded non-current covers; explicit personal/custom images still win.
 const legacy777=new Set([
  'assets/livrees/lat-b77w-fhlau.jpg','assets/livrees/lat-b77w-fhlau-oiseau.jpg',
  'https://raw.githubusercontent.com/air-france-virtuel/tracker/livrees-fichiers/lat-b77w-fhlau.jpg',
  'https://raw.githubusercontent.com/air-france-virtuel/tracker/livrees-fichiers/lat-b77w-fhlau-oiseau.jpg',
  'https://raw.githubusercontent.com/tedchalosse/tracker/livrees-fichiers/lat-b77w-fhlau.jpg',
  'https://raw.githubusercontent.com/tedchalosse/tracker/livrees-fichiers/lat-b77w-fhlau-oiseau.jpg'
 ]);
 const exactBundled=Object.freeze({
  'F-HLAU':'https://raw.githubusercontent.com/tedchalosse/tracker/579e141581b22026924e34f7f3970f2264c1a753/lat-b77w-envol-fhlau-1.0.7.webp',
  'F-HLAW':'https://raw.githubusercontent.com/tedchalosse/tracker/6a086b4f0b9af66d0e11db3ea92bf2a6c03402a9/lat-b38m-envol-fhlaw-1.0.8.webp'
 });
 function choose(reg,type,configured,liveryId){
  const photo=Object.hasOwn(photos,reg)?photos[reg]:null;
  const local=photo?.type===type?photo.src:'';
  const image=typeof configured==='string'?configured.trim():'';
  const legacy=reg==='F-HLAU'&&type==='B77W'&&(legacy777.has(image)||['lat-b77w-fhlau','lat-b77w-oiseau'].includes(liveryId));
  const bundled=!!local&&image===exactBundled[reg];
  if(local&&(!image||legacy||bundled||image===local))return {src:local,local:true,fallback:''};
  return {src:image,local:false,fallback:image&&image!==local?local:''};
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
