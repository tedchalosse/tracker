'use strict';
const {contextBridge,ipcRenderer}=require('electron');
// Fixture contrôlée locale uniquement : aucune connexion de compte ni envoi.
contextBridge.exposeInMainWorld('afv', {
  on:()=>{},init:()=>new Promise(()=>{}),genGet:async()=>({airports:{}}),wallGet:async()=>null,
  voicePreload:()=>{},trayStatus:()=>{},getAchievements:async()=>[],achievementDiscord:async()=>({enabled:false}),
  liveGet:async()=>({list:[],ready:false}),listLiveries:async()=>({livrees:[]}),hangarGet:async()=>({ok:false}),uaGet:async()=>null,
  operationsGet:()=>ipcRenderer.invoke('operations-test:get'),
  operationsHistory:(reg,limit)=>ipcRenderer.invoke('operations-test:history',reg,limit)
});
