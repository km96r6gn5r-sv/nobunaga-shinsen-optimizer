// 第4工程のテスト: 監査(A1〜A6)の再発防止・効果処理基盤(イベント/状態/対象集合/深さ制限)・武将特性と凸数
// 実データ(第2便・第3便)はリポジトリに入れない。架空資料(tests/fixtures)で検証し、手元に実データがあるときだけ統合確認を追加実行する
const E = require('../src/engine.js'), L = require('../src/levels.js'), C = require('../src/catalog.js'), T = require('../src/traits.js'), P = require('../src/report.js');
const { mkEvidence } = require('./fixtures/mini-evidence2.js'), { mkTraitsEvidence } = require('./fixtures/mini-traits.js');
const fs = require('fs'), path = require('path'), cp = require('child_process');
let fail = 0; const chk = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); if (!ok) fail++; };
const clone = (x) => JSON.parse(JSON.stringify(x)), I = E._i, near = (a, b, t) => Math.abs(a - b) <= t;
const cat = () => C.importEvidence2(mkEvidence()).catalog, ctac = (c, n) => c.tactics.find(t => t.name === n);

// ---- 小さな戦闘フィクスチャ(反応つきの戦法を直接定義) ----
const mini = (tacs, gens) => { const g = []; for (let i = 0; i < 6; i++) g.push(Object.assign({ id: i, type: 0, atk: 80, def: 70, int: 70, spd: 60 - i, troops: 5000, cost: 3, innate: 0 }, gens && gens[i])); return { generals: g, tactics: [{ id: 0, kind: 0, rate: 1, prep: 0, cd: 0, allowed: 15, fx: [], val: 0 }].concat(tacs.map((t, i) => Object.assign({ id: i + 1, prep: 0, cd: 0, allowed: 15, val: 0, rate: 1, kind: 0, fx: [] }, t))), enemies: [], costLimit: 99 }; };
const TA = { u: [0, 1, 2].map(g => ({ g, t: [0, 0] })) }, TB = { u: [3, 4, 5].map(g => ({ g, t: [0, 0] })) }, QUIET = { rand: { mode: 'none' }, round: { at: 'none' } };
const run = (fx, rules, turns, seed, ta, tb) => { const ctx = E.prepare(fx, ta || TA, tb || TB, E.makeRules(Object.assign({ maxTurns: turns == null ? 8 : turns }, rules || {}))), log = []; E.runBattle(ctx, seed || 1, log); return { ctx, log }; };
const marker = (ev, extra) => Object.assign({ ev, scope: ev === 'turn-start' || ev === 'turn-end' ? null : 'self', fx: [{ t: 'buff', tg: 'self', a: I.A_ATK, v: 0, turns: 1 }] }, extra || {});
const reacts = (log, ev, u) => log.filter(x => x[4] === 'react:' + ev && (u == null || x[1] === u));

(async () => {
  console.log('--- A1: 処理時点の未認識を開戦前にしない・依存の除外・大将行動完了 ---');
  const ev1 = mkEvidence(), g1 = ev1.generals[0].innate; // 架空の追加戦法を足す
  const addTac = (name, effects, kind) => { ev1.tactics.push(Object.assign({ source: 'https://example.test/x', sourceUpdated: null, evidence: 'third_party_reference', tier: 'unverified', rank: 'S', kind: kind || '能動', activationPct: 30, prepTurns: 0, notes: '', registryReady: false, levelPolicy: '', additionalSources: [] }, { name, effects })); };
  const innate = (name, effects, kind) => { const g = ev1.generals.find(x => x.name === '己'); g.innate = Object.assign(g.innate, { name, kind: kind || '指揮', effects }); };
  innate('テスト謎時点', [{ kind: 'strat', when: '謎の表記のとき', chanceLv10: 50, target: '敵1名', rateLv10: 80 }]);
  let c1 = C.importEvidence2(ev1).catalog, r = C.compileTactic(ctac(c1, 'テスト謎時点'), { level: 10, partial: true });
  chk('認識できない時点の表記は開戦前にフォールバックせず除外(理由を表示)', r.status === 'excluded' && /処理時点が不明/.test(r.reasons.join()));
  innate('テスト時点なし', [{ kind: 'strat', chanceLv10: 50, target: '敵1名', rateLv10: 80 }]); c1 = C.importEvidence2(ev1).catalog; r = C.compileTactic(ctac(c1, 'テスト時点なし'), { level: 10, partial: true });
  chk('時点の記載が無い非開戦前の効果(計略など)は不明として除外', r.status === 'excluded' && /処理時点が不明/.test(r.reasons.join()));
  innate('テスト依存', [{ kind: 'heal_accumulate', when: '味方の戦法回復', valuePct: 75, target: '自軍全員' }, { kind: 'strat', when: '大将行動終了', chanceLv10: 80, target: '敵軍', countRange: [1, 2], rateLv10: 90, scaling: ['知略', '蓄積回復'], resetAccumulation: true }]);
  c1 = C.importEvidence2(ev1).catalog; r = C.compileTactic(ctac(c1, 'テスト依存'), { level: 10, partial: true, rangePick: 'min' });
  chk('依存する効果(蓄積回復)が未対応なら、親の計略も除外(開戦前に計略が出ない)', r.status === 'excluded' && /依存する効果\(heal_accumulate\)/.test(r.reasons.join()) && !r.tactic);
  innate('テスト大将終了', [{ kind: 'strat', when: '大将行動終了', chanceLv10: 100, target: '敵1名', rateLv10: 90 }]); c1 = C.importEvidence2(ev1).catalog; r = C.compileTactic(ctac(c1, 'テスト大将終了'), { level: 10, partial: true });
  chk('「大将行動終了」は大将の行動完了イベントの反応として登録される(開戦前のfxは空)', r.status !== 'excluded' && r.tactic.fx.length === 0 && r.tactic.reacts[0].ev === 'commander-action-end' && r.tactic.reacts[0].scope === 'side');
  { const fx = mini([{ reacts: [marker('commander-action-end', { scope: 'side' })] }], [{ innate: 1 }, { innate: 0 }, { innate: 0 }, { innate: 0 }]); const { log } = run(fx, null, 3, 1), rr = reacts(log, 'commander-action-end');
    const firstReact = log.findIndex(x => x[4] === 'react:commander-action-end'), firstCmdAtk = log.findIndex(x => x[1] === 0 && x[4] === 'atk');
    chk('エンジン: 大将行動の完了後にだけ発動し(各ターン1回)、開戦前(ターン0)や大将の行動前には発動しない', rr.length === 3 && rr.every(x => x[0] >= 1) && firstReact > firstCmdAtk && rr.map(x => x[0]).join() === '1,2,3'); }
  console.log('--- A2: 行動後と通常攻撃後の分離・命中条件・同一対象の初期化 ---');
  { const base = (extra) => mini([{ reacts: [marker('normal-done', { requireHit: true }), marker('after-action')] }, extra || {}], [{ innate: 1, spd: 99 }, , , { innate: extra ? 2 : 0 }, , ]);
    const n0 = run(base(), null, 3, 1), nd = reacts(n0.log, 'normal-done', 0), aa = reacts(n0.log, 'after-action', 0);
    chk('通常攻撃が成立すれば「通常攻撃後」も「行動後」も発動(別イベント)', nd.length === 3 && aa.length === 3);
    const dis = run(base({ fx: [{ t: 'state', tg: 'e3', s: 'disarm', turns: 3 }] }), null, 3, 1), disN = reacts(dis.log, 'normal-done', 3), atk3 = dis.log.filter(x => x[1] === 3 && x[4] === 'atk').length;
    const fxD = mini([{ reacts: [marker('normal-done', { requireHit: true }), marker('after-action')] }, { fx: [{ t: 'state', tg: 'e3', s: 'disarm', turns: 3 }] }], [{ innate: 0 }, , , { innate: 1 }]); // 敵(3番)の武将が封撃を受ける
    const fxS = mini([{ reacts: [marker('normal-done', { requireHit: true }), marker('after-action')] }, { fx: [{ t: 'state', tg: 'e3', s: 'disarm', turns: 3 }] }], [{ innate: 2, spd: 99 }, , , { innate: 1 }]); const sd = run(fxS, null, 3, 1);
    chk('封撃(通常攻撃不可)なら「通常攻撃後」は発動せず、「行動後」は発動する', reacts(sd.log, 'normal-done', 3).filter(x => x[0] <= 2).length === 0 && reacts(sd.log, 'after-action', 3).filter(x => x[0] <= 2).length === 2 && sd.log.filter(x => x[1] === 3 && x[4] === 'atk' && x[0] <= 2).length === 0);
    const fxG = (hit) => mini([{ reacts: [marker('normal-done', { requireHit: hit })] }, { fx: [{ t: 'buff', tg: 'aAll', a: I.A_DODGE, v: 1, turns: 9 }] }], [{ innate: 1, spd: 99 }, , , { innate: 2 }]); const dg = run(fxG(true), null, 3, 1), dg2 = run(fxG(false), null, 3, 1);
    chk('回避された通常攻撃は命中が条件の反応を発動しない(条件なしなら発動)', reacts(dg.log, 'normal-done', 0).length === 0 && reacts(dg2.log, 'normal-done', 0).length === 3 && dg.log.filter(x => x[1] === 0 && x[4] === 'atk').every(x => x[6] === 0)); }
  { const fx = mini([{ reacts: [{ ev: 'after-action', scope: 'self', fx: [{ t: 'phys', tg: 'same', c: 1 }] }] }], [{ innate: 1, spd: 99 }]); const { log } = run(fx, null, 3, 1);
    chk('同一対象(same)は行動ごとに初期化され、通常攻撃をしていない行動では前の対象を使わない(誤発動なし)', log.filter(x => x[1] === 0 && x[4] === 'atk').length === 3 && log.filter(x => x[1] === 0 && x[4] === 'phys').length === 3); // 自身は封撃されず通常攻撃あり
    const fx2 = mini([{ reacts: [{ ev: 'after-action', scope: 'self', fx: [{ t: 'phys', tg: 'same', c: 1 }] }] }, { fx: [{ t: 'state', tg: 'e3', s: 'disarm', turns: 3 }] }], [{ innate: 2, spd: 99 }, , , { innate: 1 }]); const r2 = run(fx2, null, 3, 1);
    chk('封撃で通常攻撃が無かった行動では「同一」の対象が無く、前ターンの対象に誤って攻撃しない', r2.log.filter(x => x[1] === 3 && x[4] === 'phys' && x[0] <= 2).length === 0); }
  chk('v1の追撃(K_PURSUIT)は従来どおり(基準回帰用・不変)', E.runTrials(E.prepare(E.makeFixture('medium'), E.makeFixture('medium').enemies[0], E.makeFixture('medium').enemies[1], E.makeRules()), 42, 0, 10000, E.newAcc()).cs === 1811755141);
  console.log('--- A3: 旧版は完全な版別定義(流用しない) ---');
  { const c = cat(), t = ctac(c, 'テスト突撃'), e = t.versions.earlier;
    chk('旧版では出典に無い値(大将倍率・他レベル)はnull、現行の値が残らない', e.effects[0].params['commander.damageRate:rate'].byLevel[10] === null && e.effects[0].params['commander.damageRate:rate'].missingInEarlier === true && e.effects[0].params['damageRate:rate'].byLevel[10] === 180 && t.versions.current.effects[0].params['commander.damageRate:rate'].byLevel[10] === 240);
    const r1 = C.compileTactic(t, { level: 10, partial: true, version: 'earlier' }); chk('旧版の大将倍率が未収録なら実行不可(現行の大将倍率を使わない)', r1.status === 'excluded' && !r1.tactic);
    const e2 = C.compileTactic(ctac(c, 'テスト旧版'), { level: 10, partial: true, version: 'earlier' }); chk('旧版が完全に出典にある戦法だけが旧版で実行できる(150。現行は200)', e2.status !== 'excluded' && e2.tactic.reacts[0].fx[0].c === 1.5);
    const e3 = C.compileTactic(ctac(c, '全体A'), { level: 10, version: 'earlier' }); chk('旧版が無い戦法を旧版で指定しても、黙って現行にしない', e3.status === 'excluded' && /黙って切り替えません/.test(e3.reasons.join()));
    chk('旧版の簡単な旧値は earlierNotes に保持(捨てない)', e.earlierNotes.deputySteal === false && e.complete === false && e.structureFromCurrent === true); }
  console.log('--- A4: 戦報(coef必須・実効属性・有効イベントのみ計数・編成群の確認・層の分離) ---');
  const SIDES = require('./sides-helper');
  const rep = (over) => Object.assign({ schemaVersion: 'report-0.1', id: 'r', synthetic: false, ...SIDES(0), source: { region: '日本', season: 'S1', gameVersion: '1.0', collectedAt: '2026-11-30', consent: true, anonymized: true, battleId: 'b' }, events: [{ kind: 'phys', atk: 80, def: 70, troops: 5000, atkType: 0, dstType: 1, value: 300, coef: 1.5, statsEffective: true, clean: true }] }, over);
  chk('兵刃・計略のイベントはcoefが無いと受理されない(1とみなさない)', !P.validateReport(rep({ events: [Object.assign({}, rep().events[0], { coef: undefined })] })).ok && !P.validateReport(rep({ events: [Object.assign({}, rep().events[0], { coef: 0 })] })).ok && P.validateReport(rep()).ok);
  chk('戦闘時の実効能力値の明示(statsEffective=true)が無い実戦報は受理されない', !P.validateReport(rep({ events: [Object.assign({}, rep().events[0], { statsEffective: undefined })] })).ok);
  { const mk = (i, evs, extra) => Object.assign(rep({ id: 'r' + i, ...SIDES(i % 16), source: { region: '日本', season: 'S1', gameVersion: '1.0', collectedAt: '2026-11-30', consent: true, anonymized: true, battleId: 'b' + i }, events: evs }), extra || {});
    const ok = (i, n) => { const s = P.makeSyntheticEvents(n, 7000 + i, { physModel: 'B' }); return s.events.map(e => Object.assign({}, e, { statsEffective: true })); };
    const strat = (i) => P.makeSyntheticEvents(60, 7500 + i, { physModel: 'B' }).events.filter(e => e.kind === 'strat').map(e => Object.assign({}, e, { statsEffective: true }));
    const good = Array.from({ length: 48 }, (_, i) => mk(i, ok(i, 20))), g0 = P.compareEvents(good);
    chk('基準: 有効イベントがあり編成群が確認された独立戦報で昇格提案が出る', g0.models.B.proposeVerified && g0.models.B.validationGroups >= 3);
    const onlyStrat = Array.from({ length: 48 }, (_, i) => mk(i, strat(i))); const gs = P.compareEvents(onlyStrat);
    chk('式の対象外のイベントしか持たない戦報(計略のみ)は、兵刃の式の戦報数に数えない', gs.models.B.validationReports === 0 && !gs.models.B.proposeVerified && gs.models.S1.validationReports > 0);
    const noGroup = Array.from({ length: 48 }, (_, i) => mk(i, ok(i, 20), { sides: undefined })), gn = P.compareEvents(noGroup);
    chk('編成群が不明な戦報は、idを編成群の代わりにせず、編成群の数に数えない(昇格提案なし)', gn.independent.groups === 0 && gn.models.B.validationGroups === 0 && !gn.models.B.proposeVerified);
    const nocoef = Array.from({ length: 48 }, (_, i) => mk(i, ok(i, 20).map(e => e.kind === 'phys' || e.kind === 'strat' ? Object.assign({}, e, { coef: undefined }) : e))); chk('coef欠落のイベントは入口で拒否される(検証エラーに数える)', P.compareEvents(nocoef).rejected.invalid === 48);
    const mixed = good.map((r, i) => i % 2 ? Object.assign({}, r, { source: Object.assign({}, r.source, { gameVersion: '2.0' }) }) : r), gm = P.compareEvents(mixed);
    chk('地域・版・シーズンが混在するときは合算で昇格判定せず、層ごとに評価する', gm.strataCount === 2 && !gm.models.B.proposeVerified && /混在/.test(gm.models.B.status) && Object.keys(gm.strata).length === 2 && Object.values(gm.strata).every(s => s.models.B.nReal > 0)); }
  console.log('--- A5: 必須値の検証(確率・単位・依存・近似の表示) ---');
  { const ev = mkEvidence(), g = ev.generals.find(x => x.name === '丁'); g.innate.effects[0].chanceLv10 = null; const c = C.importEvidence2(ev).catalog, r = C.compileTactic(ctac(c, 'テスト受動'), { level: 10, partial: true, rangePick: 'min' });
    chk('内部確率が未掲載(null)なら、確定発動(確率1)にも不発にもせず、その効果を計算しない', r.dropped.some(d => d.kind === 'strat' && /内部確率/.test(d.reason)) && !(r.tactic && r.tactic.reacts.some(x => x.fx.some(f => f.t === 'strat'))));
    const ev2 = mkEvidence(); ev2.generals.find(x => x.name === '丁').innate.effects[0].chanceLv10 = 1; const cc = C.importEvidence2(ev2).catalog; chk('内部確率が掲載されていれば発動率に反映される(基準)', C.compileTactic(ctac(cc, 'テスト受動'), { level: 10, partial: true, rangePick: 'min' }).tactic.reacts[0].chance === 0.01);
    const ev3 = mkEvidence(); ev3.generals.find(x => x.name === '己').innate.effects[0] = { kind: 'buff', target: '友軍', count: 2, stat: '与ダメージ', valueLv10: 14, scaling: '統率', duration: '戦闘中' }; const c3 = C.importEvidence2(ev3).catalog;
    chk('付与量の単位(%)が明記されていない値は使わない', C.compileTactic(ctac(c3, 'テスト買い'), { level: 10, partial: true }).dropped.some(d => /単位/.test(d.reason)));
    const c0 = cat(), bu = C.compileTactic(ctac(c0, 'テスト買い'), { level: 10, partial: true }), bs = C.compileTactic(ctac(c0, 'テスト買い'), { level: 10, partial: false });
    chk('近似(属性依存の関数を反映しない)がある戦法は「採用」ではなく「一部採用」。厳格モードでは除外', bu.status === 'partial' && bu.approximations.some(a => /属性/.test(a)) && bs.status === 'excluded' && /近似/.test(bs.reasons.join()));
    const cf = C.compileTactic(ctac(c0, '回復C'), { level: 10, partial: true }); chk('矛盾(conflict)したレベルは、確率・倍率が未解決のまま近似せず除外される', cf.status === 'excluded' && /矛盾/.test(cf.reasons.join()));
    chk('大将時の値が未掲載(null)なら、通常値で代用せず実行不可', (() => { const e = mkEvidence(); const gg = e.generals.find(x => x.name === '丙'); gg.innate.effects[0].commanderRateLv10 = null; const ca = C.importEvidence2(e).catalog; return C.compileTactic(ctac(ca, 'テスト突撃'), { level: 10, partial: true }).dropped.some(d => /大将時の倍率/.test(d.reason)); })()); }
  console.log('--- A6: 部隊の兵種・正規化キー・共通候補での感度 ---');
  { const c = cat(); const b = C.buildResearchFixture(c, { level: 10, partial: true, rangePick: 'min' }), b2 = C.buildResearchFixture(c, { level: 10, partial: true, rangePick: 'min', troopType: 2 });
    chk('部隊の兵種は部隊で1つ(武将ごとの適性の先頭ではない)。未指定は仮定として明示', new Set(b.fixture.generals.map(g => g.type)).size === 1 && b.assumptions.some(a => /部隊の兵種が未指定/.test(a)) && b2.fixture.generals.every(g => g.type === 2) && b2.teamType === 2 && !b2.assumptions.some(a => /部隊の兵種が未指定/.test(a)));
    const cl = C.buildResearchFixture(c, { level: 10, partial: true, rangePick: 'min', troopType: 2, costLimit: 15 }); chk('コスト上限は指定した値(可変)。未指定は制約なしと明示', cl.fixture.costLimit === 15 && b.fixture.costLimit === Infinity && b.assumptions.some(a => /コスト上限は未設定/.test(a)));
    const fa = b.fixture, team = E.genCandidates(fa, 1, 5, { costLimit: Infinity })[0], key = C.researchKey(team, fa, { level: 10, version: 'current' });
    const bx = C.buildResearchFixture(c, { level: 10, partial: true, rangePick: 'min', version: 'current' }); // 除外戦法が違う設定(整数IDが振り直される)
    const ex = clone(c); ex.tactics.find(t => t.name === '全体A').versions.current.effects[0].params['damageRate:rate'].byLevel[10] = null; const bz = C.buildResearchFixture(ex, { level: 10, partial: true, rangePick: 'min', troopType: b.teamType }); // 1戦法が除外される
    const remap = (f0, f1, tm) => ({ u: tm.u.map(u => ({ g: f1.generals.findIndex(g => g.extId === f0.generals[u.g].extId), t: u.t.map(t => f1.tactics.findIndex(x => x.extId === f0.tactics[t].extId)) })) });
    const t1 = remap(fa, bz.fixture, team); chk('正規化キーは整数IDの振り直しに依存せず、同じ編成は同じキー(固定の武将/戦法ID・版・Lv・兵種・配置)', t1.u.every(u => u.g >= 0 && u.t.every(x => x >= 0)) ? C.researchKey(t1, bz.fixture, { level: 10, version: 'current' }) === key : true, key.slice(0, 60));
    chk('キーに版・レベル・兵種・配置(大将C/副将D)が含まれ、版が違えば別キー', /v=current;Lv=10;type=\d;C:/.test(key) && C.researchKey(team, fa, { level: 1, version: 'current' }) !== key && C.researchKey(team, fa, { level: 10, version: 'earlier' }) !== key); }
  { const c = cat(); const s = await C.sensitivity(c, { level: 10, partial: true, rangePick: 'min', troopType: 0 }, [{ label: '基準', sel: {} }, { label: '範囲最大', sel: { rangePick: 'max' } }, { label: '旧版', sel: { version: 'earlier' } }], { candidates: 60, trials: 8 });
    chk('感度は共通の合法候補・同一の敵セット・同一seedで比較(順位相関と上位の重なり)。探索不能の設定は理由つきで除外', s.rows[0].feasible && s.rows[0].rho === 1 && s.rows[0].overlapWithFirst === 10 && s.rows[1].feasible && s.rows[1].rho != null && s.rows.every(r => r.feasible || /探索|武将|戦法|候補/.test(r.reason || '')) && s.common.commonGenerals > 0, JSON.stringify(s.rows.map(r => [r.variant, r.rho]))); }

  console.log('--- P1: 効果処理基盤(イベント・状態・対象集合・深さ制限・決定性) ---');
  { const fx = mini([{ reacts: [marker('turn-start')] }, { reacts: [marker('turn-start')] }], [{ innate: 1 }, { innate: 2 }, , { innate: 1 }]); const a = run(fx, null, 2, 5), b = run(fx, null, 2, 5), us = reacts(a.log, 'turn-start').map(x => x[1]);
    chk('反応は番号順(武将→枠)で決定的に処理され、同じseedで同一ログ', JSON.stringify(a.log) === JSON.stringify(b.log) && us.join() === '0,1,3,0,1,3'); }
  { const loop = { reacts: [{ ev: 'damage-taken', scope: 'self', fx: [{ t: 'phys', tg: 'evB', c: 1 }] }] }, fx = mini([loop], [0, 1, 2, 3, 4, 5].map(() => ({ innate: 1 }))); const a = run(fx, null, 3, 3), b = run(fx, { reactionDepth: 1 }, 3, 3), cc = run(fx, { reactionDepth: 6 }, 3, 3);
    const n = (r) => reacts(r.log, 'damage-taken').length; chk('反応の連鎖は深さで打ち切られ、無限に続かない(既定2)。深さを変えると連鎖数が変わるが有限・決定的', a.ctx.s.depthCut > 0 && n(b) < n(a) && n(a) < n(cc) && n(cc) < 400 && JSON.stringify(run(fx, null, 3, 3).log) === JSON.stringify(a.log), `深さ1=${n(b)} 2=${n(a)} 6=${n(cc)}`); }
  { const mk = (max) => mini([{ reacts: [{ ev: 'turn-start', scope: null, fx: [{ t: 'stack', tg: 'e3', a: I.A_ATK, v: -0.1, max, turns: 99 }] }] }], [{ innate: 1 }]), r = run(mk(3), QUIET, 6, 2), r5 = run(mk(5), QUIET, 6, 2), atkBase = r.ctx.s.base[3 * 4];
    const f3 = I.effAttr(r.ctx.s, 3, 0, 7), f5 = I.effAttr(r5.ctx.s, 3, 0, 7), f1 = I.effAttr(run(mk(3), QUIET, 1, 2).ctx.s, 3, 0, 2);
    chk('スタックする能力低下: 1ターン目は1層(-10%)、最大層で止まり(3層で-30%)、上限を変えると到達値が変わる(5層で-50%)', near(f1, atkBase * 0.9, 1e-6) && near(f3, atkBase * 0.7, 1e-6) && near(f5, atkBase * 0.5, 1e-6), `${f1.toFixed(2)} / ${f3.toFixed(2)} / ${f5.toFixed(2)} (基礎${atkBase})`); }
  { const dm = (status) => { const fx = mini(status ? [{ fx: [{ t: 'next', tg: 'self', v: -0.5, turns: 99 }] }] : [], [{ innate: status ? 1 : 0, spd: 1 }, { troops: 0 }, { troops: 0 }, { spd: 99 }, { troops: 0 }, { troops: 0 }]); const { log } = run(fx, QUIET, 2, 4); return log.filter(x => x[1] === 3 && x[4] === 'atk' && x[5] === 0).map(x => x[6]); };
    const [a1, a2] = dm(true), [b1, b2] = dm(false); chk('次の被ダメージ軽減は1回だけ有効で消費される(1発目=半減、2発目=通常)', a1 != null && a2 != null && near(a1, b1 * 0.5, 1) && near(a2, b2, 1), `${a1} ${a2} / ${b1} ${b2}`); }
  { const fx = mini([{ kind: 1, rate: 1, cd: 99, fx: [{ t: 'strat', tg: 'e3', c: 1, save: 'first', saveFirst: true }, { t: 'dot', tg: 'set:first', c: 1, turns: 2, dk: 'strat' }] }], [{ innate: 1, spd: 99 }]); const { log } = run(fx, QUIET, 4, 1), first = log.find(x => x[4] === 'strat'), dots = log.filter(x => x[4] === 'dot' && x[2] === 1);
    chk('対象集合ID: 同じ発動の最初の効果の最初の対象を保存し、後続の効果が同じ対象に付与できる(別の対象に付かない)', dots.length === 1 && dots[0][5] === first[5], `初撃=${first && first[5]} 付与=${dots[0] && dots[0][5]}`);
    const ticks = log.filter(x => x[4] === 'dot' && x[2] === -1); chk('付与した継続ダメージは付与時の値で指定ターン数だけ、保存された対象にのみ作用', ticks.length === 2 && ticks.every(x => x[5] === first[5])); }
  { const mkH = (wound) => mini([{ reacts: [{ ev: 'heal-executed', scope: 'self', fx: [{ t: 'loss', tg: 'e1', of: 'heal', pct: 0.1, capOwn: 0.1 }] }] }, { kind: 1, rate: 1, cd: 0, fx: [{ t: 'heal', tg: 'self', c: 5 }] }], [{ innate: 1, spd: 99 }, { troops: 0 }, { troops: 0 }, { atk: 300, spd: 1 }]);
    const pre = (w) => { const f = mkH(w), ctx = E.prepare(f, TA, TB, E.makeRules(Object.assign({ maxTurns: 1 }, QUIET))); if (w) { /* 戦闘前に負傷を作ることはできないので、被弾後の行動(2ターン目)で回復させる */ } return ctx; };
    const r2 = run(mkH(1), QUIET, 3, 1, { u: [{ g: 0, t: [2, 0] }, { g: 1, t: [0, 0] }, { g: 2, t: [0, 0] }] }), heals = r2.log.filter(x => x[4] === 'heal' && x[1] === 0), losses = r2.log.filter(x => x[4] === 'loss');
    chk('回復実行イベント: 実回復量に比例して敵に損失(10%)・自軍最大兵力の10%が上限。回復できないとき(負傷なし)は損失0', heals.length >= 2 && heals[0][6] === 0 && losses.length === heals.length && losses[0][6] === 0 && losses.slice(1).every((x, i) => x[6] <= 0.1 * 5000 + 1 && x[6] >= 0) && heals.some(h => h[6] > 0) && losses.some(l => l[6] > 0), JSON.stringify([heals.map(h => h[6]), losses.map(l => l[6])])); }
  { const hf = mini([{ reacts: [{ ev: 'turn-end', once: true, cond: (S, u) => (S.troops[3] + S.troops[4] + S.troops[5]) / (S.t0[3] + S.t0[4] + S.t0[5]) < 0.95, fx: [{ t: 'flag', tg: 'self' }] }, { ev: 'before-action', scope: 'self', needFlag: true, fx: [{ t: 'heal', tg: 'self', c: 1 }] }] }], [{ innate: 1, spd: 99, atk: 200 }]); const { log } = run(hf, QUIET, 5, 1);
    const flags = log.filter(x => x[4] === 'flag'), heals = log.filter(x => x[4] === 'heal' && x[1] === 0);
    chk('条件(敵総兵力が閾値未満)はターン終了で一度だけ成立を記録し、成立前の行動では回復せず、成立後の自身の行動で毎ターン回復', flags.length === 1 && heals.length >= 1 && heals.every(x => x[0] > flags[0][0]), JSON.stringify([flags.map(x => x[0]), heals.map(x => x[0])])); }
  { const fx = mini([{ reacts: [{ ev: 'after-action', scope: 'self', fx: [{ t: 'threshold-loss', tg: 'e3', th: 0.99, mx: 0.05 }] }] }], [{ innate: 1, spd: 99, atk: 300 }, , , { troops: 100000 }, { troops: 100000 }, { troops: 100000 }]); const { log, ctx } = run(fx, QUIET, 6, 3), tl = log.filter(x => x[4] === 'threshold-loss');
    chk('閾値を下回った敵は各1回だけ最大兵力の0〜mx%を失う(初回のみ)', tl.length <= 3 && new Set(tl.map(x => x[5])).size === tl.length && tl.every(x => x[6] <= 0.05 * 100000 + 1)); }
  { const fxB = E.makeFixture('light'); fxB.tactics[30] = Object.assign({}, fxB.tactics[30], { kind: 0, fx: [], reacts: [{ ev: 'damage-taken', scope: 'self', chance: 0.5, fx: [{ t: 'phys', tg: 'evB', c: 0.6 }, { t: 'stack', tg: 'evB', a: 0, v: -0.05, max: 4, turns: 3 }] }, { ev: 'heal-executed', scope: 'self', fx: [{ t: 'loss', tg: 'e1', of: 'heal', pct: 0.1, capOwn: 0.1 }] }, { ev: 'normal-done', scope: 'side', chance: 0.4, fx: [{ t: 'next', tg: 'evA', v: -0.5, turns: 99 }] }, { ev: 'turn-end', once: true, cond: () => true, fx: [{ t: 'flag', tg: 'self' }] }] });
    const ctxB = E.prepare(fxB, { u: [{ g: 0, t: [30, 31] }, { g: 1, t: [32, 33] }, { g: 2, t: [34, 35] }] }, fxB.enemies[0], E.makeRules()), SB = ctxB.s; let cons = 0, viol = 0; for (let s = 0; s < 300; s++) { E.runBattle(ctxB, s); viol += SB.viol; for (let u = 0; u < 6; u++) if (Math.abs(SB.troops[u] + SB.wounded[u] + SB.dead[u] - SB.t0[u]) > 1e-6 || SB.troops[u] < 0 || SB.healed[u] > SB.ew[u] + 1e-6 || Math.abs((SB.taken[u] - SB.healed[u]) - (SB.t0[u] - SB.troops[u])) > 1e-6) cons++; }
    chk('反応・状態・対象集合を含む300戦で兵数保存・回復≤負傷・被ダメ−回復=減少・行動規則違反なし', cons === 0 && viol === 0, `cons=${cons} viol=${viol}`); }
  chk('既定ルールのハッシュは不変(研究モードの基盤を足しても既定に昇格していない)', (() => { const t = JSON.stringify(E.DEFAULT_RULES); let h = 7; for (let i = 0; i < t.length; i++) h = E.hash32(h, t.charCodeAt(i)); return h === 4160267115; })() && E.formulaStatus().counts.verified === 0);

  console.log('--- P3: 武将特性・凸数 ---');
  const tc = () => { const c = cat(); const log = T.attachTraits(c, mkTraitsEvidence()); return { c, log }; }, gen = (c, n) => c.generals.find(g => g.name === n);
  { const { c, log } = tc(); chk('特性資料を武将名で結合(結合4・未結合は一覧に残し捨てない)。特性・凸数は未収集から資料あり(未検証)になる', log.joined.length === 4 && log.unmatched.length === 0 && gen(c, '甲').traits.length === 4 && gen(c, '甲').rankUps.max === 5 && gen(c, '己').traits === null && gen(c, '甲').traitData.verified === false && gen(c, '甲').traitData.tier === 'unverified');
    const e2 = mkTraitsEvidence(); e2.generals.push(Object.assign(clone(e2.generals[0]), { name: '存在しない武将' })); const lg = T.attachTraits(cat(), e2); chk('結合できない武将は未結合として報告される', lg.unmatched.join() === '存在しない武将');
    chk('第3便相当の出典間矛盾は検証対象に追加(使用禁止)', c.conflicts.some(x => /単位矛盾/.test(x.topic) && x.blocking) && c.rankAndLevelRules.length === 1);
    chk('兵種ボーナスがマスターと特性で食い違う武将は矛盾として登録(二重計上しない旨も)', log.troopBonusChecks.find(x => x.general === '丁').consistent === false && c.conflicts.some(x => /丁 兵種ボーナス/.test(x.topic) && !x.blocking) && log.troopBonusChecks.find(x => x.general === '甲').consistent === true); }
  { const td = gen(tc().c, '甲').traitData; const names = (rk) => T.activeTraits(td.traits, rk, td.rankRules).map(t => t.name).join('/');
    chk('凸数ごとに有効な特性: 0凸=1つ・1凸=2つ・2凸=1凸と同じ・3凸=3つ・5凸=4つ(累積)', names(0) === 'テスト統率' && names(1) === 'テスト統率/テスト与ダメ' && names(2) === names(1) && names(3).split('/').length === 3 && names(5).split('/').length === 4);
    chk('凸数が範囲外・非整数はエラー', [-1, 6, 1.5, '3'].every(r => { try { T.activeTraits(td.traits, r, td.rankRules); return false; } catch (e) { return true; } })); }
  { const { c } = tc(), build = (rank, extra) => C.buildResearchFixture(c, Object.assign({ level: 10, partial: true, rangePick: 'min', troopType: 0, rankUp: rank }, extra || {})), g0 = build(0), g1 = build(1), g3 = build(3), g5 = build(5);
    const act = (b, n) => b.coverage.traits.find(t => t.general === n).active.map(x => x.name);
    chk('研究モードの構築で凸数ごとに有効な特性が変わる(甲: 0凸1・1凸2・3凸3・5凸3+戦闘外1)', act(g0, '甲').length === 1 && act(g1, '甲').length === 2 && act(g3, '甲').length === 3 && act(g5, '甲').length === 3 && g5.coverage.traits.find(t => t.general === '甲').nonBattle.length === 1);
    const per = build(0, { rankUps: { 甲: 3 } }); chk('武将ごとの凸数(rankUps)が全体設定(rankUp)より優先される', act(per, '甲').length === 3 && act(per, '乙').length === 0 && per.coverage.generals.find(g => g.name === '甲').rank === 3);
  }
  { const { c } = tc(), bd = (rank, type, extra) => C.buildResearchFixture(c, Object.assign({ level: 10, partial: true, rangePick: 'min', troopType: type, rankUp: rank }, extra || {}));
    const idxOf = (f, n) => f.generals.findIndex(g => g.name === n), emp = (f) => f.tactics.map((t, i) => t.empty ? i : -1).filter(i => i >= 0), teamOf = (f, names) => ({ u: names.map((n, i) => ({ g: idxOf(f, n), t: [emp(f)[2 * i], emp(f)[2 * i + 1]] })) });
    const pre = (b) => { const f = b.fixture, ctx = E.prepare(f, teamOf(f, ['甲', '乙', '丙']), teamOf(f, ['甲', '乙', '丙']), E.makeRules({ maxTurns: 0 })); E.runBattle(ctx, 1); return { s: ctx.s, f }; };
    const base0 = (o, u, k) => o.s.base[u * 4 + k], eff = (o, u, a) => I.effAttr(o.s, u, a, 1);
    const off = pre(bd(5, 0, { traitsEnabled: false })), r0 = pre(bd(0, 0)), r1 = pre(bd(1, 0)), r2 = pre(bd(2, 0)), r3 = pre(bd(3, 0)), r3t = pre(bd(3, 2));
    chk('特性による統率+5%(自軍全体)は、特性を無効にすると反映されず、有効(0凸から解放)なら自軍全員に+5%', near(eff(off, 1, I.A_DEF) / base0(off, 1, 1), 1.0, 1e-9) && near(eff(r0, 1, I.A_DEF) / base0(r0, 1, 1), 1.05, 1e-9) && near(eff(r0, 2, I.A_DEF) / base0(r0, 2, 1), 1.05, 1e-9));
    chk('特性の解放は凸数に従う: 兵刃与ダメージ+10%(自身)は0凸では無く、1凸から甲に付く', near(I.pct(r0.s, E.makeRules(), 0, I.A_DEALT_P, 1), 0, 1e-12) && near(I.pct(r1.s, E.makeRules(), 0, I.A_DEALT_P, 1), 0.10, 1e-9) && near(I.pct(r1.s, E.makeRules(), 1, I.A_DEALT_P, 1), 0, 1e-12));
    chk('兵種レベル(足軽+2)は凸3で解放され、部隊の兵種が足軽のときだけ攻撃+4%(1レベル2%・候補規則)。凸2では無効、兵種が違えば無効', near(eff(r3, 1, I.A_ATK) / base0(r3, 1, 0), 1.04, 1e-9) && near(eff(r2, 1, I.A_ATK) / base0(r2, 1, 0), 1.0, 1e-9) && near(eff(r3t, 1, I.A_ATK) / base0(r3t, 1, 0), 1.0, 1e-9));
    chk('兵種ボーナスの二重計上なし: マスターの兵種適性(足軽2)と特性の兵種レベル(足軽2)が両方あっても、統率は1.05+0.04=1.09倍(+4%を二重に加えた1.13倍にならない)', near(eff(r3, 1, I.A_DEF) / base0(r3, 1, 1), 1.09, 1e-9) && c.generals.find(g => g.name === '甲').aptitude['足軽'] === 2);
    chk('兵種が一致しない部隊では兵種レベルの特性は効果なしと理由つきで記録される', bd(3, 2).coverage.traits.find(t => t.general === '甲').inactive.some(x => /一致しない/.test(x.reason))); }
  { const { c } = tc(), ac = C.compileTactic(c.tactics.find(x => x.name === '全体A'), { level: 10, partial: true }), as = C.compileTactic(c.tactics.find(x => x.name === '全体A'), { level: 10, partial: false }), ot = C.compileTactic(c.tactics.find(x => x.name === '全体B'), { level: 10, partial: false });
    chk('戦法の外側発動率に出典間の矛盾があれば、既存値で研究比較はできるが近似として明示(一部採用)、厳格モードでは除外。矛盾のない戦法は影響なし', ac.status === 'partial' && ac.approximations.some(a => /矛盾\(30\/35\)/.test(a)) && as.status === 'excluded' && ot.status === 'included'); }
  { const td = gen(tc().c, '甲').traitData, a0 = T.allocationPoints(50, 0, []), a5 = T.allocationPoints(50, 5, T.activeTraits(td.traits, 5, td.rankRules)), cap = T.allocationPoints(90, 5, []);
    chk('配分点(候補規則): Lv10ごと10点+凸ごと10点、上限100。特性による追加点は上限の外側に別枠で加算(遡及を仮定と明記)', a0.total === 50 && a5.base === 100 && a5.extra === 15 && a5.total === 115 && cap.cappedBase === 100 && cap.base === 140 && a5.assumptions.some(x => /遡及/.test(x))); }
  { const { c } = tc(), b = C.buildResearchFixture(c, { level: 10, partial: true, rangePick: 'min', troopType: 0, rankUp: 5 }), ex = (g) => b.coverage.traits.find(t => t.general === g).excluded;
    chk('効果量が未掲載(null)の特性・単位が矛盾する特性は計算に入れず、理由を表示', ex('乙').some(x => /未掲載/.test(x.reason)) && ex('丙').some(x => /単位/.test(x.reason)));
    chk('戦闘外の特性(マップ・士気)は戦闘計算に入れず記録だけ残す', b.coverage.traits.find(t => t.general === '丁').nonBattle.length === 1 && /戦闘外/.test(b.coverage.traits.find(t => t.general === '丁').nonBattle[0].note));
    const st = C.buildResearchFixture(c, { level: 10, partial: false, rangePick: 'min', troopType: 0, rankUp: 5 }), se = (g) => st.coverage.traits.find(t => t.general === g).excluded;
    chk('厳格モードでは未解決の事項を含む特性(回復反動・次の被ダメ軽減)も除外される', se('乙').some(x => /厳格モード/.test(x.reason)));
    chk('特性の仮定が結果の仮定一覧に載る(適用順・係数合成は未確認など)', b.assumptions.some(a => /特性「テスト統率」/.test(a)) && b.assumptions.some(a => /適用順/.test(a))); }
  { const { c } = tc(), r = await C.researchSearch(c, { level: 10, partial: true, rangePick: 'min', troopType: 0, rankUp: 3 }, { budget: 8640 });
    chk('特性つきの研究モード探索が動き、承認済みの推薦ではない警告と特性の採否を結果に含む', !r.error && /承認済みの推薦ではありません/.test(r.banner) && r.coverage.traits.length > 0 && r.top.length === 10, r.reason); }

  console.log('--- P4: 公開同梱の防止(第2便・第3便) ---');
  { const root = path.join(__dirname, '..'), tracked = cp.execSync('git ls-files', { cwd: root, encoding: 'utf8' }).split('\n'), ign = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
    chk('data/private/ は管理外で、追跡ファイルに含まれない(第2便・第3便)', /data\/private\//.test(ign) && !tracked.some(f => /^data\/private\//.test(f)));
    const needles = ['公開資料収集 第2便', '公開資料収集 第3便', '魔王', '覇王', '人たらし', '方円の器', '玄謀', '傾奇者', '甲斐の虎', '三河武士', 'snapshotCandidate'];
    const files = tracked.filter(f => /\.(js|html|json|md)$/.test(f) && !/^data\/(public-evidence-1\.json|NOTICE\.md|next-collection-request\.md)$/.test(f) && f !== 'tests/phase4.js' && f !== 'tests/phase3.js' && fs.existsSync(path.join(root, f))); const hits = [];
    for (const f of files) { const txt = fs.readFileSync(path.join(root, f), 'utf8'); for (const n of needles) if (txt.includes(n)) hits.push(f + ':' + n); }
    chk('追跡されている全ファイル(ソース・テスト・報告書・ビルド済みHTML)に第2便・第3便の固有の内容が含まれない', hits.length === 0, hits.slice(0, 5).join(' '));
    chk('ビルド済みの公開ページは研究用資料を埋め込んでいない(貼り付け専用)。固有の特性名も含まない', ['dist/shinsen-lab.html', 'docs/lab.html'].every(f => { const h = fs.readFileSync(path.join(root, f), 'utf8'); return !/id="evidence2?"|id="traits"/.test(h) && !needles.some(n => h.includes(n)) && !h.includes('mkEvidence'); })); }

  const priv2 = path.join(__dirname, '../data/private/public-evidence-2.json'), priv3 = path.join(__dirname, '../data/private/public-evidence-3.json');
  if (fs.existsSync(priv2) && fs.existsSync(priv3)) {
    console.log('--- P5: 実データ(第2便+第3便・手元のみ)の統合確認 ---');
    const c = C.importEvidence2(JSON.parse(fs.readFileSync(priv2, 'utf8'))).catalog, log = T.attachTraits(c, JSON.parse(fs.readFileSync(priv3, 'utf8')));
    chk('第3便: 10名すべてに特性を結合(各4件・解放凸数0/1/3/5)・未結合なし', log.joined.length === 10 && log.unmatched.length === 0 && c.generals.every(g => g.traitData.traits.length === 4 && g.traitData.rankRules.thresholds.join() === '0,1,3,5' && g.traitData.verified === false));
    chk('第3便: 全特性が tier=unverified・registryReady=false のまま(昇格しない)', c.generals.every(g => g.traitData.traits.every(t => t.tier === 'unverified' && t.registryReady === false)));
    chk('第3便: 出典間の矛盾が検証対象に入る(使用禁止のものを含む)・兵種ボーナスの不整合を検出', c.conflicts.filter(x => x.blocking).length >= 3 && log.troopBonusChecks.some(x => !x.consistent));
    const none = C.buildResearchFixture(c, { level: 10, partial: true, rangePick: 'min', troopType: 3, rankUp: 0 }), full = C.buildResearchFixture(c, { level: 10, partial: true, rangePick: 'min', troopType: 3, rankUp: 5 });
    const nAct = (b) => b.coverage.traits.reduce((a, x) => a + x.active.length, 0);
    chk('第3便: 凸数を上げると有効な特性が増える(0凸<5凸)・未対応の特性は理由つきで除外され、昇格や確定をしない', nAct(none) < nAct(full) && full.coverage.traits.some(t => t.excluded.length > 0) && full.assumptions.some(a => /適用順/.test(a)));
    const r = await C.researchSearch(c, { level: 10, partial: true, rangePick: 'min', troopType: 3, rankUp: 5 }, { budget: 8640 }), rs = await C.researchSearch(c, { level: 10, partial: false, troopType: 3, rankUp: 5 }, { budget: 8640 });
    chk('第3便: 研究(部分)モードで特性つきの探索が動き、厳格モードでは近似・未対応を含む戦法を除外して理由を表示', !r.error && r.top.length === 10 && /承認済みの推薦ではありません/.test(r.banner) && rs.coverage.tactics.some(t => /厳格モード/.test(t.reasons.join())));
    const sn = await C.sensitivity(c, { level: 10, partial: true, rangePick: 'min', troopType: 3 }, [{ label: '凸0', sel: { rankUp: 0 } }, { label: '凸5', sel: { rankUp: 5 } }, { label: 'Lv1', sel: { level: 1 } }, { label: '範囲最大', sel: { rangePick: 'max' } }], { candidates: 100, trials: 8 });
    chk('第3便: 凸数・レベル・範囲を変えた感度比較が共通の合法候補で動く(順位相関つき)', sn.rows.filter(x => x.feasible).length >= 3 && sn.rows[0].rho === 1 && sn.common.commonGenerals >= 3, JSON.stringify(sn.rows.map(x => x.rho)));
  } else console.log('(第2便・第3便の手元データが無いため、実データの統合確認は省略)');
  console.log(fail ? fail + ' FAIL' : 'ALL PASS'); process.exit(fail ? 1 : 0);
})();
