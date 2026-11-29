/* 第1工程: 探索方式の比較用モジュール。bench-v0.1 の searchPipeline(基準)は変更せず、別方式を追加する。
 * すべて予算(試合数)指定で動き、共通乱数(候補間で同じseed列)・独立seed・フレッシュな再評価で選択バイアスを抑える。 */
(function (G) {
'use strict';
const E = G.ShinsenEngine || require('./engine.js');
const { hash32, mulberry } = E;

function tallied(evalFn, tally) {
  return async (c, e, t, sb) => { const r = await evalFn(c, e, t, sb); for (const x of r) if (x) tally.battles += x.n; return r; };
}
function mutate(fx, team, rng, cons, pools) {
  const gp = (pools && pools.gen) || fx.generals.map(g => g.id), tp = (pools && pools.tac) || E.extraTacticIds(fx);
  for (let tries = 0; tries < 30; tries++) {
    const t = JSON.parse(JSON.stringify(team)), op = rng();
    if (op < 0.6) t.u[(rng() * 3) | 0].t[(rng() * 2) | 0] = tp[(rng() * tp.length) | 0];
    else t.u[op < 0.9 ? 1 + ((rng() * 2) | 0) : 0].g = gp[(rng() * gp.length) | 0];
    const c = E.canon(t.u);
    if (!E.isLegal(fx, c, cons)) return c;
  }
  return null;
}
const rank = (cands, res) => cands.map((c, i) => ({ c, r: res[i] })).filter(x => x.r).sort((a, b) => b.r.score - a.r.score || b.r.worst - a.r.worst);
const out = (ranked, tally, extra) => Object.assign({ top: ranked.slice(0, 10).map(x => ({ team: x.c, score: x.r.score, n: x.r.n })), battles: tally.battles }, extra);

// 基準方式(bench-v0.1)。予算に応じて試行数だけ比例させる
async function baseline(o) {
  const k = Math.max(1, Math.round(o.budget / 8640)), tally = { battles: 0 };
  const r = await E.searchPipeline({ fixture: o.fx, enemies: o.enemies, evalFn: tallied(o.evalFn, tally),
    params: { nGen: o.nGen || 1500, keep: 100, explore: 0.2, s1Trials: 16 * k, s2Top: 10, s2Trials: 128 * k, seed: o.seed, cons: o.cons || {}, pools: o.pools || null } });
  return { top: r.top.map(t => ({ team: t.team, score: t.score, n: t.n })), battles: tally.battles, evaluated: r.evaluated };
}
// 逐次半減(Successive Halving)。prior: 'none'=一様サンプル / 'light'=簡易採点で選抜(7割)+探索枠(3割)。mut: 2巡目に近傍変異を追加
function halvingFactory(prior, mut, fin) {
  return async function (o) {
    const fullBudget = o.budget; if (fin) o = Object.assign({}, o, { budget: Math.round(o.budget * 0.8) }); // 最終精査用に2割を確保
    const eta = 3, R = 3, t0 = o.t0 || 4, En = o.enemies.length, tally = { battles: 0 }, ev = tallied(o.evalFn, tally), rng = mulberry(hash32(o.seed, 9));
    const N0 = Math.max(30, Math.floor(o.budget / ((mut ? 5 : 3) * En * t0)));
    let cur;
    if (prior === 'light') {
      const big = E.genCandidates(o.fx, N0 * 3, o.seed, o.cons || {}, o.pools), sc = big.map((c, i) => ({ c, s: E.lightScore(o.fx, c) })).sort((a, b) => b.s - a.s);
      const nTop = Math.round(N0 * 0.7); cur = sc.slice(0, nTop).map(x => x.c); const rest = sc.slice(nTop);
      while (cur.length < N0 && rest.length) cur.push(rest.splice((rng() * rest.length) | 0, 1)[0].c);
    } else cur = E.genCandidates(o.fx, N0, o.seed, o.cons || {}, o.pools);
    let ranked = [], seen = new Set(cur.map(E.teamKey));
    for (let r = 0; r < R; r++) {
      const trials = t0 * Math.pow(eta, r);
      const res = await ev(cur, o.enemies, trials, hash32(o.seed, 100 + r)); ranked = rank(cur, res);
      if (r === R - 1) break;
      let keep = ranked.slice(0, Math.max(10, Math.ceil(cur.length / eta))).map(x => x.c);
      if (mut && r === 0) { // 上位の近傍(1か所だけ入替)を同数追加
        const seeds = keep.slice(), add = [];
        for (let i = 0; add.length < seeds.length && i < seeds.length * 6; i++) { const m = mutate(o.fx, seeds[i % seeds.length], rng, o.cons || {}, o.pools); if (m && !seen.has(E.teamKey(m))) { seen.add(E.teamKey(m)); add.push(m); } }
        keep = keep.concat(add);
      }
      cur = keep;
    }
    if (fin) { // 上位10を独立seedで再評価(選択バイアスの少ない最終スコア)。再評価の順位で確定
      const top = ranked.slice(0, 10), tr = Math.max(4, Math.floor((fullBudget - tally.battles) / (top.length * En)));
      const res = await ev(top.map(x => x.c), o.enemies, tr, hash32(o.seed, 500)); ranked = rank(top.map(x => x.c), res);
    }
    return out(ranked, tally, { evaluatedCount: seen.size });
  };
}
const METHODS = { baseline, 'halving': halvingFactory('none', false), 'halving+light': halvingFactory('light', false), 'halving+mut': halvingFactory('none', true), 'halving+light+mut': halvingFactory('light', true), 'halving+light+final': halvingFactory('light', false, true), 'halving+light+mut+final': halvingFactory('light', true, true) };
const DEFAULT_BUDGET = 25920; // 既定の試合予算(iPhone実機で約0.4秒。基準の8640から引き上げ。基準ページのP02は比較のため8640のまま)
async function runMethod(name, o) {
  if (!METHODS[name]) throw new Error('unknown method ' + name);
  const f = E.feasibility(o.fx, o.cons, o.pools); if (!f.ok || !o.enemies || !o.enemies.length) return { top: [], battles: 0, error: 'infeasible', reason: f.ok ? '比較相手の敵編成がありません' : f.reason };
  return METHODS[name](o.budget == null ? Object.assign({}, o, { budget: DEFAULT_BUDGET }) : o); }

// 推奨: 予算25920試合以上で halving+light+mut+final(results/phase1 の比較実験による)。8640試合では方式差が小さく基準と同等
const API = { METHODS: Object.keys(METHODS), RECOMMENDED: 'halving+light+mut+final', DEFAULT_BUDGET, runMethod, mutate };
G.ShinsenSearch2 = API;
if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
