// tools/node-three.mjs — lets Node tests import the site's modules by resolving the bare 'three' specifier
// (the browser uses the jsDelivr import map; Node has no import map). Usage: node --import ./tools/node-three.mjs test.mjs
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
register(`data:text/javascript,` + encodeURIComponent(`
export async function resolve(specifier, context, nextResolve) {
  const base = 'file:///usr/local/lib/node_modules/three/';
  if (specifier === 'three') return { url: base + 'build/three.module.js', shortCircuit: true };
  if (specifier.startsWith('three/addons/')) return { url: base + 'examples/jsm/' + specifier.slice('three/addons/'.length), shortCircuit: true };
  return nextResolve(specifier, context);
}
`), pathToFileURL('./'));
