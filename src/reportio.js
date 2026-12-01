/* 第5工程 P3-③: 戦報の登録(入力・読み込み・書き出し・匿名化・重複検出)。端末内で完結し、通信しない。
 * 入力途中(draft)と検証に使える戦報(ready)を区別する。draft は検証・共有書き出しに入らない。
 * 共有用の書き出し(bundle)は匿名化済みの ready 戦報だけで、所持データや確認画像の本体は含まない(確認画像はハッシュと名前だけ)。 */
(function (G) {
'use strict';
const P = G.ShinsenReport || require('./report.js');
const BUNDLE = 'reportbundle-0.1';
const UNIT_KEYS = ['name', 'type', 'atk', 'def', 'int', 'spd', 'troops0', 'tactics', 'tacticLevels', 'rankUp', 'traits'];
const SOURCE_KEYS = ['region', 'season', 'gameVersion', 'collectedAt', 'consent', 'anonymized', 'battleId'];
const TOP_KEYS = ['schemaVersion', 'id', 'synthetic', 'source', 'sides', 'result', 'events', 'evidence'];
const pick = (o, ks) => { const r = {}; for (const k of ks) if (o && o[k] !== undefined) r[k] = o[k]; return r; };

/* 匿名化: 許可リストにある項目だけを残す(プレイヤー名・一門名・サーバーID・自由記述の備考などは落とす)。
 * 自由記述は個人情報を含み得るため残さない。idが英数字・ハイフンのみ(40字以内)でなければ内容から作り直す。 */
function anonymize(r) {
  const o = pick(r, TOP_KEYS); o.source = pick(r.source || {}, SOURCE_KEYS);
  if (o.sides) o.sides = o.sides.map(s => ({ units: (s.units || []).map(u => pick(u, UNIT_KEYS)) }));
  if (o.evidence) o.evidence = o.evidence.map(e => pick(e, ['name', 'hash', 'size'])); // 画像本体は持たない
  if (typeof o.id !== 'string' || !/^[\w-]{1,40}$/.test(o.id)) o.id = 'rpt-' + P.fingerprint(o).slice(0, 12);
  if (o.source.battleId != null && !/^[\w-]{1,40}$/.test(String(o.source.battleId))) delete o.source.battleId;
  o.source.anonymized = true; return o;
}
/* 状態: draft(入力途中) / ready(検証に使える)。ready の level: 'events'(イベント比較に使える) / 'battle'(戦闘比較にも使える)。
 * 足りないものは missing に列挙する。 */
function status(r) {
  const v = P.validateReport(r), missing = v.ok ? [] : v.errors.slice();
  if (!v.ok) return { status: 'draft', level: null, missing, warnings: v.warns || [] };
  const hasEv = (r.events || []).length > 0;
  const hasBattle = !!(r.result && r.result.finalTroops) && !!P.derivedGroup(r) && r.sides.every(s => s.units.every(u => Array.isArray(u.tacticLevels) && u.rankUp != null && Array.isArray(u.traits)));
  if (!hasEv && !hasBattle) return { status: 'draft', level: null, missing: ['イベントも戦闘比較用の項目も無い(events か sides+result+戦法Lv/凸数/特性)'], warnings: v.warns };
  return { status: 'ready', level: hasBattle ? 'battle' : 'events', missing: hasBattle ? [] : ['戦闘比較には sides(完全)・result.finalTroops・各武将の tacticLevels/rankUp/traits が必要'], warnings: v.warns };
}
/* 入力フォームの値から戦報を組み立てる(型変換と最小限の整形のみ。不足は draft として残る) */
function fromForm(f) {
  const num = (x) => (x === '' || x == null ? undefined : +x), unit = (u) => ({ name: u.name || undefined, type: num(u.type), atk: num(u.atk), def: num(u.def), int: num(u.int), spd: num(u.spd), troops0: num(u.troops0),
    tactics: (u.tactics || []).filter(x => x), tacticLevels: u.tacticLevels ? u.tacticLevels.map(num) : undefined, rankUp: num(u.rankUp), traits: u.traits });
  const r = { schemaVersion: P.SCHEMA, id: f.id || undefined, synthetic: false, source: { region: f.region, season: f.season, gameVersion: f.gameVersion, collectedAt: f.collectedAt, consent: !!f.consent, anonymized: false, battleId: f.battleId || undefined }, events: f.events || [] };
  if (f.sides) r.sides = f.sides.map(s => ({ units: (s.units || []).map(unit) }));
  if (f.finalTroops) r.result = { winner: f.winner, finalTroops: f.finalTroops };
  return r;
}
/* 読み込み: 複数ファイル(テキストの配列)を一度に。1件の戦報・配列・bundleのいずれも可。
 * 戻り値: { ready:[匿名化済み], drafts:[{id,missing}], duplicates:[{id,reason}], rejected:[{file,error}] }
 * 実戦報(synthetic:false)で匿名化・同意が無いものは、anonymize() を通した上で consent が無ければ draft に回す */
function importTexts(texts, existing) {
  const out = { ready: [], drafts: [], duplicates: [], rejected: [] }, items = [];
  (texts || []).forEach((t, fi) => {
    let j; try { j = JSON.parse(t); } catch (e) { out.rejected.push({ file: fi, error: 'JSONとして読めません: ' + e.message }); return; }
    const arr = Array.isArray(j) ? j : (j && j.bundle === BUNDLE && Array.isArray(j.reports)) ? j.reports : [j];
    arr.forEach((r, k) => items.push({ r, tag: `${fi}:${k}` }));
  });
  const cand = [];
  for (const { r, tag } of items) {
    if (!r || typeof r !== 'object' || r.schemaVersion !== P.SCHEMA) { out.rejected.push({ file: tag, error: 'report-0.1 の戦報ではありません' }); continue; }
    const a = anonymize(r), st = status(a);
    if (st.status !== 'ready') { out.drafts.push({ id: a.id, missing: st.missing.slice(0, 4) }); continue; }
    cand.push(a);
  }
  const sc = P.screenReports([...(existing || []), ...cand]), keep = new Set(sc.accepted);
  for (const a of cand) { if (keep.has(a)) out.ready.push(a); }
  for (const d of sc.duplicate) out.duplicates.push(d);
  for (const s of sc.synthetic) out.rejected.push({ file: s.id, error: '合成/テスト用の印があるため実戦報として取り込めません' });
  for (const s of sc.invalid) out.rejected.push({ file: s.id, error: (s.errors || []).join(' / ') });
  return out;
}
// 共有用の書き出し。ready のみ・匿名化済みのみ(drafts・所持データは含めない)
function exportBundle(reports) {
  const ready = reports.map(anonymize).filter(r => status(r).status === 'ready');
  return JSON.stringify({ bundle: BUNDLE, exportedAt: new Date().toISOString(), count: ready.length, reports: ready }, null, 1);
}

const API = { BUNDLE, anonymize, status, fromForm, importTexts, exportBundle };
if (typeof module !== 'undefined' && module.exports) module.exports = API; else G.ShinsenReportIO = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
