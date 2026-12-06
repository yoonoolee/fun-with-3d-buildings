import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';
import { join, normalize, sep } from 'node:path';
import { decideScene } from './scene-decision.js';
import { expandPage } from './expand-page.js';

const root = fileURLToPath(new URL('../', import.meta.url));
async function typeSafeKey() {
  if (process.env.TYPESAFE_API_KEY) return process.env.TYPESAFE_API_KEY;
  try { return parseEnv(await readFile(join(root, '.env'), 'utf8')).TYPESAFE_API_KEY; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

// URL paths mirror the repository layout, so the client also works from a static host.
const pages = { '/': 'client/scene/index.html', '/credits': 'assets/CREDITS.md' };
const folders = { '/client/': 'client/', '/shared/': 'shared/', '/assets/': 'assets/', '/vendor/three/': 'node_modules/three/', '/vendor/three-vrm/': 'node_modules/@pixiv/three-vrm/', '/vendor/quarks/': 'node_modules/three.quarks/dist/', '/vendor/quarks.core/': 'node_modules/quarks.core/dist/', '/vendor/threejs-heightfield/': 'node_modules/threejs-heightfield/dist/', '/vendor/threejs-trees/': 'node_modules/threejs-trees/dist/', '/vendor/threejs-scatter/': 'node_modules/threejs-scatter/dist/', '/vendor/threejs-biomes/': 'node_modules/threejs-biomes/dist/', '/vendor/threejs-water/': 'node_modules/threejs-water/dist/', '/vendor/pmndrs-sky/': 'node_modules/@pmndrs/sky/dist/' };
const types = {
  html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', wasm: 'application/wasm', md: 'text/plain; charset=utf-8',
  jpg: 'image/jpeg', png: 'image/png', glb: 'model/gltf-binary', vrm: 'model/gltf-binary',
};
function resolve(pathname) {
  if (pages[pathname]) return join(root, pages[pathname]);
  const prefix = Object.keys(folders).find(p => pathname.startsWith(p));
  if (!prefix) return null;
  const base = join(root, folders[prefix]);
  const file = normalize(join(base, decodeURIComponent(pathname.slice(prefix.length))));
  return file.startsWith(base + (base.endsWith(sep) ? '' : sep)) && types[file.split('.').pop()] ? file : null;
}

async function readJson(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') return [415, { error: 'Expected JSON.' }];
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    if ((size += chunk.length) > 64000) return [413, { error: 'Story too long.' }];
    chunks.push(chunk);
  }
  try { return [200, JSON.parse(Buffer.concat(chunks).toString())]; }
  catch { return [400, { error: 'Invalid JSON.' }]; }
}

const server = http.createServer(async (req, res) => {
  const json = (status, data) => res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(data));
  try {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname === '/api/status' && req.method === 'GET') return json(200, { configured: Boolean(await typeSafeKey()), workPlanner: 2 });
    if (pathname === '/api/expand' && req.method === 'POST') {
      const [status,body]=await readJson(req);if(status!==200)return json(status,body);
      try{return json(200,await expandPage(body));}catch(error){return json(error.status??502,{error:error.message});}
    }
    if (pathname === '/api/scene' && req.method === 'POST') {
      const [status, body] = await readJson(req);
      if (status !== 200) return json(status, body);
      return json(...await decideScene(body ?? {}, await typeSafeKey()));
    }
    const file = req.method === 'GET' && resolve(pathname);
    if (!file) return res.writeHead(404).end();
    const content = await readFile(file).catch(() => null);
    if (!content) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': types[file.split('.').pop()], 'Cache-Control': 'no-cache' }).end(content);
  } catch { json(502, { error: 'Could not complete the request. Check the connection and try again.' }); }
});
server.listen(Number(process.env.PORT || 4173), '127.0.0.1', () => console.log('jev-and-3d running on http://127.0.0.1:' + server.address().port));
