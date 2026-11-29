/* 単体テスト(合成データ)。Node/ブラウザ共通。 */
(function (G) {
'use strict';
const E = G.ShinsenEngine || require('./engine.js');
const I = E._i;

// 検証用に手作りする最小フィクスチャ。tacs: 戦法配列(id=配列index)
function mini(tacs, gens) {
  const g = [];
  for (let i = 0; i < 6; i++) g.push(Object.assign({ id: i, type: 0, atk: 80, def: 70, int: 70, spd: 60 - i, troops: 5000, cost: 3, innate: 0 }, gens && gens[i]));
  const tactics = [{ id: 0, kind: 0, rate: 1, prep: 0, cd: 0, allowed: 15, fx: [], val: 0 }];
  for (const t of tacs) tactics.push(Object.assign({ prep: 0, cd: 0, allowed: 15, val: 0 }, t, { id: tactics.length }));
  return { generals: g, tactics, enemies: [], costLimit: 99 };
}
const TA = { u: [{ g: 0, t: [0, 0] }, { g: 1, t: [0, 0] }, { g: 2, t: [0, 0] }] };
const TB = { u: [{ g: 3, t: [0, 0] }, { g: 4, t: [0, 0] }, { g: 5, t: [0, 0] }] };
const quiet = () => E.makeRules({ rand: { mode: 'none' }, round: { at: 'none' } });

const tests = [];
const T = (name, fn) => tests.push({ name, fn });

T('固定seedで同一ログ(別seedは別ログ)', () => {
  const fx = E.makeFixture('medium'), c = E.prepare(fx, fx.enemies[0], fx.enemies[1], E.makeRules());
  const l1 = [], l2 = [], l3 = [];
  E.runBattle(c, 123, l1); E.runBattle(c, 123, l2); E.runBattle(c, 124, l3);
  if (JSON.stringify(l1) !== JSON.stringify(l2)) throw new Error('同seedでログ不一致');
  if (JSON.stringify(l1) === JSON.stringify(l3)) throw new Error('別seedでログ同一');
  return `ログ${l1.length}件`;
});
T('発動率0%は不発・100%は毎ターン発動', () => {
  let bad = 0, fires1 = 0;
  for (const rate of [0, 1]) {
    const fx = mini([{ kind: 1, rate, fx: [{ t: 'buff', tg: 'self', a: 0, v: 1, turns: 1 }] }], [{ innate: 1 }, , , { innate: 0 }]);
    const c = E.prepare(fx, TA, TB, E.makeRules());
    for (let s = 0; s < 30; s++) {
      const log = []; E.runBattle(c, s, log);
      const f = log.filter(x => x[2] === 1 && x[4] === 'buff').length;
      if (rate === 0 && f > 0) bad++;
      if (rate === 1) { fires1 += f; if (f === 0) bad++; }
    }
  }
  if (bad) throw new Error('不一致' + bad);
  return `rate1の発動計${fires1}`;
});
T('準備終了が戦闘終了後なら不発', () => {
  const fx = mini([{ kind: 2, rate: 1, prep: 2, fx: [{ t: 'buff', tg: 'self', a: 0, v: 1, turns: 1 }] }], [{ innate: 1 }]);
  const c = E.prepare(fx, TA, TB, E.makeRules({ maxTurns: 2 })); const log = []; E.runBattle(c, 1, log);
  const prep = log.filter(x => x[4] === 'prep').length, f = log.filter(x => x[4] === 'buff').length;
  if (!prep || f) throw new Error(`prep${prep} fire${f}`);
  return `準備開始${prep}・発動0`;
});
T('準備→次ターン発動/行動不能で準備中断', () => {
  // u0(最速)が全員スタン→敵の準備は中断され不発
  const fx = mini([{ kind: 1, rate: 1, fx: [{ t: 'state', tg: 'e3', s: 'stun', turns: 3 }] },
    { kind: 2, rate: 1, prep: 1, fx: [{ t: 'buff', tg: 'self', a: 0, v: 1, turns: 1 }] }],
  [{ innate: 1, spd: 99 }, , , { innate: 2 }, { innate: 2 }, { innate: 2 }]);
  const c = E.prepare(fx, TA, TB, E.makeRules({ maxTurns: 3 })); const log = []; E.runBattle(c, 5, log);
  const enemyActs = log.filter(x => x[1] >= 3 && (x[4] === 'atk' || x[4] === 'prep' || x[4] === 'buff')).length;
  const stunned = log.filter(x => x[4] === 'stunned').length;
  if (enemyActs || !stunned) throw new Error(`敵行動${enemyActs} stunned${stunned}`);
  return `行動不能ログ${stunned}件・敵の行動0`;
});
T('兵力0は行動しない/保存則/回復は負傷兵以下', () => {
  const fx = E.makeFixture('heavy'); let viol = 0, cons = 0, heal = 0;
  const c = E.prepare(fx, fx.enemies[0], fx.enemies[1], E.makeRules()), S = c.s;
  for (let s = 0; s < 400; s++) {
    E.runBattle(c, s, null); viol += S.viol;
    for (let u = 0; u < 6; u++) {
      if (S.troops[u] < 0) cons++;
      if (Math.abs(S.troops[u] + S.wounded[u] + S.dead[u] - S.t0[u]) > 1e-6) cons++;     // 兵数保存
      if (Math.abs((S.taken[u] - S.healed[u]) - (S.t0[u] - S.troops[u])) > 1e-6) cons++; // 被ダメ-回復=減少
      if (S.healed[u] > S.ew[u] + 1e-6) heal++;                                          // 回復<=発生した負傷
    }
  }
  if (viol || cons || heal) throw new Error(`viol${viol} cons${cons} heal${heal}`);
  return '400戦で違反0';
});
T('回復は負傷兵0なら0', () => {
  const fx = mini([{ kind: 1, rate: 1, fx: [{ t: 'heal', tg: 'self', c: 99 }] }], [{ innate: 1, spd: 99 }]);
  const c = E.prepare(fx, TA, TB, E.makeRules()); const log = []; E.runBattle(c, 3, log);
  const first = log.find(x => x[4] === 'heal');
  if (!first || first[6] !== 0) throw new Error('初回回復=' + (first && first[6]));
  return '初回回復量0';
});
T('付与時スナップショットと開戦前の順序', () => {
  const snap = { kind: 0, rate: 1, fx: [{ t: 'buff', tg: 'self', a: 0, ref: 0, f: 0.5, turns: 99 }] };
  const plus = { kind: 0, rate: 1, fx: [{ t: 'buff', tg: 'aAll', a: 0, v: 100, turns: 99 }] };
  const run = (g0, g1, holder) => { // u0, u1 の固有戦法。snap保持者の付与値を返す
    const fx = mini([snap, plus], [{ innate: g0 }, { innate: g1 }]);
    const c = E.prepare(fx, TA, TB, E.makeRules({ maxTurns: 0 })); E.runBattle(c, 1, null);
    for (let j = holder * 10; j < holder * 10 + 10; j++) if (c.s.bAttr[j] === 0 && c.s.bKey[j] === 1 * 4 + 0 + 1) return c.s.bAmt[j];
    return null;
  };
  const a = run(1, 2, 0), b = run(2, 1, 1); // a: 先にsnap(u0)→後で+100(u1)
  if (a !== 40) throw new Error('先判定の参照値=' + a + '(期待40)');
  if (b !== 90) throw new Error('後判定の参照値=' + b + '(期待90)');
  return `先=${a} 後=${b}`;
});
T('持続ターン(付与ターン+n-1まで有効)', () => {
  const fx = mini([{ kind: 1, rate: 1, cd: 99, fx: [{ t: 'buff', tg: 'self', a: 0, v: 50, turns: 2 }] }], [{ innate: 1 }]);
  const c = E.prepare(fx, TA, TB, E.makeRules({ maxTurns: 1 })); E.runBattle(c, 1, null);
  const e = (t) => I.effAttr(c.s, 0, 0, t);
  if (e(1) !== 130 || e(2) !== 130 || e(3) !== 80) throw new Error([e(1), e(2), e(3)].join());
  return 't1,t2有効/t3失効';
});
T('休養型回復は付与時の値を保持', () => {
  const fx = mini([{ kind: 1, rate: 1, fx: [{ t: 'rest', tg: 'self', c: 0.5, turns: 3 }] }], [{ innate: 1, spd: 99 }]);
  const c = E.prepare(fx, TA, TB, E.makeRules({ maxTurns: 1 })); E.runBattle(c, 1, null);
  const want = Math.floor(0.5 * (1.02 * 70 + 0.1 * 5000));
  let got = null; for (let j = 0; j < 10; j++) if (c.s.bAttr[j] === I.A_REGEN) got = c.s.bAmt[j];
  if (got !== want) throw new Error(got + ' vs ' + want);
  return `snapshot=${got}`;
});
T('兵種相性 1.125/0.875(乱数・丸めなし)', () => {
  const rules = quiet();
  const fx = mini([], [{ type: 0 }, , , { type: 1 }]); // 足軽→騎兵
  const c = E.prepare(fx, TA, TB, rules); c.s.troops.set(c.s.t0);
  const rng = () => 0.5;
  const fxN = mini([], [{ type: 0 }, , , { type: 0 }]), cN = E.prepare(fxN, TA, TB, rules); cN.s.troops.set(cN.s.t0);
  const neutral = I.dmg(cN.s, rules, 0, 3, 0, 1, rng, 1), adv = I.dmg(c.s, rules, 0, 3, 0, 1, rng, 1), dis = I.dmg(c.s, rules, 3, 0, 0, 1, rng, 1);
  if (Math.abs(adv / neutral - 1.125) > 1e-9 || Math.abs(dis / neutral - 0.875) > 1e-9) throw new Error([neutral, adv, dis].join());
  return `中立${neutral.toFixed(1)} 有利${adv.toFixed(1)} 不利${dis.toFixed(1)}`;
});
T('モデルA/Bの式(手計算一致)', () => {
  const fx = mini([], [{ atk: 100, troops: 1000 }, , , { def: 60, troops: 1000 }]);
  const mk = (pm) => { const r = E.makeRules({ rand: { mode: 'none' }, round: { at: 'none' }, physModel: pm }); const c = E.prepare(fx, TA, TB, r); c.s.troops.set(c.s.t0); return I.dmg(c.s, r, 0, 3, 0, 1, () => .5, 1); };
  const A = mk('A'), B = mk('B');
  if (Math.abs(A - (1.37 * 40 + 0.037 * 1000 + 175)) > 1e-9) throw new Error('A=' + A);
  if (Math.abs(B - (18.75 + 0.037 * 1000 + 1.37 * 40)) > 1e-9) throw new Error('B=' + B);
  return `A=${A.toFixed(2)} B=${B.toFixed(2)}`;
});
T('集計モードと詳細ログモードの結果一致', () => {
  const fx = E.makeFixture('heavy'), c = E.prepare(fx, fx.enemies[1], fx.enemies[2], E.makeRules());
  for (let s = 0; s < 60; s++) {
    E.runBattle(c, s, null); const a = [c.s.winner, c.s.cs, c.s.events];
    E.runBattle(c, s, []); const b = [c.s.winner, c.s.cs, c.s.events];
    if (a.join() !== b.join()) throw new Error('seed' + s);
  }
  return '60戦一致';
});
T('Worker数(試行分割)に依らず集計一致', () => {
  const fx = E.makeFixture('medium'), c = E.prepare(fx, fx.enemies[0], fx.enemies[2], E.makeRules());
  const whole = E.runTrials(c, 42, 0, 1000, E.newAcc());
  for (const parts of [2, 3, 4]) {
    const m = E.newAcc(); let from = 0;
    for (let p = 0; p < parts; p++) { const to = p === parts - 1 ? 1000 : from + Math.floor(1000 / parts); E.mergeAcc(m, E.runTrials(E.prepare(fx, fx.enemies[0], fx.enemies[2], E.makeRules()), 42, from, to, E.newAcc())); from = to; }
    if (m.cs !== whole.cs || m.w.join() !== whole.w.join() || m.ev !== whole.ev) throw new Error(parts + '分割で不一致');
  }
  return `勝/敗/分=${whole.w.join('/')} checksum=${whole.cs}`;
});
T('未実装効果は「非対応」として集計に出る', () => {
  const fx = mini([{ kind: 1, rate: 1, fx: [{ t: 'unsup', tg: 'self' }] }], [{ innate: 1 }]);
  const acc = E.runTrials(E.prepare(fx, TA, TB, E.makeRules()), 1, 0, 10, E.newAcc());
  if (!(acc.unsup > 0)) throw new Error('unsup=' + acc.unsup);
  return `非対応発動${acc.unsup}回`;
});
T('非合法編成は候補に混入しない', () => {
  const fx = E.makeFixture('light'); const cons = { costLimit: 9, banned: [5], locked: [1] };
  const legalOne = E.genCandidates(fx, 1, 1, { costLimit: 9 })[0];
  const cases = [
    ['武将重複', { u: [{ g: 0, t: [30, 31] }, { g: 0, t: [32, 33] }, { g: 1, t: [34, 35] }] }],
    ['コスト超過', { u: [{ g: 0, t: [30, 31] }, { g: 1, t: [32, 33] }, { g: 2, t: [34, 35] }] }, { costLimit: 1 }],
    ['禁止枠', Object.assign({}, legalOne, { u: [{ g: 5, t: legalOne.u[0].t }, legalOne.u[1], legalOne.u[2]] }), { banned: [5], costLimit: 99 }],
    ['固定枠未使用', legalOne, { locked: [29], costLimit: 99 }],
    ['戦法重複(部隊内)', { u: [{ g: 0, t: [30, 31] }, { g: 1, t: [30, 33] }, { g: 2, t: [34, 35] }] }, { costLimit: 99 }],
    ['追加戦法として不正', { u: [{ g: 0, t: [3, 31] }, { g: 1, t: [32, 33] }, { g: 2, t: [34, 35] }] }, { costLimit: 99 }],
    ['所持外戦法', legalOne, { ownedTactics: [30], costLimit: 99 }],
  ];
  for (const [name, team, c] of cases) if (!E.isLegal(fx, team, c || {})) throw new Error('通過した: ' + name);
  const bad = E.genCandidates(fx, 800, 3, cons).filter(t => E.isLegal(fx, t, cons)).length;
  if (bad) throw new Error('生成物に非合法' + bad);
  // 兵種適性外
  const fx2 = E.makeFixture('light'); let tid = -1; for (let i = 30; i < 60; i++) if (fx2.tactics[i].allowed !== 15) { tid = i; break; }
  const g = fx2.generals.find(x => !(fx2.tactics[tid].allowed & (1 << x.type)));
  if (g) { const r = E.isLegal(fx2, { u: [{ g: g.id, t: [tid, tid === 59 ? 58 : tid + 1] }, { g: (g.id + 1) % 30, t: [31 === tid ? 40 : 31, 41] }, { g: (g.id + 2) % 30, t: [42, 43] }] }, { costLimit: 99 }); if (!r) throw new Error('適性外が通過'); }
  return '7+1ケース拒否・生成800件すべて合法';
});
T('探索パイプラインが完走し件数が仕様通り', async () => {
  const fx = E.makeFixture('light');
  const r = await E.searchPipeline({ fixture: fx, evalFn: E.syncEvalFn(fx, E.makeRules()), params: { nGen: 300, keep: 20, s1Trials: 4, s2Top: 5, s2Trials: 8 } });
  if (r.top.length !== 5 || r.counts.stage1 !== 20) throw new Error(JSON.stringify(r.counts));
  return `battles=${r.counts.battles}`;
});

async function run(onEach) {
  const out = [];
  for (const t of tests) {
    const t0 = E.now(); let r;
    try { const d = await t.fn(); r = { name: t.name, ok: true, detail: String(d || ''), ms: Math.round(E.now() - t0) }; }
    catch (e) { r = { name: t.name, ok: false, detail: String(e && e.message || e), ms: Math.round(E.now() - t0) }; }
    out.push(r); if (onEach) onEach(r);
  }
  return out;
}
const API = { run, count: tests.length };
G.ShinsenTests = API;
if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
