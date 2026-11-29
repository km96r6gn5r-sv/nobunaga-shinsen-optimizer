/* 第2工程: 公開資料(public-evidence-0.1)の取り込みと、公開実測との照合。
 * 方針:
 *  ・公開資料は第三者資料であり、取り込んだ値はすべて tier:'unverified'。検証済み・公式として扱わない。
 *  ・武将マスター(Lv1・成長率・Lv50素値・兵種適性)と、戦闘時の実効値(レベル・兵種・兵力で決まる)を別データにする。
 *  ・効果の確認が未了(effectsReviewed=false / registryReady=false)・エンジン未対応の効果は「非対応」とし、効果なしとして計算しない。
 *  ・公開実測(publicExperiments)は report-0.1 とは別系統の「参考照合」。昇格ゲートには一切使わない(validationEligible=false)。 */
(function (G) {
'use strict';
const E = G.ShinsenEngine || require('./engine.js');
const R = G.ShinsenRegistry || require('./registry.js');
const SCHEMA = 'public-evidence-0.1';
const TYPE = { '足軽': 0, '騎兵': 1, '弓兵': 2, '鉄砲': 3 };
const ATTR = { '武勇': 'atk', '統率': 'def', '知略': 'int', '速度': 'spd' };
const KIND = { '能動': 'active', '指揮': 'passive', '受動': 'passive', '突撃': 'pursuit' };
const TARGET = { '敵全体': 'e3', '敵1名': 'e1', '敵2名': 'e2' };
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

function validateEvidence(ev) {
  const errors = [];
  if (!ev || ev.schemaVersion !== SCHEMA) errors.push(`schemaVersion は "${SCHEMA}"`);
  if (ev && ev.meta && ev.meta.synthetic !== false) errors.push('meta.synthetic=false(実在の公開資料)が必要');
  for (const k of ['generals', 'tactics', 'publicExperiments']) if (ev && !Array.isArray(ev[k])) errors.push(`${k} は配列`);
  return { ok: !errors.length, errors };
}
// レベル別の素値: Lv1 + 成長率×(Lv-1)。Lv50素値との整合を検査する(丸め誤差の範囲)
function statsAtLevel(master, level) {
  const o = {}; for (const jp in ATTR) o[ATTR[jp]] = +(master.lv1[jp] + master.growthPerLevel[jp] * (level - 1)).toFixed(2); return o;
}
function checkLv50(master) {
  let max = 0; for (const jp in ATTR) max = Math.max(max, Math.abs(master.lv1[jp] + master.growthPerLevel[jp] * 49 - master.lv50Base[jp]));
  return { maxDev: +max.toFixed(3), ok: max <= 0.3 };
}
// 戦法の効果をエンジンの効果列へ。変換できないものは理由を返し、戦法全体を非対応にする
function convertEffects(t, level) {
  const fx = [], why = [];
  for (const e of t.effects || []) {
    const rate = level === 1 ? e.rateLv1 : e.rateLv10;
    if ((e.kind === 'phys' || e.kind === 'strat') && TARGET[e.targets] && isFinite(rate)) fx.push({ t: e.kind, tg: TARGET[e.targets], c: +(rate / 100).toFixed(4) });
    else if (e.kind === 'heal') why.push(`回復の対象「${e.targets}」: 選択規則が未確認でエンジン未対応`);
    else if (e.kind === 'continuous') why.push(`継続効果(${e.status}): エンジン未対応`);
    else if (e.kind === 'attribute_debuff') why.push(`属性低下(対象「${e.targets}」・属性依存): 可変対象数・属性依存式・同一対象保持が未確認`);
    else why.push(`効果 ${e.kind}(対象「${e.targets}」)は未対応`);
  }
  return { fx, why };
}
/* 取り込み: 公開資料 → マスターデータ + registry-0.1 の下書き + 変換記録。
 * opts: level(武将Lv, 既定50), tacticLevel(1|10, 既定10), troops(既定5000), troopType(既定=適性の先頭。未選択を固定兵種と誤解しない旨を記録) */
function importEvidence(ev, opts) {
  opts = Object.assign({ level: 50, tacticLevel: 10, troops: 5000 }, opts);
  const v = validateEvidence(ev); if (!v.ok) throw new Error('公開資料の形式エラー: ' + v.errors.join(' / '));
  if (![1, 10].includes(opts.tacticLevel)) throw new Error('tacticLevel は 1 か 10(公開値が無い中間レベルは補間しません)');
  const log = { generals: [], tactics: [], dropped: [], notes: [] };
  const masters = ev.generals.map(g => ({ name: g.name, source: g.source, sourceUpdated: g.sourceUpdated, evidence: g.evidence, stars: g.stars, cost: g.cost, group: g.group, lv1: g.lv1, growthPerLevel: g.growthPerLevel, lv50Base: g.lv50Base, aptitude: g.troopBonus, innate: g.innate, lv50Check: checkLv50(g) }));
  const reg = { schemaVersion: R.SCHEMA, meta: { region: 'JP(日本版向け攻略資料。サーバー/ビルド/シーズンは未確認)', season: '未確認', gameVersion: '未確認', source: ev.meta.title + '(第三者の公開資料の転記)', collectedAt: ev.meta.collectedAt, synthetic: false,
    note: '公式確定・独立検証済みではない。全項目 tier=unverified。武将の実効能力値は Lv' + opts.level + '・装備/振り分けなしの素値からの計算' }, generals: [], tactics: [] };
  let tid = 0; const tacId = () => 't' + String(++tid).padStart(3, '0');
  // 戦法(能動)
  for (const t of ev.tactics) {
    const c = convertEffects(t, opts.tacticLevel), prep = t.prepTurns || 0, supported = !!c.fx.length && !c.why.length && t.registryReady !== false;
    const id = tacId(), kind = KIND[t.kind] === 'active' && prep >= 1 ? 'prep' : KIND[t.kind];
    const reasons = [...c.why]; if (t.registryReady === false) reasons.push('登録準備未了(registryReady=false: 処理順・式が未検証)');
    // 変換できた効果があっても、registryReady=false の戦法は「未確認」として非対応扱い(効果なし扱いにはしない)
    reg.tactics.push(Object.assign({ id, name: t.name, kind, tier: 'unverified', source: t.source, effectsReviewed: false, rank: t.rank, sourceUpdated: t.sourceUpdated,
      rate: (t.activationPct || 0) / 100, allowedTypes: [0, 1, 2, 3], extra: true, text: (t.notes || '') + (reasons.length ? ' / ' + reasons.join(' / ') : ''),
      status: 'unsupported', fx: [{ t: 'unsup', tg: 'self' }] }, prep >= 1 ? { prep } : {}, c.fx.length ? { draftFx: c.fx } : {}));
    log.tactics.push({ name: t.name, id, kind: t.kind, convertedEffects: c.fx.length, reasons, status: supported ? '変換可能(ただし未検証・既定では採用しない)' : '非対応(効果は計算に入れない)' });
  }
  // 武将と固有戦法(効果の確認が未了なので固有は常に非対応。効果なしとしては扱わない)
  masters.forEach((m, i) => {
    const gid = 'g' + String(i + 1).padStart(3, '0'), ap = Object.keys(m.aptitude || {}), tp = opts.troopType != null ? opts.troopType : (ap.length ? TYPE[ap[0]] : 0);
    const st = statsAtLevel(m, opts.level), ik = KIND[m.innate.kind] || 'passive', iid = tacId(), lvRate = (opts.tacticLevel === 1 ? m.innate.rateLv1Pct : m.innate.rateLv10Pct) / 100;
    reg.tactics.push(Object.assign({ id: iid, name: m.innate.name, kind: ik, tier: 'unverified', source: m.source, effectsReviewed: m.innate.effectsReviewed === true, text: `固有戦法「${m.innate.name}」(${m.innate.kind})。効果は未確認のため計算に入れない`,
      status: 'unsupported', fx: [{ t: 'unsup', tg: 'self' }], cmd: m.innate.kind === '指揮' }, ik === 'passive' ? {} : { rate: lvRate }));
    reg.generals.push({ id: gid, name: m.name, type: tp, atk: st.atk, def: st.def, int: st.int, spd: st.spd, troops: opts.troops, cost: m.cost, innate: iid, tier: 'unverified', source: m.source, level: opts.level, aptitude: m.aptitude, sourceUpdated: m.sourceUpdated });
    log.generals.push({ name: m.name, id: gid, troopType: ap.length ? `${ap[0]}(適性${JSON.stringify(m.aptitude)}の先頭を仮選択。固定兵種ではない)` : '未選択', lv50Check: m.lv50Check, innate: `${m.innate.name}(${m.innate.kind}) 効果未確認→非対応` });
  });
  const bad = masters.filter(m => !m.lv50Check.ok);
  log.notes.push(`Lv50素値の整合: ${masters.length - bad.length}/${masters.length}名が「Lv1+成長率×49」と一致(最大差${Math.max(...masters.map(m => m.lv50Check.maxDev))})`);
  log.notes.push('兵種適性(troopBonus)の数値の意味は未確認。使える兵種を確定しない。実効能力値はレベルと選択兵種・兵力で別に決める');
  log.notes.push('全武将の固有戦法・全戦法が非対応のため、この下書きでは探索できない(未確認を効果なしとして計算しないため)');
  log.dropped = ev.sourceCatalog ? ev.sourceCatalog.filter(s => /403|取得しない/.test(s.role)).map(s => ({ url: s.url, reason: s.role })) : [];
  return { masters, registry: reg, log, experiments: ev.publicExperiments, handoff: ev.handoff || [] };
}

/* ---------- 公開実測との参考照合(ゲート外) ---------- */
const within = (x, lo, hi) => x >= lo && x <= hi;
function checkCompat(exp, rules) {
  const rows = exp.groups.map(g => ({ troops: g.troops, attackerTroop: g.attackerTroop, relation: g.relation, floorTest: !!g.floorTest, n: g.values.length, mean: +mean(g.values).toFixed(2), authorNeutralPrediction: g.authorNeutralPrediction == null ? null : g.authorNeutralPrediction }));
  const norm = rows.filter(r => !r.floorTest), by = (rel) => norm.filter(r => r.relation === rel);
  const neutralMeasured = mean(by('neutral').map(r => r.mean)); // 同条件の中立2群(足軽・弓兵)の実測平均
  const ratioPred = (rel) => mean(by(rel).map(r => r.mean / r.authorNeutralPrediction)), ratioMeas = (rel) => mean(by(rel).map(r => r.mean)) / neutralMeasured;
  const adv = { vsAuthorPrediction: +ratioPred('advantage').toFixed(4), vsMeasuredNeutral: +ratioMeas('advantage').toFixed(4), model: rules.compat.adv }, dis = { vsAuthorPrediction: +ratioPred('disadvantage').toFixed(4), vsMeasuredNeutral: +ratioMeas('disadvantage').toFixed(4), model: rules.compat.dis };
  const tol = 0.03, ok = (o) => Math.abs(o.vsAuthorPrediction - o.model) <= tol && Math.abs(o.vsMeasuredNeutral - o.model) <= tol;
  const floorRows = rows.filter(r => r.floorTest).map(r => { const rel = r.relation === 'advantage' ? rules.compat.adv : rules.compat.dis, pred = E.predictFloor(r.troops, 0, rules) * rel; return { relation: r.relation, observedMean: r.mean, predicted: +pred.toFixed(2), within1: Math.abs(pred - r.mean) <= 1 }; });
  return { id: exp.id, rows, adv, dis, neutralMeasured: +neutralMeasured.toFixed(2), advOk: ok(adv), disOk: ok(dis), floorRows,
    summary: `有利 比=${adv.vsAuthorPrediction}(著者予測基準)/${adv.vsMeasuredNeutral}(実測中立基準) 不利 比=${dis.vsAuthorPrediction}/${dis.vsMeasuredNeutral} (モデル ${rules.compat.adv}/${rules.compat.dis}、許容±${tol})`,
    caveat: '著者の中立予測は実測ではない。比は分母の取り方で±2%揺れるため、係数の確定には使わない。能力値を逆算して戦報を作らない' };
}
function checkFloor(exp, rules) {
  const pts = exp.floorNormalSummary.map(p => { const t = p.troops || p.troopsUpper, pred = E.predictFloor(t, 0, rules), c = p.approx != null ? p.approx : p.authorEstimatedFloor; return { troops: t, upperBound: !!p.troopsUpper, observedApprox: c, range: p.range, predicted: +pred.toFixed(2), inRange: within(pred, p.range[0], p.range[1]), absErr: +Math.abs(pred - c).toFixed(2) }; });
  const low = E.predictFloor(300, 0, rules);
  const skill = exp.floorSkillExamples.map(x => { const pred = E.predictFloor(x.troops, 1, rules) * x.ratePct / 100; return { name: x.name, observedMeanDamage: x.reportedMeanDamage, predicted: +pred.toFixed(2), absErr: +Math.abs(pred - x.reportedMeanDamage).toFixed(2) }; });
  return { id: exp.id, points: pts, hits: pts.filter(p => p.inRange).length, n: pts.length, skill, maxAbsErr: Math.max(...pts.map(p => p.absErr)), lowTroopsFloorAt300: +low.toFixed(2),
    note: '「兵600以下で約11」の報告があるのに、比例の床は兵300で' + low.toFixed(1) + '。下限(floorMin)の有無で差が出る領域は測定点が少ない' };
}
function checkHeal(exp, rules) {
  const h = exp.healingExample, rate = h.ratePct / 100, rows = h.points.map(p => { const pred = E.predictHeal({ c: rate, int: h.intellect, troops: p.troops }, rules); return { troops: p.troops, observed: p.healing, predicted: +pred.toFixed(1), errPct: +((pred / p.healing - 1) * 100).toFixed(1) }; });
  return { id: exp.id, rows, maxAbsErrPct: Math.max(...rows.map(r => Math.abs(r.errPct))), mae: +mean(rows.map(r => Math.abs(r.predicted - r.observed))).toFixed(1), comment: h.comment };
}
// 補間モデルの外挿的な妥当性: 1点を抜いて(leave-one-out)残りの点から予測。自分が使った点での一致を「検証」にしないため
function looHeal(exp, rules) {
  const h = exp.healingExample, rate = h.ratePct / 100, g = h.points.map(p => [p.troops, p.healing / rate - rules.heal.kInt * h.intellect]), pts = [[0, 0], ...g], out = [];
  for (let k = 1; k < pts.length; k++) {
    const kn = pts.filter((_, i) => i !== k), R2 = E.makeRules({ heal: { curve: kn } }), pred = E.predictHeal({ c: rate, int: h.intellect, troops: pts[k][0] }, R2), obs = h.points[k - 1].healing;
    out.push({ troops: pts[k][0], observed: obs, predicted: +pred.toFixed(1), errPct: +((pred / obs - 1) * 100).toFixed(1), note: k === pts.length - 1 ? '最終点は外挿(固定)になるため参考外' : '' });
  }
  const lin = h.points.map(p => Math.abs(E.predictHeal({ c: rate, int: h.intellect, troops: p.troops }, E.makeRules()) / p.healing - 1) * 100);
  const inner = out.filter(r => !r.note); return { rows: out, looMaxAbsErrPctInterior: Math.max(...inner.map(r => Math.abs(r.errPct))), linearMaxAbsErrPct: +Math.max(...lin).toFixed(1) };
}
// 2つのモデルを公開実測で比較(参考)。modelIds: ['v1-baseline','v2-candidate']
function compareModels(ev, modelIds) {
  const by = Object.fromEntries(ev.publicExperiments.map(e => [e.id, e])), out = { models: {}, loo: looHeal(by['heal-20260707'], E.rulesFor('v1-baseline')), scope: '参考照合(公開実測・第三者資料)。昇格ゲートには使われない' };
  for (const id of modelIds || ['v1-baseline', 'v2-candidate']) {
    const rules = E.rulesFor(id), c = checkCompat(by['compat-20260711'], rules), f = checkFloor(by['floor-20260705'], rules), h = checkHeal(by['heal-20260707'], rules);
    out.models[id] = { label: E.MODEL_SETS[id].label, compat: { advOk: c.advOk, disOk: c.disOk, summary: c.summary, floorTest: c.floorRows }, floor: { hits: f.hits, n: f.n, maxAbsErr: f.maxAbsErr, lowTroopsFloorAt300: f.lowTroopsFloorAt300, skill: f.skill }, heal: { maxAbsErrPct: h.maxAbsErrPct, mae: h.mae, rows: h.rows } };
  }
  return out;
}
const API = { SCHEMA, validateEvidence, statsAtLevel, checkLv50, importEvidence, checkCompat, checkFloor, checkHeal, looHeal, compareModels };
G.ShinsenEvidence = API;
if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
