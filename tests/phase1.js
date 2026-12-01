// 第1工程の単体テスト(登録基盤・戦報比較・探索方式・式の区別)
const E = require('../src/engine.js'), R = require('../src/registry.js'), P = require('../src/report.js'), S = require('../src/search2.js');
let fail = 0; const chk = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); if (!ok) fail++; };
const clone = (x) => JSON.parse(JSON.stringify(x));
// テスト専用: 「実戦報の体裁」を持つ独立した報告を作る(実ゲームのデータではない。昇格ゲートの機構確認にのみ使う)
const SIDES = require('./sides-helper');
const realLike = (i, n, model) => { const r = P.makeSyntheticEvents(n, 5000 + i, model || { physModel: 'B' }); r.synthetic = false; r.id = 'rpt-' + i; Object.assign(r, SIDES(i % 16));
  r.source = { region: '日本', season: 'S1', gameVersion: '1.0', collectedAt: '2026-11-29', consent: true, anonymized: true, battleId: 'b' + i }; r.events.forEach(e => { e.statsEffective = true; }); return r; };
(async () => {
  const fx0 = E.makeFixture('medium'), reg = R.fromSyntheticFixture(fx0, 'phase1-test');
  // --- 式の区別 ---
  const st = E.formulaStatus(); chk('式の状態: 検証済み0・警告文が出る', st.counts.verified === 0 && !st.allVerified && /未検証の式を含む/.test(st.banner), st.banner.slice(0, 50));
  chk('台帳の全項目が検証状態を持つ', E.LEDGER.every(e => 'status' in e && e.verified === false));
  // --- 登録基盤 ---
  chk('合成の登録データは検証を通る', R.validate(reg).ok);
  const bad = (f) => { const r = clone(reg); f(r); return R.validate(r); };
  chk('出典なしを拒否', !bad(r => { delete r.tactics[3].source; }).ok);
  chk('tier不正・欠落を拒否', !bad(r => { r.tactics[0].tier = 'sure'; }).ok && !bad(r => { delete r.generals[0].tier; }).ok);
  chk('id重複・未定義の固有戦法を拒否', !bad(r => { r.tactics[1].id = r.tactics[0].id; }).ok && !bad(r => { r.generals[0].innate = 9999; }).ok);
  chk('不明な効果・必須項目欠落を拒否', !bad(r => { r.tactics[5].fx = [{ t: 'magic', tg: 'e1' }]; }).ok && !bad(r => { r.tactics[40].fx = [{ t: 'phys', tg: 'e1' }]; }).ok);
  chk('合成データのverifiedを拒否', !bad(r => { r.tactics[0].tier = 'verified'; }).ok);
  chk('meta欠落(地域/版/出典/調査日/synthetic)を拒否', !bad(r => { delete r.meta.gameVersion; }).ok && !bad(r => { delete r.meta.synthetic; }).ok);
  const d = R.toFixture(reg); chk('既定では仮定区分(assumption)の戦法を採用しない', d.coverage.tacticsIncluded.length === 0 && d.coverage.tacticsExcluded.length === 60 && /除外された戦法/.test(d.coverage.notice.join()), d.coverage.tacticsExcluded[0].reason);
  const regU = clone(reg); regU.tactics[40].fx = [{ t: 'unsup', tg: 'self' }]; regU.tactics[40].text = '説明文'; regU.tactics.forEach(t => { t.tier = 'measured'; }); regU.generals.forEach(g => { g.tier = 'measured'; });
  const infoU = R.toFixture(regU); chk('非対応効果は除外され理由が残る・他は採用', infoU.coverage.tacticsExcluded.some(x => x.id === 40 && /非対応/.test(x.reason)) && infoU.coverage.tacticsIncluded.length === 59 && infoU.coverage.notice.some(x => /未検証/.test(x)));
  const regM = clone(reg); regM.tactics.forEach(t => { t.tier = 'measured'; }); regM.generals.forEach(g => { g.tier = 'measured'; }); const info = R.toFixture(regM);
  // 往復一致: 合成フィクスチャ → 登録形式 → 変換 の戦闘結果が元と同一
  const mapTeam = (t) => ({ u: t.u.map(s => ({ g: info.idMap.general.get(s.g), t: s.t.map(x => info.idMap.tactic.get(x)) })) });
  let same = true; for (let s = 0; s < 40; s++) { const a = E.prepare(fx0, fx0.enemies[0], fx0.enemies[1], E.makeRules()), b = E.prepare(info.fixture, mapTeam(fx0.enemies[0]), mapTeam(fx0.enemies[1]), E.makeRules()); E.runBattle(a, s); E.runBattle(b, s); if (a.s.cs !== b.s.cs) same = false; }
  chk('登録形式を経由しても戦闘結果が元と同一(40戦)', same);
  const ef = info.fixture; ef.enemies = E.genCandidates(ef, 3, 5, { costLimit: 9 });
  const sr = await E.searchPipeline({ fixture: ef, evalFn: E.syncEvalFn(ef, E.makeRules()), params: { nGen: 200, keep: 20, s1Trials: 4, s2Top: 5, s2Trials: 8 } });
  chk('登録データ由来のフィクスチャで探索が完走(固有戦法は追加枠に使われない)', sr.top.length === 5 && sr.top.every(t => t.team.u.every(u => u.t.every(x => !ef.tactics[x].innateOnly))));
  // --- 戦報比較 ---
  const mk = (m, seed, n) => P.makeSyntheticEvents(n, seed, m);
  const rpB = mk({ physModel: 'B' }, 1, 600); chk('戦報検証: 正常な合成戦報', P.validateReport(rpB).ok);
  chk('戦報検証: 同意なし/匿名化なしの実戦報を拒否', !P.validateReport(Object.assign(clone(rpB), { synthetic: false })).ok);
  const cB = P.compareEvents([rpB]).selfTest; chk('式の識別(自己整合): Bで作った合成戦報はB誤差<5%・A誤差>15%', cB.B.wAbsErr < 0.05 && cB.A.wAbsErr > 0.15, `A=${(cB.A.wAbsErr * 100).toFixed(1)}% B=${(cB.B.wAbsErr * 100).toFixed(1)}%`);
  const cA = P.compareEvents([mk({ physModel: 'A' }, 2, 600)]).selfTest; chk('式の識別(自己整合): Aで作った合成戦報はA誤差<5%・B誤差>15%', cA.A.wAbsErr < 0.05 && cA.B.wAbsErr > 0.15);
  const cm = P.compareEvents([rpB]).models; chk('合成戦報だけでは検証済みへの昇格を提案しない', !cm.B.proposeVerified && /実戦報なし/.test(cm.B.status) && cm.B.n === 0);
  const reals = Array.from({ length: 48 }, (_, i) => realLike(i, 20)), cr = P.compareEvents(reals).models;
  chk('(機構確認)独立した実戦報で検証群n>=30・誤差<10%なら昇格を「提案」(確定は承認)', cr.B.proposeVerified && /監督承認/.test(cr.B.status) && !cr.A.proposeVerified, cr.B.status.slice(0, 60));
  chk('昇格提案しても台帳は自動では変わらない', E.formulaStatus().counts.verified === 0);
  const few = reals.slice(0, 3); chk('標本不足は昇格を提案しない', !P.compareEvents(few).models.B.proposeVerified);
  const nc = reals.map(r => { const c = clone(r); c.events.forEach(e => { e.clean = false; }); return c; }); chk('clean=falseの観測は比較から除外し件数を残す', P.compareEvents(nc).models.B.n === 0 && P.compareEvents(nc).excluded.notClean > 0);
  const many = Array.from({ length: 40 }, (_, i) => Object.assign(mk({}, i, 3), SIDES(i % 8))), sp = P.splitReports(many, 0.3, 1);
  const grp = (a) => new Set(a.map(r => P.groupId(r))); chk('学習/検証の分割で同じ編成(groupKey)を別群に分けない', sp.train.length + sp.validation.length === 40 && [...grp(sp.train)].every(g => !grp(sp.validation).has(g)));
  // 戦闘比較
  const sim = { schemaVersion: P.SCHEMA, synthetic: true, source: { region: '合成', season: '合成', gameVersion: 's', collectedAt: '2026-11-29' }, events: [] };
  const U = (g) => ({ name: g.name, type: g.type, atk: g.atk, def: g.def, int: g.int, spd: g.spd, troops0: g.troops, tactics: [fx0.tactics[g.innate].id] });
  const gl = (tm) => tm.u.map(s => { const g = fx0.generals[s.g]; const u = U(g); u.tactics = [info.fixture.tactics[info.idMap.tactic.get(g.innate)].extId, ...s.t.map(x => info.fixture.tactics[info.idMap.tactic.get(x)].extId)]; return u; });
  sim.sides = [{ units: gl(fx0.enemies[0]) }, { units: gl(fx0.enemies[1]) }];
  sim.sides.forEach(s => s.units.forEach(u => { u.tacticLevels = u.tactics.map(() => 5); u.rankUp = 0; u.traits = []; })); info.calc = { tacticLevel: 5, version: 's', rankUp: 0, traits: [] };
  let inside = 0, tot = 0, okc = true; // 1戦の観測は分布の1サンプル: 20戦分の観測が90%区間に入る割合で確認(約90%が期待値)
  for (let k = 0; k < 20; k++) {
    const c0 = E.prepare(fx0, fx0.enemies[0], fx0.enemies[1], E.makeRules()); E.runBattle(c0, 90000 + k);
    sim.result = { winner: ['A', 'B', 'draw'][c0.s.winner], finalTroops: { A: [0, 1, 2].map(i => c0.s.troops[i]), B: [3, 4, 5].map(i => c0.s.troops[i]) } };
    const cb = P.compareBattle(sim, info, {}, 200); okc = okc && cb.comparable && cb.perUnit.length === 6; inside += cb.insideCount; tot += 6;
  }
  chk('戦闘比較: 登録データ+戦報で分布と観測を比較(観測の約9割が90%区間内)', okc && inside / tot >= 0.8, `${inside}/${tot}`);
  const un = clone(sim); un.sides[0].units[0].tactics[0] = 'ない戦法'; chk('戦闘比較: 未登録戦法があれば比較不可と理由を返す', !P.compareBattle(un, info, {}, 50).comparable && /未登録/.test(P.compareBattle(un, info, {}, 50).reason));
  // P0-3: 計算条件と戦報の戦法レベル/版/凸数/特性が違えば比較不可(黙って代用しない)
  { const mm = (f) => { const c = clone(sim); f(c); const o = P.compareBattle(c, info, {}, 30); return !o.comparable && /計算条件と一致/.test(o.reason); };
    chk('P0-3: 戦法レベルが違う戦報は比較不可', mm(c => { c.sides[0].units[0].tacticLevels[0] = 9; }));
    chk('P0-3: 戦法レベル未記載は比較不可', mm(c => { delete c.sides[1].units[1].tacticLevels; }));
    chk('P0-3: 版が違う/未記載は比較不可', mm(c => { c.source.gameVersion = 'x'; }) && mm(c => { delete c.source.gameVersion; }));
    chk('P0-3: 凸数が違う/未記載は比較不可', mm(c => { c.sides[0].units[2].rankUp = 3; }) && mm(c => { delete c.sides[0].units[2].rankUp; }));
    chk('P0-3: 特性が計算に反映されていない戦報は比較不可', mm(c => { c.sides[1].units[0].traits = ['何か']; }) && mm(c => { delete c.sides[1].units[0].traits; }));
    const i2 = Object.assign({}, info, { calc: { tacticLevel: 5, version: 's', rankUp: 0, traits: [] } }); delete i2.calc.tacticLevel;
    chk('P0-3: 計算側の戦法Lvが未指定なら比較不可', !P.compareBattle(sim, i2, {}, 30).comparable); }
  // --- 探索方式 ---
  const fx = E.makeFixture('light'), ev = E.syncEvalFn(fx, E.makeRules());
  for (const m of S.METHODS) {
    const a = await S.runMethod(m, { fx, enemies: fx.enemies, evalFn: ev, budget: 8640, seed: 3, nGen: 400 }), b = await S.runMethod(m, { fx, enemies: fx.enemies, evalFn: ev, budget: 8640, seed: 3, nGen: 400 });
    chk(`探索[${m}]: 上位10・予算±30%・同seedで再現`, a.top.length === 10 && a.battles > 8640 * 0.7 && a.battles < 8640 * 1.3 && E.teamKey(a.top[0].team) === E.teamKey(b.top[0].team) && a.top.every(t => !E.isLegal(fx, t.team, {})), `battles=${a.battles}`);
  }
  const dflt = await S.runMethod(S.RECOMMENDED, { fx, enemies: fx.enemies, evalFn: ev, seed: 3 });
  chk('既定予算: budget省略時は25920試合規模で実行', S.DEFAULT_BUDGET === 25920 && dflt.battles > 25920 * 0.9 && dflt.battles <= 25920, `battles=${dflt.battles}`);
  console.log(fail ? fail + ' FAIL' : 'ALL PASS'); process.exit(fail ? 1 : 0);
})();
