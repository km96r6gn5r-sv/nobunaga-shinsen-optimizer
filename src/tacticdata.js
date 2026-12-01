/* 第5工程 P3-②: 戦法データ管理(端末内)。levels.js のセル(byLevel/conflict)を使う。
 * 方針: Lv1〜10を個別に入力する/掲載のないレベルは補間しない(unknown)/外側発動率と内部確率は別パラメータ/大将技は別枠/
 *       地域・シーズン・調整版を持つ/出典と確認画像(端末内で読み込み、ハッシュと名前だけ記録。画像本体は送らない)/出典間で値が違えば矛盾として保留(解消まで使わない)。
 * ここに入れた値は未検証(tier=unverified)で、式の昇格には一切使わない。 */
(function (G) {
'use strict';
const L = G.ShinsenLevels || require('./levels.js');
const SCHEMA = 'tacticdata-0.1';
// パラメータ名: 外側発動率と内部確率は別。大将技は commander.* の別枠
const PARAMS = { 'rate.outer': '外側発動率(画面表示)', 'rate.inner': '内部確率(式に入れる確率)', 'dmg': 'ダメージ率', 'heal': '回復率', 'grant': '付与量', 'commander.dmg': '大将技ダメージ率', 'commander.heal': '大将技回復率', 'commander.grant': '大将技付与量', 'commander.rate.outer': '大将技 外側発動率' };

function create() { return { schema: SCHEMA, tactics: {}, sources: {}, updatedAt: null }; }
const ctxKey = (c) => [c.region || '', c.season || '', c.version || ''].join('|');
function ensure(db, name) { return db.tactics[name] || (db.tactics[name] = { name, params: {} }); }
/* 出典(確認画像を含む)。image: { name, hash, size } だけを持ち、バイト列は持たない */
function addSource(db, s) {
  if (!s || !s.id) throw new Error('出典にはidが必要です');
  db.sources[s.id] = { id: s.id, label: s.label || '', kind: s.kind || 'text', confirmedAt: s.confirmedAt || null, image: s.image ? { name: s.image.name, hash: s.image.hash, size: s.image.size } : null };
  return db.sources[s.id];
}
// 値の入力。キー = パラメータ + 地域|シーズン|調整版。同じレベルに別の値が別出典から入ると矛盾(保留)にする。未入力のレベルは補間しない
function put(db, name, param, level, value, meta) {
  meta = meta || {};
  if (!PARAMS[param] && !/^[\w.]+$/.test(param)) throw new Error('パラメータ名が不正: ' + param);
  if (!Number.isInteger(level) || level < 1 || level > 10) throw new Error('レベルは1〜10の整数: ' + level);
  if (value !== null && !(typeof value === 'number' && isFinite(value))) throw new Error('値は数値(または未掲載のnull)');
  if (!meta.source) throw new Error('出典(source)が必要です。出典の無い値は登録できません');
  if (!db.sources[meta.source]) throw new Error('出典が未登録です: ' + meta.source);
  const t = ensure(db, name), key = param + '@' + ctxKey(meta), slot = t.params[key] || (t.params[key] = { param, context: { region: meta.region || '', season: meta.season || '', version: meta.version || '' }, cell: L.cell({}, { tier: 'unverified', source: meta.source }), obs: {} });
  if (value === null) return slot; // 未掲載は記録しない(0にも補間にもしない)
  (slot.obs[level] = slot.obs[level] || []).push({ value, source: meta.source });
  const vals = [...new Set(slot.obs[level].map(o => o.value))];
  if (vals.length === 1) { slot.cell.byLevel[level] = vals[0]; if (slot.cell.conflict && slot.cell.conflict.level === level) delete slot.cell.conflict; }
  else { delete slot.cell.byLevel[level]; slot.cell.conflict = { level, unresolved: true, candidates: slot.obs[level].map(o => ({ value: o.value, source: o.source })) }; }
  db.updatedAt = new Date().toISOString(); return slot;
}
// 矛盾の解消(出典を選ぶ)。選んだ出典と理由を残す
function resolve(db, name, param, ctx, level, chosenSource, reason) {
  const slot = (db.tactics[name] || { params: {} }).params[param + '@' + ctxKey(ctx || {})]; if (!slot || !slot.cell.conflict) return { ok: false, error: '矛盾はありません' };
  const c = slot.obs[level] && slot.obs[level].find(o => o.source === chosenSource); if (!c) return { ok: false, error: '選んだ出典の値がありません' };
  slot.cell.byLevel[level] = c.value; slot.cell.conflict = Object.assign({}, slot.cell.conflict, { unresolved: false, resolution: { source: chosenSource, reason: reason || '' } }); return { ok: true };
}
// 取得: 補間しない。status = known | unknown | conflict
function get(db, name, param, ctx, level) {
  const slot = db.tactics[name] && db.tactics[name].params[param + '@' + ctxKey(ctx || {})];
  return L.getLevel(slot ? slot.cell : null, level);
}
// 登録済みの矛盾一覧(未解決は計算に使わない)
function conflicts(db) {
  const out = [];
  for (const t of Object.values(db.tactics)) for (const [k, s] of Object.entries(t.params)) if (s.cell.conflict) out.push({ tactic: t.name, key: k, level: s.cell.conflict.level, open: s.cell.conflict.unresolved !== false, candidates: s.cell.conflict.candidates });
  return out;
}
// 外側発動率と内部確率が混同されていないかの確認: 内部確率が外側発動率と全レベルで同値ならその旨を注意として返す(自動変換はしない)
function rateWarnings(db) {
  const w = [];
  for (const t of Object.values(db.tactics)) for (const s of Object.values(t.params)) if (s.param === 'rate.inner') {
    const o = t.params['rate.outer@' + ctxKey(s.context)]; if (!o) continue;
    const ls = Object.keys(s.cell.byLevel); if (ls.length && ls.every(l => o.cell.byLevel[l] === s.cell.byLevel[l])) w.push(`${t.name}: 内部確率が外側発動率と同じ値です(別物として入力されているか確認してください。自動変換はしません)`);
  }
  return w;
}
// 確認画像: 端末内で読んだバイト列のハッシュ(重複画像の検出用)。cyrb53型の53bitハッシュ(暗号用途ではない)
function hashBytes(u8) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < u8.length; i++) { const c = u8[i]; h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909); h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}
function imageSource(id, name, u8, label) { return { id, kind: 'image', label: label || name, image: { name, hash: hashBytes(u8), size: u8.length } }; }
function duplicateImages(db) { const m = {}; for (const s of Object.values(db.sources)) if (s.image) (m[s.image.hash] = m[s.image.hash] || []).push(s.id); return Object.entries(m).filter(([, v]) => v.length > 1).map(([hash, ids]) => ({ hash, ids })); }
function validate(db) {
  const errs = []; if (!db || db.schema !== SCHEMA) return { ok: false, errors: ['schema が違います'] };
  for (const t of Object.values(db.tactics)) for (const [k, s] of Object.entries(t.params)) { for (const e of L.validateCell(s.cell, `${t.name}/${k}`)) errs.push(e); for (const o of Object.values(s.obs || {}).flat()) if (!db.sources[o.source]) errs.push(`${t.name}/${k}: 出典「${o.source}」が未登録`); }
  return { ok: !errs.length, errors: errs };
}
const serialize = (db) => { const v = validate(db); if (!v.ok) throw new Error(v.errors[0]); return JSON.stringify(db); };
function restore(text) { let db; try { db = JSON.parse(text); } catch (e) { return { ok: false, errors: ['JSONとして読めません'] }; } const v = validate(db); return v.ok ? { ok: true, db } : { ok: false, errors: v.errors }; }

const API = { SCHEMA, PARAMS, create, addSource, put, resolve, get, conflicts, rateWarnings, hashBytes, imageSource, duplicateImages, validate, serialize, restore };
if (typeof module !== 'undefined' && module.exports) module.exports = API; else G.ShinsenTacticData = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
