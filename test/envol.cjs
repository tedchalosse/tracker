'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { Liveries, CATALOGUE_URL, MARK } = require('../src/liveries');
const { livrees } = require('../src/data/livrees.json');
const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'lat-envol-'));
const com = path.join(root, 'Community');
const local = process.argv.includes('--local');
const direct = process.argv.includes('--direct');
const repo = 'https://raw.githubusercontent.com/tedchalosse/tracker/';
const editions = [
  {
    reg: 'F-ATRC', id: 'lat-a320-iae-envol-fatrc', folder: 'lat-fnx-a320-iae-envol-fatrc',
    prefix: repo + '9828ef0d5b57c4ad68a0370d93341a60b492492e/lat-a320-iae-envol-1.1.3.',
    size: 25388996, sha256: '4988393807fc53e43bbf99b5c23c6f5cef9894674855adb92cb5b60e42764cbb'
  },
  {
    reg: 'F-HLAT', id: 'lat-a320-iae-envol-fhlat', folder: 'lat-fnx-a320-iae-envol-fhlat',
    prefix: repo + '9dfc65795bc7c963e042ee98ac46a47927bf3f69/lat-a320-iae-envol-fhlat-1.1.3.',
    size: 25385695, sha256: 'fc91008ca0a1813b6d6f0813f67913beaf330c6bd6c73e0dfea5df14a1585f6a'
  }
];
// Simuler une version du tracker qui ne connaît aucune des deux éditions.
const bundled = livrees.filter(l => !editions.some(e => e.id === l.id));
let seen = false;
let digest;
async function request(url, options) {
  const cat = url.startsWith(CATALOGUE_URL + '?');
  assert(cat || editions.some(e => url.startsWith(e.prefix)));
  if (cat && direct) url = url.replace('/air-france-virtuel/', '/tedchalosse/');
  const response = local
    ? new Response(fs.readFileSync(cat ? 'catalogue.json' : path.join('assets', path.basename(url))))
    : await fetch(url, options || { signal: AbortSignal.timeout(60000) });
  console.log(response.status, url);
  assert.equal(response.status, 200);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (cat) {
    const remote = JSON.parse(bytes.toString()).livrees;
    for (const e of editions) assert.equal(remote.filter(l => l.id === e.id).length, 1);
    seen = true;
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
  const oiseau = bundled.find(l => l.id === 'lat-a320-iae-fhlat');
  assert.equal(oiseau.reg, 'F-HLAT');
  assert.equal(oiseau.folder, 'les-ailes-tricolores-a320-iae');
  const existing = path.join(com, oiseau.folder);
  fs.mkdirSync(existing);
  const marker = JSON.stringify({id:oiseau.id,version:oiseau.version});
  fs.writeFileSync(path.join(existing, MARK), marker);
  const result = await manager.list(true);
  assert(seen, 'Catalogue en ligne indisponible ou incomplet');
  assert(bundled.every(l => result.livrees.some(x => x.id === l.id)));
  for (const e of editions) {
    const item = result.livrees.find(l => l.id === e.id);
    assert(item && !item.installed && item.type === 'A320' && item.engine === 'IAE' && item.reg === e.reg);
    assert.equal(item.version, '1.1.3');
    assert.equal(item.folder, e.folder);
    assert(!result.livrees.some(l => l.id !== item.id && l.folder === item.folder));
    assert.equal(item.size, e.size);
    assert.deepEqual(item.parts, ['zip.001','zip.002','zip.003'].map(s => e.prefix+s));
    assert.equal(item.image, e.prefix+'png');
    const pkg = path.join(com,item.folder);
    const image = Buffer.from(await (await request(item.image)).arrayBuffer());
    digest = createHash('sha256');
    await manager.install(e.id);
    assert.equal(manager.jobs[e.id].state, 'done', manager.jobs[e.id].error);
    assert.equal(digest.digest('hex'), e.sha256);
    assert.equal(require(path.join(pkg,'manifest.json')).package_version, item.version);
    assert.equal(manager.installed(item,com).version,item.version);
    const layout = require(path.join(pkg,'layout.json'));
    assert.equal(layout.content.length,24);
    for (const f of layout.content) assert.equal(fs.statSync(path.join(pkg,f.path)).size, f.size);
    const read = suffix => fs.readFileSync(path.join(pkg,layout.content.find(f=>f.path.endsWith(suffix)).path));
    const cfg = read('livery.cfg').toString();
    assert(cfg.includes('atc_id = "' + e.reg + '"') && cfg.includes('A320,IAE'));
    assert(image.equals(read('thumbnail_side.png')));
    console.log('Envol', e.reg, '1.1.3 OK. Catalogue, aperçu, archive, installation et 24 fichiers vérifiés.');
  }
  const installed = async id => (await manager.list(false)).livrees.find(l=>l.id===id).installed;
  for (const e of [oiseau, ...editions]) assert(await installed(e.id));
  for (const e of [...editions].reverse()) {
    assert(manager.remove(e.id, result.livrees));
    assert(!fs.existsSync(path.join(com, e.folder)));
    if (e.reg === 'F-HLAT') assert(await installed(editions[0].id));
    assert.equal(fs.readFileSync(path.join(existing,MARK),'utf8'),marker);
  }
  console.log('Désinstallation séparée et conservation de la livrée Oiseau F-HLAT vérifiées.');
}
run().catch(e=>{ console.error(e); process.exitCode=1; }).finally(()=>fs.rmSync(root,{recursive:true,force:true}));
