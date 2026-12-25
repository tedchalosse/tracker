'use strict';
// A Stable update is never allowed to end an active or resumable flight.
// Reading an invalid/locked checkpoint is uncertainty, not absence; never erase it.
function reason({flight,flightStarting,recoveryBlocked,readCheckpoint}){
 if(flight||flightStarting)return 'Un vol est en cours de suivi ou de préparation. Installe la mise à jour après ton vol.';
 if(recoveryBlocked)return 'Une sauvegarde de vol doit être vérifiée avant la mise à jour.';
 try{
  const checkpoint=readCheckpoint();
  if(checkpoint)return 'Une sauvegarde de vol est à reprendre ou à clôturer. Installe la mise à jour après ton vol.';
  return 'Une sauvegarde de vol non vérifiable est conservée. Vérifie sa reprise avant la mise à jour.';
 }catch(error){
  if(error?.code==='ENOENT')return '';
  return 'Une sauvegarde de vol non vérifiable est conservée. Vérifie sa reprise avant la mise à jour.';
 }
}
function deferred(pending,blocked){return pending&&pending.version?{...pending,deferred:!!blocked}:null;}
function failed(pending,version){return pending&&pending.version&&pending.version!==version&&!pending.deferred?{version:pending.version}:null;}
module.exports={reason,deferred,failed};
