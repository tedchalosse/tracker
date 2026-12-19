'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { Liveries, CATALOGUE_URL } = require('../src/liveries');
const { livrees } = require('../src/data/livrees.json');
const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'lat-envol-'));
const com = path.join(root, 'Community');
const id = 'lat-a320-iae-envol-fatrc';
const digest = createHash('sha256');
const archive = '4988393807fc53e43bbf99b5c23c6f5cef9894674855adb92cb5b60e42764cbb';
const bundled = livrees.filter(l => l.id !== id);
const seen = [];
const local = process.argv.includes('--local');
const direct = process.argv.includes('--direct');
const repo = 'https://raw.githubusercontent.com/tedchalosse/tracker/';
const prefix = repo + '9828ef0d5b57c4ad68a0370d93341a60b492492e/lat-a320-iae-envol-1.1.3.';
async function request(url, options) {
  const cat = url.startsWith(CATALOGUE_URL + '?');
  assert(cat || url.startsWith(prefix), 'Unexpected asset URL');
  if (cat && direct) url = url.replace('/air-france-virtuel/', '/tedchalosse/');
  let response;
  if (local) {
    response = new Response(fs.readFileSync(cat ? 'catalogue.json' : path.join('assets', path.basename(url))));
  } else {
    response = await fetch(url, options || { signal: AbortSignal.timeout(60000) });
  }
  console.log(response.status, url);
  assert.equal(response.status, 200);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (cat) {
    const found = JSON.parse(bytes.toString()).livrees.filter(l => l.id === id);
    assert.equal(found.length, 1);
    seen.push(found[0]);
  } else if (url.endsWith('.png')) {
    assert.equal(bytes.toString('ascii', 1, 4), 'PNG');
    assert.equal(bytes.readUInt32BE(16), 1024);
    assert.equal(bytes.readUInt32BE(20), 576);
  } else {
    digest.update(bytes);
  }
  return new Response(bytes);
}
async function run() {
  fs.mkdirSync(com);
  const manager = new Liveries({ bundled, getCommunity: () => com, tmpDir: path.join(root,'tmp'), fetch: request });
  const result = await manager.list(true);
  assert.equal(seen.length, 1, 'Envol missing in remote catalogue');
  assert(bundled.every(l => result.livrees.some(x => x.id === l.id)));
  const item = result.livrees.find(l => l.id === id);
  assert(item && !item.installed && item.type === 'A320' && item.engine === 'IAE' && item.reg === 'F-ATRC');
  assert.equal(item.version, '1.1.3');
  assert.equal(item.folder, 'lat-fnx-a320-iae-envol-fatrc');
  assert(!bundled.some(l => l.folder === item.folder || l.reg === item.reg));
  assert.equal(item.size, 25388996);
  assert.deepEqual(item.parts, ['zip.001','zip.002','zip.003'].map(s => prefix+s));
  assert.equal(item.image, prefix+'png');
  const pkg = path.join(com,item.folder);
  await request(item.image);
  await manager.install(id);
  assert.equal(manager.jobs[id].state, 'done', manager.jobs[id].error);
  assert.equal(digest.digest('hex'), archive);
  assert.equal(require(path.join(pkg,'manifest.json')).package_version, item.version);
  assert.equal(manager.installed(item,com).version,item.version);
  const layout = require(path.join(pkg,'layout.json'));
  assert.equal(layout.content.length,24);
  for (const e of layout.content) assert.equal(fs.statSync(path.join(pkg,e.path)).size, e.size);
  const cfg = fs.readFileSync(path.join(pkg,layout.content.find(e=>e.path.endsWith('livery.cfg')).path),'utf8');
  assert(cfg.includes('F-ATRC') && cfg.includes('A320,IAE'));
  assert((await manager.list(false)).livrees.find(l => l.id === id).installed);
  assert(manager.remove(id, result.livrees));
  assert(!fs.existsSync(pkg));
  console.log('Envol F-ATRC 1.1.3 OK. Catalogue, aperçu, archive, installation, 24 fichiers et désinstallation vérifiés.');
}
run().catch(e=>{ console.error(e); process.exitCode=1; }).finally(()=>fs.rmSync(root,{recursive:true,force:true}));
