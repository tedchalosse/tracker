'use strict';
// Electron GUI fixtures describe an entire UTC duty. Use a deterministic morning
// clock in main/preload/page ONLY for these tests so midnight never spoils the fixture.
function freezeDate(at){
 const RealDate=Date;class FixtureDate extends RealDate{
  constructor(...args){super(...(args.length?args:[at]));}
  static now(){return at;}
 }
 globalThis.Date=FixtureDate;
}
function set(){
 const t=new Date();t.setUTCHours(10,0,0,0);const at=t.getTime();
 process.env.LAT_TEST_FIXTURE_CLOCK=String(at);freezeDate(at);return at;
}
function installFromEnv(bridge){
 const value=process.env.LAT_TEST_FIXTURE_CLOCK;
 if(!value)return;
 const at=Number(value);if(!Number.isFinite(at))throw Error('Invalid test-only UTC clock');
 freezeDate(at);
 bridge.executeInMainWorld({func:freezeDate,args:[at]});
}
module.exports={set,installFromEnv};
