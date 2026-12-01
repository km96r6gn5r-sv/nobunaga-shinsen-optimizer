// 再発防止テスト（内田の追加検証で見つかった4件）
//  問題1: 昇格判定に重複した戦報が混ざる      問題2: 昇格判定に合成データが混ざる
//  問題3: 根拠区分・効果の有効性の確認が甘い   問題4: 所持数不足で編成生成が無限ループする
const E = require('../src/engine.js'), R = require('../src/registry.js'), P = require('../src/report.js'), S = require('../src/search2.js');
const cp = require('child_process'), path = require('path'), fs = require('fs');
let fail = 0; const chk = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); if (!ok) fail++; };
const clone = (x) => JSON.parse(JSON.stringify(x));
// テスト専用の「実戦報の体裁」の報告(実ゲームのデータではない)
const SIDES = require('./sides-helper');
const realLike = (i, n, model, group) => { const r = P.makeSyntheticEvents(n, 9000 + i, model || { physModel: 'B' }); r.synthetic = false; r.id = 'rpt-' + i; Object.assign(r, SIDES(group != null ? group : i % 16));
  r.source = { region: '日本', season: 'S1', gameVersion: '1.0', collectedAt: '2026-11-29', consent: true, anonymized: true, battleId: 'b' + i }; r.events.forEach(e => { e.statsEffective = true; }); return r; };
const reals = (n, per, model) => Array.from({ length: n }, (_, i) => realLike(i, per, model));
const gate = (rs) => P.compareEvents(rs);

(async () => {
  console.log('--- 問題1: 重複した戦報 ---');
  const base = reals(48, 20), g0 = gate(base);
  chk('基準: 独立した48戦報で昇格提案が出る(機構が生きている)', g0.models.B.proposeVerified && g0.rejected.duplicate === 0);
  const one = realLike(1, 30), five = [one, clone(one), clone(one), clone(one), clone(one)];
  const g1 = gate(five); chk('同一戦報の再提出(5回)は1件だけ採用', g1.accepted === 1 && g1.rejected.duplicate === 4, JSON.stringify(g1.rejected));
  const g2 = gate([one, ...Array.from({ length: 9 }, (_, i) => Object.assign(clone(one), { id: 'copy-' + i, source: Object.assign({}, one.source, { battleId: 'cb' + i }) }))]);
  chk('idとbattleIdだけ変えた同一内容も重複として除外', g2.accepted === 1 && g2.rejectedDetail.duplicate.every(d => /内容が同一/.test(d.reason)), g2.rejectedDetail.duplicate[0] && g2.rejectedDetail.duplicate[0].reason);
  const sameId = clone(realLike(2, 20)); sameId.id = one.id; sameId.source.battleId = 'zz'; chk('同じidは重複として除外', gate([one, sameId]).rejected.duplicate === 1);
  const sameB = realLike(3, 20); sameB.source.battleId = one.source.battleId; chk('同じbattleIdは重複として除外', gate([one, sameB]).rejected.duplicate === 1);
  const part = realLike(1, 30); part.id = 'part'; part.source.battleId = 'bp'; part.events = part.events.slice(0, 25).concat(realLike(77, 6).events); // 8割以上が既出
  chk('イベントの8割以上が既出の戦報(部分的な再提出)は重複として除外', gate([one, part]).rejected.duplicate === 1);
  const pad = Array.from({ length: 12 }, (_, i) => Object.assign(clone(one), { id: 'pad' + i, source: Object.assign({}, one.source, { battleId: 'pb' + i }) }));
  const g3 = gate([one, ...pad]); chk('同じ戦報で件数を水増ししても昇格提案は出ない', !g3.models.B.proposeVerified && g3.accepted === 1);
  const oneGroup = Array.from({ length: 30 }, (_, i) => realLike(100 + i, 20, null, 99)); const g4 = gate(oneGroup);
  chk('同じ編成(groupKey)だけの戦報は件数があっても昇格提案しない(独立性)', !g4.models.B.proposeVerified && g4.independent.groups === 1, g4.models.B.status.slice(0, 50));
  chk('独立した戦報が少ない(4件)場合は昇格提案しない', !gate(reals(4, 60)).models.B.proposeVerified);

  console.log('--- 問題2: 合成データの混入 ---');
  const synthBig = P.makeSyntheticEvents(3000, 3, { physModel: 'B' });
  const badReals = reals(48, 20, { physModel: 'A' }); // 式Bから外れた実戦報の体裁
  const mixed = gate([...badReals, synthBig]), onlyReal = gate(badReals);
  chk('実戦報がBから外れているとき、合成3000件を足しても誤差は薄まらない', mixed.models.B.wAbsErr === onlyReal.models.B.wAbsErr && mixed.models.B.n === onlyReal.models.B.n && mixed.models.B.wAbsErr > 0.15 && !mixed.models.B.proposeVerified, `B誤差=${(mixed.models.B.wAbsErr * 100).toFixed(1)}%`);
  chk('合成を足しても結果が変わらない(統計・判定・n)', JSON.stringify(gate([...base, synthBig]).models.B) === JSON.stringify(g0.models.B));
  chk('合成戦報だけでは昇格提案もnも出ない', (() => { const g = gate([synthBig]); return !g.models.B.proposeVerified && g.models.B.n === 0 && g.selfTest.B.n > 0 && g.rejected.synthetic === 1; })());
  const flip = clone(synthBig); flip.synthetic = false; flip.source.consent = true; flip.source.anonymized = true;
  chk('synthetic:false に書き換えても、idや出典の合成の印で除外される', gate([flip]).rejected.synthetic === 1 && gate([flip]).accepted === 0);
  const noFlag = realLike(5, 40); delete noFlag.synthetic; chk('syntheticフラグが無い戦報は合成扱いで除外', gate([noFlag]).rejected.synthetic === 1);
  const marked = [['id', (r) => { r.id = 'synthetic-9'; }], ['出典の備考', (r) => { r.source.note = '合成データ'; }], ['地域', (r) => { r.source.region = '合成'; }], ['版', (r) => { r.source.gameVersion = 'synthetic-v1'; }]];
  chk('合成の印(id/備考/地域/版)のいずれかがあれば除外', marked.every(([n, f]) => { const r = realLike(6, 40); f(r); return gate([r]).rejected.synthetic === 1; }));
  chk('実戦報の必須(同意・匿名化)が無いものは取り込まない', (() => { const r = realLike(7, 40); r.source.consent = false; const g = gate([r]); return g.rejected.invalid === 1 && g.accepted === 0; })());
  chk('合成の自己整合はselfTestに別掲され、昇格には影響しない', g0.selfTest.B.note.includes('昇格判定には使われません') && E.formulaStatus().counts.verified === 0);

  console.log('--- 問題3: 根拠区分・効果の有効性 ---');
  const fx = E.makeFixture('light'), reg0 = R.fromSyntheticFixture(fx, 'p3');
  const real = (f) => { const r = clone(reg0); r.meta.synthetic = false; r.meta.source = '手入力'; r.tactics.forEach(t => { t.tier = 'measured'; t.source = '出典'; }); r.generals.forEach(g => { g.tier = 'measured'; g.source = '出典'; }); f && f(r); return r; };
  chk('基準: 実データ扱い・measuredの合成由来データは検証を通る', R.validate(real()).ok, R.validate(real()).errors.slice(0, 2).join('/'));
  const vr = (f) => R.validate(real(f));
  chk('verifiedの自己申告(承認なし)は拒否', !vr(r => { r.tactics[3].tier = 'verified'; }).ok && /verification/.test(vr(r => { r.tactics[3].tier = 'verified'; }).errors.join()));
  chk('武将のverified自己申告も拒否', !vr(r => { r.generals[0].tier = 'verified'; }).ok);
  chk('verified: 承認者・日付・根拠戦報があれば通る', vr(r => { r.tactics[3].tier = 'verified'; r.tactics[3].verification = { approvedBy: '監督', approvedAt: '2026-12-01', reportIds: ['rpt-1'] }; }).ok);
  chk('verified: 根拠戦報が空なら拒否', !vr(r => { r.tactics[3].tier = 'verified'; r.tactics[3].verification = { approvedBy: '監督', approvedAt: '2026-12-01', reportIds: [] }; }).ok);
  const fxi = (r, i) => { const t = r.tactics.find(x => x.id === i); return t; };
  const bad = {
    '兵刃ダメージの対象が自分': (r) => { fxi(r, 40).fx = [{ t: 'phys', tg: 'self', c: 1 }]; },
    '回復の対象が敵': (r) => { fxi(r, 40).fx = [{ t: 'heal', tg: 'e1', c: 1 }]; },
    '状態異常の対象が味方': (r) => { fxi(r, 40).fx = [{ t: 'state', tg: 'a1', s: 'stun', turns: 1 }]; },
    'passiveがダメージ効果を持つ': (r) => { const t = r.tactics.find(x => x.kind === 'passive' && x.extra); t.fx = [{ t: 'phys', tg: 'e1', c: 1 }]; },
    '倍率が0': (r) => { fxi(r, 40).fx = [{ t: 'phys', tg: 'e1', c: 0 }]; },
    '倍率が負': (r) => { fxi(r, 40).fx = [{ t: 'strat', tg: 'e1', c: -2 }]; },
    '倍率が大きすぎる(1000)': (r) => { fxi(r, 40).fx = [{ t: 'phys', tg: 'e1', c: 1000 }]; },
    'turnsが0': (r) => { fxi(r, 40).fx = [{ t: 'rest', tg: 'self', c: 0.5, turns: 0 }]; },
    'turnsが小数': (r) => { fxi(r, 40).fx = [{ t: 'rest', tg: 'self', c: 0.5, turns: 1.5 }]; },
    'turnsが100': (r) => { fxi(r, 40).fx = [{ t: 'state', tg: 'e1', s: 'stun', turns: 100 }]; },
    'buffの能力番号が不正': (r) => { fxi(r, 40).fx = [{ t: 'buff', tg: 'self', a: 9, v: 5, turns: 2 }]; },
    '発動率変化が範囲外': (r) => { fxi(r, 40).fx = [{ t: 'rate', tg: 'aAll', v: 2, turns: 2 }]; },
    'ref倍率が負': (r) => { fxi(r, 40).fx = [{ t: 'buff', tg: 'self', a: 0, ref: 0, f: -1, turns: 2 }]; },
    '効果が空でsupported': (r) => { fxi(r, 40).fx = []; delete fxi(r, 40).status; },
    '使える兵種が空': (r) => { fxi(r, 40).allowedTypes = []; },
    '発動率が1超': (r) => { const t = r.tactics.find(x => x.kind === 'active'); t.rate = 1.5; },
    '能力値が上限超': (r) => { r.generals[0].atk = 5000; },
    '兵力が負': (r) => { r.generals[0].troops = -1; },
    'コストが負': (r) => { r.generals[0].cost = -1; },
    '固有戦法IDが無い': (r) => { r.generals[0].innate = 'none'; },
  };
  const results = Object.entries(bad).map(([n, f]) => [n, vr(f)]);
  chk(`無効な効果・値を全拒否(${results.length}種)`, results.every(([n, v]) => !v.ok), results.filter(([n, v]) => v.ok).map(([n]) => n).join(',') || 'すべて拒否');
  chk('拒否理由は具体的(対象・範囲が分かる)', /対象|範囲|c は|turns/.test(vr(bad['兵刃ダメージの対象が自分']).errors.join()) && /turns/.test(vr(bad['turnsが100']).errors.join()));
  chk('同梱の合成サンプル(data/)は厳格検証を通る', R.validate(JSON.parse(fs.readFileSync(path.join(__dirname, '../data/sample-synthetic-registry.json'), 'utf8'))).ok);
  chk('合成フィクスチャの全戦法60件が厳格検証を通る', R.validate(reg0).ok);
  const ex = real(r => { const t = r.tactics.find(x => x.id === 40); t.extra = true; r.generals[0].innate = 40; }), ie = R.toFixture(ex);
  chk('固有と追加の両方に使える戦法(extra)は追加枠として使える', ie.fixture.tactics.find(t => t.extId === 40) && ie.fixture.tactics.find(t => t.extId === 40).innateOnly === false);

  console.log('--- 問題4: 所持数不足の無限ループ ---');
  const child = (code) => { const t = cp.spawnSync('node', ['-e', `const E=require(${JSON.stringify(path.join(__dirname, '../src/engine.js'))});const S=require(${JSON.stringify(path.join(__dirname, '../src/search2.js'))});(async()=>{const fx=E.makeFixture('light');${code}})()`], { timeout: 8000, encoding: 'utf8' }); return { hung: !!t.error, out: String(t.stdout).trim(), status: t.status }; };
  const cases = {
    '武将2名': `console.log(JSON.stringify(E.genCandidates(fx,5,1,{costLimit:9},{gen:[0,1]}).length))`,
    '武将0名': `console.log(JSON.stringify(E.genCandidates(fx,5,1,{costLimit:9},{gen:[]}).length))`,
    '追加戦法3種': `console.log(JSON.stringify(E.genCandidates(fx,5,1,{costLimit:9},{tac:[30,31,32]}).length))`,
    '追加戦法0種': `console.log(JSON.stringify(E.genCandidates(fx,5,1,{costLimit:9},{tac:[]}).length))`,
    '所持戦法が5種': `console.log(JSON.stringify(E.genCandidates(fx,5,1,{costLimit:9,ownedTactics:[30,31,32,33,34]}).length))`,
    '禁止枠で武将不足': `console.log(JSON.stringify(E.genCandidates(fx,5,1,{costLimit:9,banned:[0,1,2]},{gen:[0,1,2,3]}).length))`,
    '固定枠が4名': `console.log(JSON.stringify(E.genCandidates(fx,5,1,{costLimit:9,locked:[0,1,2,3]}).length))`,
    '固定枠が重複': `console.log(JSON.stringify(E.genCandidates(fx,5,1,{costLimit:9,locked:[1,1]}).length))`,
    'コスト上限が小さすぎる': `console.log(JSON.stringify(E.genCandidates(fx,5,1,{costLimit:2}).length))`,
    '探索(基準方式)': `const r=await E.searchPipeline({fixture:fx,enemies:fx.enemies,evalFn:E.syncEvalFn(fx,E.makeRules()),params:{pools:{gen:[0,1]}}});console.log(r.error+'|'+r.top.length)`,
    '全探索方式': `let o=[];for(const m of S.METHODS){const r=await S.runMethod(m,{fx,enemies:fx.enemies,evalFn:E.syncEvalFn(fx,E.makeRules()),budget:8640,seed:1,pools:{gen:[0,1]}});o.push(r.error+':'+r.top.length)}console.log(o.join(','))`,
    '敵編成なし': `const r=await S.runMethod('baseline',{fx,enemies:[],evalFn:E.syncEvalFn(fx,E.makeRules()),budget:8640,seed:1});console.log(r.error+'|'+r.reason)`,
  };
  for (const [n, code] of Object.entries(cases)) { const c = child(code); const ok = !c.hung && c.status === 0 && (/^0$/.test(c.out) || /infeasible/.test(c.out)); chk(`${n}: 8秒以内に終了し、空/理由つきで返る`, ok, c.hung ? 'タイムアウト(無限ループ)' : c.out); }
  const f = E.feasibility(fx, {}, { gen: [0, 1] }); chk('理由メッセージ: 必要数と現在数を含む', !f.ok && /必要3名/.test(f.reason) && /2名/.test(f.reason), f.reason);
  chk('理由: 追加戦法不足・コスト・固定枠', /必要6種/.test(E.feasibility(fx, {}, { tac: [30, 31] }).reason) && /コスト上限/.test(E.feasibility(fx, { costLimit: 2 }).reason) && /4名以上/.test(E.feasibility(fx, { locked: [0, 1, 2, 3] }).reason));
  chk('通常の所持では実行可能と判定', E.feasibility(fx, { costLimit: 9 }).ok);
  const tiny = clone(reg0); tiny.generals = tiny.generals.slice(0, 2); const keepInnate = new Set(tiny.generals.map(g => g.innate)); tiny.tactics = tiny.tactics.filter(t => keepInnate.has(t.id) || t.id >= 30);
  const ti = R.toFixture(Object.assign(tiny, {}), { trusted: ['official', 'verified', 'measured', 'assumption'] });
  chk('登録データの所持不足: 変換時に「探索できません」と理由を出す', !ti.coverage.feasibility.ok && ti.coverage.notice.some(x => /探索できません/.test(x)), ti.coverage.feasibility.reason);
  const mfx = E.makeFixture('medium'), pr = await S.runMethod('baseline', { fx: mfx, enemies: mfx.enemies, evalFn: E.syncEvalFn(mfx, E.makeRules()), budget: 8640, seed: 42 });
  chk('性能改善の維持: 通常ケースの探索結果は従来と同一(基準回帰)', E.teamKey(pr.top[0].team) === '0:40,43|1:39,42|29:48,52' && pr.battles === 8640);
  const rec = await S.runMethod(S.RECOMMENDED, { fx: mfx, enemies: mfx.enemies, evalFn: E.syncEvalFn(mfx, E.makeRules()), seed: 42 });
  chk('性能改善の維持: 既定予算25920・推奨方式が従来どおり動く', S.DEFAULT_BUDGET === 25920 && rec.top.length === 10 && rec.battles > 25000 && rec.battles <= 25920, `battles=${rec.battles}`);
  console.log(fail ? fail + ' FAIL' : 'ALL PASS'); process.exit(fail ? 1 : 0);
})();
