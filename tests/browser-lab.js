// 検証ラボ(dist/shinsen-lab.html)の画面操作の確認
const { chromium } = require('playwright'); const path = require('path');
(async () => {
  const b = await chromium.launch(); const pg = await b.newPage(); const perr = []; pg.on('pageerror', e => perr.push(e.message));
  await pg.goto('file://' + path.resolve(__dirname, '../dist/shinsen-lab.html')); let fail = 0;
  const chk = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); if (!ok) fail++; };
  chk('式の状態: 検証済み0の警告', /検証済み0\/22/.test(await pg.textContent('#fbanner')) && (await pg.$$('#ftable tr')).length === 23);
  await pg.click('#regSample'); let t = await pg.textContent('#regout');
  chk('合成サンプル読込: 検証OK・採用/除外・警告', /検証OK/.test(t) && /合成データ/.test(t) && /採用: 武将30／戦法60/.test(t), t.slice(0, 90));
  await pg.uncheck('#assumed'); await pg.click('#regCheck'); t = await pg.textContent('#regout');
  chk('仮定区分を外すと戦法が除外される', /採用: 武将0／戦法0/.test(t) && /除外された戦法/.test(t));
  await pg.click('#regTemplate'); await pg.click('#regCheck'); t = await pg.textContent('#regout');
  chk('空のひな形は検証エラーを具体的に示す', /検証エラー/.test(t) && /meta\.region/.test(t));
  await pg.fill('#regText', '{壊れたjson'); await pg.click('#regCheck');
  chk('壊れたJSONの案内', /JSONとして読めません/.test(await pg.textContent('#regout')));
  await pg.selectOption('#cmpModel', 'B'); await pg.click('#cmpSynth'); t = await pg.textContent('#cmpout');
  chk('戦報比較: 合成Bの戦報でB誤差が小さく昇格不可', /合成データのみ/.test(t) && /2\.\d%/.test(t), t.replace(/\s+/g, ' ').slice(0, 160));
  await pg.fill('#cmpText', JSON.stringify({ schemaVersion: 'report-0.1', synthetic: false, source: { region: 'x' }, events: [] })); await pg.click('#cmpRun');
  chk('同意なしの実戦報を拒否', /consent/.test(await pg.textContent('#cmpout')));
  await pg.click('#regSample'); await pg.click('#srRun');
  await pg.waitForFunction(() => /試合・/.test(document.getElementById('srout').textContent), null, { timeout: 60000 });
  t = await pg.textContent('#srout');
  chk('探索: 結果表と未検証警告・最強の保証ではない旨', /未検証の式を含む/.test(t) && /最強の保証ではありません/.test(t) && (await pg.$$('#srout tr')).length === 11, t.slice(0, 60));
  console.log('pageerrors:', perr); console.log(fail ? fail + ' FAIL' : 'ALL PASS'); await b.close(); process.exit(fail ? 1 : 0);
})();
