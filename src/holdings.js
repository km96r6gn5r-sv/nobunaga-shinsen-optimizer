/* 第5工程 P3-①: 所持管理。端末内(ブラウザ)だけで扱い、通信しない。
 * 方針: 「不明(null)」と「0/なし」を区別する。不明な項目を0や既定値で黙って埋めない(計算に必要な項目が不明な武将は計算対象外にして理由を返す)。
 *       武将ごとに個別設定を持つ(全員共通の凸数・レベルを置かない)。
 *       ゲーム内の上限値(レベル上限等)は未確認のため、型・下限だけを検査し、上限は検査しない(未確認の値を規則として固定しない)。 */
(function (G) {
'use strict';
const SCHEMA = 'holdings-0.1';
const STATS = ['atk', 'def', 'int', 'spd'];
const isNum = (x) => typeof x === 'number' && isFinite(x);
const isInt = (x) => Number.isInteger(x);
const unk = (x) => x === null || x === undefined; // 不明

function create() {
  return { schema: SCHEMA, updatedAt: null,
    costLimit: null,                 // 部隊コスト上限(不明=null。既定で9にしない)
    facilityLevel: null,             // 施設レベル(不明=null)
    troopLevels: { '足軽': null, '騎兵': null, '弓兵': null, '鉄砲': null }, // 兵種レベル(不明=null, 0は0)
    generals: {},                    // 武将名 → generalEntry
    tactics: {} };                   // 戦法名 → { owned: true|false|null }(武将に紐づかない所持)
}
function generalEntry(over) {
  return Object.assign({ owned: null,   // true=所持 / false=未所持 / null=不明(不明は計算対象に入れない)
    level: null, rankUp: null,          // 武将レベル / 凸数(0〜)。不明=null
    stats: null,                        // { atk, def, int, spd } 基礎能力(不明=null。部分的に不明なら各値null)
    allocation: null,                   // 能力値の振り分け点 { atk, def, int, spd }(不明=null、0は0点)
    equipment: null, skills: null,      // 装備 / 特技(名前の配列。不明=null、なし=[])
    awakened: null,                     // 覚醒済みか(true/false/null)
    tacticSlots: null,                  // 解放済み戦法枠の数(不明=null)
    tactics: {} },                      // 所持戦法 名前 → { owned:true|false|null, level:1〜10|null }
  over || {});
}
function setGeneral(h, name, patch) {
  if (!name) throw new Error('武将名が空です');
  h.generals[name] = Object.assign(generalEntry(), h.generals[name] || {}, patch || {}); h.updatedAt = new Date().toISOString(); return h.generals[name];
}
function setTactic(h, name, patch) { h.tactics[name] = Object.assign({ owned: null }, h.tactics[name] || {}, patch || {}); h.updatedAt = new Date().toISOString(); return h.tactics[name]; }
function setGeneralTactic(h, gname, tname, patch) {
  const g = h.generals[gname] || setGeneral(h, gname); g.tactics[tname] = Object.assign({ owned: null, level: null }, g.tactics[tname] || {}, patch || {}); h.updatedAt = new Date().toISOString(); return g.tactics[tname];
}

/* ---------- 検査 ---------- */
function validate(h) {
  const errs = [], warns = [];
  if (!h || typeof h !== 'object') return { ok: false, errors: ['所持データがありません'], warnings: [] };
  if (h.schema !== SCHEMA) errs.push(`schema は ${SCHEMA} である必要があります(受け取った値: ${h.schema})`);
  const optInt = (v, w, min) => { if (!unk(v) && !(isInt(v) && v >= min)) errs.push(`${w}: ${min}以上の整数か不明(null)にしてください(${v})`); };
  optInt(h.costLimit, '部隊コスト上限', 1); optInt(h.facilityLevel, '施設レベル', 0);
  for (const k of Object.keys(h.troopLevels || {})) optInt(h.troopLevels[k], `兵種レベル(${k})`, 0);
  for (const [name, g] of Object.entries(h.generals || {})) {
    const w = `武将「${name}」`;
    if (![true, false, null, undefined].includes(g.owned)) errs.push(`${w}: owned は true/false/null`);
    optInt(g.level, `${w}のレベル`, 1); optInt(g.rankUp, `${w}の凸数`, 0); optInt(g.tacticSlots, `${w}の戦法枠`, 0);
    if (![true, false, null, undefined].includes(g.awakened)) errs.push(`${w}: awakened は true/false/null`);
    for (const f of ['stats', 'allocation']) if (!unk(g[f])) { if (typeof g[f] !== 'object') errs.push(`${w}: ${f} はオブジェクトか不明(null)`); else for (const s of STATS) { const v = g[f][s]; if (!unk(v) && !(isNum(v) && v >= 0)) errs.push(`${w}: ${f}.${s} は0以上の数か不明(null)`); } }
    for (const f of ['equipment', 'skills']) if (!unk(g[f]) && !Array.isArray(g[f])) errs.push(`${w}: ${f} は配列か不明(null)`);
    for (const [tn, t] of Object.entries(g.tactics || {})) { if (![true, false, null, undefined].includes(t.owned)) errs.push(`${w}の戦法「${tn}」: owned が不正`); if (!unk(t.level) && !(isInt(t.level) && t.level >= 1 && t.level <= 10)) errs.push(`${w}の戦法「${tn}」: レベルは1〜10か不明(null)`); }
  }
  for (const [tn, t] of Object.entries(h.tactics || {})) if (![true, false, null, undefined].includes(t.owned)) errs.push(`戦法「${tn}」: owned が不正`);
  return { ok: !errs.length, errors: errs, warnings: warns };
}

/* ---------- 保存/復元(JSON。端末内のファイルかlocalStorage。通信しない) ---------- */
function serialize(h) { const v = validate(h); if (!v.ok) throw new Error('所持データが不正です: ' + v.errors[0]); return JSON.stringify(h); }
function restore(text) {
  let h; try { h = JSON.parse(text); } catch (e) { return { ok: false, errors: ['JSONとして読めません: ' + e.message] }; }
  const v = validate(h); return v.ok ? { ok: true, holdings: h } : { ok: false, errors: v.errors };
}

/* ---------- 計算への反映 ----------
 * 武将ごとに「計算に必要な項目が分かっているか」を判定する。不明な武将は計算対象外(理由つき)。0とnullは別。
 * need: { stats:true, level:true, rankUp:true }(既定は能力値のみ必須。凸数が不明な武将を凸数0として扱わない) */
function usability(h, name, need) {
  need = Object.assign({ owned: true, stats: true, level: false, rankUp: false }, need || {});
  const g = h.generals[name]; if (!g) return { usable: false, reasons: ['所持データにありません(不明)'] };
  const why = [];
  if (g.owned === false) why.push('未所持'); else if (g.owned == null) why.push('所持かどうか不明');
  if (need.stats && !(g.stats && STATS.every(s => isNum(g.stats[s])))) why.push('能力値が不明(一部不明を含む)');
  if (need.level && unk(g.level)) why.push('武将レベルが不明');
  if (need.rankUp && unk(g.rankUp)) why.push('凸数が不明');
  return { usable: !why.length, reasons: why };
}
// 振り分け点を足した実効的な基礎能力。振り分け不明(null)のときは不明のまま(0にしない)
function effectiveBase(h, name) {
  const g = h.generals[name]; if (!g || !g.stats) return null;
  if (unk(g.allocation)) return { stats: g.stats, allocationKnown: false };
  const o = {}; for (const s of STATS) o[s] = unk(g.stats[s]) ? null : g.stats[s] + (unk(g.allocation[s]) ? 0 : g.allocation[s]);
  return { stats: o, allocationKnown: STATS.every(s => !unk(g.allocation[s])) };
}
/* fixtureの武将(名前)と戦法(名前)を、所持データで絞る cons を作る。
 * 所持が true と確認できた武将・戦法だけを使う(不明・未所持は混入させない)。戻り値: { cons, unusable:[{name,reasons}], ownedTacticIds, ownedGeneralIds } */
function toCons(h, fx, opts) {
  opts = opts || {}; const need = opts.need;
  const banned = [], unusable = [], ownedGeneralIds = [];
  for (const g of fx.generals) {
    if (g.id === undefined) continue;
    const u = usability(h, g.name, need);
    if (u.usable) ownedGeneralIds.push(g.id); else { banned.push(g.id); unusable.push({ name: g.name, reasons: u.reasons }); }
  }
  const ownedTacticIds = [];
  for (const t of fx.tactics) {
    if (t.innateOnly) continue; // 固有戦法は武将側(所持武将)で決まる
    const gOwn = Object.values(h.generals).some(g => g.owned === true && g.tactics && g.tactics[t.name] && g.tactics[t.name].owned === true);
    const own = (h.tactics[t.name] && h.tactics[t.name].owned === true) || gOwn;
    if (own) ownedTacticIds.push(t.id);
  }
  const cons = { banned, ownedTactics: ownedTacticIds };
  if (h.costLimit != null) cons.costLimit = h.costLimit; // 不明(null)なら指定しない(既定9を勝手に入れない)
  return { cons, unusable, ownedTacticIds, ownedGeneralIds, costLimitKnown: h.costLimit != null };
}
// 武将別の凸数(研究用fixtureのrankUpsに渡す)。不明は含めない(0にしない)
function rankUps(h) { const o = {}; for (const [n, g] of Object.entries(h.generals)) if (!unk(g.rankUp)) o[n] = g.rankUp; return o; }
function summary(h) {
  const gs = Object.values(h.generals); return { generals: gs.length, owned: gs.filter(g => g.owned === true).length, notOwned: gs.filter(g => g.owned === false).length, unknownOwnership: gs.filter(g => g.owned == null).length };
}

const API = { SCHEMA, STATS, create, generalEntry, setGeneral, setTactic, setGeneralTactic, validate, serialize, restore, usability, effectiveBase, toCons, rankUps, summary };
if (typeof module !== 'undefined' && module.exports) module.exports = API; else G.ShinsenHoldings = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
