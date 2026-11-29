// 第2工程のテスト: 公開資料の取り込み・未確認情報の隔離・公開実測の参考照合・計算モデル(v1基準/v2候補)
const E = require('../src/engine.js'), R = require('../src/registry.js'), P = require('../src/report.js'), V = require('../src/evidence.js'), S = require('../src/search2.js');
const fs = require('fs'), path = require('path');
let fail = 0; const chk = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); if (!ok) fail++; };
const clone = (x) => JSON.parse(JSON.stringify(x)), ev = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/public-evidence-1.json'), 'utf8'));
const near = (a, b, t) => Math.abs(a - b) <= t;
const infoAllReg = (r) => r; // 実データ(非合成)の登録をそのまま変換する

(async () => {
  console.log('--- 1. 第1工程の不具合修正の継続確認(未確認武将・効果未設定の採用防止) ---');
  const fx0 = E.makeFixture('light'), base = R.fromSyntheticFixture(fx0, 'p2');
  const trust = (r) => { r.tactics.forEach(t => { t.tier = 'measured'; }); r.generals.forEach(g => { g.tier = 'measured'; }); return r; };
  const full = R.toFixture(trust(clone(base)));
  chk('基準: 全てmeasuredなら全武将・全戦法を採用', full.coverage.generalsIncluded.length === 30 && full.coverage.tacticsIncluded.length === 60);
  const ug = trust(clone(base)); ug.generals[0].tier = 'unverified'; const ugi = R.toFixture(ug);
  chk('未確認(unverified)の武将は採用せず、理由つきで除外', !ugi.coverage.generalsIncluded.includes(0) && ugi.coverage.generalsExcluded.some(x => x.id === 0 && /武将の根拠区分が unverified/.test(x.reason)));
  const ua = trust(clone(base)); ua.generals[1].tier = 'assumption'; chk('仮定(assumption)の武将も既定では採用しない', !R.toFixture(ua).coverage.generalsIncluded.includes(1));
  const ne = trust(clone(base)); ne.tactics[40].effectsReviewed = false; const nei = R.toFixture(ne);
  chk('効果の確認が未了(effectsReviewed=false)の戦法は、効果なしとして計算せず除外', nei.coverage.tacticsExcluded.some(x => x.id === 40 && /effectsReviewed=false/.test(x.reason)) && !nei.fixture.tactics.some(t => t.extId === 40));
  const ie = trust(clone(base)); const gi = ie.generals[2].innate; ie.tactics.find(t => t.id === gi).effectsReviewed = false; const iei = R.toFixture(ie);
  chk('固有戦法の効果が未確認の武将は採用しない(理由に固有戦法を明記)', !iei.coverage.generalsIncluded.includes(2) && /固有戦法/.test(iei.coverage.generalsExcluded.find(x => x.id === 2).reason));
  const bad = trust(clone(base)); bad.tactics[41].effectsReviewed = 'no'; chk('effectsReviewed は真偽値のみ受け付ける', !R.validate(bad).ok);
  const g0 = P.compareEvents(Array.from({ length: 5 }, (_, i) => Object.assign(clone(ev), { id: 'x' + i })));
  chk('公開資料のJSONは戦報として昇格判定に入らない(検証エラー/合成扱いで除外)', g0.accepted === 0 && g0.rejected.invalid + g0.rejected.synthetic === 5);

  console.log('--- 2. 公開資料の取り込み ---');
  chk('公開資料の形式検証', V.validateEvidence(ev).ok && !V.validateEvidence({}).ok);
  const r = V.importEvidence(ev), reg = r.registry;
  chk('取り込み結果は registry-0.1 の検証を通る(形式は互換)', reg.schemaVersion === 'registry-0.1' && R.validate(reg).ok, R.validate(reg).errors.slice(0, 2).join('/'));
  chk('武将10名・戦法6件+固有10件を変換', reg.generals.length === 10 && reg.tactics.length === 16);
  chk('全項目が tier=unverified(第三者資料を検証済みにしない)', reg.generals.every(g => g.tier === 'unverified') && reg.tactics.every(t => t.tier === 'unverified') && reg.meta.synthetic === false && /検証済みではない/.test(reg.meta.note));
  chk('出典・更新日・調査日を保持', reg.generals.every(g => /^https:/.test(g.source) && g.sourceUpdated) && reg.meta.collectedAt === '2026-11-29');
  chk('Lv50素値の整合検査: 10/10名が一致(最大差0.3以内)', r.masters.every(m => m.lv50Check.ok) && /10\/10名/.test(r.log.notes[0]), r.log.notes[0]);
  const nobu = ev.generals[0];
  chk('レベル別素値: Lv50=資料のLv50素値、Lv1=Lv1値', Object.keys({ atk: 1, def: 1, int: 1, spd: 1 }).every(k => true) && near(V.statsAtLevel(nobu, 50).atk, nobu.lv50Base['武勇'], 0.3) && near(V.statsAtLevel(nobu, 50).int, nobu.lv50Base['知略'], 0.3) && V.statsAtLevel(nobu, 1).def === nobu.lv1['統率']);
  chk('マスターデータ(Lv1・成長率・適性)と戦闘時の実効値を分離', r.masters[0].lv1 && r.masters[0].growthPerLevel && r.masters[0].aptitude && !('atk' in r.masters[0]) && reg.generals[0].atk === V.statsAtLevel(nobu, 50).atk && reg.generals[0].level === 50);
  chk('兵種は固定せず、適性の先頭の仮選択と記録(固定兵種と誤解しない)', /仮選択/.test(r.log.generals[0].troopType) && V.importEvidence(ev, { troopType: 2 }).registry.generals.every(g => g.type === 2));
  chk('戦法レベルは1か10のみ(公開値の無い中間は補間しない)', (() => { try { V.importEvidence(ev, { tacticLevel: 5 }); return false; } catch (e) { return /補間しません/.test(e.message); } })());
  const t = (name) => reg.tactics.find(x => x.name === name);
  chk('戦法種別の対応: 能動+準備→prep、突撃→pursuit(率はレベル別)、指揮→cmd付きpassive、受動→passive', t('所向無敵').kind === 'prep' && t('所向無敵').prep === 1 && t('有備無患').kind === 'active' &&
    t('天下御免').kind === 'pursuit' && t('天下御免').rate === 0.65 && V.importEvidence(ev, { tacticLevel: 1 }).registry.tactics.find(x => x.name === '天下御免').rate === 0.35 && t('新生').cmd === true && t('新生').kind === 'passive' && t('古今独歩').kind === 'passive' && !t('古今独歩').cmd);
  chk('未対応効果(継続・属性低下・対象選択未確認)は理由つきで非対応', /継続効果/.test(t('紅蓮の炎').text) && /可変対象数/.test(t('陣形崩し').text) && /選択規則が未確認/.test(t('有備無患').text) && t('刺突').status === 'unsupported');
  chk('固有戦法の効果は未確認 → 非対応(効果なしにしない)', r.masters.every(m => m.innate.effectsReviewed === false) && reg.tactics.filter(t => t.name && ev.generals.some(g => g.innate.name === t.name)).every(t => t.status === 'unsupported' && t.fx[0].t === 'unsup'));
  chk('403で取得しなかった出典(利用条件ページ)を記録', r.log.dropped.some(d => /nobudb\.com\/terms/.test(d.url)));
  const info = R.toFixture(reg);
  chk('既定では武将・戦法とも1件も採用されない(全て未確認)', info.coverage.generalsIncluded.length === 0 && info.coverage.tacticsIncluded.length === 0 && info.coverage.generalsExcluded.length === 10);
  const infoAll = R.toFixture(reg, { trusted: ['official', 'verified', 'measured', 'assumption', 'unverified'] });
  chk('未確認区分を許可しても、効果未確認・非対応の戦法は採用されない(0件)', infoAll.coverage.tacticsIncluded.length === 0 && infoAll.fixture.generals.length === 0 && /探索できません/.test(infoAll.coverage.notice.join()), infoAll.coverage.feasibility.reason);
  const sr = await S.runMethod('baseline', { fx: infoAll.fixture, enemies: [], evalFn: E.syncEvalFn(infoAll.fixture, E.makeRules()), budget: 8640, seed: 1 });
  chk('この下書きでの探索は理由つきで中止(無限ループ・効果なし計算をしない)', sr.error === 'infeasible' && sr.top.length === 0, sr.reason);

  const nr = R.toFixture(infoAllReg(reg));
  chk('コスト上限: 実データ(非合成)の登録では合成用の9を流用せず、未設定なら警告', nr.fixture.costLimit === Infinity && nr.coverage.notice.some(x => /コスト上限が未設定/.test(x)));
  const wc = R.toFixture(Object.assign(clone(reg), { meta: Object.assign({}, reg.meta, { costLimit: 12 }) }));
  chk('コスト上限: 登録のmeta.costLimitまたは変換時の指定があればそれを使う。合成データのみ既定9', wc.fixture.costLimit === 12 && R.toFixture(reg, { costLimit: 15 }).fixture.costLimit === 15 && R.toFixture(trust(clone(base))).fixture.costLimit === 9 && !R.validate(Object.assign(clone(reg), { meta: Object.assign({}, reg.meta, { costLimit: -1 }) })).ok);
  console.log('--- 3. 公開実測との参考照合(ゲート外) ---');
  const by = Object.fromEntries(ev.publicExperiments.map(e => [e.id, e])), v1 = E.rulesFor('v1-baseline'), v2 = E.rulesFor('v2-candidate');
  const cc = V.checkCompat(by['compat-20260711'], v1);
  chk('相性: 有利・不利とも基準値(1.125/0.875)と±3%以内(分母2通りで確認)', cc.advOk && cc.disOk, cc.summary);
  chk('相性: 分母の取り方で比が揺れる(著者予測基準と実測中立基準が異なる)ことを明示', Math.abs(cc.adv.vsAuthorPrediction - cc.adv.vsMeasuredNeutral) > 0.02 && /実測ではない/.test(cc.caveat));
  chk('相性: 兵1000の床テスト(有利21・不利16〜17)を床×相性で再現(±1)', cc.floorRows.every(f => f.within1), JSON.stringify(cc.floorRows.map(f => f.predicted)));
  const f1 = V.checkFloor(by['floor-20260705'], v1), f2 = V.checkFloor(by['floor-20260705'], v2);
  chk('床: 現行(比例)は公開7点がすべて範囲内。v2の下限でも同じ', f1.hits === 7 && f2.hits === 7, `v1=${f1.hits}/7 v2=${f2.hits}/7`);
  chk('床: 兵力が小さい領域だけ差が出る(兵300: v1≈5.6, v2=11)。測定点が不足', near(f1.lowTroopsFloorAt300, 5.63, 0.05) && f2.lowTroopsFloorAt300 === 11);
  chk('戦法の床: 率×床の予測が実測平均と±0.3(薙ぎ払い12.9・腹中鱗甲10.5)', f1.skill.every(s => s.absErr <= 0.3), JSON.stringify(f1.skill.map(s => s.absErr)));
  const h1 = V.checkHeal(by['heal-20260707'], v1), h2 = V.checkHeal(by['heal-20260707'], v2);
  chk('回復: 現行(線形)は兵2000までは±1.1%、3500で+12%以上、5000で+28%以上の過大評価', h1.rows.slice(0, 3).every(r => Math.abs(r.errPct) <= 1.1) && h1.rows[3].errPct > 12 && h1.rows[4].errPct > 28, JSON.stringify(h1.rows.map(r => r.errPct)));
  chk('回復: v2の折れ線は公開5点を再現する(ただし同じ点から作ったので検証ではない)', h2.maxAbsErrPct < 0.1);
  const loo = V.looHeal(by['heal-20260707'], v1);
  chk('回復: 1点抜き(leave-one-out)で内側の点を±7%以内で予測し、線形の最大誤差(28.8%)より小さい', loo.looMaxAbsErrPctInterior <= 7 && loo.looMaxAbsErrPctInterior < loo.linearMaxAbsErrPct, `LOO内側最大=${loo.looMaxAbsErrPctInterior}% 線形最大=${loo.linearMaxAbsErrPct}%`);
  const cm = V.compareModels(ev);
  chk('モデル比較表(v1/v2)を生成し、ゲート外と明記', cm.models['v1-baseline'] && cm.models['v2-candidate'] && /昇格ゲートには使われない/.test(cm.scope));

  console.log('--- 4. 計算モデル(v1基準を保存、v2候補を重ねる) ---');
  chk('v1-baseline は既定ルールと完全に同一(過去の結果との互換)', JSON.stringify(E.rulesFor('v1-baseline')) === JSON.stringify(E.DEFAULT_RULES) && E.MODEL_SETS['v1-baseline'].status === 'baseline');
  chk('既定の追加項目は「無効」(床下限0・レベル補正なし・回復曲線なし・終戦処理なし・処理順=slot)', E.DEFAULT_RULES.modelB.floorMin === 0 && E.DEFAULT_RULES.level.mode === 'none' && E.DEFAULT_RULES.heal.curve === null && E.DEFAULT_RULES.injury.end === null && E.DEFAULT_RULES.order === 'slot');
  chk('v2候補の台帳はすべて未検証(検証済み0)で出典つき', E.LEDGER_V2.length === 6 && E.LEDGER_V2.every(e => e.verified === false && e.modelSet === 'v2-candidate' && e.source) && E.formulaStatus().counts.verified === 0 && E.MODEL_SETS['v2-candidate'].status === 'unverified-candidate');
  chk('第1工程の台帳(22項目)は不変', E.LEDGER.length === 22 && /検証済み0\/22/.test(E.formulaStatus().banner));
  const pd = (o, rules) => E.predictDamage(Object.assign({ atk: 60, def: 100, int: 70, troops: 300, srcType: 0, dstType: 0, kind: 0 }, o), rules);
  chk('床の下限: 低兵力でv2はv1より床が高い。兵力が十分ならv1と同一', pd({}, v2) - pd({}, v1) > 5 && near(pd({ troops: 5000 }, v2), pd({ troops: 5000 }, E.makeRules({ level: v2.level })), 1e-9) === true);
  const lv = (L, r) => pd({ atk: 120, def: 60, troops: 5000, level: L }, r);
  chk('レベル補正: 未指定=v1と同一、Lv25で0.9倍・Lv50で1.44倍の方向、範囲外は端の値(外挿しない)', lv(0, v2) === lv(0, v1) && lv(50, v2) > lv(0, v2) && lv(25, v2) < lv(0, v2) && lv(80, v2) === lv(50, v2) && lv(10, v2) === lv(25, v2) && lv(50, v1) === lv(0, v1));
  chk('回復の折れ線: 節点で一致・単調増加・最終点より先は固定(外挿しない)', [[261, 28.54], [1000, 102.78], [3500, 284.6]].every(([T, g]) => near(E.predictHeal({ c: 1, int: 0, troops: T }, v2), g, 1e-9)) && E.predictHeal({ c: 1, int: 0, troops: 9000 }, v2) === 336.12 && E.predictHeal({ c: 1, int: 0, troops: 2500 }, v2) > E.predictHeal({ c: 1, int: 0, troops: 2000 }, v2));
  // 実戦闘での不変条件(v2): 兵数保存・回復は負傷以内・被ダメ-回復=減少
  const fx = E.makeFixture('heavy'); let cons = 0, viol = 0;
  const c2 = E.prepare(fx, fx.enemies[0], fx.enemies[1], v2), S2 = c2.s;
  for (let s = 0; s < 300; s++) { E.runBattle(c2, s); viol += S2.viol; for (let u = 0; u < 6; u++) { if (Math.abs(S2.troops[u] + S2.wounded[u] + S2.dead[u] - S2.t0[u]) > 1e-6 || S2.troops[u] < 0 || S2.healed[u] > S2.ew[u] + 1e-6 || Math.abs((S2.taken[u] - S2.healed[u]) - (S2.t0[u] - S2.troops[u])) > 1e-6) cons++; } }
  chk('v2: 300戦で兵数保存・回復≤負傷・行動規則違反なし(終戦処理後も)', cons === 0 && viol === 0, `cons=${cons} viol=${viol}`);
  // 終戦処理のみ: 兵力は同一、死亡は増え負傷は減る
  const endOnly = E.makeRules({ injury: { end: { loss: 0.29, draw: 0.42, win: 0 } } }), ca = E.prepare(fx, fx.enemies[0], fx.enemies[1], E.makeRules()), cb = E.prepare(fx, fx.enemies[0], fx.enemies[1], endOnly);
  let sameT = true, deadUp = 0, woundDown = 0; for (let s = 0; s < 100; s++) { E.runBattle(ca, s); const a = [Array.from(ca.s.troops), Array.from(ca.s.dead), Array.from(ca.s.wounded)]; E.runBattle(cb, s); for (let u = 0; u < 6; u++) { if (a[0][u] !== cb.s.troops[u]) sameT = false; deadUp += cb.s.dead[u] - a[1][u]; woundDown += a[2][u] - cb.s.wounded[u]; } }
  chk('終戦処理(候補): 兵力は不変・戦死が増え負傷が同量減る', sameT && deadUp > 0 && Math.abs(deadUp - woundDown) < 1e-6, `戦死+${deadUp}`);
  // 処理順(候補): 指揮を先に
  const mini = (tacs, g) => { const gens = []; for (let i = 0; i < 6; i++) gens.push(Object.assign({ id: i, type: 0, atk: 80, def: 70, int: 70, spd: 60 - i, troops: 5000, cost: 3, innate: 0 }, g && g[i])); return { generals: gens, tactics: [{ id: 0, kind: 0, rate: 1, prep: 0, cd: 0, allowed: 15, fx: [], val: 0 }].concat(tacs.map((t, i) => Object.assign({ id: i + 1, prep: 0, cd: 0, allowed: 15, val: 0 }, t))), enemies: [], costLimit: 99 }; };
  const TA = { u: [0, 1, 2].map(g => ({ g, t: [0, 0] })) }, TB = { u: [3, 4, 5].map(g => ({ g, t: [0, 0] })) };
  const snap = { kind: 0, rate: 1, fx: [{ t: 'buff', tg: 'self', a: 0, ref: 0, f: 0.5, turns: 99 }] }, plusCmd = { kind: 0, rate: 1, cmd: true, fx: [{ t: 'buff', tg: 'aAll', a: 0, v: 100, turns: 99 }] };
  const ord = (rules) => { const f = mini([snap, plusCmd], [{ innate: 1 }, { innate: 2 }]), c = E.prepare(f, TA, TB, rules); E.runBattle(c, 1); for (let j = 0; j < 10; j++) if (c.s.bAttr[j] === 0 && c.s.bKey[j] === 1 * 4 + 0 + 1) return c.s.bAmt[j]; return null; };
  chk('処理順(候補): 既定=スロット順(snapshot=40)、command-first=指揮を先(snapshot=90)', ord(E.makeRules({ maxTurns: 0 })) === 40 && ord(E.makeRules({ maxTurns: 0, order: 'command-first' })) === 90);
  // 基準回帰: v1の結果が変わっていない
  const mfx = E.makeFixture('medium'), a = E.runTrials(E.prepare(mfx, mfx.enemies[0], mfx.enemies[1], E.rulesFor('v1-baseline')), 42, 0, 10000, E.newAcc());
  chk('v1-baseline の10000試合が基準のchecksum(1811755141)と一致', a.cs === 1811755141 && a.w.join('/') === '1726/6/8268', `${a.cs}`);
  const b2 = E.runTrials(E.prepare(mfx, mfx.enemies[0], mfx.enemies[1], v2), 42, 0, 2000, E.newAcc()), b1 = E.runTrials(E.prepare(mfx, mfx.enemies[0], mfx.enemies[1], v1), 42, 0, 2000, E.newAcc());
  chk('v2は別の結果を返す(比較が成立)が、同じseedで再現する', b2.cs !== b1.cs && b2.cs === E.runTrials(E.prepare(mfx, mfx.enemies[0], mfx.enemies[1], v2), 42, 0, 2000, E.newAcc()).cs);
  chk('スキーマ互換: registry-0.1 / report-0.1 のまま、同梱サンプルが検証を通る', R.SCHEMA === 'registry-0.1' && P.SCHEMA === 'report-0.1' && R.validate(JSON.parse(fs.readFileSync(path.join(__dirname, '../data/sample-synthetic-registry.json'), 'utf8'))).ok);
  console.log(fail ? fail + ' FAIL' : 'ALL PASS'); process.exit(fail ? 1 : 0);
})();
