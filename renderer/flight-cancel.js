(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.FlightCancellation=api;})(typeof globalThis==='object'?globalThis:this,function(){
'use strict';
const labels=Object.freeze({SIMULATEUR:'Problème de simulateur ou d’avion',CONNEXION:'Problème de connexion',METEO:'Météo / brouillard',IMPREVU:'Imprévu ou manque de temps',AUTRE:'Autre motif'});
const validCode=code=>typeof code==='string'&&Object.prototype.hasOwnProperty.call(labels,code);
function reason(code,detail){
 if(!validCode(code)||typeof detail!=='string'||detail.length>160||/[\u0000-\u001f\u007f]/.test(detail))return null;
 const note=detail.trim().replace(/\s+/g,' ');
 if(code==='AUTRE'&&(note.length<4||!/[\p{L}\p{N}]/u.test(note)))return null;
 return {code,detail:note};
}
return Object.freeze({labels,reason});
});
