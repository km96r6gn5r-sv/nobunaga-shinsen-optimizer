/* 第1工程: 武将・戦法データの登録基盤。形式・検証・エンジン用フィクスチャへの変換。
 * 方針: 数値は必ず根拠区分(tier)を持つ。verified/measured 以外(仮定・未確認)の戦法は、既定ではシミュレーションに入れず
 *       「除外」として一覧に出す(無効果のまま計算して「最強」と表示しない)。 */
(function (G) {
'use strict';
const E = G.ShinsenEngine || require('./engine.js');
const SCHEMA = 'registry-0.1';
// 根拠区分。verified=実ゲーム戦報で独立検証済み / official=ゲーム内表示 / measured=第三者実測 / assumption=設計上の仮定 / unverified=未確認
const TIERS = ['official', 'verified', 'measured', 'assumption', 'unverified'];
const TRUSTED = ['official', 'verified', 'measured']; // 既定でシミュレーションに採用する区分
const KINDS = { passive: 0, active: 1, prep: 2, pursuit: 3 };
const TARGETS = ['e1', 'e2', 'e3', 'self', 'a1', 'aAll'];
const STATES = ['stun', 'disarm', 'silence'];
// 効果の種類ごとの必須項目(エンジンが解釈できる範囲)。ここに無い効果は「非対応(unsupported)」として登録する
const FX = {
  phys: { req: ['tg', 'c'], num: ['c'] }, strat: { req: ['tg', 'c'], num: ['c'] },
  heal: { req: ['tg', 'c'], num: ['c'] }, rest: { req: ['tg', 'c', 'turns'], num: ['c', 'turns'] },
  buff: { req: ['tg', 'a', 'turns'], num: ['a', 'turns'], any: [['v', 'ref']] },
  state: { req: ['tg', 's', 'turns'], num: ['turns'] }, rate: { req: ['tg', 'v', 'turns'], num: ['v', 'turns'] },
  unsup: { req: [], num: [] },
};
const isNum = (x) => typeof x === 'number' && isFinite(x);
const TG_OK = { phys: ['e1', 'e2', 'e3'], strat: ['e1', 'e2', 'e3'], state: ['e1', 'e2', 'e3'], heal: ['self', 'a1', 'aAll'], rest: ['self', 'a1', 'aAll'] }; // 攻撃・状態異常は敵、回復は味方
const PASSIVE_OK = ['buff', 'rate', 'unsup']; // 開戦前に発動する戦法が持てる効果
const verifiedOk = (o) => o && o.verification && o.verification.approvedBy && o.verification.approvedAt && Array.isArray(o.verification.reportIds) && o.verification.reportIds.length >= 1;

function validate(reg) {
  const errors = [], warns = [], err = (m) => errors.push(m), warn = (m) => warns.push(m);
  if (!reg || typeof reg !== 'object') return { ok: false, errors: ['JSONオブジェクトではありません'], warns, stats: {} };
  if (reg.schemaVersion !== SCHEMA) err(`schemaVersion は "${SCHEMA}" である必要があります`);
  const m = reg.meta || {};
  for (const k of ['region', 'season', 'gameVersion', 'source', 'collectedAt']) if (!m[k]) err(`meta.${k} が未記入です(地域・シーズン・版・出典・調査日は必須)`);
  if (typeof m.synthetic !== 'boolean') err('meta.synthetic(true/false)が必要です。合成データはtrueにしてください');
  if (m.costLimit != null && !(isNum(m.costLimit) && m.costLimit > 0)) err('meta.costLimit は正の数');
  const gen = reg.generals, tac = reg.tactics;
  if (!Array.isArray(gen) || !Array.isArray(tac)) { err('generals / tactics は配列である必要があります'); return { ok: false, errors, warns, stats: {} }; }
  const tids = new Set(), gids = new Set();
  tac.forEach((t, i) => {
    const w = `tactics[${i}]${t && t.id != null ? '(' + t.id + ')' : ''}`;
    if (!t || t.id == null) { err(`${w}: id がありません`); return; }
    if (tids.has(t.id)) err(`${w}: id が重複しています`); tids.add(t.id);
    if (!t.name) err(`${w}: name がありません`);
    if (!(t.kind in KINDS)) err(`${w}: kind は ${Object.keys(KINDS).join('/')} のいずれか`);
    if (!TIERS.includes(t.tier)) err(`${w}: tier は ${TIERS.join('/')} のいずれか(根拠区分は必須)`);
    if (t.tier !== 'unverified' && !t.source) err(`${w}: source(出典)がありません`);
    if (t.kind !== 'passive' && !(isNum(t.rate) && t.rate >= 0 && t.rate <= 1)) err(`${w}: rate は0〜1の数値`);
    if (t.kind === 'prep' && !(Number.isInteger(t.prep) && t.prep >= 1)) err(`${w}: prep(準備ターン)は1以上の整数`);
    if (t.cd != null && !(Number.isInteger(t.cd) && t.cd >= 0)) err(`${w}: cd は0以上の整数`);
    if (t.allowedTypes != null && !(Array.isArray(t.allowedTypes) && t.allowedTypes.every(x => [0, 1, 2, 3].includes(x)))) err(`${w}: allowedTypes は兵種番号(0足軽/1騎兵/2弓兵/3鉄砲)の配列`);
    if (!Array.isArray(t.fx)) err(`${w}: fx(効果列)は配列`);
    else {
      if (!t.fx.length && t.status !== 'unsupported') err(`${w}: 効果が空です(効果なしの戦法は計算に入りません)。説明文を text に書き、unsup 効果と status:"unsupported" で登録してください`);
      t.fx.forEach((e, j) => {
        const d = FX[e && e.t]; const ww = `${w}.fx[${j}]`;
        if (!d) { err(`${ww}: 不明な効果 "${e && e.t}"(非対応効果は t:"unsup" と text で登録)`); return; }
        for (const k of d.req) if (e[k] == null) err(`${ww}(${e.t}): ${k} がありません`);
        for (const k of d.num) if (e[k] != null && !isNum(e[k])) err(`${ww}: ${k} は数値`);
        for (const g of d.any || []) if (!g.some(k => e[k] != null)) err(`${ww}: ${g.join(' または ')} が必要`);
        if (e.tg && !TARGETS.includes(e.tg)) err(`${ww}: tg は ${TARGETS.join('/')}`);
        if (TG_OK[e.t] && e.tg && TARGETS.includes(e.tg) && !TG_OK[e.t].includes(e.tg)) err(`${ww}(${e.t}): 対象 ${e.tg} は不適切(${e.t}の対象は ${TG_OK[e.t].join('/')})`);
        if (t.kind === 'passive' && !PASSIVE_OK.includes(e.t)) err(`${ww}: 開戦前に発動する戦法(passive)は ${PASSIVE_OK.join('/')} のみ(${e.t} は不可)`);
        if ((e.t === 'phys' || e.t === 'strat' || e.t === 'heal' || e.t === 'rest') && isNum(e.c) && !(e.c > 0 && e.c <= 50)) err(`${ww}: 倍率/回復率 c は0より大きく50以下(現在${e.c})`);
        if (e.turns != null && isNum(e.turns) && !(Number.isInteger(e.turns) && e.turns >= 1 && e.turns <= 99)) err(`${ww}: turns は1〜99の整数(現在${e.turns})`);
        if (e.t === 'buff') {
          if (e.a != null && ![0, 1, 2, 3, 4, 5].includes(e.a)) err(`${ww}: buff の a(0攻/1防/2知/3速/4与ダメ%/5被ダメ%)が不正(現在${e.a})`);
          if (e.ref != null && (![0, 1, 2, 3].includes(e.ref) || !isNum(e.f) || e.f < 0 || e.f > 5)) err(`${ww}: ref は能力0〜3、f は0〜5の数値`);
          if (e.v != null && isNum(e.v) && Math.abs(e.v) > ([4, 5].includes(e.a) ? 5 : 1000)) err(`${ww}: v の絶対値が大きすぎます(${e.v})`);
        }
        if (e.t === 'rate' && isNum(e.v) && Math.abs(e.v) > 1) err(`${ww}: 発動率変化 v は-1〜1`);
        if (e.t === 'state' && !STATES.includes(e.s)) err(`${ww}: s は ${STATES.join('/')}`);
        if (e.t === 'unsup' && !t.text) warn(`${ww}: 非対応効果には text(ゲーム内説明文)を記入してください`);
      });
    }
    if (t.tier === 'verified' && m.synthetic) err(`${w}: 合成データを verified にはできません`);
    if (t.tier === 'verified' && !verifiedOk(t)) err(`${w}: verified には verification{approvedBy, approvedAt, reportIds[1件以上]}(監督の承認と根拠戦報)が必要。自己申告では採用できません`);
    if (t.status === 'unsupported' && Array.isArray(t.fx) && t.fx.length && !t.fx.some(e => e && e.t === 'unsup')) warn(`${w}: status=unsupported ですが効果は計算可能な形です`);
    if (Array.isArray(t.allowedTypes) && t.allowedTypes.length === 0) err(`${w}: allowedTypes が空(どの兵種でも使えない戦法)`);
    if (t.cd != null && t.cd > 8) err(`${w}: cd が大きすぎます(最大8)`);
    if (t.prep != null && t.kind === 'prep' && t.prep > 3) err(`${w}: prep が大きすぎます(最大3)`);
    if (t.name && typeof t.name !== 'string') err(`${w}: name は文字列`);
    if (t.effectsReviewed != null && typeof t.effectsReviewed !== 'boolean') err(`${w}: effectsReviewed は true/false`);
    if (t.status && !['supported', 'unsupported'].includes(t.status)) err(`${w}: status は supported/unsupported`);
  });
  gen.forEach((g, i) => {
    const w = `generals[${i}]${g && g.id != null ? '(' + g.id + ')' : ''}`;
    if (!g || g.id == null) { err(`${w}: id がありません`); return; }
    if (gids.has(g.id)) err(`${w}: id が重複しています`); gids.add(g.id);
    if (!g.name) err(`${w}: name がありません`);
    if (!TIERS.includes(g.tier)) err(`${w}: tier は ${TIERS.join('/')} のいずれか`);
    if (g.tier === 'verified' && m.synthetic) err(`${w}: 合成データを verified にはできません`);
    if (g.tier === 'verified' && !verifiedOk(g)) err(`${w}: verified には verification{approvedBy, approvedAt, reportIds[1件以上]}が必要`);
    if (g.tier !== 'unverified' && !g.source) err(`${w}: source(出典)がありません`);
    if (![0, 1, 2, 3].includes(g.type)) err(`${w}: type は 0足軽/1騎兵/2弓兵/3鉄砲`);
    for (const k of ['atk', 'def', 'int', 'spd', 'troops']) if (!isNum(g[k]) || g[k] < 0 || g[k] > (k === 'troops' ? 1e6 : 1000)) err(`${w}: ${k} は0以上${k === 'troops' ? '1000000' : '1000'}以下の数値(シミュレーション時のレベル・配分後の実効値)`);
    if (!Number.isInteger(g.cost) || g.cost < 0 || g.cost > 20) err(`${w}: cost は0〜20の整数`);
    if (g.innate == null || !tids.has(g.innate)) err(`${w}: innate(固有戦法ID)が tactics に存在しません`);
    else { const it = tac.find(t => t.id === g.innate); if (it && it.kind === 'passive' && false) warn(''); }
  });
  if (!errors.length && !m.synthetic && !(gen.length && tac.length)) warn('データが空です');
  return { ok: !errors.length, errors, warns, stats: { generals: gen.length, tactics: tac.length, synthetic: !!m.synthetic } };
}

// エンジン用フィクスチャへ変換。採用しない戦法(根拠区分が低い・非対応・固有戦法が使えない武将)は coverage に理由つきで残す
function toFixture(reg, opts) {
  opts = Object.assign({ trusted: TRUSTED }, opts);
  const v = validate(reg); if (!v.ok) throw new Error('registry検証エラー: ' + v.errors.slice(0, 5).join(' / '));
  const coverage = { tacticsIncluded: [], tacticsExcluded: [], generalsIncluded: [], generalsExcluded: [], assumedIncluded: [], notice: [] };
  const okT = new Map();
  for (const t of reg.tactics) {
    const unsup = t.status === 'unsupported' || t.fx.some(e => e.t === 'unsup');
    if (t.effectsReviewed === false) coverage.tacticsExcluded.push({ id: t.id, name: t.name, reason: '効果の確認が未了(effectsReviewed=false)。効果なしとして計算しません' });
    else if (!t.fx.length) coverage.tacticsExcluded.push({ id: t.id, name: t.name, reason: '効果が未設定(計算に入れられない)' });
    else if (unsup) coverage.tacticsExcluded.push({ id: t.id, name: t.name, reason: '非対応効果を含む(計算に入れられない)' });
    else if (!opts.trusted.includes(t.tier)) coverage.tacticsExcluded.push({ id: t.id, name: t.name, reason: `根拠区分が ${t.tier}(採用: ${opts.trusted.join('/')})` });
    else { okT.set(t.id, t); coverage.tacticsIncluded.push(t.id); if (t.tier !== 'verified' && t.tier !== 'official') coverage.assumedIncluded.push(t.id); }
  }
  const gens = []; const gmap = new Map(); const tmap = new Map(); const tactics = [];
  const addT = (t, innateOnly) => { // 内部IDは0からの連番(エンジンの配列添字)。元IDは extId に保持
    if (tmap.has(t.id)) { if (!innateOnly) tactics[tmap.get(t.id)].innateOnly = false; return tmap.get(t.id); }
    const id = tactics.length; tmap.set(t.id, id);
    tactics.push({ id, extId: t.id, name: t.name, kind: KINDS[t.kind], rate: t.kind === 'passive' ? 1 : t.rate, prep: t.prep || 0, cd: t.cd || 0,
      allowed: (t.allowedTypes || [0, 1, 2, 3]).reduce((m, x) => m | (1 << x), 0), fx: JSON.parse(JSON.stringify(t.fx)), val: 0, innateOnly: !!innateOnly, tier: t.tier });
    return id;
  };
  const innateIds = new Set(reg.generals.map(g => g.innate));
  for (const g of reg.generals) {
    if (!opts.trusted.includes(g.tier)) { coverage.generalsExcluded.push({ id: g.id, name: g.name, reason: `武将の根拠区分が ${g.tier}(採用: ${opts.trusted.join('/')})` }); continue; }
    if (!okT.has(g.innate)) { const ex = coverage.tacticsExcluded.find(x => x.id === g.innate); coverage.generalsExcluded.push({ id: g.id, name: g.name, reason: `固有戦法 ${g.innate} を採用できない${ex ? '(' + ex.reason + ')' : ''}` }); continue; }
    gmap.set(g.id, gens.length); coverage.generalsIncluded.push(g.id);
    gens.push({ id: gens.length, extId: g.id, name: g.name, type: g.type, atk: g.atk, def: g.def, int: g.int, spd: g.spd, troops: g.troops, cost: g.cost, innate: addT(okT.get(g.innate), !okT.get(g.innate).extra) });
  }
  for (const t of okT.values()) if (!innateIds.has(t.id) || t.extra) addT(t, false);
  for (const t of tactics) { // 簡易採点用の値(効果種別の重みのみ。実データの強さの断定ではない)
    let val = 0; for (const e of t.fx) val += (e.t === 'phys' || e.t === 'strat') ? e.c : e.t === 'heal' ? 0.5 * (e.c || 0) : 0.4;
    t.val = val * (t.kind === 0 ? 1 : t.rate);
  }
  // コスト上限: 合成データのみ既定9。実データでは9を流用せず、指定(opts.costLimit / meta.costLimit)が無ければ制約なしとして警告する(実ゲームの値は正式確認後に設定)
  const cl = opts.costLimit != null ? opts.costLimit : reg.meta.costLimit != null ? reg.meta.costLimit : reg.meta.synthetic ? 9 : Infinity;
  if (!isFinite(cl) && !reg.meta.synthetic) coverage.notice.push('コスト上限が未設定です(実ゲームの値は未確認)。探索はコスト制約なしで行われ、実ゲームでは編成できない組み合わせを含み得ます');
  const fx = { version: 'registry-' + (reg.meta.gameVersion || '?'), workload: 'registry', generals: gens, tactics, enemies: [], costLimit: cl, meta: reg.meta, coverage };
  coverage.feasibility = E.feasibility(fx, { costLimit: fx.costLimit });
  if (!coverage.feasibility.ok) coverage.notice.push('探索できません: ' + coverage.feasibility.reason);
  if (reg.meta.synthetic) coverage.notice.push('合成データ: 実ゲームの結果ではありません');
  if (coverage.assumedIncluded.length) coverage.notice.push(`第三者実測(未検証)の戦法を${coverage.assumedIncluded.length}件含む`);
  if (coverage.tacticsExcluded.length) coverage.notice.push(`除外された戦法が${coverage.tacticsExcluded.length}件あり、探索結果はそれらを考慮していません`);
  return { fixture: fx, coverage, idMap: { general: gmap, tactic: tmap } };
}
// 合成フィクスチャを登録形式で書き出す(サンプル・往復テスト用。meta.synthetic=true)
function fromSyntheticFixture(fx, name) {
  const T = ['passive', 'active', 'prep', 'pursuit'];
  const tac = fx.tactics.map(t => { const o = { id: t.id, name: `T${t.id}`, kind: T[t.kind], tier: 'assumption', source: 'synthetic-v1(合成)', fx: t.fx, status: 'supported' };
    if (t.kind) o.rate = t.rate; if (t.prep) o.prep = t.prep; if (t.cd) o.cd = t.cd; if (t.allowed !== 15) o.allowedTypes = [0, 1, 2, 3].filter(x => t.allowed & (1 << x)); if (t.id >= 30) o.extra = true; return o; });
  const gen = fx.generals.map(g => ({ id: g.id, name: g.name, type: g.type, atk: g.atk, def: g.def, int: g.int, spd: g.spd, troops: g.troops, cost: g.cost, innate: g.innate, tier: 'assumption', source: 'synthetic-v1(合成)' }));
  return { schemaVersion: SCHEMA, meta: { region: '合成', season: '合成', gameVersion: 'synthetic-v1', source: name || 'synthetic fixture', collectedAt: '2026-11-29', synthetic: true, note: '実ゲームのデータではありません' }, generals: gen, tactics: tac };
}
const API = { SCHEMA, TIERS, TRUSTED, validate, toFixture, fromSyntheticFixture };
G.ShinsenRegistry = API;
if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
