'use strict';
(function(root){
  const point=p=>p&&Number.isFinite(p.lat)&&Number.isFinite(p.lon)&&Math.abs(p.lat)<=90&&Math.abs(p.lon)<=180;
  const text=v=>typeof v==='string'?v.trim().toUpperCase():'';
  const runway=v=>/^(?:0[1-9]|[12]\d|3[0-6])[LRC]?$/.test(text(v))?text(v):'';
  const proc=v=>/^[A-Z0-9]{2,12}$/.test(text(v))?text(v):'';
  const age=(at,now,max)=>Number.isFinite(at)&&now>=at&&now-at<=max;
  const nm=(a,b)=>{const k=Math.PI/180,x=Math.sin((a.lat-b.lat)*k/2)**2+Math.cos(a.lat*k)*Math.cos(b.lat*k)*Math.sin((a.lon-b.lon)*k/2)**2;return 3440.065*2*Math.asin(Math.sqrt(Math.min(1,Math.max(0,x))));};
  function same(p,row){return !!p&&!p.demo&&Number.isFinite(p.generatedAt)&&p.generatedAt>0&&row?.generatedAt===p.generatedAt&&
    !!text(p.callsign)&&text(p.callsign)===text(row.callsign)&&!!text(p.origin?.icao)&&text(p.origin.icao)===text(row.origin)&&!!text(p.destination?.icao)&&text(p.destination.icao)===text(row.dest);}
  function assignment(p,packet,at){
    if(!packet||packet.app!=='ATC'||packet.schema!==1)return {code:'offline',at};
    const fields=['departure','arrival','departureUnavailable','arrivalUnavailable'];
    const rows=fields.filter(k=>packet[k]!=null);if(!rows.length)return {code:'waiting',at};
    if(rows.some(k=>!same(p,packet[k])))return {code:'mismatch',at};
    if(rows.some(k=>!runway(packet[k].rwy))||(packet.arrival&&!['expected','approach','landing'].includes(packet.arrival.status))||
      (packet.departure&&packet.departureUnavailable)||(packet.arrival&&packet.arrivalUnavailable))return {code:'invalid',at};
    const info={code:'ok',at,generatedAt:p.generatedAt};
    for(const k of rows){const a=packet[k];info[k]={rwy:runway(a.rwy),sid:proc(a.sid),star:proc(a.star),status:a.status};}
    return info;
  }
  function taxi(plan,packet,side,own,assigned,at){
    if(!packet||packet.app!=='ATC'||packet.schema!==1||packet.source!=='msfs'||!same(plan,packet)||own?.onGround!==true||!point(own)||!['dep','arr'].includes(side))return null;
    const dep=side==='dep',airport=dep?plan.origin:plan.destination;
    if(!point(airport)||nm(own,airport)>4.4)return null;
    const anchor=dep?packet.threshold:packet.standPos,pts=packet.points;
    if(!point(anchor)||nm(anchor,airport)>5||!Array.isArray(pts)||pts.length<(dep?2:1)||pts.length>500||pts.some(p=>!point(p)||nm(p,airport)>5))return null;
    if(!Array.isArray(packet.names)||packet.names.length!==pts.length-1||packet.names.some(n=>typeof n!=='string'||n.length>80))return null;
    if(dep&&(!assigned?.departure||runway(packet.rwy)!==assigned.departure.rwy||typeof packet.holdingConfirmed!=='boolean'||nm(anchor,pts.at(-1))>0.87))return null;
    if(dep){
      if(!Array.isArray(packet.via)||!packet.via.length||packet.via.length>500)return null;
      const via=packet.via.map(v=>v?.twy&&!v.rwy?text(v.twy):v?.rwy&&runway(v.rwy)&&!v.twy?'PISTE '+runway(v.rwy):null);
      const names=packet.names.map(text).filter(Boolean).filter((n,i,a)=>i===0||n!==a[i-1]);
      if(via.some(v=>!v)||JSON.stringify(via)!==JSON.stringify(names))return null;
    }
    // Arrival endpoint only exists while parking; no claim of runway assignment.
    if(!dep&&(!assigned||assigned.code!=='ok'||assigned.arrivalUnavailable||typeof packet.standLinked!=='boolean'||!/^[-A-Z0-9]{1,12}$/.test(text(packet.stand))||nm(anchor,pts.at(-1))>(packet.standLinked?0.002:0.085)))return null;
    const ways=Array.isArray(packet.ways)?packet.ways.filter(w=>['rwy','twy','lane'].includes(w?.k)&&Array.isArray(w.g)&&w.g.length===2&&w.g.every(a=>Array.isArray(a)&&a.length===2&&point({lat:a[0],lon:a[1]})&&nm({lat:a[0],lon:a[1]},airport)<5)).slice(0,240):[];
    return {side,at,points:pts,ways,anchor,rwy:dep?packet.rwy:null,stand:dep?null:packet.stand,complete:dep?packet.holdingConfirmed:packet.standLinked};
  }
  function observation(data,center,now){
    if(data?.status!=='ok'||!point(data.center)||!point(center)||nm(data.center,center)>5||!age(data.observedAt,now,150000))return [];
    return (Array.isArray(data.aircraft)?data.aircraft:[]).filter(a=>point(a)&&/^[a-f0-9]{6}$/i.test(a.id)&&/^[A-Z0-9]{2,10}$/.test(a.callsign)&&age(a.at,now,150000));
  }
  const api={assignment,taxi,observation,age,same,nm};if(typeof module!=='undefined')module.exports=api;else root.MapSync=api;
})(globalThis);
