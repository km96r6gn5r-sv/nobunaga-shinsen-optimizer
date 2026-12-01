// 第5工程のテスト: P0追加監査(兵種ボーナス双方比較/編成群の確認/戦報と計算条件の一致)・P3入力基盤(所持/戦法データ/戦報登録/編成条件)・通信と公開の防止
// 実データは使わない(架空データのみ)
const E = require('../src/engine.js'), P = require('../src/report.js'), T = require('../src/traits.js'), H = require('../src/holdings.js'), TD = require('../src/tacticdata.js'), RIO = require('../src/reportio.js'), K = require('../src/constraints.js');
const fs = require('fs'), path = require('path'), cp = require('child_process'), SIDES = require('./sides-helper');
let fail = 0; const chk = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); if (!ok) fail++; };
const clone = (x) => JSON.parse(JSON.stringify(x));
const root = path.join(__dirname, '..');

(async () => {
// ---- P0-1 兵種ボーナス: 双方のキーで比較 ----
const mkCg = (aptitude, traits) => ({ name: 'テスト', aptitude, traitData: { rankRules: { thresholds: [0, 1, 3, 5], max: 5, cumulative: true }, traits } });
const tl = (rank, ty, levels) => ({ rank, kind: 'troop_level', params: { types: [ty], levels } });
{ const c1 = T.checkTroopBonus(mkCg({ 足軽: 2 }, [tl(5, '足軽', 2), tl(3, '騎兵', 2)]));
  chk('P0-1: 特性側にだけある兵種(騎兵)も不整合として検出する', !c1.consistent && c1.diffs.some(d => /騎兵.*特性のみ/.test(d)), c1.diffs.join(' / '));
  const c2 = T.checkTroopBonus(mkCg({ 足軽: 2, 弓兵: 1 }, [tl(5, '足軽', 2)]));
  chk('P0-1: マスター側にだけある兵種(弓兵)も不整合として検出する', !c2.consistent && c2.diffs.some(d => /弓兵.*マスターのみ/.test(d)));
  const c3 = T.checkTroopBonus(mkCg({ 足軽: 2, 兵器: 3 }, [tl(5, '足軽', 2), tl(1, '兵器', 2)]));
  chk('P0-1: 兵器は比較対象外と明示し、除外一覧に残す(両側にあっても)', c3.consistent && c3.excluded.length === 1 && /比較対象外/.test(c3.excluded[0].reason) && !c3.comparedKeys.includes('兵器'));
  const c4 = T.checkTroopBonus(mkCg({ 足軽: 2 }, [tl(5, '足軽', 2)])); chk('P0-1: 両側が一致すれば整合', c4.consistent);
  const c5 = T.checkTroopBonus(mkCg({ 足軽: 2 }, [tl(5, '足軽', 3)])); chk('P0-1: 値の違いを検出', !c5.consistent && /値が違う/.test(c5.diffs[0]));
  const c6 = T.checkTroopBonus(mkCg({ 足軽: 2, 槍: 1 }, [tl(5, '足軽', 2)])); chk('P0-1: 未知の兵種キーは黙って無視せず不整合に出す', !c6.consistent && c6.diffs.some(d => /未知の兵種/.test(d))); }

// ---- P0-2 編成群の確認 ----
const base = (i, extra) => Object.assign({ schemaVersion: 'report-0.1', id: 'r' + i, synthetic: false, source: { region: '日本', season: 'S1', gameVersion: '1', collectedAt: '2026-12-01', consent: true, anonymized: true, battleId: 'b' + i }, events: P.makeSyntheticEvents(20, 100 + i, { physModel: 'B' }).events.map(e => Object.assign(e, { statsEffective: true })) }, extra);
{ const gk = Array.from({ length: 30 }, (_, i) => base(i, { groupKey: '任意' + i })), g1 = P.compareEvents(gk);
  chk('P0-2: 任意のgroupKey(編成情報なし)では編成群を確認したことにならない', g1.independent.groups === 0 && g1.rejected.invalid === 30);
  const inc = Array.from({ length: 30 }, (_, i) => base(i, { sides: [{ units: [{ name: 'x' + i }] }, { units: [] }] })), g2 = P.compareEvents(inc);
  chk('P0-2: 不完全な武将情報(名前だけ/人数不足)では編成群に数えない', g2.independent.groups === 0);
  const full = Array.from({ length: 30 }, (_, i) => base(i, SIDES(i % 6))), g3 = P.compareEvents(full);
  chk('P0-2: 完全なsidesから計算した編成群は数える(6群)', g3.independent.groups === 6, String(g3.independent.groups));
  const ok = base(1, SIDES(2)); ok.groupKey = P.groupId(ok); chk('P0-2: 計算値と一致するgroupKeyは受理', P.validateReport(ok).ok);
  const bad = base(1, SIDES(2)); bad.groupKey = 'g-other'; chk('P0-2: 計算値と一致しないgroupKeyは拒否', !P.validateReport(bad).ok);
  const dup = base(2, SIDES(2)); dup.sides[0].units[0].tactics = []; chk('P0-2: 戦法が空の武将が1人でもいれば編成群は不明', P.derivedGroup(dup) === null);
  chk('P0-2: 順序違いの同一編成は同じ編成群', P.derivedGroup(base(1, SIDES(3))) === P.derivedGroup(Object.assign(base(2), { sides: [SIDES(3).sides[1], SIDES(3).sides[0]] }))); }
// P0-3 は phase1.js で戦法Lv/版/凸数/特性の不一致を検査している(ここでは追加: 研究用設定で代用しない)
{ const src = fs.readFileSync(path.join(root, 'src/report.js'), 'utf8'); chk('P0-3: compareBattle は比較条件の確認(comparability)を通る', /comparability\(r, fixtureInfo\)/.test(src)); }

// ---- P3-① 所持管理 ----
const fx = E.makeFixture('medium'); fx.tactics.forEach(t => { t.name = 'T' + t.id; });
const gn = (i) => fx.generals[i].name;
const fullStats = { atk: 80, def: 70, int: 60, spd: 50 };
const mkH = () => { const h = H.create(); h.costLimit = 9;
  for (let i = 0; i < 12; i++) H.setGeneral(h, gn(i), { owned: true, level: 40, rankUp: i % 6, stats: Object.assign({}, fullStats) });
  for (let t = 30; t < 58; t++) H.setTactic(h, 'T' + t, { owned: true }); return h; };
{ const h = mkH(); chk('所持: 検査を通る/保存→復元で完全一致', H.validate(h).ok && JSON.stringify(H.restore(H.serialize(h)).holdings) === JSON.stringify(h));
  const h0 = H.create(); chk('所持: 新規データの項目は不明(null)で0にならない', h0.costLimit === null && h0.troopLevels['足軽'] === null && H.generalEntry().level === null && H.generalEntry().rankUp === null);
  const g = H.setGeneral(H.create(), 'A', { rankUp: 0 }); chk('所持: 凸数0(0)と不明(null)を区別する', g.rankUp === 0 && H.generalEntry().rankUp === null);
  const bad = clone(h); bad.generals[gn(0)].level = 0; bad.generals[gn(1)].tactics = { x: { owned: true, level: 11 } }; const vb = H.validate(bad); chk('所持: 範囲外の値を拒否', !vb.ok && vb.errors.length >= 2);
  chk('所持: 壊れたJSON/別schemaは拒否', !H.restore('{').ok && !H.restore('{"schema":"x"}').ok);
  const h2 = mkH(); h2.generals[gn(3)].stats = { atk: 80, def: null, int: 60, spd: 50 }; h2.generals[gn(4)].owned = null; h2.generals[gn(5)].owned = false;
  const tc = H.toCons(h2, fx);
  chk('所持: 未所持・所持不明・能力値が一部不明の武将は計算対象外(理由つき)', [3, 4, 5].every(i => tc.cons.banned.includes(i)) && tc.unusable.length >= 3 + 18 && /能力値/.test(tc.unusable.find(u => u.name === gn(3)).reasons.join()), String(tc.unusable.length));
  chk('所持: 部隊コスト上限が不明なら既定9を入れない', H.toCons(Object.assign(mkH(), { costLimit: null }), fx).cons.costLimit === undefined);
  chk('所持: 凸数不明の武将は凸数0として扱わない(rankUpsに含めない)', (() => { const x = mkH(); x.generals[gn(2)].rankUp = null; const r = H.rankUps(x); return !(gn(2) in r) && r[gn(1)] === 1 && r[gn(0)] === 0; })());
  chk('所持: 振り分け不明は0点にせず不明のまま', (() => { const x = mkH(); const e = H.effectiveBase(x, gn(0)); const y = mkH(); y.generals[gn(0)].allocation = { atk: 10, def: 0, int: 0, spd: null }; const f = H.effectiveBase(y, gn(0)); return e.allocationKnown === false && f.stats.atk === 90 && f.stats.def === 70 && f.allocationKnown === false; })());
  // 未所持の武将・戦法の混入防止: 探索結果に出ない
  const h3 = mkH(), cc = K.compile({}, fx, h3); chk('所持: 条件が通る(12名・28戦法)', cc.ok, cc.errors.join());
  const owned = new Set(); for (let i = 0; i < 12; i++) owned.add(i); const ot = new Set(); for (let t = 30; t < 58; t++) ot.add(t);
  const cands = E.genCandidates(fx, 400, 7, cc.cons, cc.pools); let leak = 0; for (const tm of cands) for (const s of tm.u) { if (!owned.has(s.g)) leak++; for (const t of s.t) if (!ot.has(t)) leak++; }
  chk('所持: 未所持の武将・戦法は候補に混入しない(400編成)', cands.length >= 100 && leak === 0, `${cands.length}編成 混入${leak}`);
  const enu = E.isLegal(fx, { u: [{ g: 20, t: [30, 31] }, { g: 1, t: [32, 33] }, { g: 2, t: [34, 35] }] }, cc.cons); chk('所持: 未所持武将を含む編成は不合法', enu === '禁止枠');
  const gOk = [0, 1, 2].find(i => fx.tactics[59].allowed & (1 << fx.generals[i].type)) ?? 0, tOk = [30, 31, 32, 33, 34, 35, 36, 37].filter(x => fx.tactics[x].allowed & (1 << fx.generals[gOk].type)).slice(0, 1)[0] ?? 30;
  const enu2 = E.isLegal(fx, { u: [{ g: gOk, t: [59, tOk] }, { g: (gOk + 1) % 3, t: [32, 33] }, { g: (gOk + 2) % 3, t: [34, 35] }] }, cc.cons); chk('所持: 未所持戦法を含む編成は不合法', enu2 === '所持外戦法', String(enu2));
  const few = H.create(); H.setGeneral(few, gn(0), { owned: true, stats: fullStats }); const cf = K.compile({}, fx, few); chk('所持: 所持が足りなければ理由つきで不可(探索に入らない)', !cf.ok && /編成できません/.test(cf.errors[0]), cf.errors[0]); }

// ---- P3-② 戦法データ ----
{ const db = TD.create(); TD.addSource(db, { id: 's1', label: '資料1' }); TD.addSource(db, { id: 's2', label: '資料2' });
  const ctx = { region: '日本', season: 'S1', version: 'current' };
  TD.put(db, '架空戦法', 'dmg', 1, 100, Object.assign({ source: 's1' }, ctx)); TD.put(db, '架空戦法', 'dmg', 10, 200, Object.assign({ source: 's1' }, ctx));
  chk('戦法: 掲載レベルは取得できる', TD.get(db, '架空戦法', 'dmg', ctx, 1).value === 100 && TD.get(db, '架空戦法', 'dmg', ctx, 10).value === 200);
  const mid = TD.get(db, '架空戦法', 'dmg', ctx, 5); chk('戦法: 未掲載レベルは補間せず unknown', mid.status === 'unknown' && mid.value === null);
  TD.put(db, '架空戦法', 'rate.outer', 1, 35, Object.assign({ source: 's1' }, ctx)); chk('戦法: 外側発動率と内部確率は別パラメータ(片方の入力が他方に出ない)', TD.get(db, '架空戦法', 'rate.inner', ctx, 1).status === 'unknown' && TD.get(db, '架空戦法', 'rate.outer', ctx, 1).value === 35);
  TD.put(db, '架空戦法', 'dmg', 1, 120, Object.assign({ source: 's2' }, ctx)); const cf = TD.get(db, '架空戦法', 'dmg', ctx, 1);
  chk('戦法: 出典間で値が違えば矛盾として保留(使わない)', cf.status === 'conflict' && cf.value === null && TD.conflicts(db).length === 1 && TD.conflicts(db)[0].open);
  chk('戦法: 矛盾していないレベルは影響を受けない', TD.get(db, '架空戦法', 'dmg', ctx, 10).value === 200);
  chk('戦法: 解消には出典の選択が必要で、選ぶと既知になる', TD.resolve(db, '架空戦法', 'dmg', ctx, 1, 's2', '新しい資料').ok && TD.get(db, '架空戦法', 'dmg', ctx, 1).value === 120 && !TD.conflicts(db)[0].open);
  const ctx2 = { region: '日本', season: 'S2', version: 'earlier' }; chk('戦法: 地域/シーズン/版が違えば別管理(値が混ざらない)', TD.get(db, '架空戦法', 'dmg', ctx2, 1).status === 'unknown');
  let thr = false; try { TD.put(db, '架空戦法', 'dmg', 2, 5, Object.assign({}, ctx)); } catch (e) { thr = true; } chk('戦法: 出典の無い値は登録できない', thr);
  let thr2 = false; try { TD.put(db, '架空戦法', 'dmg', 11, 5, Object.assign({ source: 's1' }, ctx)); } catch (e) { thr2 = true; } chk('戦法: Lv1〜10以外は拒否', thr2);
  TD.put(db, '架空戦法', 'rate.inner', 1, 35, Object.assign({ source: 's1' }, ctx)); chk('戦法: 内部確率が外側発動率と同値なら注意(自動変換しない)', TD.rateWarnings(db).length === 1);
  const u8 = Uint8Array.from([1, 2, 3, 4, 5]), u9 = Uint8Array.from([1, 2, 3, 4, 6]); TD.addSource(db, TD.imageSource('im1', 'a.png', u8)); TD.addSource(db, TD.imageSource('im2', 'copy.png', u8)); TD.addSource(db, TD.imageSource('im3', 'b.png', u9));
  chk('戦法: 確認画像はハッシュと名前だけ保持(本体なし)・同一画像を検出', TD.duplicateImages(db).length === 1 && !JSON.stringify(db).includes('[1,2,3,4,5]') && db.sources.im1.image.hash !== db.sources.im3.image.hash);
  chk('戦法: 保存→復元で完全一致', JSON.stringify(TD.restore(TD.serialize(db)).db) === JSON.stringify(db)); }

// ---- P3-③ 戦報登録 ----
{ const ready = (i) => { const r = base(i, SIDES(i)); r.sides.forEach(s => s.units.forEach(u => { u.tacticLevels = u.tactics.map(() => 5); u.rankUp = 0; u.traits = []; })); r.result = { winner: 'A', finalTroops: { A: [100, 0, 0], B: [0, 0, 0] } }; return r; };
  const r1 = ready(1), st1 = RIO.status(r1); chk('戦報: 必要項目が揃えば ready(battle)', st1.status === 'ready' && st1.level === 'battle', JSON.stringify(st1.missing));
  const d = clone(r1); delete d.source.region; chk('戦報: 入力途中(必須欠落)は draft', RIO.status(d).status === 'draft');
  const e1 = base(2); chk('戦報: sides無しでもイベントがあれば ready(events) で戦闘比較は不可と明示', RIO.status(e1).status === 'ready' && RIO.status(e1).level === 'events' && RIO.status(e1).missing.length === 1);
  const withPII = Object.assign(clone(ready(4)), { playerName: 'たろう', guild: '某一門', serverId: 'S99', note: '個人の自由記述' }); withPII.sides[0].units[0].owner = 'たろう'; withPII.source.note = '連絡先';
  const an = RIO.anonymize(withPII), js = JSON.stringify(an); chk('戦報: 匿名化で個人情報の項目・自由記述を残さない', !/たろう|某一門|S99|個人の自由記述|連絡先/.test(js) && an.source.anonymized === true);
  const odd = clone(r1); odd.id = 'たろうの戦報@2026'; chk('戦報: 英数字以外のidは内容から作り直す', /^rpt-[0-9a-f]{12}$/.test(RIO.anonymize(odd).id));
  const t1 = JSON.stringify(ready(1)), t2 = JSON.stringify(ready(2)), t3 = JSON.stringify(Object.assign(ready(3), { id: 'x-other', source: Object.assign(ready(3).source, { battleId: 'bb-other' }) }));
  const imp = RIO.importTexts([t1, JSON.stringify([ready(2), ready(3)]), 'これはJSONではない', JSON.stringify({ hello: 1 })]);
  chk('戦報: 複数ファイル(単体・配列)を一括で読み込む/壊れたものは理由つきで除外', imp.ready.length === 3 && imp.rejected.length === 2, JSON.stringify(imp.rejected.map(x => x.error)));
  const imp2 = RIO.importTexts([t1, t1, t1]); chk('戦報: 同じ戦報の再読み込みは重複として除外', imp2.ready.length === 1 && imp2.duplicates.length === 2);
  const imp3 = RIO.importTexts([t1], imp.ready); chk('戦報: 既に登録済みの戦報も重複検出', imp3.ready.length === 0 && imp3.duplicates.length === 1);
  const dr = clone(r1); delete dr.source.consent; const imp4 = RIO.importTexts([JSON.stringify(dr)]); chk('戦報: 同意の無い戦報は draft に回り検証に入らない', imp4.ready.length === 0 && imp4.drafts.length === 1);
  const syn = clone(r1); syn.id = 'synthetic-1'; chk('戦報: 合成の印がある戦報は実戦報として取り込まない', RIO.importTexts([JSON.stringify(syn)]).ready.length === 0);
  const out = RIO.exportBundle([ready(1), ready(2), dr, withPII]); const ob = JSON.parse(out); chk('戦報: 共有書き出しは ready のみ・匿名化済み(draftを含めない)', ob.count === 3 && !/たろう|某一門|S99|連絡先/.test(out) && ob.reports.every(r => r.source.anonymized === true));
  chk('戦報: 書き出し→読み込みで往復できる', RIO.importTexts([out]).ready.length === 3);
  const fm = RIO.fromForm({ region: '日本', season: 'S1', gameVersion: '1', collectedAt: '2026-12-01', consent: true, events: [], sides: [{ units: [{ name: 'A', type: '1', troops0: '5000', tactics: ['x'] }] }, { units: [] }] }); chk('戦報: フォーム入力値は型変換され、不足は draft のまま', fm.sides[0].units[0].type === 1 && RIO.status(fm).status === 'draft'); }

// ---- P3-④ 編成条件 ----
{ const base0 = K.compile({}, fx); chk('条件: 条件なしは通る', base0.ok);
  const must = K.compile({ requiredGenerals: [gn(1), gn(2)], bannedGenerals: [gn(3)], commander: gn(1), requiredTactics: ['T35'], bannedTactics: ['T36'], costLimit: 12 }, fx), cd = E.genCandidates(fx, 300, 3, must.cons, must.pools);
  let okc = cd.length > 20; for (const tm of cd) { const gs = tm.u.map(s => s.g), ts = tm.u.flatMap(s => [fx.generals[s.g].innate, ...s.t]); if (tm.u[0].g !== 1 || !gs.includes(2) || gs.includes(3) || !ts.includes(35) || ts.includes(36)) okc = false; }
  chk('条件: 必須/禁止の武将・戦法・大将固定をすべて満たす候補だけが出る', must.ok && okc, `${cd.length}編成 ${must.errors.join()}`);
  const ty = K.compile({ troopTypes: ['足軽', '騎兵'] }, fx), ct = E.genCandidates(fx, 200, 4, ty.cons, ty.pools); chk('条件: 兵種指定の外の武将は混ざらない', ty.ok && ct.length > 0 && ct.every(tm => tm.u.every(s => [0, 1].includes(fx.generals[s.g].type))));
  chk('条件: 必須と禁止の矛盾はエラー', !K.compile({ requiredGenerals: [gn(1)], bannedGenerals: [gn(1)] }, fx).ok && !K.compile({ requiredTactics: ['T35'], bannedTactics: ['T35'] }, fx).ok);
  chk('条件: 存在しない名前は黙って無視せずエラー', !K.compile({ requiredGenerals: ['いない武将'] }, fx).ok && !K.compile({ bannedTactics: ['いない戦法'] }, fx).ok);
  chk('条件: 必須が4名/大将+必須で3名超過はエラー', !K.compile({ requiredGenerals: [gn(0), gn(1), gn(2), gn(3)] }, fx).ok && !K.compile({ requiredGenerals: [gn(1), gn(2), gn(3)], commander: gn(4) }, fx).ok);
  const hh = mkH(); chk('条件: 所持外の武将/戦法を必須にするとエラー', !K.compile({ requiredGenerals: [gn(20)] }, fx, hh).ok && !K.compile({ requiredTactics: ['T59'] }, fx, hh).ok);
  chk('条件: 評価目的の一覧と不正値の拒否', Object.keys(K.OBJECTIVES).length === 4 && !K.compile({ objective: 'xx' }, fx).ok);
  // 評価目的: 既定(win)は基準と同一、他は別の採点
  const A = fx.enemies[0], B = fx.enemies[1], run = (kind) => { const r = E.makeRules(kind ? { objective: { kind } } : {}), ctx = E.prepare(fx, A, B, r), acc = E.runTrials(ctx, 5, 0, 300, E.newAcc()); return acc.val / acc.n; };
  const w0 = run(null), w1 = run('win'), fp = run('firepower'), du = run('durability');
  chk('評価目的: win は無指定と同一(基準を変えない)', w0 === w1); chk('評価目的: firepower/durability は別の採点(0〜1)', fp !== w0 && du !== w0 && fp >= 0 && fp <= 1 && du >= 0 && du <= 1, `${w0.toFixed(3)} ${fp.toFixed(3)} ${du.toFixed(3)}`);
  // 複数部隊の重複制約
  const search = async (cons, pools) => { const c = E.genCandidates(fx, 50, 11, cons, pools); return c.length ? { team: c[0] } : null; };
  const pl = await K.planTeams(fx, 3, {}, mkH(), search, {}); chk('複数部隊: 3部隊で武将・戦法が重複しない(12名・28戦法で成立)', pl.ok && pl.teams.length === 3 && pl.violations.length === 0 && pl.notes.length === 1, pl.error || pl.violations.join());
  const pl2 = await K.planTeams(fx, 5, {}, mkH(), search, {}); chk('複数部隊: 足りなければ理由つきで失敗(重複で埋めない)', !pl2.ok && /部隊\d/.test(pl2.error), pl2.error);
  const tm = { u: [{ g: 0, t: [30, 31] }, { g: 1, t: [32, 33] }, { g: 2, t: [34, 35] }] }, tm2 = { u: [{ g: 0, t: [36, 37] }, { g: 4, t: [38, 39] }, { g: 5, t: [30, 40] }] };
  chk('複数部隊: 武将・戦法の重複を検出', K.disjointViolations([tm, tm2], fx).length >= 2 && K.disjointViolations([tm, tm2], fx, { tactics: false }).length === 1); }

// ---- 保存/復元(全データ)・二重計上・基準回帰・公開/通信の防止 ----
{ const h = mkH(); const s1 = H.serialize(h), s2 = H.serialize(H.restore(s1).holdings); chk('保存/復元: 2回往復しても同一', s1 === s2); }
{ // 兵種ボーナス/実効能力値の二重計上防止: 特性(troop_level)を使うとき、マスターのtroopBonusを加えない(整合確認のみ)
  const src = fs.readFileSync(path.join(root, 'src/traits.js'), 'utf8'); chk('二重計上防止: 計算に使うのは特性側のみ(マスターtroopBonusは確認専用と明記)', /整合の確認のみ。計算には特性側だけを使う/.test(src) && /マスターのtroopBonusは二重に加えない/.test(src));
  const cg = mkCg({ 足軽: 2 }, [tl(5, '足軽', 2), tl(3, '足軽', 2)]); const tot = T.activeTraits(cg.traitData.traits, 5, cg.traitData.rankRules).filter(t => t.kind === 'troop_level').reduce((a, t) => a + t.params.levels, 0);
  chk('二重計上防止: 特性の兵種レベル合計は特性だけから数える(マスターの2を足さない)', tot === 4); }
{ const tool = cp.spawnSync('node', [path.join(root, 'tests/baseline-regression.js')], { encoding: 'utf8' }); chk('基準回帰: baseline-regression が通る(過去の結果と互換)', tool.status === 0 && /1811755141/.test(tool.stdout), tool.stdout.split('\n').filter(l => /FAIL/.test(l)).join()); }
{ const files = ['holdings', 'tacticdata', 'reportio', 'constraints'].map(n => fs.readFileSync(path.join(root, 'src', n + '.js'), 'utf8')).join('\n');
  const html = ['input.js', 'input-template.html'].filter(f => fs.existsSync(path.join(root, 'src', f))).map(f => fs.readFileSync(path.join(root, 'src', f), 'utf8')).join('\n');
  chk('通信防止: 入力基盤のコードに通信APIがない(fetch/XMLHttpRequest/WebSocket/sendBeacon/import()/外部URL)', !/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|importScripts|https?:\/\//.test(files + html.replace(/<!--[\s\S]*?-->/g, '')), '');
  const tracked = cp.execSync('git ls-files', { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean); const priv = tracked.filter(f => /^data\/private\//.test(f)); chk('公開防止: data/private/ の追跡ファイルがない(第2便・第3便)', priv.length === 0);
  const gi = fs.readFileSync(path.join(root, '.gitignore'), 'utf8'); chk('公開防止: .gitignore に data/private/ と個人データの置き場がある', /data\/private\//.test(gi) && /personal\//.test(gi));
  // 第2便・第3便の中身(武将名・戦法名)がビルド済みHTMLや追跡ファイルに入っていないこと。手元に資料があるときだけ実データで確認し、無ければ印の検査のみ
  const pv = ['public-evidence-2.json', 'public-evidence-3.json'].map(f => path.join(root, 'data/private', f)).filter(fs.existsSync);
  const pub1 = fs.readFileSync(path.join(root, 'data/public-evidence-1.json'), 'utf8'), words = new Set();
  const walk = (x) => { if (typeof x === 'string') { if (x.length >= 16 && !/^[\w.\[\]\-:/ ,→+]+$/.test(x) && !pub1.includes(x)) words.add(x); } else if (x && typeof x === 'object') for (const v of Object.values(x)) walk(v); };
  for (const f of pv) walk(JSON.parse(fs.readFileSync(f, 'utf8')));
  const scanFiles = [...['dist', 'docs'].flatMap(d => fs.existsSync(path.join(root, d)) ? fs.readdirSync(path.join(root, d)).filter(f => /\.(html|js|json)$/.test(f)).map(f => path.join(root, d, f)) : []), ...tracked.filter(f => !/^data\/private\//.test(f) && /\.(js|json|html|md)$/.test(f)).map(f => path.join(root, f))];
  const leaked = []; for (const f of scanFiles) { const s = fs.readFileSync(f, 'utf8'); for (const w of words) if (s.includes(w)) leaked.push(path.basename(f) + ':' + w.slice(0, 12)); }
  chk('公開防止: 第2便・第3便にだけある記述(' + (pv.length ? words.size + '文字列' : '手元に実資料なし: 省略') + ')がビルド済みHTML・追跡ファイルに無い', leaked.length === 0, leaked.slice(0, 3).join()); }
console.log(fail ? fail + ' FAIL' : 'ALL PASS'); process.exit(fail ? 1 : 0);
})();
