// 第3工程のテスト: 戦法レベル表(補間なし)・個別パラメータ・版・矛盾・ビルド・研究モード・エンジンの候補効果
// 注: 実データ(第2便)はリポジトリに入れない。ここでは第2便と同じ形式の「テスト用の架空データ」を使い、実データがあれば(data/private/)追加で統合確認する
const E = require('../src/engine.js'), L = require('../src/levels.js'), C = require('../src/catalog.js'), S2 = require('../src/search2.js');
const fs = require('fs'), path = require('path'), cp = require('child_process');
let fail = 0; const chk = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); if (!ok) fail++; };
const clone = (x) => JSON.parse(JSON.stringify(x)), I = E._i, near = (a, b, t) => Math.abs(a - b) <= t;
const { mkEvidence } = require('./fixtures/mini-evidence2.js');
const cat0 = C.importEvidence2(mkEvidence()).catalog, T = (name) => cat0.tactics.find(t => t.name === name);

(async () => {
  console.log('--- 1. レベル表: 補間しない・個別パラメータ ---');
  const c = L.cell({ 1: 10, 10: 100 }, { source: 's' });
  chk('Lv1とLv10は掲載値を返す', L.getLevel(c, 1).value === 10 && L.getLevel(c, 10).value === 100 && L.getLevel(c, 1).status === 'known');
  const g5 = L.getLevel(c, 5); chk('Lv5は補間せず未掲載(線形補間なら55になる)', g5.status === 'unknown' && g5.value === null && /補間しません/.test(g5.reason) && g5.value !== 55, g5.reason);
  chk('全レベル(2〜9)で未掲載', [2, 3, 4, 5, 6, 7, 8, 9].every(l => L.getLevel(c, l).status === 'unknown' && L.getLevel(c, l).value === null));
  chk('レベル範囲外・非整数は拒否', [0, 11, 1.5, '5', null].every(l => { try { L.getLevel(c, l); return false; } catch (e) { return true; } }));
  chk('掲載されたレベルの一覧', JSON.stringify(L.knownLevels(c)) === '[1,10]');
  chk('明示的なnullは未掲載として扱う', L.getLevel(L.cell({ 1: 5, 10: null }), 10).status === 'unknown');
  const ul = L.getLevel(L.cell({}, { unlabeled: 75 }), 3); chk('レベルとの対応が未確認の掲載値は unlabeled(確定値にしない)', ul.status === 'unlabeled' && ul.value === 75 && /未確認/.test(ul.reason));
  const cf = L.cell({ 1: 54, 10: null }, { conflict: { candidates: [{ value: 108 }, { value: 108 }, { value: 60 }], level: 10, unresolved: true } });
  chk('出典間の矛盾: 当該レベルのみ使用不可(他レベルは使える)', L.getLevel(cf, 10).status === 'conflict' && L.getLevel(cf, 10).value === null && L.getLevel(cf, 1).value === 54);
  const cfr = L.cell({ 10: 108 }, { conflict: { candidates: [{ value: 108 }, { value: 60 }], level: 10, unresolved: false } }); chk('矛盾が解消(unresolved=false)されれば値を使える', L.getLevel(cfr, 10).status === 'known');
  chk('セルの検証(不正な階層・値・tier・矛盾候補不足)', L.validateCell(L.cell({ 11: 5 }), 'x').length > 0 && L.validateCell(L.cell({ 5: 'a' }), 'x').length > 0 && L.validateCell({ byLevel: {}, tier: 'bad' }, 'x').length > 0 && L.validateCell(L.cell({}, { conflict: { candidates: [{ value: 1 }] } }), 'x').length > 0 && L.validateCell(L.cell({ 1: 2 }), 'x').length === 0);

  console.log('--- 2. 取り込み: パラメータの個別管理・版・矛盾 ---');
  const rep = C.importEvidence2(mkEvidence()).report;
  chk('架空資料: 武将7・戦法13(能動6+固有7)・研究用・公開不可を保持', rep.generals === 7 && rep.tactics === 13 && cat0.meta.researchOnly === true && cat0.meta.republishAllowed === false && rep.republishAllowed === false);
  const heal = T('テスト指揮').versions.current.effects[0].params, dmg = T('全体A').versions.current.effects[0].params;
  chk('発動率(外側)・内部確率・ダメージ率・回復率・付与量・属性補正を別々のパラメータとして管理', Object.keys(heal).join() === 'innerChance:allChance,healRate:rate' && Object.keys(dmg).join() === 'damageRate:rate' &&
    L.paramKindOf('commander.damageRate:rate') === 'damageRate' && T('テスト受動').versions.current.effects[0].params['innerChance:chance'] && T('テスト買い').versions.current.effects[0].params['attrMod:value'] && Object.keys(L.PARAM_KINDS).length === 6);
  chk('外側発動率(outer)は戦法に別管理(能動=レベル非依存の掲載値/突撃=レベル別/指揮・受動=100%表記)', T('全体A').outer.unlabeled === 30 && L.getLevel(T('テスト突撃').outer, 1).value === 30 && L.getLevel(T('テスト突撃').outer, 10).value === 60 && T('テスト指揮').outerNominal === true && T('テスト突撃').outerNominal === false);
  const ph = T('テスト突撃').versions.current.effects[0].params; chk('大将技の値は通常の値と独立したパラメータ(commander.*)', ph['commander.damageRate:rate'].byLevel[10] === 240 && ph['damageRate:rate'].byLevel[10] === 200);
  chk('レベル非掲載の値(valuePct)は unlabeled で保持', T('テスト買い').versions.current.effects[1].params['attrMod:value'].unlabeled === 75);
  chk('各値は端点のみ(掲載されていない中間値を作らない)', cat0.tactics.every(t => Object.values(t.versions).every(v => v.effects.every(e => Object.values(e.params).every(c => Object.keys(c.byLevel).every(k => c.byLevel[k] === null || ['1', '10'].includes(k)))))));
  const rt1 = L.resolveTactic(T('テスト突撃'), { level: 5, version: 'current' }); chk('Lv5で解決すると全パラメータが未掲載として一覧される', rt1.issues.length >= 2 && rt1.issues.every(i => i.status === 'unknown') && rt1.effects.every(e => e.blocked));
  chk('版は明示が必要(無い版を指定するとエラー)', (() => { try { L.resolveTactic(T('全体A'), { level: 1, version: 'earlier' }); return false; } catch (e) { return /旧版|版/.test(e.message); } })());
  const t3 = T('テスト突撃'); chk('調整前後の戦法を別の版として保持(現行/旧版)・調整日は未確認(null)', t3.versions.earlier && t3.versions.current.status === 'current-candidate' && t3.versions.earlier.status === 'earlier' && t3.versions.current.appliedDate === null && t3.versions.earlier.appliedDate === null);
  const d3 = L.diffVersions(t3, 10), known = d3.rows.filter(r => r.earlierStatus === 'known'); chk('調整前後の差分表: 出典にある旧値(200→180)だけが値を持ち、他は旧版の出典に無い(null)・実機の版は未確定と明記', known.length === 1 && known[0].earlier === 180 && known[0].current === 200 && d3.rows.filter(r => r.earlierStatus === 'unknown').length >= 1 && d3.rows.filter(r => r.earlierStatus === 'unknown').every(r => r.earlier === null) && /未確定/.test(d3.note));
  chk('対応づけできない旧版の項目は earlierNotes に保持(捨てない)', t3.versions.earlier.earlierNotes.deputySteal === false);
  chk('旧版を作っても現行の値は不変', t3.versions.current.effects[0].params['damageRate:rate'].byLevel[10] === 200 && L.diffVersions(T('全体A'), 10) === null);
  const conf = cat0.conflicts, cc = conf.find(x => x.tactic === '回復C'); chk('出典間の矛盾を検証対象として抽出(候補4出典・未解決・使用禁止)', cc && cc.status === 'open' && cc.blocking && cc.level === 10 && cc.candidates.length === 3 && cc.distinctValues === 2, JSON.stringify(cc && cc.candidates.map(x => x.value)));
  chk('観測間の矛盾(相性モデル)も検証対象に含める(参考・非ブロック)', conf.some(x => x.topic === 'compatibility_conflict' && !x.blocking));
  const heal10 = L.resolveTactic(T('回復C'), { level: 10 }), heal1 = L.resolveTactic(T('回復C'), { level: 1 });
  chk('矛盾する値: Lv10はnull(使用禁止)・Lv1は使用可', heal10.effects[0].blocked && heal10.effects[0].params['healRate:rate'].status === 'conflict' && !heal1.effects[0].blocked && heal1.effects[0].params['healRate:rate'].value === 54);

  console.log('--- 3. ビルド: 凸数・特性・大将技・戦法レベルを独立管理 ---');
  const b0 = { general: 'g1', level: 50, rankUp: 2, traits: null, troopType: 0, troopLevel: 3, troops: 5000, tacticLevels: { innate: 10, extra1: 1, extra2: 10 }, isCommander: true };
  chk('ビルド検証: 戦法ごとに1〜10(Lv1とLv10を別々に設定可)', L.validateBuild(b0).ok && !L.validateBuild(Object.assign({}, b0, { tacticLevels: { innate: 0 } })).ok && !L.validateBuild(Object.assign({}, b0, { tacticLevels: { extra1: 11 } })).ok && !L.validateBuild(Object.assign({}, b0, { tacticLevels: { extra2: 2.5 } })).ok);
  chk('武将レベル・凸数・特性・兵種レベルの範囲検査', !L.validateBuild(Object.assign({}, b0, { level: 0 })).ok && !L.validateBuild(Object.assign({}, b0, { level: 99 })).ok && !L.validateBuild(Object.assign({}, b0, { rankUp: -1 })).ok && !L.validateBuild(Object.assign({}, b0, { traits: 'x' })).ok && !L.validateBuild(Object.assign({}, b0, { troopLevel: 11 })).ok && L.validateBuild(Object.assign({}, b0, { traits: [] })).ok);
  chk('特性が未収集(null)でも検証できる(未収集と「なし」を区別)', L.validateBuild(Object.assign({}, b0, { traits: null })).ok && L.validateBuild(Object.assign({}, b0, { traits: [] })).ok && cat0.generals[0].traits === null && cat0.generals[0].rankUps === null);
  const m = cat0.generals[0].master, st0 = L.effectiveStats(m, { level: 50, rankUp: 0, traits: null }), st1 = L.effectiveStats(m, { level: 50, rankUp: 4, traits: ['t1'] });
  chk('凸数・特性は独立に管理され、未検証のため能力値には反映しない(注記を出す)', JSON.stringify(st0.stats) === JSON.stringify(st1.stats) && st1.assumptions.some(a => /凸数/.test(a)) && st1.assumptions.some(a => /武将特性/.test(a)));
  chk('実効能力値はLv素値+振り分け。兵種レベルは候補規則として明示的に有効化したときのみ', near(st0.stats.atk, 178, 0.01) && L.effectiveStats(m, { level: 50, allocation: { atk: 20 } }).stats.atk === 198 && L.effectiveStats(m, { level: 50, troopLevel: 10 }, { applyTroopLevel: true }).stats.atk > st0.stats.atk && L.effectiveStats(m, { level: 50, troopLevel: 10 }).stats.atk === st0.stats.atk);
  chk('振り分けが候補規則の上限を超えると警告(規則は未検証と明記)', L.validateBuild({ general: 'g', level: 20, rankUp: 0, allocation: { atk: 50 } }).warnings.some(w => /未検証/.test(w)));

  console.log('--- 4. 研究モードのコンパイル ---');
  const comp = (name, sel) => C.compileTactic(T(name), Object.assign({ level: 10 }, sel));
  const a10 = comp('全体A', { level: 10 }), a1 = comp('全体A', { level: 1 }), a5 = comp('全体A', { level: 5 });
  chk('戦法ごとのレベル指定: Lv10=2.0倍・Lv1=1.0倍・Lv5は未掲載で除外(補間しない)', a10.tactic.fx[0].c === 2 && a1.tactic.fx[0].c === 1 && a5.status === 'excluded' && /Lv5の値は未掲載/.test(a5.reasons.join()));
  const mixed = C.compileTactic(T('全体A'), { level: 10, tacticLevels: { a1: 1 } }); chk('tacticLevelsで戦法IDごとにレベルを上書きできる', mixed.tactic.fx[0].c === 1 && mixed.level === 1);
  chk('能動の発動率はレベル非依存の掲載値(仮定として明記)・準備ターン反映', a10.tactic.rate === 0.3 && a10.tactic.kind === I.K_PREP && a10.tactic.prep === 1 && a10.assumptions.some(a => /レベル非依存/.test(a)));
  const hc10 = comp('回復C', { level: 10 }), hc1 = comp('回復C', { level: 1 }); chk('矛盾する値のレベルは除外・他のレベルは採用', hc10.status === 'excluded' && /矛盾/.test(hc10.reasons.join()) && hc1.status === 'included' && hc1.tactic.fx[0].tg === 'a2' && hc1.tactic.fx[0].c === 0.54);
  const mx = comp('混合E', {}), mxp = comp('混合E', { partial: true }); chk('厳格モード: 未対応効果を含む戦法は除外 / 研究(部分)モード: 対応できる効果だけ採用し除外効果を明記', mx.status === 'excluded' && /厳格モード/.test(mx.reasons[0]) && mxp.status === 'partial' && mxp.dropped.length === 1 && /属性低下/.test(mxp.dropped[0].reason));
  const rg = comp('範囲F', {}), rgm = comp('範囲F', { rangePick: 'min', partial: true }), rgx = comp('範囲F', { rangePick: 'max', partial: true }); chk('対象数が範囲のとき: 指定が無ければ除外、min/maxを選ぶと固定して仮定に明記', rg.status === 'excluded' && /範囲/.test(rg.reasons.join()) && rgm.tactic.fx[0].tg === 'e2' && rgx.tactic.fx[0].tg === 'e3' && rgm.assumptions.some(a => /最小/.test(a)) && rgm.status === 'partial' && comp('範囲F', { rangePick: 'min' }).status === 'excluded');
  const c1 = comp('持続D', {}); chk('継続ダメージ(候補): 付与時固定・ターン終了時・属性から種別を決定', c1.tactic.fx[0].t === 'dot' && c1.tactic.fx[0].turns === 3 && c1.tactic.fx[0].dk === 'phys' && c1.assumptions.some(a => /付与時の値を固定/.test(a)));
  const pu = comp('テスト突撃', { partial: true }), pe = C.compileTactic(T('テスト突撃'), { level: 10, partial: true, version: 'earlier' });
  const pc = (n, sel) => C.compileTactic(T(n), Object.assign({ level: 10, partial: true }, sel));
  chk('突撃(研究): 通常攻撃後の反応(命中が条件)として登録。外側発動率はレベル別(Lv10=0.6)・大将技の倍率(cc)・同一対象', pu.tactic.kind === 0 && pu.tactic.reacts.length === 1 && pu.tactic.reacts[0].ev === 'normal-done' && pu.tactic.reacts[0].requireHit === true && pu.tactic.reacts[0].chance === 0.6 && pu.tactic.reacts[0].fx[0].c === 2 && pu.tactic.reacts[0].fx[0].cc === 2.4 && pu.tactic.reacts[0].fx[0].tg === 'same');
  chk('旧版: 大将時の値が旧版の出典に無いため、現行の大将倍率を流用せず実行不可(除外)', pe.status === 'excluded' && /大将時の倍率: 旧版の出典にこの値が無い/.test(pe.reasons.join()) && pe.version === 'earlier');
  const po = pc('テスト旧版', { version: 'earlier' }), pn = pc('テスト旧版', {}), pl1 = pc('テスト旧版', { version: 'earlier', level: 1 });
  chk('旧版が完全に出典にある戦法は旧版の値(150)で実行でき、現行(200)と区別される。Lv1など旧版に値が無いレベルは実行不可', po.status !== 'excluded' && po.tactic.reacts[0].fx[0].c === 1.5 && pn.tactic.reacts[0].fx[0].c === 2 && pl1.status === 'excluded' && po.version === 'earlier');
  const vn = C.compileTactic(T('全体A'), { level: 10, version: 'earlier' }); chk('旧版が無い戦法は現行へ黙って切り替えず、実行不可(除外)と理由を出す', vn.status === 'excluded' && /現行へ黙って切り替えません/.test(vn.reasons.join()) && vn.version === 'earlier');
  const ps = comp('テスト受動', { partial: true, rangePick: 'min' }), pm = comp('テスト受動', { partial: true, rangePick: 'max' });
  chk('受動の100%表記は判定に使わず内部確率のみ(0.5)、大将時の加算は大将だけ(0.6)・攻撃回数の範囲はmin/maxで固定。行動前の反応として登録', ps.tactic.reacts.length === 1 && ps.tactic.reacts[0].ev === 'before-action' && ps.tactic.reacts[0].scope === 'self' && ps.tactic.reacts[0].chance === 0.5 && near(ps.tactic.reacts[0].chanceCmd, 0.6, 1e-9) && ps.tactic.reacts[0].fx.length === 1 && pm.tactic.reacts[0].fx.length === 2 && ps.assumptions.some(a => /100%表記/.test(a)) && /積み上がる/.test(ps.dropped[0].reason) && ps.status === 'partial');
  const pi = comp('テスト指揮', {}), rs = comp('テスト休養', {}); chk('毎ターン回復(全体確率の置換を仮定)は毎ターンの反応・回避+休養(開始ターン付き)は開戦前', pi.tactic.reacts.length === 1 && pi.tactic.reacts[0].ev === 'turn-start' && pi.tactic.reacts[0].fx[0].allp === 0.5 && pi.tactic.reacts[0].chance === undefined && rs.tactic.fx[0].a === I.A_DODGE && rs.tactic.fx[1].from === 3 && rs.tactic.fx[1].turns === 3);
  chk('未対応の固有効果(旗サイクル等)は理由つきで除外し、効果なしとして計算しない', comp('テスト旗', {}).status === 'excluded' && /周期的/.test(comp('テスト旗', {}).reasons.join()));

  console.log('--- 5. 研究モード(承認済み推薦とは別) ---');
  const fxs = C.buildResearchFixture(cat0, { level: 10, partial: true, rangePick: 'min' });
  chk('研究用フィクスチャ: コスト上限は9を流用せず制約なし・空き枠を明示・未確認の仮定を一覧', fxs.fixture.costLimit === Infinity && fxs.fixture.tactics.some(t => t.empty) && fxs.assumptions.some(a => /コスト上限は未設定/.test(a)) && fxs.assumptions.some(a => /空き枠/.test(a)) && fxs.fixture.meta.research === true);
  chk('矛盾でブロックされた戦法は含まれない・矛盾一覧を結果に添付', !fxs.fixture.tactics.some(t => t.name === 'テスト回復C') && fxs.conflicts.some(x => x.tactic === '回復C'));
  chk('すべての採用戦法に research=true と tier=unverified が付く', fxs.fixture.tactics.filter(t => !t.empty).every(t => t.research === true && t.tier === 'unverified'));
  const r1 = await C.researchSearch(cat0, { level: 10, partial: true, rangePick: 'min' }, { budget: 8640 });
  chk('研究モードの探索: 結果に承認済みでない旨の警告・仮定・除外理由を含む', !r1.error && r1.mode === 'research' && /承認済みの推薦ではありません/.test(r1.banner) && r1.top.length === 10 && r1.assumptions.length > 3 && r1.coverage.tactics.some(t => t.status === 'excluded' && t.reasons.length), `top1=${r1.top[0] && r1.top[0].score}`);
  const r2 = await C.researchSearch(cat0, { level: 10, partial: false }, { budget: 8640 });
  chk('厳格モードは近似・未対応を含む戦法を除外し(理由に明記)、部分モードより採用が少ない。足りなければ理由つきで中止(固まらない)', r2.coverage.tactics.some(c => /厳格モード/.test(c.reasons.join())) && r2.coverage.tactics.filter(c => c.status !== 'excluded').length < r1.coverage.tactics.filter(c => c.status !== 'excluded').length, r2.reason || 'ok');
  const r3 = await C.researchSearch(cat0, { level: 5, partial: true, rangePick: 'min' }, { budget: 8640 });
  chk('未掲載レベル(Lv5)の研究モードは、レベル表の値が無いため探索できない', r3.error === 'infeasible' && r3.coverage.tactics.filter(t => /Lv5の値は未掲載/.test(t.reasons.join())).length >= 4);
  const sn = await C.sensitivity(cat0, { level: 10, partial: true, rangePick: 'min' }, [{ label: 'Lv10', sel: {} }, { label: 'Lv1', sel: { level: 1 } }, { label: '範囲最大', sel: { rangePick: 'max' } }], { budget: 8640 });
  chk('仮定への感度表: 設定を変えた結果を並べ、1位の変化を示す', sn.rows.length === 3 && sn.rows[0].feasible && typeof sn.top1Varies === 'boolean');
  const ev = mkEvidence(), ev2 = clone(ev); ev2.meta.republishAllowed = true; chk('公開不可の指定(republishAllowed=false)をカタログに保持', C.importEvidence2(ev).catalog.meta.republishAllowed === false && C.importEvidence2(ev2).catalog.meta.republishAllowed === true);

  console.log('--- 6. 既定モデル(v1)の不変・昇格防止 ---');
  const EXP = 4160267115; const hash = (o) => { const t = JSON.stringify(o); let h = 7; for (let i = 0; i < t.length; i++) h = E.hash32(h, t.charCodeAt(i)); return h; };
  chk('既定ルール(DEFAULT_RULES)は研究モードの実行後も変わっていない(昇格防止)', hash(E.DEFAULT_RULES) === EXP && JSON.stringify(E.rulesFor('v1-baseline')) === JSON.stringify(E.DEFAULT_RULES), String(hash(E.DEFAULT_RULES)));
  const mfx = E.makeFixture('medium'), a = E.runTrials(E.prepare(mfx, mfx.enemies[0], mfx.enemies[1], E.makeRules()), 42, 0, 10000, E.newAcc()); chk('基準(P01 10000試合)のchecksum 1811755141 のまま', a.cs === 1811755141 && a.w.join('/') === '1726/6/8268');
  chk('台帳(22項目)の検証済みは0のまま・研究モードの仮定は台帳へ入らない', E.formulaStatus().counts.verified === 0 && E.LEDGER.length === 22 && E.LEDGER_V2.length === 6);
  chk('研究モードの候補はMODEL_SETSの既定に追加されていない', Object.keys(E.MODEL_SETS).join() === 'v1-baseline,v2-candidate' && E.MODEL_SETS['v1-baseline'].status === 'baseline');

  console.log('--- 7. エンジンの候補効果(局所テスト。既定の挙動は不変) ---');
  const mini = (tacs, gens) => { const g = []; for (let i = 0; i < 6; i++) g.push(Object.assign({ id: i, type: 0, atk: 80, def: 70, int: 70, spd: 60 - i, troops: 5000, cost: 3, innate: 0 }, gens && gens[i])); return { generals: g, tactics: [{ id: 0, kind: 0, rate: 1, prep: 0, cd: 0, allowed: 15, fx: [], val: 0 }].concat(tacs.map((t, i) => Object.assign({ id: i + 1, prep: 0, cd: 0, allowed: 15, val: 0, rate: 1 }, t))), enemies: [], costLimit: 99 }; };
  const TA = { u: [0, 1, 2].map(g => ({ g, t: [0, 0] })) }, TB = { u: [3, 4, 5].map(g => ({ g, t: [0, 0] })) }, quiet = E.makeRules({ rand: { mode: 'none' }, round: { at: 'none' } });
  const run = (fx, rules, turns, seed) => { const ctx = E.prepare(fx, TA, TB, E.makeRules(Object.assign({ maxTurns: turns == null ? 8 : turns }, rules || {}))), log = []; E.runBattle(ctx, seed || 1, log); return { ctx, log }; };
  // a2
  const a2 = run(mini([{ kind: 0, fx: [{ t: 'buff', tg: 'a2', a: 0, v: 10, turns: 99 }] }], [{ innate: 1 }]), null, 0, 1); const tgts = a2.log.filter(x => x[4] === 'buff').map(x => x[5]); chk('対象a2: 味方の異なる2名(攻撃側の生存者のみ)', tgts.length === 2 && tgts[0] !== tgts[1] && tgts.every(t => t < 3));
  // same
  let same = true; for (let s = 1; s <= 20; s++) { const r = run(mini([{ kind: 3, fx: [{ t: 'phys', tg: 'same', c: 1 }] }], [{ innate: 1, spd: 99 }]), null, 3, s), atk = r.log.filter(x => x[1] === 0 && x[4] === 'atk'), ph = r.log.filter(x => x[1] === 0 && x[4] === 'phys'); for (const p of ph) { const prev = atk.filter(x => x[0] === p[0]).pop(); if (!prev || prev[5] !== p[5]) same = false; } }
  chk('対象same: 直前の通常攻撃の対象と一致(20戦)', same);
  // cc(大将技の倍率)
  const ccFx = mini([{ kind: 0, fx: [{ t: 'phys', tg: 'e1', c: 1, cc: 3 }] }], [{ innate: 1 }, { innate: 1 }]), ccCap = E.prepare(ccFx, TA, TB, quiet), ccLog = []; E.runBattle(ccCap, 1, ccLog);
  const dm = ccLog.filter(x => x[4] === 'phys'), byU = (u) => dm.filter(x => x[1] === u)[0]; chk('cc: 同じ戦法でも大将(0番)の与ダメージが副将(1番)より約3倍', byU(0) && byU(1) && byU(0)[6] > 2.4 * byU(1)[6], `${byU(0) && byU(0)[6]} vs ${byU(1) && byU(1)[6]}`);
  // dot
  const dt = run(mini([{ kind: 1, rate: 1, cd: 99, fx: [{ t: 'dot', tg: 'e1', c: 1, turns: 3, dk: 'phys' }] }], [{ innate: 1, spd: 99 }]), { rand: { mode: 'none' }, round: { at: 'none' } }, 5, 1);
  const ticks = dt.log.filter(x => x[4] === 'dot' && x[2] === -1); // 付与の記録(戦法ID付き)は除き、ターン終了時の継続ダメージのみ chk('継続ダメージ: 付与ターンから3ターン、毎ターン終了時に同量(付与時固定)', ticks.length === 3 && new Set(ticks.map(x => x[6].toFixed(6))).size === 1 && ticks.map(x => x[0]).join() === '1,2,3', JSON.stringify(ticks.map(x => x[0])));
  let cons = 0; const fxD = E.makeFixture('light'); fxD.tactics[30] = Object.assign({}, fxD.tactics[30], { kind: 1, rate: 0.9, fx: [{ t: 'dot', tg: 'e2', c: 0.8, turns: 2, dk: 'strat' }, { t: 'heal', tg: 'a2', c: 0.5, allp: 0.3 }, { t: 'buff', tg: 'aAll', a: I.A_DODGE, v: 0.2, turns: 2 }, { t: 'rest', tg: 'aAll', c: 0.3, turns: 2, from: 2 }] });
  const ctxD = E.prepare(fxD, { u: [{ g: 0, t: [30, 31] }, { g: 1, t: [32, 33] }, { g: 2, t: [34, 35] }] }, fxD.enemies[0], E.makeRules()), SD = ctxD.s; for (let s = 0; s < 300; s++) { E.runBattle(ctxD, s); for (let u = 0; u < 6; u++) if (Math.abs(SD.troops[u] + SD.wounded[u] + SD.dead[u] - SD.t0[u]) > 1e-6 || SD.troops[u] < 0 || SD.healed[u] > SD.ew[u] + 1e-6 || Math.abs((SD.taken[u] - SD.healed[u]) - (SD.t0[u] - SD.troops[u])) > 1e-6) cons++; }
  chk('候補効果(継続・全体確率回復・回避・開始ターン付き休養)を含む300戦で兵数保存・回復≤負傷', cons === 0, 'cons=' + cons);
  // K_TURN
  const kt = run(mini([{ kind: 4, rate: 1, fx: [{ t: 'buff', tg: 'self', a: 0, v: 1, turns: 1 }] }], [{ innate: 1 }]), null, 3, 1); const ktN = kt.log.filter(x => x[2] === 1 && x[4] === 'buff').length; chk('毎ターン行動前の戦法(K_TURN)は生存中は毎ターン発動(3ターンで3回以上)', ktN >= 3 && ktN <= 3 + 0);
  // rest from
  const rf = run(mini([{ kind: 0, fx: [{ t: 'rest', tg: 'self', c: 5, turns: 2, from: 3 }] }], [{ innate: 1, spd: 99, int: 500 }]), null, 5, 2); const regen = rf.log.filter(x => x[4] === 'regen' && x[1] === 0).map(x => x[0]);
  chk('休養の開始ターン: 開始ターン前は回復せず、開始から持続ターンの間だけ回復(負傷があれば)', regen.every(t => t >= 3 && t <= 4), JSON.stringify(regen));
  // dodge
  const dgr = (v) => { const r = run(mini([{ kind: 0, fx: [{ t: 'buff', tg: 'aAll', a: I.A_DODGE, v, turns: 99 }] }], [{ innate: 1 }, { innate: 0 }, { innate: 0 }, { innate: 0 }]), { rand: { mode: 'none' }, round: { at: 'none' } }, 3, 1); return r.ctx.s.taken[0] + r.ctx.s.taken[1] + r.ctx.s.taken[2]; };
  chk('回避: 回避率100%で味方の被ダメージ0・0%なら通常どおり', dgr(1) === 0 && dgr(0) > 0);
  // allp / rateCmd
  const al = run(mini([{ kind: 0, fx: [{ t: 'buff', tg: 'a2', a: 0, v: 1, turns: 9 }] }], [{ innate: 1 }]), null, 0, 1).log.filter(x => x[4] === 'buff').length; let allAll = 0; for (let s = 1; s <= 50; s++) allAll += run(mini([{ kind: 0, fx: [{ t: 'buff', tg: 'a2', a: 0, v: 1, turns: 9, allp: 1 }] }], [{ innate: 1 }]), null, 0, s).log.filter(x => x[4] === 'buff').length;
  chk('allp: 全体になる確率(1なら常に3名・未指定は2名)', al === 2 && allAll === 150);
  const rc = (cap) => { let n = 0; for (let s = 1; s <= 300; s++) { const f = mini([{ kind: 4, rate: 0.1, rateCmd: 1, fx: [{ t: 'buff', tg: 'self', a: 0, v: 1, turns: 1 }] }], [{ innate: 1 }, { innate: 0 }, { innate: 0 }]); const ctx = E.prepare(f, { u: cap ? [{ g: 0, t: [0, 0] }, { g: 1, t: [0, 0] }, { g: 2, t: [0, 0] }] : [{ g: 1, t: [0, 0] }, { g: 0, t: [0, 0] }, { g: 2, t: [0, 0] }] }, TB, E.makeRules({ maxTurns: 1 })), log = []; E.runBattle(ctx, s, log); n += log.filter(x => x[4] === 'buff').length; } return n; };
  chk('大将時の発動率(rateCmd): 大将のとき約100%・副将のとき約10%', rc(true) >= 290 && rc(false) < 80, `${rc(true)} / ${rc(false)}`);

  console.log('--- 7b. 戦報の戦法記録(レベル1〜10・表示発動率・効果数値) ---');
  const P = require('../src/report.js'), mkRep = (tac) => ({ schemaVersion: 'report-0.1', id: 'rpt-x', synthetic: false, source: { region: '日本', season: 'S', gameVersion: '1', collectedAt: '2026-11-29', consent: true, anonymized: true }, events: [{ kind: 'phys', atk: 80, def: 70, troops: 5000, atkType: 0, dstType: 1, value: 300, coef: 1.5, statsEffective: true, clean: true, tactic: tac }] });
  chk('戦報: 戦法の名前・レベル(1〜10)・表示発動率・効果数値・版を記録できる(省略も可)', P.validateReport(mkRep({ name: '戦法', level: 10, displayedActivationPct: 35, effectValues: { damageRate: 200 }, version: 'current' })).ok && P.validateReport(mkRep(undefined)).ok && P.validateReport(mkRep({ name: '戦法' })).ok);
  chk('戦報: 不正なレベル・表示発動率・効果数値・版は拒否', [{ name: 'x', level: 0 }, { name: 'x', level: 11 }, { name: 'x', level: 2.5 }, { name: 'x', displayedActivationPct: 120 }, { name: 'x', effectValues: { a: 'b' } }, { name: 'x', version: 'old' }, { level: 3 }].every(t => !P.validateReport(mkRep(t)).ok));
  console.log('--- 8. 公開同梱の保留(第2便はリポジトリ・公開ページに含めない) ---');
  const root = path.join(__dirname, '..'), tracked = cp.execSync('git ls-files', { cwd: root, encoding: 'utf8' }).split('\n');
  chk('data/private/ は管理外(.gitignore)で、追跡されているファイルに含まれない', /data\/private\//.test(fs.readFileSync(path.join(root, '.gitignore'), 'utf8')) && !tracked.some(f => /^data\/private\//.test(f)));
  const needles = ['公開資料収集 第2便', 'snapshotCandidate', 'conditional_periodic_heal"'];
  const scan = ['dist/shinsen-lab.html', 'dist/shinsen-bench.html', 'docs/index.html', 'docs/lab.html', 'data/public-evidence-1.json'].filter(f => fs.existsSync(path.join(root, f)));
  chk('ビルド済みページ・公開データに第2便の内容(題名・固有キー)が含まれない', scan.every(f => needles.every(n => !fs.readFileSync(path.join(root, f), 'utf8').includes(n))), scan.join());
  const priv = path.join(root, 'data/private/public-evidence-2.json');
  if (fs.existsSync(priv)) {
    console.log('--- 9. 実データ(第2便・手元のみ)の統合確認 ---');
    const real = JSON.parse(fs.readFileSync(priv, 'utf8')), ir = C.importEvidence2(real), cr = ir.catalog, rr = ir.report;
    chk('第2便: 武将10・戦法16・旧版のある戦法3・矛盾2・公開不可', rr.generals === 10 && rr.tactics === 16 && rr.versionsWithEarlier.length === 3 && rr.conflicts === 2 && rr.republishAllowed === false);
    const withConflict = cr.tactics.filter(t => Object.values(t.versions.current.effects.reduce((a, e) => Object.assign(a, e.params), {})).some(c => c.conflict)); chk('第2便: 出典間の矛盾がある戦法は1件で、当該レベルは使用禁止(null)・他レベルは使える・中間は未掲載', withConflict.length === 1 && (() => { const e = withConflict[0].versions.current.effects.find(x => Object.values(x.params).some(c => c.conflict)), n = Object.keys(e.params).find(k => e.params[k].conflict), cell = e.params[n]; return L.getLevel(cell, cell.conflict.level).status === 'conflict' && L.getLevel(cell, 5).status === 'unknown'; })());
    chk('第2便: 全ての固有戦法は effectsReviewed=false / registryReady=false のまま(昇格しない)', cr.tactics.every(t => t.effectsReviewed === false && t.registryReady === false && t.tier === 'unverified'));
    chk('第2便: 掲載レベルはLv1/Lv10のみ(補間された値なし)', cr.tactics.every(t => Object.values(t.versions).every(v => v.effects.every(e => Object.values(e.params).every(c => Object.keys(c.byLevel).every(k => ['1', '10'].includes(k)))))));
    const wv = cr.tactics.filter(t => t.versions.earlier); chk('第2便: 調整前後の版を別々に保持し、差分表が出る(調整日は未確認)', wv.length === 3 && wv.every(t => L.diffVersions(t, 10).rows.length >= 1 && t.versions.earlier.appliedDate === null));
    const rb = await C.researchSearch(cr, { level: 10, partial: true, rangePick: 'min' }, { budget: 8640 }), rs = await C.researchSearch(cr, { level: 10, partial: false }, { budget: 8640 });
    chk('第2便: 研究(部分)モードは実行でき、厳格モードは理由つきで中止', !rb.error && rb.top.length === 10 && rs.error === 'infeasible', `厳格: ${rs.reason}`);
  } else console.log('(第2便の手元データが無いため、実データの統合確認は省略)');
  console.log(fail ? fail + ' FAIL' : 'ALL PASS'); process.exit(fail ? 1 : 0);
})();
