// モデル比較: ①公開実測(参考)でのv1/v2の照合  ②合成世界での探索結果のモデル感度(v1とv2で上位がどれだけ変わるか)
const E = require('../src/engine.js'), S = require('../src/search2.js'), V = require('../src/evidence.js'), fs = require('fs');
const ev = JSON.parse(fs.readFileSync(__dirname + '/../data/public-evidence-1.json', 'utf8'));
(async () => {
  const out = { note: '参考照合(公開実測・第三者資料)と合成世界での感度。どちらも昇格ゲートには使われない', publicEvidence: V.compareModels(ev), sensitivity: [] };
  for (const w of [0, 1, 2, 3]) {
    const fx = E.makeFixture('medium', w), top = {};
    for (const m of ['v1-baseline', 'v2-candidate']) { const r = await S.runMethod(S.RECOMMENDED, { fx, enemies: fx.enemies, evalFn: E.syncEvalFn(fx, E.rulesFor(m)), budget: 25920, seed: 42 }); top[m] = r.top; }
    const noise = await S.runMethod(S.RECOMMENDED, { fx, enemies: fx.enemies, evalFn: E.syncEvalFn(fx, E.rulesFor('v1-baseline')), budget: 25920, seed: 43 }); // 同じモデルで探索seedだけ変えた場合(探索ノイズの目安)
    const k = (a) => new Set(a.map(t => E.teamKey(t.team))), a = k(top['v1-baseline']), b = k(top['v2-candidate']), nz = k(noise.top);
    const overlap = [...a].filter(x => b.has(x)).length;
    // v1の上位10をv2で評価し直したときの順位変化(モデルが変わると良い編成の評価がどれだけ動くか)
    const v1teams = top['v1-baseline'].map(t => t.team), s2 = await E.syncEvalFn(fx, E.rulesFor('v2-candidate'))(v1teams, fx.enemies, 128, 777), s1 = await E.syncEvalFn(fx, E.rulesFor('v1-baseline'))(v1teams, fx.enemies, 128, 777);
    out.sensitivity.push({ world: w, top10Overlap: overlap, v1VsV1OtherSeedOverlap: [...a].filter(x => nz.has(x)).length, sameTop1: E.teamKey(top['v1-baseline'][0].team) === E.teamKey(top['v2-candidate'][0].team), v1Top10MeanScoreUnderV1: +(s1.reduce((x, r) => x + r.score, 0) / s1.length).toFixed(2), v1Top10MeanScoreUnderV2: +(s2.reduce((x, r) => x + r.score, 0) / s2.length).toFixed(2) });
  }
  fs.writeFileSync(__dirname + '/../results/phase2/model-comparison.json', JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out.sensitivity)); console.log('LOO', JSON.stringify(out.publicEvidence.loo.rows.map(r => r.troops + ':' + r.errPct + '%')));
})();
