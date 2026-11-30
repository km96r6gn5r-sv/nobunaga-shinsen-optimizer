/* 第3工程: 戦法のレベル表・版・矛盾・ビルド(凸数/特性/大将技)のデータモデル。
 * 方針: 公開値のあるレベルだけを持つ。中間レベルは補間しない(未掲載=unknown)。矛盾する値は conflict として検証対象にし、解消されるまで使わない。
 *       発動率(外側/内部)・ダメージ率・回復率・属性補正・付与量は別々のパラメータとして管理する。
 *       これらの値・規則は未検証であり、既定モデル(v1)には一切昇格させない。 */
(function (G) {
'use strict';
const E = G.ShinsenEngine || require('./engine.js');
const LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const PARAM_KINDS = { activation: '外側発動率', innerChance: '内部確率', damageRate: 'ダメージ率', healRate: '回復率', attrMod: '属性補正', grant: '付与量' };
const TIERS = ['official', 'verified', 'measured', 'assumption', 'unverified'];

/* ---------- レベル表のセル ----------
 * cell = { byLevel:{"1":127,"10":254}, tier, source, sourceUpdated, conflict?:{candidates, resolution, level?}, unlabeled?:number }
 * unlabeled: 値は掲載されているが対応するレベルが明示されていない(レベル非依存と確認できていない) */
function cell(byLevel, meta) { return Object.assign({ byLevel: byLevel || {}, tier: 'unverified' }, meta || {}); }
function knownLevels(c) { return LEVELS.filter(l => typeof c.byLevel[l] === 'number'); }
// レベルの値を返す。補間しない。status: known | unknown | conflict | unlabeled(レベル非依存の掲載値のみ。使うなら仮定として明示が必要)
function getLevel(c, lv) {
  if (!Number.isInteger(lv) || lv < 1 || lv > 10) throw new Error('レベルは1〜10の整数: ' + lv);
  if (!c) return { status: 'unknown', value: null, reason: 'パラメータが登録されていません' };
  if (c.conflict && c.conflict.unresolved !== false && (c.conflict.level == null || c.conflict.level === lv)) return { status: 'conflict', value: null, reason: '出典間の矛盾が未解決(候補: ' + c.conflict.candidates.map(x => x.value).join('/') + ')', conflict: c.conflict };
  const v = c.byLevel[lv];
  if (typeof v === 'number') return { status: 'known', value: v, tier: c.tier, source: c.source, unit: c.unit };
  if (typeof c.unlabeled === 'number') return { status: 'unlabeled', value: c.unlabeled, reason: 'レベルとの対応が未確認の掲載値', tier: c.tier, source: c.source, unit: c.unit };
  if (c.missingInEarlier) return { status: 'unknown', value: null, reason: '旧版の出典にこの値が無い(未収録は実行不可。現行の値を流用しません)' };
  return { status: 'unknown', value: null, reason: `Lv${lv}の値は未掲載(補間しません。掲載レベル: ${knownLevels(c).join('/') || 'なし'})` };
}
function validateCell(c, w) {
  const errs = [];
  if (!c || typeof c !== 'object') return [`${w}: セルがありません`];
  if (!TIERS.includes(c.tier)) errs.push(`${w}: tier が不正`);
  for (const k of Object.keys(c.byLevel || {})) { if (!LEVELS.includes(+k)) errs.push(`${w}: レベル ${k} は1〜10`); else if (c.byLevel[k] != null && !isFinite(c.byLevel[k])) errs.push(`${w}: Lv${k} の値が数値でない`); }
  if (c.conflict && !(Array.isArray(c.conflict.candidates) && c.conflict.candidates.length >= 2)) errs.push(`${w}: conflict には候補が2つ以上必要`);
  return errs;
}

/* ---------- 戦法(版つき) ----------
 * tactic = { id, name, origin:'active'|'innate', kind:'active'|'command'|'passive'|'assault', outer:cell(外側発動率), prepTurns,
 *            versions:{ current:{label, appliedDate, effects:[...]}, earlier?:{...} }, ... }
 * effect = { id, kind(型付きイベント), timing, target:{side,count|range}, params:{ 'damageRate:rate':cell, 'commander.damageRate:rate':cell, ... }, desc:{...}, unresolved:[...] }
 * パラメータ名は `${PARAM_KIND}:${variant}`。大将技(commander.)は通常のパラメータと独立。 */
const paramKindOf = (name) => name.replace(/^commander\./, '').split(':')[0];
function resolveParam(effect, name, lv) { return getLevel(effect.params && effect.params[name], lv); }
// 戦法をレベル・版を指定して解決。版は明示が必要(暗黙に混ぜない)。未解決・矛盾は一覧で返す
function resolveTactic(t, sel) {
  const lv = sel.level, ver = sel.version || 'current';
  if (!t.versions[ver]) throw new Error(`${t.name}: 版 "${ver}" はありません(あるのは ${Object.keys(t.versions).join('/')})`);
  const v = t.versions[ver], out = { id: t.id, name: t.name, level: lv, version: ver, versionLabel: v.label, appliedDate: v.appliedDate, effects: [], issues: [] };
  const outer = t.outer ? getLevel(t.outer, lv) : { status: 'unknown', value: null, reason: '外側発動率が未登録' };
  out.outer = outer;
  for (const e of v.effects) {
    const params = {}; let bad = false;
    for (const name of Object.keys(e.params || {})) { const r = resolveParam(e, name, lv); params[name] = r; if (r.status === 'unknown' || r.status === 'conflict') { out.issues.push({ effect: e.id, kind: e.kind, param: name, status: r.status, reason: r.reason }); bad = true; } else if (r.status === 'unlabeled') out.issues.push({ effect: e.id, kind: e.kind, param: name, status: 'unlabeled', reason: r.reason, soft: true }); }
    out.effects.push({ id: e.id, kind: e.kind, timing: e.timing, target: e.target, params, desc: e.desc, unresolved: e.unresolved || [], requires: e.requires || [], blocked: bad });
  }
  return out;
}
// 調整前後の差(同じレベルで、版ごとの値を並べる)。値が無い項目は null のまま
function diffVersions(t, lv) {
  if (!t.versions.earlier) return null;
  const a = t.versions.earlier, b = t.versions.current, rows = [];
  for (const e of b.effects) { const e0 = a.effects.find(x => x.id === e.id); if (!e0) continue; for (const name of new Set([...Object.keys(e.params || {}), ...Object.keys(e0.params || {})])) { const v0 = getLevel(e0.params[name], lv), v1 = getLevel(e.params[name], lv); if (v0.value !== v1.value) rows.push({ effect: e.id, kind: e.kind, param: name, level: lv, earlier: v0.value, current: v1.value, earlierStatus: v0.status, currentStatus: v1.status }); } }
  return { tactic: t.name, level: lv, earlier: { label: a.label, appliedDate: a.appliedDate }, current: { label: b.label, appliedDate: b.appliedDate }, rows, note: '調整日・対象ビルドは未確認。どちらが実機の版かは未確定' };
}

/* ---------- 出典間の矛盾(検証対象) ---------- */
function detectConflicts(catalog) {
  const out = [];
  for (const t of catalog.tactics) for (const ver of Object.keys(t.versions)) for (const e of t.versions[ver].effects) for (const name of Object.keys(e.params || {})) {
    const c = e.params[name]; if (!c.conflict) continue;
    const vals = new Set(c.conflict.candidates.map(x => x.value));
    out.push({ id: `${t.id}/${ver}/${e.id}/${name}`, tactic: t.name, version: ver, effect: e.id, param: name, level: c.conflict.level == null ? null : c.conflict.level, candidates: c.conflict.candidates, distinctValues: vals.size, status: c.conflict.unresolved === false ? 'resolved' : 'open', blocking: c.conflict.unresolved !== false, resolution: c.conflict.resolution || 'pending', note: '解消されるまで当該レベルの値は使用しない(null)。実測・レベル画面での照合が必要' });
  }
  for (const o of catalog.observationConflicts || []) out.push(o);
  return out;
}

/* ---------- ビルド(武将・レベル・凸数・特性・兵種・戦法レベル)。それぞれ独立に管理 ---------- */
// build = { general, level, rankUp(凸数), traits:[...]|null, troopType, troopLevel, troops, allocation:{atk,def,int,spd}, tacticLevels:{innate, extra1, extra2}, isCommander }
function validateBuild(b, opts) {
  opts = Object.assign({ levelCap: 50, allocationCap: 100, pointsPerTenLevels: 10, pointsPerRankUp: 10, troopLevelCap: 10 }, opts);
  const errs = [], warns = [];
  if (!b.general) errs.push('general がありません');
  if (!Number.isInteger(b.level) || b.level < 1 || b.level > opts.levelCap) errs.push(`武将レベルは1〜${opts.levelCap}の整数(上限は未確認の仮置き)`);
  if (b.rankUp != null && !(Number.isInteger(b.rankUp) && b.rankUp >= 0)) errs.push('凸数(rankUp)は0以上の整数');
  if (b.rankUp == null) warns.push('凸数が未指定(効果は未確認のため、指定しても能力値には反映しません)');
  if (b.traits != null && !Array.isArray(b.traits)) errs.push('武将特性(traits)は配列またはnull(未収集)');
  if (b.troopLevel != null && !(Number.isInteger(b.troopLevel) && b.troopLevel >= 0 && b.troopLevel <= opts.troopLevelCap)) errs.push(`兵種レベルは0〜${opts.troopLevelCap}`);
  for (const k of ['innate', 'extra1', 'extra2']) { const lv = (b.tacticLevels || {})[k]; if (lv != null && !(Number.isInteger(lv) && lv >= 1 && lv <= 10)) errs.push(`戦法レベル(${k})は1〜10の整数`); }
  if (b.allocation) {
    const pts = Object.values(b.allocation).reduce((a, x) => a + (x || 0), 0), avail = Math.floor(b.level / 10) * opts.pointsPerTenLevels + (b.rankUp || 0) * opts.pointsPerRankUp;
    if (pts > Math.min(avail, opts.allocationCap) && b.rankUp != null) warns.push(`振り分け${pts}点が、候補規則(Lv10ごと10点+凸ごと10点、上限${opts.allocationCap})の${Math.min(avail, opts.allocationCap)}点を超えています(規則は未検証)`);
  }
  return { ok: !errs.length, errors: errs, warnings: warns };
}
// 実効能力値(候補)。Lv素値 + 振り分け、兵種レベルによる乗算(候補:1レベル2%・武勇/知略/統率/速度のみ)。凸数・特性は独立管理で、ここでは数値に反映しない
function effectiveStats(master, b, opts) {
  opts = Object.assign({ applyTroopLevel: false, troopLevelPct: 2 }, opts);
  const stats = {}, JP = { atk: '武勇', def: '統率', int: '知略', spd: '速度' }, assumptions = [];
  for (const k in JP) stats[k] = master.lv1[JP[k]] + master.growthPerLevel[JP[k]] * (b.level - 1) + ((b.allocation || {})[k] || 0);
  if (opts.applyTroopLevel && b.troopLevel) { for (const k in stats) stats[k] *= 1 + opts.troopLevelPct * b.troopLevel / 100; assumptions.push(`兵種レベル${b.troopLevel}を1レベル${opts.troopLevelPct}%の乗算として適用(未検証の候補規則)`); }
  if (b.rankUp) assumptions.push('凸数は能力値に反映していません(効果が未確認)');
  if (b.traits && b.traits.length) assumptions.push('武将特性は能力値に反映していません(効果が未確認)');
  for (const k in stats) stats[k] = +stats[k].toFixed(2);
  return { stats, assumptions };
}
const API = { LEVELS, PARAM_KINDS, TIERS, cell, knownLevels, getLevel, validateCell, paramKindOf, resolveParam, resolveTactic, diffVersions, detectConflicts, validateBuild, effectiveStats };
G.ShinsenLevels = API;
if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
