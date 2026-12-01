// 入力基盤(dist/shinsen-input.html)の画面操作の確認: 保存/復元・不明と0の区別・戦法データ・戦報・編成条件・性能測定・通信なし
const { chromium } = require('playwright'); const path = require('path'), fs = require('fs'), os = require('os');
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ permissions: ['clipboard-read', 'clipboard-write'], viewport: { width: 390, height: 844 } }); const pg = await ctx.newPage();
  const perr = [], reqs = []; pg.on('pageerror', e => perr.push(e.message)); pg.on('request', r => { if (!/^(file|data|blob):/.test(r.url())) reqs.push(r.url()); });
  await pg.goto('file://' + path.resolve(__dirname, '../dist/shinsen-input.html')); let fail = 0;
  const chk = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); if (!ok) fail++; };
  const txt = (s) => pg.textContent(s);
  // 所持
  await pg.fill('#hCost', '9'); await pg.click('#hApplyG');
  await pg.fill('#gName', 'テスト武将'); await pg.selectOption('#gOwned', '1'); await pg.fill('#gRank', '0'); await pg.fill('#gS0', '80'); await pg.fill('#gS1', '70'); await pg.fill('#gS2', '60'); await pg.fill('#gS3', '50'); await pg.fill('#gTac', '戦法甲:5'); await pg.click('#gSave');
  await pg.fill('#gName', '不明武将'); await pg.selectOption('#gOwned', ''); await pg.fill('#gRank', ''); for (const i of [0, 1, 2, 3]) await pg.fill('#gS' + i, ''); await pg.fill('#gTac', ''); await pg.click('#gSave');
  let t = await txt('#hTable'); chk('所持: 武将が個別に保存され、不明は「不明」と表示(0にならない)', /テスト武将/.test(t) && /不明武将/.test(t) && (await pg.textContent('#hTable tr:nth-child(3)')).includes('不明') && (await pg.textContent('#hTable tr:nth-child(2) td:nth-child(4)')) === '0');
  await pg.fill('#gName', '壊れ'); await pg.fill('#gLv', 'abc'); await pg.click('#gSave'); chk('所持: 数値でない入力は保存せず理由を表示', /数値で入力/.test(await txt('#hOut')) && !/壊れ/.test(await txt('#hTable')));
  await pg.reload(); t = await txt('#hTable'); chk('所持: リロードしても保存が残る(端末内)', /テスト武将/.test(t) && (await pg.inputValue('#hCost')) === '9');
  const dl = await Promise.all([pg.waitForEvent('download'), pg.click('#hDl')]); const f1 = path.join(os.tmpdir(), 'h.json'); await dl[0].saveAs(f1); const j = JSON.parse(fs.readFileSync(f1, 'utf8'));
  chk('所持: ダウンロードしたJSONが保存内容と一致(schema/不明はnull)', j.schema === 'holdings-0.1' && j.generals['不明武将'].owned === null && j.generals['不明武将'].rankUp === null && j.generals['テスト武将'].rankUp === 0);
  await pg.evaluate(() => localStorage.clear()); await pg.reload(); chk('所持: クリア後は空', /武将 0名/.test(await txt('#hOut'))); await pg.setInputFiles('#hFile', f1); await pg.waitForFunction(() => /武将 2名/.test(document.getElementById('hOut').textContent)); chk('所持: ファイルから復元できる', /テスト武将/.test(await txt('#hTable')));
  // 戦法データ
  await pg.fill('#sId', 's1'); await pg.fill('#sLabel', '資料1'); await pg.click('#sAdd'); await pg.fill('#sId', 's2'); await pg.fill('#sLabel', '資料2'); await pg.click('#sAdd');
  await pg.fill('#tName', '架空戦法'); await pg.fill('#tReg', '日本'); await pg.selectOption('#tSrc', 's1'); await pg.selectOption('#tParam', 'dmg'); await pg.fill('#tL1', '100'); await pg.fill('#tL10', '200'); await pg.click('#tPut');
  await pg.selectOption('#tSrc', 's2'); await pg.fill('#tL10', '210'); await pg.fill('#tL1', ''); await pg.click('#tPut'); t = await txt('#tOut');
  chk('戦法: 出典間の矛盾が未解決として表示される', /矛盾 1件\(未解決\)/.test(t) && /矛盾/.test(await txt('#tTable')));
  chk('戦法: 未入力のレベルは補間されず「·」', /100 · · · · · · · · 矛盾/.test((await txt('#tTable')).replace(/\s+/g, ' ')));
  await pg.setInputFiles('#sImg', { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from([137, 80, 78, 71, 1, 2, 3]) }); await pg.waitForFunction(() => /端末内で読みました/.test(document.getElementById('tOut').textContent));
  await pg.fill('#sId', 'im1'); await pg.click('#sAdd'); chk('戦法: 確認画像を端末内で読み込み、出典に登録(ハッシュのみ)', (await pg.textContent('#tSrc')).includes('[画像]') && !(await pg.evaluate(() => localStorage.getItem('shinsen.tacticdata'))).includes('PNG'));
  // 戦報
  const rep = (i) => ({ schemaVersion: 'report-0.1', id: 'rep-' + i, synthetic: false, source: { region: '日本', season: 'S1', gameVersion: '1', collectedAt: '2026-12-01', consent: true, anonymized: false, battleId: 'b' + i }, playerName: '個人名', events: [{ kind: 'normal', atk: 80, def: 70, troops: 5000, atkType: 0, dstType: 1, value: 300, clean: true, statsEffective: true }, { kind: 'normal', atk: 81 + i, def: 70, troops: 5100, atkType: 0, dstType: 1, value: 310 + i, clean: true, statsEffective: true }] });
  const fa = path.join(os.tmpdir(), 'ra.json'), fb = path.join(os.tmpdir(), 'rb.json'); fs.writeFileSync(fa, JSON.stringify(rep(1))); fs.writeFileSync(fb, JSON.stringify([rep(2), rep(1), { schemaVersion: 'report-0.1', id: 'draft1', synthetic: false, source: {}, events: [] }]));
  await pg.setInputFiles('#rFiles', [fa, fb]); await pg.waitForFunction(() => /取り込み/.test(document.getElementById('rOut').textContent)); t = await txt('#rOut');
  chk('戦報: 複数ファイルを一括読み込み(取り込み2・入力途中1・重複1)', /取り込み 2件/.test(t) && /入力途中 1件/.test(t) && /重複 1件/.test(t), t.split('\n')[0]);
  chk('戦報: draft と ready が一覧で区別される', /検証可能\(ready\)/.test(await txt('#rTable')) && /入力途中\(draft\)/.test(await txt('#rTable')));
  const dl2 = await Promise.all([pg.waitForEvent('download'), pg.click('#rBundle')]); const f2 = path.join(os.tmpdir(), 'b.json'); await dl2[0].saveAs(f2); const bd = fs.readFileSync(f2, 'utf8');
  chk('戦報: 書き出しは匿名化済み・ready のみ(個人名を含まない)', JSON.parse(bd).count === 2 && !/個人名/.test(bd));
  // 編成条件
  await pg.fill('#cReqG', 'G01'); await pg.fill('#cCmd', 'G01'); await pg.fill('#cBanG', 'G02'); await pg.click('#cRun'); t = await txt('#cOut');
  chk('編成条件: 条件を満たす編成が作られ、大将が指定どおり', /部隊1: G01\[/.test(t) && !/G02\[/.test(t), t.slice(0, 80));
  await pg.fill('#cReqG', 'いない武将'); await pg.click('#cRun'); chk('編成条件: 存在しない名前はエラー表示', /登録データにありません/.test(await txt('#cOut')));
  await pg.fill('#cReqG', ''); await pg.fill('#cCmd', ''); await pg.fill('#cBanG', ''); await pg.selectOption('#cUse', '1'); await pg.click('#cRun'); chk('編成条件: 所持データが少なければ理由つきで不可', /編成できません|使えません/.test(await txt('#cOut')), (await txt('#cOut')).slice(0, 70));
  await pg.selectOption('#cUse', '0'); await pg.fill('#cN', '3'); await pg.selectOption('#cObj', 'firepower'); await pg.click('#cRun'); t = await txt('#cOut'); chk('編成条件: 3部隊で重複なし・評価目的を表示', /部隊3:/.test(t) && /重複なし/.test(t) && /火力重視/.test(t));
  // 性能
  await pg.click('#pRun'); await pg.waitForFunction(() => /完了|失敗/.test(document.getElementById('pOut').textContent), null, { timeout: 60000 }); const pj = JSON.parse(await pg.inputValue('#pText'));
  chk('性能測定: 結果JSONが出る(3回・検算値が安定)', pj.ok && pj.runs.length === 3 && pj.checksumStable && pj.medianMsPer3000 > 0, `${pj.medianMsPer3000}ms/3000戦`); await pg.click('#pCopy'); chk('性能測定: コピーできる', (await pg.evaluate(() => navigator.clipboard.readText())).includes('input-perf-0.1'));
  chk('外部通信なし(file/data/blob以外のリクエスト0)', reqs.length === 0, reqs.join()); chk('JSエラーなし', perr.length === 0, perr.join());
  // 画面幅(iPhone)でのはみ出し
  const ov = await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1); chk('iPhone幅(390px)で横スクロールが出ない', !ov);
  await b.close(); console.log(fail ? fail + ' FAIL' : 'ALL PASS'); process.exit(fail ? 1 : 0);
})();
