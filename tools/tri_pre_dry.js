(() => {
  const G = window.__G, r = G.renderer, acc = {};
  if (!r.__origRBD) r.__origRBD = r.renderBufferDirect;
  const orig = r.__origRBD;
  r.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
    const inst = geometry.isInstancedBufferGeometry ? Math.min(geometry.instanceCount, geometry._maxInstanceCount !== undefined ? geometry._maxInstanceCount : 1e9) : (object.isInstancedMesh ? object.count : 1);
    const n = ((geometry.index ? geometry.index.count : (geometry.attributes.position ? geometry.attributes.position.count : 0)) / 3) * inst;
    const pass = camera === G.camera ? 'main' : (camera.isOrthographicCamera ? 'ortho' : 'persp');
    let o = object, top = '', own = object.name || '';
    while (o && o !== scene) { if (o.name) top = o.name; o = o.parent; }
    const m = material.name || (material.userData && material.userData.surf && material.userData.surf.id) || material.type;
    const k = (top && own && top !== own ? top + '/' + own : (top || own || object.type)) + ' | ' + m + ' | ' + pass, a = acc[k] || (acc[k] = [0, 0]);
    a[0] += n; a[1]++;
    if (!window.__triDry) orig(camera, scene, geometry, material, object, group);      // dry: count the work of a frame without drawing it
  };
  window.__triAcc = acc;
  window.__triDry = true;
  return 'hooked, dry';
})()
