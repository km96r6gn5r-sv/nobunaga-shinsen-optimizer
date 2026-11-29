/* 第1工程: 実ゲーム戦報とシミュレーション結果の比較。
 * ・イベント比較: 1回の攻撃ごとの観測ダメージと、式A/B/計略S1の期待値(乱数・丸めなし)を比較(v0.1 §6.2)
 * ・戦闘比較: 戦報の編成でモンテカルロし、観測の最終兵力・勝敗が分布のどこに入るかを見る
 * ・合成の戦報(synthetic:true)は自己整合テスト専用で、式を「検証済み」に昇格させる根拠にならない。昇格は提案を出すだけで、確定は監督の承認 */
(function (G) {
'use strict';
const E = G.ShinsenEngine || require('./engine.js');
const SCHEMA = 'report-0.1', GATE = { wAbsErr: 0.10, minN: 30 };
const KINDS = { normal: 0, phys: 1, strat: 2 };
const isNum = (x) => typeof x === 'number' && isFinite(x);

function validateReport(r) {
  const errors = [], warns = [], err = (m) => errors.push(m);
  if (!r || r.schemaVersion !== SCHEMA) err(`schemaVersion は "${SCHEMA}"`);
  if (!r) return { ok: false, errors, warns };
  if (typeof r.synthetic !== 'boolean') err('synthetic(true/false)が必要');
  const s = r.source || {};
  for (const k of ['region', 'season', 'gameVersion', 'collectedAt']) if (!s[k]) err(`source.${k} が未記入`);
  if (!r.synthetic && s.consent !== true) err('source.consent=true(共有への同意)が必要。同意の無い戦報は取り込めません');
  if (!r.synthetic && s.anonymized !== true) err('source.anonymized=true(名前・一門名・サーバーID等を削除)が必要');
  const ev = r.events || [];
  if (!Array.isArray(ev)) err('events は配列');
  else ev.forEach((e, i) => {
    const w = `events[${i}]`;
    if (!(e.kind in KINDS)) err(`${w}: kind は normal/phys/strat`);
    for (const k of ['atk', 'def', 'troops', 'value']) if (!isNum(e[k]) || e[k] < 0) err(`${w}: ${k} は0以上の数値`);
    if (e.kind === 'strat') for (const k of ['int', 'dstInt']) if (!isNum(e[k])) err(`${w}: 計略は ${k} が必要`);
    if (![0, 1, 2, 3].includes(e.atkType) || ![0, 1, 2, 3].includes(e.dstType)) err(`${w}: atkType/dstType は兵種番号0〜3`);
    if (typeof e.clean !== 'boolean') err(`${w}: clean(バフ・デバフ・状態・不明要素なし)を true/false で明示`);
  });
  return { ok: !errors.length, errors, warns };
}

const MODELS = [
  { id: 'A', label: 'モデルA(簡易近似)', kinds: ['normal', 'phys'], rules: { physModel: 'A' }, ledger: 'modelA.*' },
  { id: 'B', label: 'モデルB(床を独立処理・係数は仮)', kinds: ['normal', 'phys'], rules: { physModel: 'B' }, ledger: 'modelB.*' },
  { id: 'S1', label: '計略専用S1(係数は合成の仮置き)', kinds: ['strat'], rules: {}, ledger: 'modelS1(計略).*' },
];
const band = (t) => t < 2000 ? '<2000' : t < 5000 ? '2000-4999' : '>=5000';
function agg() { return { n: 0, obs: 0, abs: 0, signed: 0, ape: 0, by: {} }; }
function add(a, p, o, key) {
  for (const t of [a, a.by[key] || (a.by[key] = agg())]) { t.n++; t.obs += o; t.abs += Math.abs(p - o); t.signed += p - o; t.ape += o > 0 ? Math.abs(p - o) / o : 0; }
}
const fin = (a) => ({ n: a.n, wAbsErr: a.obs ? a.abs / a.obs : null, bias: a.obs ? a.signed / a.obs : null, mape: a.n ? a.ape / a.n : null });

// reports: validateReport済みの配列。cleanな観測のみ比較する(非cleanは件数のみ)
function compareEvents(reports, opts) {
  opts = Object.assign({ gate: GATE }, opts);
  const out = { models: {}, excluded: { notClean: 0 }, reports: reports.length, realReports: reports.filter(r => !r.synthetic).length };
  for (const m of MODELS) {
    const rules = E.makeRules(m.rules), a = agg(); let nSynth = 0;
    for (const r of reports) for (const e of r.events || []) {
      if (!m.kinds.includes(e.kind)) continue;
      if (!e.clean) { if (m.id === 'A') out.excluded.notClean++; continue; }
      const p = E.predictDamage({ atk: e.atk, def: e.def, int: e.int, dstInt: e.dstInt, troops: e.troops, srcType: e.atkType, dstType: e.dstType, kind: KINDS[e.kind], coef: e.coef == null ? 1 : e.coef }, rules);
      add(a, p, e.value, e.kind + '|' + band(e.troops)); if (r.synthetic) nSynth++;
    }
    const f = fin(a), realN = a.n - nSynth;
    let status;
    if (a.n === 0) status = 'データなし';
    else if (realN === 0) status = '合成データのみ(自己整合の確認。検証済みへの昇格は不可)';
    else if (realN < opts.gate.minN) status = `標本不足(実戦報${realN}件 < ${opts.gate.minN})`;
    else status = f.wAbsErr <= opts.gate.wAbsErr ? `ゲート通過(加重絶対誤差${(f.wAbsErr * 100).toFixed(1)}% ≤ ${opts.gate.wAbsErr * 100}%)→検証済み昇格を提案(監督承認が必要)` : `ゲート未達(${(f.wAbsErr * 100).toFixed(1)}% > ${opts.gate.wAbsErr * 100}%)`;
    out.models[m.id] = Object.assign({ label: m.label, ledger: m.ledger, nReal: realN, nSynthetic: nSynth, status, byGroup: Object.fromEntries(Object.entries(a.by).map(([k, v]) => [k, fin(v)])) }, f);
    out.models[m.id].proposeVerified = realN >= opts.gate.minN && f.wAbsErr != null && f.wAbsErr <= opts.gate.wAbsErr;
  }
  return out;
}
// 学習用/検証用の分割: 同じ編成(groupKey)の近似重複を別群に分けない
function splitReports(reports, validationRatio, seed) {
  const tr = [], va = [];
  for (const r of reports) {
    const key = r.groupKey || JSON.stringify((r.sides || []).map(s => (s.units || []).map(u => u.name).sort()));
    (E.hash32(seed || 1, [...key].reduce((h, c) => E.hash32(h, c.charCodeAt(0)), 7)) / 4294967296 < (validationRatio || 0.3) ? va : tr).push(r);
  }
  return { train: tr, validation: va };
}

// 戦闘全体の比較。reg変換済みの戦法定義(fixtureInfo.fixture.tactics)を名前/IDで解決。未解決の戦法があれば比較不可
function reportToSim(r, fixtureInfo) {
  const fx = { generals: [], tactics: [{ id: 0, kind: 0, rate: 1, prep: 0, cd: 0, allowed: 15, fx: [], val: 0, innateOnly: true }], enemies: [], costLimit: 99 };
  const unresolved = [], tmap = new Map(); const src = fixtureInfo ? fixtureInfo.fixture.tactics : [];
  const tIdx = (key) => {
    if (key == null) return 0; if (tmap.has(key)) return tmap.get(key);
    const t = src.find(x => x.extId === key || x.name === key); if (!t) { unresolved.push(key); return 0; }
    const id = fx.tactics.length; fx.tactics.push(Object.assign({}, t, { id, innateOnly: false })); tmap.set(key, id); return id;
  };
  const teams = r.sides.map(side => ({ u: side.units.map(u => {
    const ts = (u.tactics || []).map(tIdx); const g = fx.generals.length;
    fx.generals.push({ id: g, name: u.name, type: u.type, atk: u.atk, def: u.def, int: u.int, spd: u.spd, troops: u.troops0, cost: 0, innate: ts[0] || 0 });
    return { g, t: [ts[1] || 0, ts[2] || 0] };
  }) }));
  return { fx, teams, unresolved: [...new Set(unresolved)] };
}
function compareBattle(r, fixtureInfo, rulesOver, trials) {
  if (!r.sides || r.sides.length !== 2 || !r.result || !r.result.finalTroops) return { comparable: false, reason: 'sides/result.finalTroops がありません' };
  const sim = reportToSim(r, fixtureInfo);
  if (sim.unresolved.length) return { comparable: false, reason: `未登録/未採用の戦法があり比較できません: ${sim.unresolved.join(', ')}` };
  const rules = E.makeRules(rulesOver), ctx = E.prepare(sim.fx, sim.teams[0], sim.teams[1], rules), n = trials || 400, S = ctx.s;
  const fin6 = Array.from({ length: 6 }, () => []); const w = [0, 0, 0];
  for (let i = 0; i < n; i++) { E.runBattle(ctx, E.hash32(7, i), null); w[S.winner]++; for (let u = 0; u < 6; u++) fin6[u].push(S.troops[u]); }
  const obs = [...r.result.finalTroops.A, ...r.result.finalTroops.B];
  const perUnit = fin6.map((a, u) => { a.sort((x, y) => x - y); const mean = a.reduce((x, y) => x + y, 0) / n; return { unit: (u < 3 ? 'A' : 'B') + (u % 3), observed: obs[u], simMean: +mean.toFixed(0), simP5: a[Math.floor(n * 0.05)], simP95: a[Math.floor(n * 0.95)], observedPercentile: +(a.filter(x => x <= obs[u]).length / n).toFixed(3), inside90: obs[u] >= a[Math.floor(n * 0.05)] && obs[u] <= a[Math.floor(n * 0.95)] }; });
  const ow = r.result.winner === 'A' ? 0 : r.result.winner === 'B' ? 1 : 2;
  return { comparable: true, trials: n, simWinProb: { A: w[0] / n, B: w[1] / n, draw: w[2] / n }, observedWinner: r.result.winner, observedWinnerSimProb: w[ow] / n, perUnit, insideCount: perUnit.filter(x => x.inside90).length,
    caveat: '1戦の観測は分布の1サンプル。複数戦の集計で評価すること。式が未検証の間は予測ではなく参考値' };
}

// 自己整合テスト用の合成戦報(synthetic:true)。観測=指定モデルの期待値に±4.5%の乱数と整数化
function makeSyntheticEvents(n, seed, modelRules) {
  const rng = E.mulberry(seed), rules = E.makeRules(modelRules), ev = [];
  for (let i = 0; i < n; i++) {
    const e = { kind: rng() < 0.75 ? 'normal' : rng() < 0.5 ? 'phys' : 'strat', turn: 1 + ((rng() * 8) | 0), atk: 50 + Math.floor(rng() * 60), def: 50 + Math.floor(rng() * 60), int: 40 + Math.floor(rng() * 70), dstInt: 40 + Math.floor(rng() * 70),
      troops: 500 + Math.floor(rng() * 9500), atkType: (rng() * 4) | 0, dstType: (rng() * 4) | 0, clean: true };
    if (e.kind !== 'normal') e.coef = +(0.8 + rng() * 1.4).toFixed(2);
    const p = E.predictDamage({ atk: e.atk, def: e.def, int: e.int, dstInt: e.dstInt, troops: e.troops, srcType: e.atkType, dstType: e.dstType, kind: KINDS[e.kind], coef: e.coef == null ? 1 : e.coef }, rules);
    e.value = Math.max(0, Math.floor(p * (1 + (rng() * 2 - 1) * 0.045))); ev.push(e);
  }
  return { schemaVersion: SCHEMA, id: 'synthetic-' + seed, synthetic: true, source: { region: '合成', season: '合成', gameVersion: 'synthetic', collectedAt: '2026-11-29', note: '自己整合テスト用。実ゲームの戦報ではありません' }, events: ev };
}
const API = { SCHEMA, GATE, MODELS, validateReport, compareEvents, splitReports, reportToSim, compareBattle, makeSyntheticEvents };
G.ShinsenReport = API;
if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
