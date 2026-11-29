// 共有機能の確認: 結果をコピー / JSONを共有 / 完全版維持 / エラー記録
const { chromium } = require('playwright'); const path = require('path');
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ permissions: ['clipboard-read', 'clipboard-write'] }); const pg = await ctx.newPage();
  const perr = []; pg.on('pageerror', e => perr.push(e.message));
  await pg.goto('file://' + path.resolve(__dirname, '../dist/shinsen-bench.html')); await pg.selectOption('#workload', 'medium'); await pg.fill('#repeats', '1'); await pg.fill('#p5trials', '16');
  let fail = 0; const chk = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); if (!ok) fail++; };
  for (const c of ['UNIT', 'P01', 'P02', 'P05', 'P06']) await pg.evaluate(n => window.__bench.start(n), c);
  // コピー(要約)
  await pg.click('#copy'); await pg.waitForTimeout(200);
  const clip = await pg.evaluate(() => navigator.clipboard.readText()); const sum = JSON.parse(clip); const full = await pg.evaluate(() => JSON.stringify(window.__bench.buildExport()));
  chk('コピー: 要約JSONが入る', sum.meta.kind === 'summary' && sum.records.length >= 5, `${clip.length}文字 (完全版${full.length}文字)`);
  chk('コピー: 根拠台帳・既定ルール・上位編成リストを含まない', !('parameterLedger' in sum) && !('defaultRules' in sum) && !/"baseTop10":|"limitedTop10":|modelB|floorN|kTroops/.test(clip));
  chk('コピー: 判定・測定値を含む', sum.records.some(r => r.case === 'P01' && r.throughput > 0 && r.verdict) && sum.records.some(r => r.case === 'P06' && r.net && r.net.mainProbe));
  chk('コピー: 完了メッセージ', /コピーしました/.test(await pg.textContent('#shareMsg')));
  // 共有(対応端末を模擬)
  await pg.evaluate(() => { window.__shared = null; navigator.canShare = (d) => !!(d.files && d.files.length); navigator.share = async (d) => { window.__shared = { n: d.files[0].name, t: await d.files[0].text(), type: d.files[0].type }; }; });
  await pg.click('#share'); await pg.waitForTimeout(200); const sh = await pg.evaluate(() => window.__shared);
  chk('共有: JSONファイルが共有メニューへ渡る', sh && /^shinsen-bench-summary-.*\.json$/.test(sh.n) && sh.type === 'application/json' && JSON.parse(sh.t).meta.kind === 'summary', sh && sh.n);
  await pg.evaluate(() => { navigator.share = async () => { const e = new Error('cancelled'); e.name = 'AbortError'; throw e; }; }); await pg.click('#share'); await pg.waitForTimeout(100);
  chk('共有: キャンセルはエラー扱いにしない', /キャンセル/.test(await pg.textContent('#shareMsg')) && (await pg.evaluate(() => window.__bench.errors.length)) === 0);
  await pg.evaluate(() => { navigator.share = async () => { const e = new Error('denied'); e.name = 'NotAllowedError'; throw e; }; }); await pg.click('#share'); await pg.waitForTimeout(100);
  const e1 = await pg.evaluate(() => window.__bench.errors.slice(-1)[0]); chk('共有失敗はエラー名・内容・発生箇所を記録', e1 && e1.name === 'NotAllowedError' && e1.message === 'denied' && e1.where === 'navigator.share', JSON.stringify(e1).slice(0, 160));
  await pg.evaluate(() => { delete navigator.canShare; delete navigator.share; Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true }); }); await pg.click('#share'); await pg.waitForTimeout(100);
  chk('共有: 非対応端末では案内を表示', /非対応/.test(await pg.textContent('#shareMsg')));
  // 完全版の維持
  const [dl] = await Promise.all([pg.waitForEvent('download'), pg.click('#dl')]); const fp = await dl.path(); const fullObj = JSON.parse(require('fs').readFileSync(fp, 'utf8'));
  chk('完全版JSON: 根拠台帳・既定ルール・詳細を維持', fullObj.meta.kind === 'full' && fullObj.parameterLedger.length > 10 && fullObj.defaultRules.modelB && fullObj.records.some(r => r.metrics && r.metrics.baseTop10));
  // エラー記録: ケース内例外 / Workerコマンド例外 / 未捕捉例外
  await pg.evaluate(() => window.__bench.start('NOPE'));
  const e2 = await pg.evaluate(() => window.__bench.errors.slice(-1)[0]); const r2 = await pg.evaluate(() => window.__bench.records.slice(-1)[0]);
  chk('ケース例外: 名前・内容・箇所を記録しレコードにも残す', e2.name === 'TypeError' && e2.where === 'case:NOPE' && r2.verdict === 'エラー' && r2.error && r2.error.name === 'TypeError', `${e2.name}: ${e2.message}`);
  const w = await pg.evaluate(async () => { try { const p = await window.__bench.getPool(1); await p.call(0, 'nope', {}); } catch (e) { return { name: e.name, message: e.message, where: e.where }; } });
  chk('Worker内例外: 名前・内容・コマンドが伝わる', w && w.name === 'TypeError' && w.where === 'worker:nope', JSON.stringify(w));
  await pg.evaluate(() => setTimeout(() => { throw new RangeError('boom'); }, 0)); await pg.waitForTimeout(100);
  const e3 = await pg.evaluate(() => window.__bench.errors.slice(-1)[0]); chk('未捕捉例外: window.onerrorで記録(場所つき)', e3.name === 'RangeError' && e3.message === 'boom' && /:\d+:\d+/.test(e3.where), e3.where);
  const sum2 = await pg.evaluate(() => window.__bench.buildSummary()); chk('要約にerrorsが含まれる', sum2.errors.length >= 3);
  console.log('pageerrors(意図した例外のみ):', perr); console.log(fail ? fail + ' FAIL' : 'ALL PASS'); await b.close(); process.exit(fail ? 1 : 0);
})();
