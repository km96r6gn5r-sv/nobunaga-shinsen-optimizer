const { chromium } = require('playwright'); const path = require('path'); const fs = require('fs');
(async () => {
  const b = await chromium.launch(); const pg = await b.newPage();
  const errs = []; pg.on('pageerror', e => errs.push('pageerror ' + e.message)); pg.on('console', m => { if (m.type() === 'error') errs.push('console ' + m.text()); });
  await pg.goto('file://' + path.resolve(__dirname, '../dist/shinsen-bench.html'));
  await pg.fill('#device', 'headless-chromium(参考値)'); await pg.selectOption('#workload', process.env.WL || 'medium');
  await pg.selectOption('#workers', process.env.W || '1'); await pg.fill('#cancelSec', '2'); await pg.fill('#p5trials', process.env.P5 || '32');
  const cases = (process.env.CASES || 'UNIT,P01,P02,P04,P05,P03,P06').split(',');
  for (const c of cases) { const t = Date.now(); await pg.evaluate(n => window.__bench.start(n), c); console.log(c, 'done', Date.now() - t, 'ms'); }
  const out = await pg.evaluate(() => window.__bench.buildExport());
  fs.writeFileSync(process.env.OUT || 'tests/browser-result.json', JSON.stringify(out, null, 2));
  for (const r of out.records) console.log(r.case, r.workload || '', r.requestedTrials ?? '', r.elapsedMs ?? '', r.throughput ?? '', r.cancelLatencyMs ?? '', '|', r.verdict);
  console.log('errors:', errs.length ? errs : 'none'); await b.close();
})();
