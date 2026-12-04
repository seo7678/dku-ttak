// Extras seam: later features plug in here as js/extras/<name>.js exporting mount().
// ?safe=1 mounts nothing. A failing extra never breaks the page.
const NAMES = ['errors', 'diag', 'quality-panel', 'local-engine', 'review-panel', 'autosave', 'sw-register'];

try {
  if (new URLSearchParams(location.search).get('safe') !== '1') {
    for (const name of NAMES) {
      try {
        import(`./${name}.js`).then((m) => { try { m.mount(); } catch (e) { console.warn('extra mount failed:', name, e); } }, (e) => console.warn('extra load failed:', name, e));
      } catch (e) {
        console.warn('extra failed:', name, e);
      }
    }
  }
} catch (e) {
  console.warn('extras boot failed', e);
}
