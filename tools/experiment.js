// 探索方式の比較実験。node tools/experiment.js [exp1|exp2] > results/phase1/...
const E = require('../src/engine.js'), S = require('../src/search2.js'), fs = require('fs');
const rules = E.makeRules(), which = process.argv[2] || 'exp1', mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const METHODS = (process.env.METHODS || S.METHODS.join(',')).split(','), BUDGETS = (process.env.BUDGETS || '8640,25920').split(',').map(Number);
const WORLDS = (process.env.WORLDS || '0,1,2,3').split(',').map(Number), SEEDS = +(process.env.SEEDS || 5), WL = process.env.WL || 'medium';
const sync = (fx) => E.syncEvalFn(fx, rules);
(async () => {
  const result = { experiment: which, workload: WL, budgets: BUDGETS, worlds: WORLDS, searchSeeds: SEEDS, rows: [] };
  if (which === 'exp1') {
    // 小規模の全列挙(正解あり)。正解=各候補を敵3×128試合(独立seed)で評価。指標: 上位5%への命中率・recall@10・最良との差
    for (const w of WORLDS) {
      const fx = E.makeFixture(WL, w); const cnt = {}; fx.generals.forEach(g => cnt[g.type] = (cnt[g.type] || 0) + 1);
      const ty = +Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0], gens = fx.generals.filter(g => g.type === ty).slice(0, 4).map(g => g.id);
      const tacs = fx.tactics.filter(t => t.id >= 30 && (t.allowed & (1 << ty))).slice(0, 6).map(t => t.id), cons = { costLimit: 99 }, pools = { gen: gens, tac: tacs };
      const all = E.enumerateCandidates(fx, gens, tacs, cons); const t0 = Date.now();
      const tr = await sync(fx)(all, fx.enemies, 128, E.hash32(777, w)); const truth = new Map(all.map((c, i) => [E.teamKey(c), tr[i].score]));
      const order = all.map((c, i) => i).sort((a, b) => tr[b].score - tr[a].score), top10 = new Set(order.slice(0, 10).map(i => E.teamKey(all[i]))), top5 = new Set(order.slice(0, Math.ceil(all.length * 0.05)).map(i => E.teamKey(all[i])));
      const best = tr[order[0]].score, t10mean = mean(order.slice(0, 10).map(i => tr[i].score));
      console.error(`world${w}: universe=${all.length} truth ${(Date.now() - t0) / 1000}s best=${best.toFixed(1)}`);
      for (const B of BUDGETS) for (const m of METHODS) for (let s = 0; s < SEEDS; s++) {
        const r = await S.runMethod(m, { fx, enemies: fx.enemies, evalFn: sync(fx), budget: B, seed: 1000 + s, cons, pools, nGen: 400 });
        const keys = r.top.map(t => E.teamKey(t.team)), tv = keys.map(k => truth.get(k));
        result.rows.push({ world: w, universe: all.length, budget: B, method: m, seed: s, battles: r.battles, recall10: keys.filter(k => top10.has(k)).length / 10, hit5pct: keys.filter(k => top5.has(k)).length / 10,
          regret: best - tv[0], q10: mean(tv) / t10mean, ownScore: mean(r.top.map(t => t.score)), truthTop10: mean(tv) });
      }
    }
  } else {
    // 大規模空間(正解なし)。最終上位10を独立seedで再評価。探索に使った敵と、使っていない敵(holdout)の両方で測り、過剰適合を見る
    for (const w of WORLDS) {
      const fx = E.makeFixture(WL, w), hold = E.genCandidates(fx, 6, 4242 + w, { costLimit: 9 }).slice(3, 6);
      for (const B of BUDGETS) for (const m of METHODS) for (let s = 0; s < SEEDS; s++) {
        const r = await S.runMethod(m, { fx, enemies: fx.enemies, evalFn: sync(fx), budget: B, seed: 2000 + s, nGen: 1500 });
        const teams = r.top.map(t => t.team), a = await sync(fx)(teams, fx.enemies, 256, E.hash32(555, w)), h = await sync(fx)(teams, hold, 256, E.hash32(556, w));
        result.rows.push({ world: w, budget: B, method: m, seed: s, battles: r.battles, ownScore: mean(r.top.map(t => t.score)), inTop1: a[0].score, inTop10: mean(a.map(x => x.score)), holdTop1: h[0].score, holdTop10: mean(h.map(x => x.score)), holdBest10: Math.max(...h.map(x => x.score)) });
      }
    }
  }
  fs.writeFileSync(process.env.OUT || `results/phase1/${which}.json`, JSON.stringify(result));
  const keys = [...new Set(result.rows.map(r => r.budget + '|' + r.method))];
  const metric = which === 'exp1' ? ['recall10', 'hit5pct', 'regret', 'q10', 'battles'] : ['inTop1', 'inTop10', 'holdTop1', 'holdTop10', 'ownScore', 'battles'];
  console.log(['budget', 'method', ...metric].join('\t'));
  for (const k of keys) { const rs = result.rows.filter(r => r.budget + '|' + r.method === k); console.log([k.split('|')[0], k.split('|')[1], ...metric.map(mm => mean(rs.map(r => r[mm])).toFixed(mm === 'battles' ? 0 : 3))].join('\t')); }
})();
