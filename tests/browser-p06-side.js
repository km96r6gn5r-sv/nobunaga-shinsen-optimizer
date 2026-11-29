// P06: Workerでイベントが出ない環境(Safari実機で確認された挙動)の模擬。http配信で同一オリジン取得による遮断判定を確認
const { chromium } = require('playwright'); const http = require('http'); const fs = require('fs'); const path = require('path');
const html = fs.readFileSync(path.resolve(__dirname, '../dist/shinsen-bench.html'), 'utf8'), noCsp = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '');
const srv = http.createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(q.url.startsWith('/nocsp') ? noCsp : html); });
(async () => {
  await new Promise(r => srv.listen(0, r)); const port = srv.address().port; const b = await chromium.launch(); let fail = 0;
  const chk = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); if (!ok) fail++; };
  const run = async (url, noEv) => { const pg = await b.newPage(); await pg.goto(url); if (noEv) await pg.evaluate(() => window.__bench.setNoWorkerEvents(true)); await pg.evaluate(() => window.__bench.start('P06'));
    const r = await pg.evaluate(() => window.__bench.records.filter(x => x.case === 'P06').pop()); await pg.close(); return r; };
  const a = await run(`http://localhost:${port}/`, false); chk('通常(イベントあり): 合格', /^合格/.test(a.verdict), JSON.stringify(a.net.workerJudge).slice(0, 150));
  const n = await run(`http://localhost:${port}/`, true); chk('Workerイベントなし+CSP有: 同一オリジン取得の拒否で合格', /^合格/.test(n.verdict) && Object.values(n.net.workerProbe.res).every(v => v === false), JSON.stringify(n.net.workerJudge).slice(0, 200));
  const x = await run(`http://localhost:${port}/nocsp`, true); chk('Workerイベントなし+CSPなし: 合格にならない(検出力)', /要確認/.test(x.verdict), x.verdict.slice(0, 20) + ' side=' + JSON.stringify(x.net.workerProbe.side || {}).slice(0, 0));
  console.log(fail ? fail + ' FAIL' : 'ALL PASS'); await b.close(); srv.close(); process.exit(fail ? 1 : 0);
})();
