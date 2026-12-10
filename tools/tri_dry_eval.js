(() => {
  const acc = window.__triAcc || {}, prev = window.__triPrev || {}, now = {};
  let total = 0, main = 0, shadow = 0, calls = 0;
  const rows = [];
  for (const k in acc) {
    const a = acc[k], p = prev[k] || [0, 0];
    const t = a[0] - p[0], c = a[1] - p[1];
    now[k] = [a[0], a[1]];
    if (t > 0) { total += t; calls += c; if (k.endsWith('| main')) main += t; else shadow += t; rows.push([k, Math.round(t), c]); }
  }
  window.__triPrev = now;
  rows.sort((a, b) => b[1] - a[1]);
  return { total: Math.round(total), main: Math.round(main), shadow: Math.round(shadow), calls, rows: rows.slice(0, 24).map((r) => r[1] + ' x' + r[2] + ' ' + r[0]), stats: window.__trees && window.__trees.stats };
})()
