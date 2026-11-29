const E = require('../src/engine.js'); const T = require('../src/tests.js');
(async () => {
  const res = await T.run(r => console.log((r.ok ? 'PASS ' : 'FAIL ') + r.name + ' — ' + r.detail + ' (' + r.ms + 'ms)'));
  const f = res.filter(r => !r.ok).length;
  console.log(`\n${res.length - f}/${res.length} passed`);
  process.exit(f ? 1 : 0);
})();
