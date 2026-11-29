// 測定側の修正確認: 全部実行の中断 / 探索中断時の試合数 / 通信遮断プローブ
const { chromium } = require('playwright'); const path = require('path');
(async () => {
  const b = await chromium.launch(); const pg = await b.newPage(); const errs = []; pg.on('pageerror', e => errs.push(e.message));
  const open = async () => { await pg.goto('file://' + path.resolve(__dirname, '../dist/shinsen-bench.html')); await pg.selectOption('#workload', 'medium'); await pg.fill('#p5trials', '32'); };
  const sleep = (ms) => new Promise(r => setTimeout(r, ms)); let fail = 0; const chk = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); if (!ok) fail++; };
  // A: 全部実行を中断 → 後続ケースが始まらない
  await open(); await pg.fill('#repeats', '3');
  const allP = pg.evaluate(() => window.__bench.runAll()); await sleep(700); await pg.evaluate(() => window.__bench.cancel()); await allP; await sleep(500);
  const recA = await pg.evaluate(() => window.__bench.records.map(r => r.case + ':' + r.verdict)); const log = await pg.textContent('#log');
  chk('A 全部実行の中断後に後続が始まらない', !recA.some(x => /^P0[3-6]/.test(x)) && /全部実行を中断/.test(log), recA.join(' | '));
  chk('A 中断後にボタンが復帰', !(await pg.isDisabled('button[data-case=P01]')) && await pg.isDisabled('#cancel'));
  // B: 探索(精密モード)を中断 → 完了試合数が計画未満で実測・判定対象外
  await open(); await pg.selectOption('#mode', 'precise'); await pg.fill('#repeats', '1');
  const bP = pg.evaluate(() => window.__bench.start('P02')); for (let i = 0; i < 200 && !/\(1\/1\)/.test(await pg.textContent('#plabel')); i++) await sleep(10); await sleep(+(process.env.CUT || 200)); await pg.evaluate(() => window.__bench.cancel()); await bP;
  const rb = await pg.evaluate(() => window.__bench.records.filter(r => r.case === 'P02'));
  const r0 = rb[rb.length - 1]; console.log(JSON.stringify({ v: r0.verdict, req: r0.requestedTrials, done: r0.completedTrials, ms: r0.elapsedMs }));
  chk('B 中断P02は判定対象外・完了<計画・経過時間なし', /中断/.test(r0.verdict) && r0.completedTrials < r0.requestedTrials && r0.elapsedMs == null);
  // B2: 中断なしの完走では完了=計画
  await open(); await pg.evaluate(() => window.__bench.start('P02'));
  const rc = await pg.evaluate(() => window.__bench.records.filter(r => r.case === 'P02').pop());
  chk('B2 完走P02は完了試合=8640', rc.completedTrials === 8640 && rc.requestedTrials === 8640, rc.verdict);
  // C: P06
  await pg.evaluate(() => window.__bench.start('P06')); const r6 = await pg.evaluate(() => window.__bench.records.filter(r => r.case === 'P06').pop());
  console.log(r6.notes.slice(0, 700)); chk('C P06 合格', /^合格/.test(r6.verdict), r6.verdict);
  chk('C プローブはmain/worker全て遮断確認', Object.values(r6.net.mainProbe).every(Boolean) && Object.values(r6.net.workerProbe.res).every(Boolean));
  // D: CSPを外したページではP06が合格しないこと(検出力の確認)
  const fs = require('fs'); let h = fs.readFileSync(path.resolve(__dirname, '../dist/shinsen-bench.html'), 'utf8').replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '');
  const tmp = '/tmp/nocsp.html'; fs.writeFileSync(tmp, h); await pg.goto('file://' + tmp); await pg.evaluate(() => window.__bench.start('P06'));
  const r6n = await pg.evaluate(() => window.__bench.records.filter(r => r.case === 'P06').pop()); chk('D CSPなしならP06は「要確認」', /要確認/.test(r6n.verdict), r6n.verdict);
  console.log('pageerrors:', errs.length ? errs : 'none'); console.log(fail ? fail + ' FAIL' : 'ALL PASS'); await b.close(); process.exit(fail ? 1 : 0);
})();
