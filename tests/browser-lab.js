// 検証ラボ(dist/shinsen-lab.html)の画面操作の確認
const { chromium } = require('playwright'); const path = require('path');
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ permissions: ['clipboard-read', 'clipboard-write'] }); const pg = await ctx.newPage(); const perr = []; pg.on('pageerror', e => perr.push(e.message));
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
  chk('戦報比較: 合成戦報は除外され、自己整合は別掲(昇格判定に使われない)', /除外: 合成 1件/.test(t) && /実戦報なし/.test(t) && /昇格判定には使われません/.test(t) && /2\.\d%/.test(t), t.replace(/\s+/g, ' ').slice(0, 200));
  await pg.fill('#cmpText', JSON.stringify({ schemaVersion: 'report-0.1', synthetic: false, source: { region: 'x' }, events: [] })); await pg.click('#cmpRun');
  chk('同意なしの実戦報は検証エラーとして除外', /検証エラー 1件/.test(await pg.textContent('#cmpout')));
  const dupR = JSON.stringify([1, 2, 3].map(() => ({ schemaVersion: 'report-0.1', id: 'rr', synthetic: false, source: { region: '日本', season: 'S1', gameVersion: '1', collectedAt: '2026-11-29', consent: true, anonymized: true }, events: [{ kind: 'normal', atk: 80, def: 70, troops: 5000, atkType: 0, dstType: 1, value: 300, statsEffective: true, clean: true }] })));
  await pg.fill('#cmpText', dupR); await pg.click('#cmpRun'); t = await pg.textContent('#cmpout'); chk('重複した実戦報は1件だけ採用', /独立した実戦報 1件/.test(t) && /重複 2件/.test(t));
  // 所持不足(武将2名)の登録データ: 探索を押しても固まらず、理由が表示される
  await pg.evaluate(() => { const r = ShinsenRegistry.fromSyntheticFixture(ShinsenEngine.makeFixture('light'), 'tiny'); r.generals = r.generals.slice(0, 2); const k = new Set(r.generals.map(g => g.innate)); r.tactics = r.tactics.filter(t => k.has(t.id) || t.id >= 30); document.getElementById('assumed').checked = true; document.getElementById('regText').value = JSON.stringify(r); });
  await pg.click('#regCheck'); t = await pg.textContent('#regout'); chk('所持不足の登録: 取り込み時に「探索できません」と理由を表示', /探索できません: 武将が足りません/.test(t), t.slice(0, 80));
  await pg.click('#srRun'); await pg.waitForFunction(() => /探索できません/.test(document.getElementById('srout').textContent), null, { timeout: 5000 }); chk('所持不足: 探索ボタンを押しても固まらず、理由が出る', !(await pg.isDisabled('#srRun')));
  await pg.click('#regSample'); await pg.click('#srRun');
  await pg.waitForFunction(() => /試合・/.test(document.getElementById('srout').textContent), null, { timeout: 60000 });
  t = await pg.textContent('#srout');
  chk('探索: 結果表と未検証警告・最強の保証ではない旨', /未検証の式を含む/.test(t) && /最強の保証ではありません/.test(t) && (await pg.$$('#srout tr')).length === 11, t.slice(0, 60));
  // 測定履歴: 1回の探索が履歴に積まれ、コピーできる
  await pg.evaluate(() => { localStorage.setItem('lab-hist', '[]'); }); await pg.reload(); await pg.click('#regSample');
  await pg.selectOption('#srBudget', '8640'); await pg.selectOption('#srMethod', 'baseline'); await pg.click('#srRun');
  await pg.waitForFunction(() => /履歴に記録しました/.test(document.getElementById('srout').textContent), null, { timeout: 60000 });
  chk('履歴: 1回の探索が履歴表に積まれる', (await pg.$$('#histTable tr')).length === 2 && /1件/.test(await pg.textContent('#histInfo')));
  await pg.fill('#device', 'テスト端末'); await pg.click('#histCopy'); await pg.waitForTimeout(150);
  const clip = JSON.parse(await pg.evaluate(() => navigator.clipboard.readText()));
  chk('履歴コピー: 端末・時間・中央値・式の警告を含む', clip.runs.length === 1 && clip.runs[0].ms > 0 && clip.medians[0].medianMs > 0 && clip.device.device === 'テスト端末' && /未検証/.test(clip.formulaStatus), JSON.stringify(clip.medians[0]).slice(0, 120));
  await pg.evaluate(() => window.__lab.autoBench({ reps: 2, conds: [['baseline', 8640], ['halving+light+mut+final', 8640]] }));
  const c2 = JSON.parse(await pg.evaluate(() => navigator.clipboard.readText()));
  chk('自動測定: 条件×回数が履歴に入り、終了時に自動コピー(ウォームアップは記録しない)', c2.runs.length === 5 && c2.medians.length === 2 && c2.medians.every(m => m.runs >= 2), `runs=${c2.runs.length}`);
  await pg.reload(); chk('履歴は再読み込み後も残る', /5件/.test(await pg.textContent('#histInfo')));
  await pg.click('#histClear'); chk('履歴の消去', /0件/.test(await pg.textContent('#histInfo')));
  // 第2工程: 公開資料の取り込み・モデル比較・v2候補
  chk('v2候補のパラメータ表(6項目・未検証)', (await pg.$$('#f2table tr')).length === 7 && /未検証/.test(await pg.textContent('#f2table')));
  await pg.click('#evSample'); t = await pg.textContent('#evout');
  chk('公開資料: 取り込み結果(武将10・戦法6・Lv50整合10/10・全て未確認)', /武将10名・戦法6件/.test(t) && /10\/10名/.test(t) && /未確認/.test(t) && /継続効果/.test(t), t.slice(0, 80));
  await pg.click('#evToReg'); t = await pg.textContent('#regout');
  chk('下書きを登録欄へ: 検証OKだが採用は0件(未確認は計算に入れない)', /検証OK/.test(t) && /採用: 武将0／戦法0/.test(t) && /除外: 武将10/.test(t), t.slice(0, 90));
  await pg.click('#srRun'); await pg.waitForFunction(() => /探索できません/.test(document.getElementById('srout').textContent), null, { timeout: 5000 });
  chk('未確認データでは探索せず理由を表示(効果なしで計算しない)', true);
  await pg.click('#evCompare'); t = await pg.textContent('#evout');
  chk('モデル比較: 回復(線形の過大評価)・1点抜き・同一点から作った旨の注意', /28\.8%/.test(t) && /1点抜き/.test(t) && /検証ではありません/.test(t) && /ゲート外|参考/.test(t), t.replace(/\s+/g, ' ').slice(0, 100));
  await pg.click('#regSample'); await pg.selectOption('#srModel', 'v2-candidate'); await pg.selectOption('#srBudget', '8640'); await pg.selectOption('#srMethod', 'baseline'); await pg.click('#srRun');
  await pg.waitForFunction(() => /履歴に記録しました/.test(document.getElementById('srout').textContent), null, { timeout: 60000 });
  chk('v2候補モデルでも探索でき、未検証の候補モデルと明記', /v2-candidate\(未検証の候補モデル\)/.test(await pg.textContent('#srout')));
  // 第3工程: 研究モード(貼り付けた研究用資料は端末内のみ・保存しない)
  const { mkEvidence } = require('./fixtures/mini-evidence2.js'); const fs = require('fs'), pth = require('path');
  chk('研究用資料はページに同梱されていない(貼り付けまで取り込み不可)', await pg.evaluate(() => document.getElementById('rcControls').hidden === true && !document.documentElement.outerHTML.includes('テスト用の架空資料')));
  await pg.fill('#rcText', JSON.stringify(mkEvidence())); await pg.click('#rcImport'); t = await pg.textContent('#rcSummary');
  chk('研究用資料の取り込み: 武将6・戦法12・矛盾2・調整前後あり・特性/凸数は未収集', /武将7・戦法13/.test(t) && /矛盾2件/.test(t) && /テスト突撃/.test(t) && /未収集/.test(t) && /公開不可=はい/.test(t), t.slice(0, 90));
  chk('戦法ごとのレベル選択(1〜10)が表示される', (await pg.$$('.rcTl')).length === 13 && (await pg.$eval('.rcTl', s => s.options.length)) === 11);
  await pg.click('#rcRun'); await pg.waitForFunction(() => /研究モード: 承認済み/.test(document.getElementById('rcOut').textContent), null, { timeout: 60000 }); t = await pg.textContent('#rcOut');
  chk('研究モードの探索: 警告・採否と除外理由・仮定・未解決の矛盾を表示', /承認済みの推薦ではありません/.test(t) && /戦法の採否と除外理由/.test(t) && /この結果が依存している仮定/.test(t) && /未解決の出典間矛盾/.test(t) && /矛盾が未解決/.test(t), t.slice(0, 60));
  await pg.selectOption('#rcLevel', '5'); await pg.click('#rcRun'); await pg.waitForFunction(() => /Lv5の値は未掲載/.test(document.getElementById('rcOut').textContent), null, { timeout: 60000 });
  chk('Lv5を選ぶと補間せず「未掲載」で除外される', /補間しません/.test(await pg.textContent('#rcOut')) && /探索できません/.test(await pg.textContent('#rcOut')));
  await pg.selectOption('#rcLevel', '10'); await pg.click('#rcConf'); t = await pg.textContent('#rcOut');
  chk('矛盾一覧と調整前後の差分(200→180)を表示。実機の版は未確定と明記', /未解決・使用禁止/.test(t) && /テスト回復C|回復C/.test(t) && /180/.test(t) && /未確定/.test(t));
  await pg.click('#rcSens'); await pg.waitForFunction(() => /仮定への感度|設定によって1位|1位は変わりませんでした/.test(document.getElementById('rcOut').textContent), null, { timeout: 120000 });
  chk('仮定への感度表(7設定)', (await pg.$$('#rcOut tr')).length === 8);
  // 第4工程: 特性の結合・凸数・部隊の兵種
  const { mkTraitsEvidence } = require('./fixtures/mini-traits.js');
  await pg.fill('#rcText', JSON.stringify(mkEvidence())); await pg.click('#rcImport'); await pg.fill('#rcTraitText', JSON.stringify(mkTraitsEvidence())); await pg.click('#rcTraitImport'); t = await pg.textContent('#rcSummary');
  chk('特性資料を貼り付けて武将名で結合できる(結合4・兵種ボーナスの食い違いを表示)', /結合4名/.test(t) && /丁/.test(t) && /保存しません/.test(t), t.slice(0, 80));
  await pg.selectOption('#rcRank', '3'); await pg.selectOption('#rcType', '0'); await pg.selectOption('#rcPick', 'min'); await pg.selectOption('#rcLevel', '10'); await pg.check('#rcPartial'); await pg.click('#rcRun'); await pg.waitForFunction(() => /武将特性/.test(document.getElementById('rcOut').textContent), null, { timeout: 60000 });
  t = await pg.textContent('#rcOut'); chk('凸数・部隊の兵種を選んだ研究モードで、特性の有効/未解放/除外が表に出る', /武将特性（凸数ごとの有効/.test(t) && /テスト統率/.test(t) && /テスト足軽術/.test(t));
  chk('貼り付けた研究用資料はブラウザに保存されない', await pg.evaluate(() => !Object.values(localStorage).some(v => v.includes('テスト突撃') || v.includes('テスト統率')) && !Object.values(sessionStorage).some(v => v.includes('テスト突撃') || v.includes('テスト統率'))));
  const priv = pth.join(__dirname, '../data/private/public-evidence-2.json');
  if (fs.existsSync(priv)) { await pg.fill('#rcText', fs.readFileSync(priv, 'utf8')); await pg.click('#rcImport'); t = await pg.textContent('#rcSummary'); chk('(手元の実データ)第2便を取り込める: 武将10・戦法16・矛盾2', /武将10・戦法16/.test(t) && /矛盾2件/.test(t)); await pg.selectOption('#rcPick', 'min'); await pg.click('#rcRun'); await pg.waitForFunction(() => /研究モード: 承認済み|探索できません/.test(document.getElementById('rcOut').textContent), null, { timeout: 60000 }); chk('(手元の実データ)研究モードの探索が動く', /承認済みの推薦ではありません/.test(await pg.textContent('#rcOut'))); }
  console.log('pageerrors:', perr); console.log(fail ? fail + ' FAIL' : 'ALL PASS'); await b.close(); process.exit(fail ? 1 : 0);
})();
