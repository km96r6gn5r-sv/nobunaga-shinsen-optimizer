/* 第5工程 P3-④: 編成条件。名前で指定した条件を、エンジンの cons(合法性判定・候補生成)と評価目的に変換する。
 * 条件の矛盾・存在しない名前・所持外の指定は、黙って無視せずエラーにする。 */
(function (G) {
'use strict';
const E = G.ShinsenEngine || require('./engine.js');
const H = G.ShinsenHoldings || (typeof module !== 'undefined' ? require('./holdings.js') : null);
const TYPES = { '足軽': 0, '騎兵': 1, '弓兵': 2, '鉄砲': 3 };
// 評価目的: 探索の採点方針であり、ゲーム内の勝敗ルールではない。既定は win(従来どおり。基準回帰はこの設定で行う)
const OBJECTIVES = {
  win: '勝率重視(既定。勝1/敗0、引分は設定に従う)',
  firepower: '火力重視(敵の兵力を減らした割合の平均)',
  durability: '耐久重視(自軍の残存兵力割合の平均)',
  stability: '安定性重視(平均スコアと最悪の相手に対するスコアの平均)',
};

/* spec = { requiredGenerals, bannedGenerals, requiredTactics, bannedTactics, commander, troopTypes:['足軽'|0..], costLimit, objective } (すべて任意)
 * holdings を渡すと、所持が確認できた武将・戦法だけを使う(未所持・不明は混入させない) */
function compile(spec, fx, holdings) {
  spec = spec || {}; const errors = [], warnings = [];
  const gid = (n) => { const g = fx.generals.find(x => x.name === n); if (!g) errors.push(`武将「${n}」は登録データにありません`); return g ? g.id : null; };
  const tid = (n) => { const t = fx.tactics.find(x => x.name === n && x.id !== 0); if (!t) errors.push(`戦法「${n}」は登録データにありません`); return t ? t.id : null; };
  const req = (spec.requiredGenerals || []).map(gid).filter(x => x != null), ban = (spec.bannedGenerals || []).map(gid).filter(x => x != null);
  const reqT = (spec.requiredTactics || []).map(tid).filter(x => x != null), banT = (spec.bannedTactics || []).map(tid).filter(x => x != null);
  const cons = {}; let owned = null;
  if (holdings) {
    const o = H.toCons(holdings, fx); owned = o; cons.banned = o.cons.banned.slice(); cons.ownedTactics = o.cons.ownedTactics.slice();
    if (o.cons.costLimit != null) cons.costLimit = o.cons.costLimit; else warnings.push('部隊コスト上限が不明のため、登録データ側の値を使います(所持データで設定すると確実です)');
    for (const g of req) { const u = o.unusable.find(x => fx.generals[g] && x.name === fx.generals[g].name); if (u) errors.push(`必須の武将「${u.name}」は使えません(${u.reasons.join('、')})`); }
    for (const t of reqT) if (!fx.tactics[t].innateOnly && !o.ownedTacticIds.includes(t)) errors.push(`必須の戦法「${fx.tactics[t].name}」は所持が確認できていません`);
  }
  cons.banned = [...new Set([...(cons.banned || []), ...ban])];
  if (spec.costLimit != null) { if (!(Number.isInteger(spec.costLimit) && spec.costLimit >= 1)) errors.push('コスト上限は1以上の整数'); else cons.costLimit = spec.costLimit; }
  for (const g of req) if (cons.banned.includes(g) && ban.includes(g)) errors.push(`武将「${fx.generals[g].name}」が必須と使用禁止の両方に指定されています`);
  for (const t of reqT) if (banT.includes(t)) errors.push(`戦法「${fx.tactics[t].name}」が必須と使用禁止の両方に指定されています`);
  if (req.length > 3) errors.push('必須の武将は最大3名です');
  if (req.length) cons.locked = req;
  if (spec.commander != null) {
    const c = gid(spec.commander);
    if (c != null) { cons.commander = c; if (cons.banned.includes(c)) errors.push(`大将に指定した「${spec.commander}」は使えません(禁止/未所持/不明)`); cons.locked = [...new Set([c, ...(cons.locked || [])])]; if (cons.locked.length > 3) errors.push('大将固定と必須の武将の合計が3名を超えています'); }
  }
  if (spec.troopTypes && spec.troopTypes.length) {
    const ts = spec.troopTypes.map(x => typeof x === 'number' ? x : TYPES[x]); if (ts.some(x => x == null || ![0, 1, 2, 3].includes(x))) errors.push('兵種指定は 足軽/騎兵/弓兵/鉄砲(0〜3)');
    else { cons.troopTypes = ts; for (const g of req) if (!ts.includes(fx.generals[g].type)) errors.push(`必須の武将「${fx.generals[g].name}」は指定の兵種ではありません`); }
  }
  if (reqT.length) cons.requiredTactics = reqT; if (banT.length) cons.bannedTactics = banT;
  const obj = spec.objective || 'win'; if (!OBJECTIVES[obj]) errors.push('評価目的が不明: ' + obj);
  // 探索プール: 兵種指定・禁止・所持で絞る(拒否サンプリングの無駄を減らす)
  const pools = { gen: fx.generals.map(g => g.id).filter(g => !cons.banned.includes(g) && (!cons.troopTypes || cons.troopTypes.includes(fx.generals[g].type))) };
  let tp = E.extraTacticIds(fx).filter(t => !banT.includes(t)); if (cons.ownedTactics) tp = tp.filter(t => cons.ownedTactics.includes(t)); pools.tac = tp;
  for (const g of req) if (!pools.gen.includes(g)) pools.gen.push(g);
  const feas = errors.length ? null : E.feasibility(fx, cons, pools);
  if (feas && !feas.ok) errors.push('この条件では編成できません: ' + feas.reason);
  return { ok: !errors.length, errors, warnings, cons, pools, rules: { objective: { kind: obj } }, unusable: owned ? owned.unusable : [] };
}

/* 複数部隊の重複制約: 同じ武将・同じ戦法を複数部隊で使わない(指定により選択)。 */
function disjointViolations(teams, fx, opts) {
  opts = Object.assign({ generals: true, tactics: true }, opts || {}); const v = [], gs = new Map(), ts = new Map();
  teams.forEach((tm, i) => { for (const s of tm.u) {
    const g = fx.generals[s.g]; if (opts.generals) { if (gs.has(s.g)) v.push(`武将「${g.name}」が部隊${gs.get(s.g) + 1}と部隊${i + 1}で重複`); else gs.set(s.g, i); }
    if (opts.tactics) for (const t of [g.innate, s.t[0], s.t[1]]) { if (t === 0) continue; if (ts.has(t) && ts.get(t) !== i) v.push(`戦法「${fx.tactics[t].name}」が部隊${ts.get(t) + 1}と部隊${i + 1}で重複`); else ts.set(t, i); }
  } });
  return v;
}
/* 複数部隊の順次計画(貪欲法): 部隊1の最良編成が使った武将・戦法を部隊2以降から除く。全体最適は保証しない(明示)。
 * search(cons, pools, index) は { team } か null を返す関数(非同期可)。 */
async function planTeams(fx, nTeams, spec, holdings, search, opts) {
  opts = Object.assign({ generals: true, tactics: true }, opts || {}); const teams = [], notes = ['貪欲法(部隊1から順に最良を確定)のため、部隊全体の最適は保証しません'];
  let banG = [...(spec.bannedGenerals || [])], banT = [...(spec.bannedTactics || [])];
  for (let i = 0; i < nTeams; i++) {
    const sp = Object.assign({}, spec, { bannedGenerals: banG, bannedTactics: banT, requiredGenerals: i === 0 ? spec.requiredGenerals : [], commander: i === 0 ? spec.commander : null, requiredTactics: i === 0 ? spec.requiredTactics : [] });
    const c = compile(sp, fx, holdings); if (!c.ok) return { ok: false, teams, error: `部隊${i + 1}: ${c.errors[0]}`, notes };
    const r = await search(c.cons, c.pools, i, c.rules); if (!r || !r.team) return { ok: false, teams, error: `部隊${i + 1}の編成が見つかりません(残りの武将・戦法が足りない可能性)`, notes };
    teams.push(r.team);
    for (const s of r.team.u) { const g = fx.generals[s.g]; if (opts.generals) banG.push(g.name); if (opts.tactics) for (const t of [g.innate, s.t[0], s.t[1]]) if (t !== 0) banT.push(fx.tactics[t].name); }
  }
  return { ok: true, teams, violations: disjointViolations(teams, fx, opts), notes };
}

const API = { TYPES, OBJECTIVES, compile, disjointViolations, planTeams };
if (typeof module !== 'undefined' && module.exports) module.exports = API; else G.ShinsenConstraints = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
