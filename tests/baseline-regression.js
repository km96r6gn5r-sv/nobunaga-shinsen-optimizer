// 基準(bench-v0.1-baseline)との同一性: 現行エンジンが基準と同じ試合結果を出すこと(性能比較・探索比較の前提)
const E = require('../src/engine.js'); let fail = 0;
const chk = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); if (!ok) fail++; };
const fx = E.makeFixture('medium'), c = () => E.prepare(fx, fx.enemies[0], fx.enemies[1], E.makeRules());
for (const [n, cs, w] of [[100, 2160898852, '17/0/83'], [1000, 2142859613, '169/0/831'], [10000, 1811755141, '1726/6/8268']]) {
  const a = E.runTrials(c(), 42, 0, n, E.newAcc()); chk(`P01 medium ${n}: checksum/勝敗が基準と一致`, a.cs === cs && a.w.join('/') === w, `${a.cs} ${a.w.join('/')}`);
}
(async () => {
  const r = await E.searchPipeline({ fixture: fx, evalFn: E.syncEvalFn(fx, E.makeRules()) });
  chk('P02 medium: 上位1位・件数が基準と一致', E.teamKey(r.top[0].team) === '0:40,43|1:39,42|29:48,52' && r.top[0].score.toFixed(1) === '97.2' && r.counts.battles === 8640, E.teamKey(r.top[0].team));
  console.log(fail ? fail + ' FAIL' : 'ALL PASS'); process.exit(fail ? 1 : 0);
})();
