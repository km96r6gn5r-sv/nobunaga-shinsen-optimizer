/* 第1工程: 実ゲーム戦報とシミュレーション結果の比較。
 * ・イベント比較: 1回の攻撃ごとの観測ダメージと、式A/B/計略S1の期待値(乱数・丸めなし)を比較(v0.1 §6.2)
 * ・戦闘比較: 戦報の編成でモンテカルロし、観測の最終兵力・勝敗が分布のどこに入るかを見る
 * ・合成の戦報(synthetic:true)は自己整合テスト専用で、式を「検証済み」に昇格させる根拠にならない。昇格は提案を出すだけで、確定は監督の承認 */
(function (G) {
'use strict';
const E = G.ShinsenEngine || require('./engine.js');
const SCHEMA = 'report-0.1', GATE = { wAbsErr: 0.10, minN: 30, minReports: 5, minGroups: 3, validationRatio: 0.3 };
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
    if (e.tactic != null) { // 戦法の記録(任意): レベル1〜10・画面表示の発動率・効果数値。第3工程で追加(省略可、既存の戦報はそのまま有効)
      const t = e.tactic;
      if (typeof t !== 'object' || !t.name) err(`${w}: tactic には name が必要`);
      else {
        if (t.level != null && !(Number.isInteger(t.level) && t.level >= 1 && t.level <= 10)) err(`${w}: tactic.level は1〜10の整数`);
        if (t.displayedActivationPct != null && !(isNum(t.displayedActivationPct) && t.displayedActivationPct >= 0 && t.displayedActivationPct <= 100)) err(`${w}: tactic.displayedActivationPct は0〜100`);
        if (t.effectValues != null && !(typeof t.effectValues === 'object' && Object.values(t.effectValues).every(isNum))) err(`${w}: tactic.effectValues は数値のみのオブジェクト`);
        if (t.version != null && !['current', 'earlier'].includes(t.version)) err(`${w}: tactic.version は current / earlier`);
      }
    }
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

/* ---------- 戦報の選別(昇格判定の入口) ----------
 * 昇格判定に使えるのは「合成でなく・検証を通り・重複しない」戦報だけ。
 * ・合成: synthetic が false 以外、id/出典/版/備考に合成の印があるものは、フラグを偽装していても除外
 * ・重複: 同じid・同じbattleId・同一内容(指紋)・イベントの8割以上が既出の戦報は、同じ戦闘の再提出として除外 */
const SYN_RE = /synthetic|合成|テスト用|self-?test/i;
function isSyntheticOrigin(r) {
  if (!r || r.synthetic !== false) return true;
  const s = r.source || {};
  return SYN_RE.test(String(r.id || '')) || SYN_RE.test(String(s.gameVersion || '')) || SYN_RE.test(String(s.region || '')) || SYN_RE.test(String(s.season || '')) || SYN_RE.test(String(s.note || '')) || SYN_RE.test(String(s.origin || ''));
}
const evKey = (e) => [e.kind, e.atk, e.def, e.int == null ? '' : e.int, e.dstInt == null ? '' : e.dstInt, e.troops, e.atkType, e.dstType, e.coef == null ? 1 : e.coef, e.value].join(',');
function hashStr(t) { let a = 7, b = 13; for (let i = 0; i < t.length; i++) { a = E.hash32(a, t.charCodeAt(i)); b = E.hash32(b ^ 0x5bd1e995, t.charCodeAt(i) + i); } return a.toString(16) + b.toString(16); }
function fingerprint(r) { return hashStr((r.events || []).map(evKey).sort().join(';')); }
function screenReports(reports) {
  const out = { accepted: [], synthetic: [], invalid: [], duplicate: [] }, ids = new Set(), bids = new Set(), fps = new Map(), evSeen = new Set();
  reports.forEach((r, i) => {
    const id = (r && r.id) || `#${i}`;
    if (isSyntheticOrigin(r)) { out.synthetic.push({ id }); return; }
    const v = validateReport(r); if (!v.ok) { out.invalid.push({ id, errors: v.errors.slice(0, 3) }); return; }
    const evs = r.events || [], keys = evs.map(evKey), bid = r.source && r.source.battleId, fp = fingerprint(r);
    let why = null;
    if (r.id != null && ids.has(r.id)) why = '同じid';
    else if (bid != null && bids.has(bid)) why = '同じbattleId';
    else if (fps.has(fp)) why = `内容が同一(${fps.get(fp)})`;
    else if (keys.length >= 5 && keys.filter(k => evSeen.has(k)).length / keys.length >= 0.8) why = 'イベントの8割以上が既出(同じ戦闘の再提出)';
    if (why) { out.duplicate.push({ id, reason: why }); return; }
    if (r.id != null) ids.add(r.id); if (bid != null) bids.add(bid); fps.set(fp, id); keys.forEach(k => evSeen.add(k)); out.accepted.push(r);
  });
  return out;
}
const groupOf = (r) => r.groupKey || ((r.sides || []).length ? JSON.stringify(r.sides.map(s => (s.units || []).map(u => u.name).sort())) : String(r.id));
// 学習用/検証用の分割: 同じ編成(groupKey)の近似重複を別群に分けない
function splitReports(reports, validationRatio, seed) {
  const tr = [], va = [];
  for (const r of reports) (E.hash32(seed || 1, [...groupOf(r)].reduce((h, c) => E.hash32(h, c.charCodeAt(0)), 7)) / 4294967296 < (validationRatio == null ? 0.3 : validationRatio) ? va : tr).push(r);
  return { train: tr, validation: va };
}
function statsFor(reports, m) {
  const rules = E.makeRules(m.rules), a = agg(); let notClean = 0;
  for (const r of reports) for (const e of r.events || []) {
    if (!m.kinds.includes(e.kind)) continue;
    if (!e.clean) { notClean++; continue; }
    const p = E.predictDamage({ atk: e.atk, def: e.def, int: e.int, dstInt: e.dstInt, troops: e.troops, srcType: e.atkType, dstType: e.dstType, kind: KINDS[e.kind], coef: e.coef == null ? 1 : e.coef }, rules);
    add(a, p, e.value, e.kind + '|' + band(e.troops));
  }
  return Object.assign({ notClean, byGroup: Object.fromEntries(Object.entries(a.by).map(([k, v]) => [k, fin(v)])) }, fin(a));
}
/* 比較。式の検証(昇格判定)は 実戦報のみ・重複除外・検証群のみ で行い、合成戦報は selfTest(動作確認)として別に出す。
 * gate: 検証群で n>=30 かつ 独立した戦報>=5 かつ 編成群>=3 かつ 加重絶対誤差<=10% → 昇格を「提案」(確定は監督承認) */
function compareEvents(reports, opts) {
  opts = Object.assign({ gate: GATE, seed: 1 }, opts); const G_ = Object.assign({}, GATE, opts.gate);
  const sc = screenReports(reports), real = sc.accepted, sp = splitReports(real, G_.validationRatio, opts.seed);
  const synth = []; { const seenS = new Set(); for (const r of reports) if (isSyntheticOrigin(r) && (r.events || []).length) { const k = (r.id || '') + fingerprint(r); if (!seenS.has(k)) { seenS.add(k); synth.push(r); } } }
  const out = { reports: reports.length, accepted: real.length, rejected: { synthetic: sc.synthetic.length, invalid: sc.invalid.length, duplicate: sc.duplicate.length }, rejectedDetail: { invalid: sc.invalid, duplicate: sc.duplicate },
    independent: { reports: real.length, groups: new Set(real.map(groupOf)).size, validationReports: sp.validation.length, trainReports: sp.train.length }, models: {}, selfTest: {}, gate: G_ };
  out.realReports = real.length; out.excluded = { notClean: 0 };
  for (const m of MODELS) {
    const val = statsFor(sp.validation, m), all = statsFor(real, m), st = statsFor(synth, m);
    if (m.id === 'A') out.excluded.notClean = all.notClean;
    const vGroups = new Set(sp.validation.map(groupOf)).size;
    let status;
    if (!real.length) status = synth.length ? '実戦報なし(合成戦報は動作確認のみ。検証済みへの昇格は不可)' : '戦報なし';
    else if (!val.n) status = `検証群が空(独立した戦報${real.length}件・編成群${out.independent.groups}。検証群には全体の約${G_.validationRatio * 100}%が回ります)`;
    else if (val.n < G_.minN || sp.validation.length < G_.minReports || vGroups < G_.minGroups) status = `標本不足(検証群: ${val.n}件/${sp.validation.length}戦報/${vGroups}編成群。必要: ${G_.minN}件・${G_.minReports}戦報・${G_.minGroups}編成群)`;
    else status = val.wAbsErr <= G_.wAbsErr ? `ゲート通過(検証群の加重絶対誤差${(val.wAbsErr * 100).toFixed(1)}% ≤ ${G_.wAbsErr * 100}%)→検証済み昇格を提案(監督承認が必要)` : `ゲート未達(検証群${(val.wAbsErr * 100).toFixed(1)}% > ${G_.wAbsErr * 100}%)`;
    out.models[m.id] = Object.assign({ label: m.label, ledger: m.ledger, nReal: val.n, nSynthetic: 0, status, overall: all, nValidation: val.n, validationReports: sp.validation.length, validationGroups: vGroups }, val);
    out.models[m.id].proposeVerified = !!val.n && val.n >= G_.minN && sp.validation.length >= G_.minReports && vGroups >= G_.minGroups && val.wAbsErr != null && val.wAbsErr <= G_.wAbsErr;
    out.selfTest[m.id] = { label: m.label, n: st.n, wAbsErr: st.wAbsErr, bias: st.bias, mape: st.mape, note: '合成戦報の自己整合(動作確認)。昇格判定には使われません' };
  }
  return out;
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
const API = { SCHEMA, GATE, MODELS, validateReport, isSyntheticOrigin, screenReports, fingerprint, compareEvents, splitReports, reportToSim, compareBattle, makeSyntheticEvents };
G.ShinsenReport = API;
if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
