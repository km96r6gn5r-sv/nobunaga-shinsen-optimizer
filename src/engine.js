/* 真戦 編成最適化エンジン bench-v0.1
 * 合成データ(synthetic-v1)による性能検証用コア。実ゲームの式の再現を主張しない。
 * 未確認の係数はすべて DEFAULT_RULES / LEDGER に集約し、差し替え可能。 */
(function (G) {
'use strict';
const ENGINE_VERSION = 'bench-v0.1', FIXTURE_VERSION = 'synthetic-v1';
const now = (typeof performance !== 'undefined' && performance.now) ? () => performance.now()
  : () => Number(process.hrtime.bigint()) / 1e6;

/* ---------- 乱数 ---------- */
function hash32(a, b) {
  let h = (a ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (b >>> 0), 0x85ebca6b); h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; return h >>> 0;
}
function mulberry(seed) {
  let s = seed >>> 0;
  return function () {
    s = (s + 0x6D2B79F5) >>> 0; let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------- 根拠台帳(v0.2) と暫定ルール ---------- */
const SRC = {
  compat: 'sanguo-zhi.com/entry/heishu-aisho-keisu-jissoku (2026/7/11, 22戦)',
  floor: 'sanguo-zhi.com/entry/damage-01 (2026/7/5-7更新, 約990戦)',
  modelA: 'note.com/nobunaga_shinsen/n/ned2ac663bf01 (2026/4/14 公開部分)',
  injury: 'sanguo-zhi.com/entry/damage-02 (2026/7/7)',
};
const T3 = '第三者実測', AS = '設計上の仮定', UN = '未確認';
function L(id, value, tier, source, cond, note) {
  return { status: tier === T3 ? 'measured-unverified' : tier === AS ? 'assumption' : 'unverified', verified: false, id, value, tier, region: '日本(記事の対象版・地域は未確認)', version: '未確認', source, surveyed: '2026-11-29', condition: cond, note: note || '' };
}
const LEDGER = [
  L('compat.adv', 1.125, T3, SRC.compat, '中立比・バフなし', '公式値ではない。バフ併用/地域/版差は未確認'),
  L('compat.dis', 0.875, T3, SRC.compat, '中立比・バフなし', '同上'),
  L('compat.onStrat', false, UN, '-', '計略への兵種相性適用', '未確認のため既定は適用しない'),
  L('modelA.kAttr', 1.37, T3, SRC.modelA, '簡易近似', '近似式。適用範囲未検証'),
  L('modelA.kTroops', 0.037, T3, SRC.modelA, '簡易近似', ''),
  L('modelA.c', 175, T3, SRC.modelA, '簡易近似', '最低保証ではない(v0.2)'),
  L('modelB.floorN', 18.75, T3, SRC.floor, '兵1000・通常攻撃', '1点のみ。兵力依存は線形と仮定(AS)'),
  L('modelB.floorT', 20.5, T3, SRC.floor, '兵1000・兵刃戦法(倍率前)', '1点のみ。線形と仮定(AS)'),
  L('modelB.kTroops/kAttr', '0.037/1.37', AS, '-', 'モデルAの係数を構造確認用に流用', '未解明。要フィッティング'),
  L('modelS1(計略).*', 'kInt1.2/kTroops0.03/c0', AS, '-', '計略専用モデルの置き場', '数値は合成の仮置き。三國志の係数を確定値にしない(v0.2)'),
  L('rand.amp', 0.045, T3, SRC.floor, '約±4〜5%', '分布・加算/乗算は未確認。mul/add/none切替可'),
  L('round.at', 'final', AS, '-', '丸め時点', '切替可'),
  L('stack', 'add', AS, '-', '同種バフの合成方式', '効果ごとに異なる可能性。add/mul切替可'),
  L('injury.instantDead', 0.104, T3, SRC.injury, '即時戦死率(負傷89.6%)', '別推定あり。条件依存'),
  L('injury.woundDecay', 0, UN, '-', '負傷→戦死の経時変化', '変化の存在のみ報告。既定0'),
  L('heal.kInt/kTroops', '1.02/0.10', T3, SRC.injury, '回復=率×(1.02×知略+兵力関数)', '兵力関数は低兵力帯のみ。参照兵力(自/対象)は未確認→発動者の現在兵力と仮定'),
  L('turn.max', 8, AS, '-', '標準模擬戦', ''),
  L('turn.order', 'speed降順・同値はスロット順', AS, '-', '行動順', '速度同値・割込は未確認'),
  L('duration', 'exp=付与ターン+n-1', AS, '-', '持続ターンの数え方', '未確認'),
  L('prebattle.order', '戦法枠(固有→追加1→追加2)×武将順', AS, '-', '開戦前効果の判定順', '付与時スナップショットで参照(v0.2黒田官兵衛例の構造)'),
  L('objective.draw', 'troops', AS, '-', '探索スコア上の引分の価値(勝1/敗0/引分=残存兵力比。half=0.5も選択可)', 'ゲームの勝敗ルールではなく採点方針。v0.1の「引分の価値」を可変にした'),
  L('win', '大将兵力0で終了/8T終了で引分', AS, '-', '勝敗', '例外・同時処理は未確認'),
];
const DEFAULT_RULES = {
  maxTurns: 8, physModel: 'B', stratModel: 'S1',
  compat: { adv: 1.125, dis: 0.875, onStrat: false },
  rand: { mode: 'mul', amp: 0.045, abs: 8 },
  round: { mode: 'floor', at: 'final' },
  stack: 'add',
  injury: { instantDead: 0.104, woundDecay: 0, end: null },
  heal: { kInt: 1.02, kTroops: 0.10, curve: null },
  level: { mode: 'none', points: [] },
  order: 'slot',
  modelA: { kAttr: 1.37, kTroops: 0.037, c: 175 },
  modelB: { floorN: 18.75, floorT: 20.5, floorRef: 1000, floorMin: 0, kTroops: 0.037, kAttr: 1.37 },
  modelS1: { kInt: 1.2, kTroops: 0.03, c: 0 },
  objective: { draw: 'troops' },
};
function mergeDeep(a, b) {
  if (!b) return a;
  const o = Array.isArray(a) ? a.slice() : Object.assign({}, a);
  for (const k in b) o[k] = (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] && typeof a[k] === 'object') ? mergeDeep(a[k], b[k]) : b[k];
  return o;
}
function makeRules(over) { return mergeDeep(DEFAULT_RULES, over); }

/* ---------- 定数 ---------- */
const A_ATK = 0, A_DEF = 1, A_INT = 2, A_SPD = 3, A_DEALT = 4, A_TAKEN = 5, A_REGEN = 6, A_STUN = 7, A_DISARM = 8, A_SILENCE = 9, A_RATE = 10, A_DODGE = 11, A_DOT = 12, A_NEXT = 13, A_DEALT_P = 14, A_DEALT_S = 15, A_TAKEN_P = 16, A_TAKEN_S = 17; // 13〜17: 研究モード用(次の被ダメージ軽減・兵刃/計略別の与被ダメージ補正) // 11/12: 研究モード用の候補効果(回避・継続ダメージ)
const STATE = { stun: A_STUN, disarm: A_DISARM, silence: A_SILENCE };
const K_PASSIVE = 0, K_ACTIVE = 1, K_PREP = 2, K_PURSUIT = 3, K_TURN = 4; // K_TURN: 毎ターン自身の行動前に判定(研究モード用)
const NB = 10; // 1武将あたりのバフ枠

/* ---------- 戦闘状態 ---------- */
function newState() {
  return {
    troops: new Float64Array(6), wounded: new Float64Array(6), dead: new Float64Array(6),
    dealt: new Float64Array(6), taken: new Float64Array(6), healed: new Float64Array(6), ew: new Float64Array(6),
    t0: new Float64Array(6), base: new Float64Array(24), type: new Int8Array(6), level: new Float64Array(6),
    bAttr: new Int8Array(6 * NB), bKey: new Int32Array(6 * NB), bAmt: new Float64Array(6 * NB), bExp: new Int16Array(6 * NB), bFrom: new Int16Array(6 * NB), bSrc: new Int8Array(6 * NB), lastTgt: new Int8Array(6), hasDodge: false, hasDot: false, hasNext: false, hasKindPct: false, noConsume: false,
    bStk: new Int8Array(6 * NB), tl: new Uint8Array(36), didNormal: new Int8Array(6), hitNormal: new Int8Array(6), flag: new Uint8Array(6), once: new Uint8Array(18), depth: 0, depthCut: 0, evp: null, sets: null,
    prep: new Int8Array(18), cd: new Int8Array(18), ord: new Int8Array(6), tt: new Int8Array(6), tmp: new Int8Array(6),
    events: 0, unsup: 0, viol: 0, winner: 2, turns: 0, cs: 0,
  };
}
function effAttr(S, u, a, turn) {
  let v = S.base[u * 4 + a];
  for (let j = u * NB, e = j + NB; j < e; j++) if (S.bAttr[j] === a && S.bExp[j] >= turn) v += S.bAmt[j];
  return v;
}
function pct(S, R, u, a, turn) {
  let s = 0, p = 1;
  const mul = R.stack === 'mul';
  for (let j = u * NB, e = j + NB; j < e; j++) if (S.bAttr[j] === a && S.bExp[j] >= turn) { if (mul) p *= 1 + S.bAmt[j]; else s += S.bAmt[j]; }
  return mul ? p - 1 : s;
}
function hasState(S, u, a, turn) {
  for (let j = u * NB, e = j + NB; j < e; j++) if (S.bAttr[j] === a && S.bExp[j] >= turn) return true;
  return false;
}
function applyBuff(S, u, key, attr, amt, exp, turn, from, src) {
  let slot = -1, free = -1, minK = -1, minE = 1e9;
  for (let k = u * NB, e = k + NB; k < e; k++) {
    if (S.bKey[k] === key && S.bAttr[k] === attr) { slot = k; break; }
    if (S.bExp[k] < turn) { if (free < 0) free = k; } else if (S.bExp[k] < minE) { minE = S.bExp[k]; minK = k; }
  }
  if (slot < 0) slot = free >= 0 ? free : minK;
  S.bKey[slot] = key; S.bAttr[slot] = attr; S.bAmt[slot] = amt; S.bExp[slot] = exp; S.bFrom[slot] = from || 0; S.bSrc[slot] = src == null ? -1 : src; if (attr >= A_DODGE) { if (attr === A_DODGE) S.hasDodge = true; else if (attr === A_DOT) S.hasDot = true; else if (attr === A_NEXT) S.hasNext = true; else if (attr >= A_DEALT_P) S.hasKindPct = true; } S.bStk[slot] = 1;
}
function levelMult(R, L) { // 武将レベルによる属性項の補正。level未指定/modeがnoneなら1(基準と同一)
  if (!L || !R.level || R.level.mode !== 'linear' || !R.level.points.length) return 1;
  const p = R.level.points; if (L <= p[0][0]) return p[0][1]; if (L >= p[p.length - 1][0]) return p[p.length - 1][1];
  for (let i = 1; i < p.length; i++) if (L <= p[i][0]) return p[i - 1][1] + (p[i][1] - p[i - 1][1]) * (L - p[i - 1][0]) / (p[i][0] - p[i - 1][0]);
  return 1;
}
function healTroops(R, T) { // 回復式の兵力項。curve指定時は折れ線補間(最終点より先は外挿しない)、無ければ基準の線形
  const c = R.heal.curve; if (!c || !c.length) return R.heal.kTroops * T;
  if (T <= c[0][0]) return c[0][1] * (c[0][0] ? T / c[0][0] : 1); if (T >= c[c.length - 1][0]) return c[c.length - 1][1];
  for (let i = 1; i < c.length; i++) if (T <= c[i][0]) return c[i - 1][1] + (c[i][1] - c[i - 1][1]) * (T - c[i - 1][0]) / (c[i][0] - c[i - 1][0]);
  return 0;
}
function rnd(R, x) { return R.round.mode === 'floor' ? Math.floor(x) : R.round.mode === 'round' ? Math.round(x) : x; }

/* kind: 0=通常攻撃 1=兵刃戦法 2=計略 */
function dmg(S, R, src, dst, kind, coef, rng, turn) {
  const tr = S.troops[src];
  let base;
  if (kind === 2) {
    const m = R.modelS1;
    base = m.kInt * (effAttr(S, src, A_INT, turn) - effAttr(S, dst, A_INT, turn)) + m.kTroops * tr + m.c;
  } else {
    const diff = effAttr(S, src, A_ATK, turn) - effAttr(S, dst, A_DEF, turn);
    const lm = R.level.mode === 'none' ? 1 : levelMult(R, S.level[src]);
    if (R.physModel === 'A') { const m = R.modelA; base = m.kAttr * diff * lm + m.kTroops * tr + m.c; }
    else { const m = R.modelB; let fl = (kind === 0 ? m.floorN : m.floorT) * tr / m.floorRef; if (kind === 0 && m.floorMin && fl < m.floorMin) fl = m.floorMin; base = fl + Math.max(0, m.kTroops * tr + m.kAttr * diff * lm); }
  }
  if (base < 0) base = 0;
  if (R.round.at === 'base+final') base = rnd(R, base);
  let d = base * coef * (1 + pct(S, R, src, A_DEALT, turn)) * (1 + pct(S, R, dst, A_TAKEN, turn));
  if (S.hasKindPct) { const ph = kind !== 2; d *= (1 + pct(S, R, src, ph ? A_DEALT_P : A_DEALT_S, turn)) * (1 + pct(S, R, dst, ph ? A_TAKEN_P : A_TAKEN_S, turn)); } // 兵刃/計略別の補正は別係数として乗算(合成順は未確認の仮定)
  if (S.hasNext && !S.noConsume) for (let j = dst * NB, e = j + NB; j < e; j++) if (S.bAttr[j] === A_NEXT && S.bExp[j] >= turn) { d *= 1 + S.bAmt[j]; S.bExp[j] = -1; break; } // 次の被ダメージ軽減: 1回で消費
  if (kind !== 2 || R.compat.onStrat) {
    const ts = S.type[src], td = S.type[dst];
    if (td === (ts + 1) % 4) d *= R.compat.adv; else if (ts === (td + 1) % 4) d *= R.compat.dis;
  }
  if (R.rand.mode === 'mul') d *= 1 + (rng() * 2 - 1) * R.rand.amp;
  else if (R.rand.mode === 'add') d += (rng() * 2 - 1) * R.rand.abs;
  if (R.round.at !== 'none') d = rnd(R, d);
  return d < 0 ? 0 : d;
}
function applyDamage(S, R, src, dst, d) {
  const L = d > S.troops[dst] ? S.troops[dst] : d;
  S.troops[dst] -= L;
  const dd = Math.round(L * R.injury.instantDead);
  S.dead[dst] += dd; S.wounded[dst] += L - dd; S.ew[dst] += L - dd;
  S.dealt[src] += L; S.taken[dst] += L;
  return L;
}
function doHeal(S, t, amount) {
  let h = Math.floor(amount); if (h > S.wounded[t]) h = S.wounded[t]; if (h < 0) h = 0;
  S.wounded[t] -= h; S.troops[t] += h; S.healed[t] += h; return h;
}
function dodged(S, t, turn, rng) { // 回避(候補): 有効な回避率の合計で判定。回避率が無ければ乱数を消費しない(既定の結果は不変)
  if (!S.hasDodge) return false; let c = 0; for (let j = t * NB, e = j + NB; j < e; j++) if (S.bAttr[j] === A_DODGE && S.bExp[j] >= turn && S.bFrom[j] <= turn) c += S.bAmt[j];
  return c > 0 && rng() < c;
}
function pickTargets(S, u, tg, rng) {
  const side = u < 3 ? 0 : 3, foe = u < 3 ? 3 : 0;
  let n = 0;
  if (tg === 'self') { S.tt[0] = u; return 1; }
  if (tg === 'evA' || tg === 'evB') { const x = S.evp ? (tg === 'evA' ? S.evp.a : S.evp.b) : -1; if (x >= 0 && S.troops[x] > 0) { S.tt[0] = x; return 1; } return 0; } // イベントの当事者(対象集合)
  if (tg.length > 4 && tg.charCodeAt(3) === 58 && tg.startsWith('set:')) { const arr = S.sets && S.sets[tg.slice(4)]; let m = 0; if (arr) for (const x of arr) if (S.troops[x] > 0) S.tt[m++] = x; return m; } // 保存済みの対象集合
  if (tg === 'same') { const x = S.lastTgt[u]; if (x >= 0 && S.troops[x] > 0) { S.tt[0] = x; return 1; } return 0; } // 直前の通常攻撃の対象(候補)
  const lo = (tg[0] === 'a') ? side : foe;
  for (let i = lo; i < lo + 3; i++) if (S.troops[i] > 0) S.tmp[n++] = i;
  if (n === 0) return 0;
  if (tg === 'e3' || tg === 'aAll') { for (let i = 0; i < n; i++) S.tt[i] = S.tmp[i]; return n; }
  if (tg === 'e1' || tg === 'a1') { S.tt[0] = S.tmp[(rng() * n) | 0]; return 1; }
  if (tg === 'e2' || tg === 'a2') {
    if (n <= 2) { for (let i = 0; i < n; i++) S.tt[i] = S.tmp[i]; return n; }
    const x = (rng() * 3) | 0; let y = (rng() * 2) | 0; if (y >= x) y++;
    S.tt[0] = S.tmp[x]; S.tt[1] = S.tmp[y]; return 2;
  }
  return 0;
}
function over(S) { return S.troops[0] <= 0 || S.troops[3] <= 0; }

function fire(S, ctx, u, tac, turn, rng, log) {
  const R = ctx.rules, prevSets = S.sets; S.sets = null; // 対象集合は1回の発動の中だけ有効
  if (S.troops[u] <= 0) S.viol++;
  for (let i = 0; i < tac.fx.length; i++) {
    const e = tac.fx[i]; S.events++;
    const key = tac.id * 4 + i + 1;
    if (e.t === 'unsup') { S.unsup++; if (log) log.push([turn, u, tac.id, i, 'unsup', [], 0]); continue; }
    const c = (e.cc != null && (u === 0 || u === 3)) ? e.cc : e.c; // 大将技: 大将(0/3番)のときだけ倍率を置換(候補)
    const n = pickTargets(S, u, e.allp && rng() < e.allp ? 'aAll' : e.tg, rng); // allp: 全体になる確率(候補)
    if (e.save) (S.sets || (S.sets = {}))[e.save] = Array.prototype.slice.call(S.tt, 0, e.saveFirst ? Math.min(1, n) : n); // saveFirst: 最初の対象だけを保存(初撃の対象)
    for (let j = 0; j < n; j++) {
      const t = S.tt[j]; let val = 0;
      if (S.troops[t] <= 0 && e.t !== 'buff' && e.t !== 'state' && e.t !== 'rate' && e.t !== 'rest') continue;
      switch (e.t) {
        case 'phys': case 'strat':
          if (S.hasDodge && dodged(S, t, turn, rng)) { val = 0; break; }
          val = applyDamage(S, R, u, t, dmg(S, R, u, t, e.t === 'phys' ? 1 : 2, c, rng, turn)); if (ctx.hasEvents && val > 0) emit(S, ctx, 'damage-taken', t, u, val, e.t === 'phys' ? 1 : 2, rng, log, turn); break;
        case 'dot': { // 継続ダメージ(候補): 付与時に1回分を計算して固定(スナップショット)、各ターン終了時に与える
          S.noConsume = true; const amt = dmg(S, R, u, t, e.dk === 'phys' ? 1 : 2, c, rng, turn); S.noConsume = false; val = amt;
          applyBuff(S, t, key, A_DOT, amt, turn + e.turns - 1, turn, 0, u); break; }
        case 'heal':
          { const amt = c * (R.heal.kInt * effAttr(S, u, A_INT, turn) + healTroops(R, S.troops[u])); val = doHeal(S, t, amt); if (ctx.hasEvents) emit(S, ctx, 'heal-executed', u, t, val, Math.floor(amt) - val, rng, log, turn); } break;
        case 'rest': { // 休養型: 付与時の値をスナップショット
          val = Math.floor(c * (R.heal.kInt * effAttr(S, u, A_INT, turn) + healTroops(R, S.troops[u])));
          applyBuff(S, t, key, A_REGEN, val, e.from ? e.from + e.turns - 1 : turn + e.turns - 1, turn, e.from || 0); break; } // from: 開始ターン(候補)
        case 'buff':
          val = e.ref != null ? e.f * effAttr(S, u, e.ref, turn) : e.v; // ref: 付与時スナップショット
          applyBuff(S, t, key, e.a, val, e.turns >= 99 ? 99 : turn + e.turns - 1, turn); break;
        case 'threshold-loss': { const k = u * 6 + t; if (!S.tl[k] && S.troops[t] / S.t0[t] < e.th) { S.tl[k] = 1; val = applyDamage(S, R, u, t, Math.floor(rng() * e.mx * S.t0[t])); } break; } // 閾値を初めて下回った敵に最大兵力の0〜mx(研究用)
        case 'flag': S.flag[t] = 1; val = 1; break; // 条件成立の記録(例: 敵総兵力が初めて閾値を下回った)
        case 'stack': { // スタックする能力低下: 1層ごとに付与時の基礎値のv倍(負)。最大max層、再付与で層が増え期間は更新
          const per = S.base[t * 4 + e.a] * e.v, exp = e.turns >= 99 ? 99 : turn + e.turns - 1; let k = -1;
          for (let q = t * NB, z = q + NB; q < z; q++) if (S.bKey[q] === key && S.bAttr[q] === e.a && S.bExp[q] >= turn) { k = q; break; }
          if (k >= 0) { if (S.bStk[k] < e.max) S.bStk[k]++; S.bAmt[k] = per * S.bStk[k]; S.bExp[k] = exp; val = S.bStk[k]; } else { applyBuff(S, t, key, e.a, per, exp, turn); val = 1; } break; }
        case 'statpct': val = S.base[t * 4 + e.a] * e.v; applyBuff(S, t, key, e.a, val, e.turns >= 99 ? 99 : turn + e.turns - 1, turn); break; // 能力のv倍(%補正)を付与時に固定
        case 'next': val = e.v; applyBuff(S, t, key, A_NEXT, e.v, e.turns >= 99 ? 99 : turn + e.turns - 1, turn); break; // 次の被ダメージだけ軽減(消費型)
        case 'loss': { // 直接の兵力損失(負傷配分は通常のダメージと同じ)。of: max=最大兵力のpct / heal=直前の実回復量のpct(上限capOwn×自軍最大兵力) / randmax=最大兵力の0〜pct
          let amt = e.of === 'heal' ? Math.min(e.pct * (S.evp ? S.evp.c : 0), (e.capOwn || 1) * S.t0[u]) : e.of === 'randmax' ? rng() * e.pct * S.t0[t] : e.pct * S.t0[t];
          val = applyDamage(S, R, u, t, Math.floor(amt)); break; }
        case 'state': val = 1; applyBuff(S, t, key, STATE[e.s], 1, turn + e.turns - 1, turn); break;
        case 'rate': val = e.v; applyBuff(S, t, key, A_RATE, e.v, turn + e.turns - 1, turn); break;
      }
      if (log) log.push([turn, u, tac.id, i, e.t, t, val]);
    }
  }
  S.sets = prevSets;
}
// イベントの発行(研究モード): 所有者を番号順・枠順に走査して反応を決定的に処理。連鎖は reactionDepth(既定2)で打ち切り
function emit(S, ctx, ev, a, b, c, d, rng, log, turn) {
  if (S.depth >= (ctx.rules.reactionDepth == null ? 2 : ctx.rules.reactionDepth)) { S.depthCut++; return; }
  S.depth++; const sv = S.evp; S.evp = { a, b, c, d, turn };
  for (let u = 0; u < 6; u++) {
    const rs = ctx.react[u]; if (!rs || S.troops[u] <= 0) continue;
    for (let k = 0; k < rs.length; k++) {
      const r = rs[k]; if (r.ev !== ev) continue;
      if (r.scope === 'self' ? a !== u : r.scope === 'side' ? (a < 3) !== (u < 3) : r.scope === 'srcself' ? b !== u : false) continue;
      if (r.startTurn && turn < r.startTurn) continue; if (r.needFlag && !S.flag[u]) continue; if (r.once && S.once[u * 3 + r.slot]) continue;
      if (r.kindOnly != null && d !== r.kindOnly) continue; if (r.requireHit && !c) continue;
      if (r.cond && !r.cond(S, u)) continue;
      const ch = (r.chanceCmd !== undefined && (u === 0 || u === 3)) ? r.chanceCmd : r.chance;
      if (ch != null && !(rng() < ch)) continue;
      if (r.once) S.once[u * 3 + r.slot] = 1;
      fire(S, ctx, u, r.def, turn, rng, log); if (log) log.push([turn, u, r.def.id, -1, 'react:' + ev, a, 0]);
    }
  }
  S.depth--; S.evp = sv;
}
function tacRate(S, u, tac, turn) {
  let r = tac.rate; if (tac.rateCmd !== undefined && (u === 0 || u === 3)) r = tac.rateCmd; // rateCmd: 大将時の発動率(候補。未指定なら通常と同じ)
  for (let j = u * NB, e = j + NB; j < e; j++) if (S.bAttr[j] === A_RATE && S.bExp[j] >= turn) r += S.bAmt[j];
  return r < 0 ? 0 : r > 1 ? 1 : r;
}

function prepare(fixture, teamA, teamB, rules) {
  const ctx = { fixture, rules: rules || DEFAULT_RULES, units: [], s: newState() };
  const S = ctx.s; let i = 0;
  for (const team of [teamA, teamB]) for (const s of team.u) {
    const g = fixture.generals[s.g];
    ctx.units.push({ tacs: [fixture.tactics[g.innate], fixture.tactics[s.t[0]], fixture.tactics[s.t[1]]] }); if (ctx.units[ctx.units.length - 1].tacs.some(t => t.kind === K_TURN)) ctx.hasTurn = true;
    { const u = ctx.units.length - 1, tc = ctx.units[u].tacs; tc.forEach((t, sl) => { if (t.fx && t.fx.some(e => e.tg === 'same')) ctx.track = true; if (t.reacts && t.reacts.length) { (ctx.react || (ctx.react = []))[u] = ctx.react[u] || []; t.reacts.forEach((r, k) => ctx.react[u].push(Object.assign({}, r, { slot: sl, def: { id: t.id + 1000 * (k + 1), fx: r.fx, name: t.name } }))); ctx.hasEvents = true; ctx.track = true; } }); }
    S.t0[i] = g.troops; S.type[i] = g.type; S.level[i] = g.level || 0;
    S.base[i * 4] = g.atk; S.base[i * 4 + 1] = g.def; S.base[i * 4 + 2] = g.int; S.base[i * 4 + 3] = g.spd; i++;
  }
  return ctx;
}

function runBattle(ctx, seed, log) {
  const R = ctx.rules, S = ctx.s, U = ctx.units, rng = mulberry(seed);
  for (let i = 0; i < 6; i++) { S.troops[i] = S.t0[i]; S.wounded[i] = 0; S.dead[i] = 0; S.dealt[i] = 0; S.taken[i] = 0; S.healed[i] = 0; S.ew[i] = 0; }
  S.bExp.fill(-1); S.bAttr.fill(-1); S.bKey.fill(0); S.bAmt.fill(0); S.prep.fill(0); S.cd.fill(0); S.bFrom.fill(0); S.bSrc.fill(-1); S.lastTgt.fill(-1); S.hasDodge = false; S.hasDot = false;
  S.hasNext = false; S.hasKindPct = false; S.depth = 0; S.depthCut = 0; S.evp = null; S.sets = null;
  if (ctx.track || ctx.hasEvents) { S.bStk.fill(0); S.tl.fill(0); S.didNormal.fill(0); S.hitNormal.fill(0); S.flag.fill(0); S.once.fill(0); }
  S.events = 0; S.unsup = 0; S.viol = 0; S.winner = 2; S.turns = 0;
  // 開戦前: 戦法枠(固有→追加1→追加2) × 武将順。付与時スナップショットで参照
  if (R.order === 'command-first') { // 候補ルール: 指揮(cmd)の戦法を先に、次にそれ以外の開戦前戦法
    for (const pass of [true, false]) for (let s = 0; s < 3; s++) for (let u = 0; u < 6; u++) { const tac = U[u].tacs[s]; if (tac.kind === K_PASSIVE && !!tac.cmd === pass) fire(S, ctx, u, tac, 0, rng, log); }
  } else for (let s = 0; s < 3; s++) for (let u = 0; u < 6; u++) {
    const tac = U[u].tacs[s]; if (tac.kind === K_PASSIVE) fire(S, ctx, u, tac, 0, rng, log);
  }
  let t = 1;
  for (; t <= R.maxTurns && !over(S); t++) {
    S.turns = t;
    if (ctx.hasEvents) emit(S, ctx, 'turn-start', -1, -1, 0, 0, rng, log, t);
    // 行動順: 速度降順、同値はスロット順(仮定)
    let n = 0;
    for (let u = 0; u < 6; u++) if (S.troops[u] > 0) {
      const sp = effAttr(S, u, A_SPD, t); let j = n++;
      while (j > 0 && effAttr(S, S.ord[j - 1], A_SPD, t) < sp) { S.ord[j] = S.ord[j - 1]; j--; }
      S.ord[j] = u;
    }
    for (let oi = 0; oi < n && !over(S); oi++) {
      const u = S.ord[oi]; if (S.troops[u] <= 0) continue;
      const tacs = U[u].tacs;
      if (hasState(S, u, A_STUN, t)) { S.prep[u * 3] = S.prep[u * 3 + 1] = S.prep[u * 3 + 2] = 0; if (log) log.push([t, u, -1, -1, 'stunned', -1, 0]); continue; }
      const silenced = hasState(S, u, A_SILENCE, t);
      if (ctx.track) { S.didNormal[u] = 0; S.hitNormal[u] = 0; S.lastTgt[u] = -1; } // 行動ごとに通常攻撃の記録と「同一対象」を初期化(前ターンの対象を持ち越さない)
      if (ctx.hasEvents && !over(S)) emit(S, ctx, 'before-action', u, -1, 0, 0, rng, log, t);
      if (ctx.hasTurn) for (let s = 0; s < 3 && !over(S); s++) { const tac = tacs[s]; if (tac.kind === K_TURN && rng() < tacRate(S, u, tac, t)) fire(S, ctx, u, tac, t, rng, log); } // 毎ターン行動前(候補)
      for (let s = 0; s < 3 && !over(S); s++) {
        const tac = tacs[s], k = u * 3 + s;
        if (tac.kind === K_PASSIVE || tac.kind === K_PURSUIT || tac.kind === K_TURN) continue;
        if (S.prep[k] > 0) { if (--S.prep[k] === 0) { fire(S, ctx, u, tac, t, rng, log); S.cd[k] = tac.cd; } continue; }
        if (S.cd[k] > 0) { S.cd[k]--; continue; }
        if (silenced) continue;
        if (rng() < tacRate(S, u, tac, t)) {
          if (tac.kind === K_PREP) { S.prep[k] = tac.prep; if (log) log.push([t, u, tac.id, -1, 'prep', -1, tac.prep]); }
          else { fire(S, ctx, u, tac, t, rng, log); S.cd[k] = tac.cd; }
        }
      }
      if (over(S)) break;
      if (!hasState(S, u, A_DISARM, t)) { // 通常攻撃
        if (pickTargets(S, u, 'e1', rng) === 1) {
          const tg = S.tt[0]; const dg = S.hasDodge && dodged(S, tg, t, rng); if (ctx.track) { S.lastTgt[u] = tg; S.didNormal[u] = 1; S.hitNormal[u] = dg ? 0 : 1; }
          const L = dg ? 0 : applyDamage(S, R, u, tg, dmg(S, R, u, tg, 0, 1, rng, t));
          if (log) log.push([t, u, -1, -1, 'atk', tg, L]);
          if (ctx.hasEvents && !over(S)) { if (!dg && L > 0) emit(S, ctx, 'damage-taken', tg, u, L, 0, rng, log, t); emit(S, ctx, 'normal-done', u, tg, dg ? 0 : 1, 0, rng, log, t); }
        }
      }
      for (let s = 0; s < 3 && !over(S); s++) { // 追撃
        const tac = tacs[s], k = u * 3 + s;
        if (tac.kind !== K_PURSUIT) continue;
        if (S.cd[k] > 0) { S.cd[k]--; continue; }
        if (silenced) continue;
        if (rng() < tacRate(S, u, tac, t)) { fire(S, ctx, u, tac, t, rng, log); S.cd[k] = tac.cd; }
      }
      if (ctx.hasEvents && !over(S)) { emit(S, ctx, 'after-action', u, -1, 0, 0, rng, log, t); if (u === 0 || u === 3) emit(S, ctx, 'commander-action-end', u, -1, 0, 0, rng, log, t); }
    }
    // ターン終了: 休養型回復・負傷の経時変化
    for (let u = 0; u < 6; u++) {
      if (S.troops[u] <= 0) continue;
      for (let j = u * NB, e = j + NB; j < e; j++) if (S.bAttr[j] === A_REGEN && S.bExp[j] >= t && S.bFrom[j] <= t) {
        const h = doHeal(S, u, S.bAmt[j]); if (log && h) log.push([t, u, -1, -1, 'regen', u, h]);
      }
      if (R.injury.woundDecay > 0) { const d = Math.floor(S.wounded[u] * R.injury.woundDecay); S.wounded[u] -= d; S.dead[u] += d; }
    }
    if (S.hasDot) for (let u = 0; u < 6; u++) { // 継続ダメージ(候補): ターン終了時に付与時の値を与える
      for (let j = u * NB, e = j + NB; j < e; j++) if (S.bAttr[j] === A_DOT && S.bExp[j] >= t && S.troops[u] > 0) { const L = applyDamage(S, R, S.bSrc[j], u, Math.min(S.bAmt[j], S.troops[u])); if (log && L) log.push([t, S.bSrc[j], -1, -1, 'dot', u, L]); }
    }
    if (ctx.hasEvents && !over(S)) emit(S, ctx, 'turn-end', -1, -1, 0, 0, rng, log, t);
  }
  const a = S.troops[0] <= 0, b = S.troops[3] <= 0;
  S.winner = (a && b) ? 2 : a ? 1 : b ? 0 : 2;
  if (R.injury.end) { // 候補: 終戦時に負傷兵の一部が戦死へ移る(勝敗別の率)。兵力(生存)は変えず、負傷/戦死の内訳だけが変わる
    for (let u = 0; u < 6; u++) { const mine = u < 3 ? 0 : 1, res = S.winner === 2 ? 'draw' : S.winner === mine ? 'win' : 'loss', f = R.injury.end[res] || 0, d = Math.floor(S.wounded[u] * f); S.wounded[u] -= d; S.dead[u] += d; }
  }
  let h = S.winner * 31 + S.turns;
  for (let i = 0; i < 6; i++) { h = hash32(h, S.troops[i] | 0); h = hash32(h, S.wounded[i] | 0); h = hash32(h, S.dead[i] | 0); }
  S.cs = hash32(h, S.events);
  return S.winner;
}

/* ---------- 試行集計 ---------- */
function newAcc() { return { n: 0, w: [0, 0, 0], cs: 0, ev: 0, unsup: 0, fracA: 0, val: 0 }; }
function mergeAcc(a, b) {
  a.n += b.n; for (let i = 0; i < 3; i++) a.w[i] += b.w[i];
  a.cs = (a.cs + b.cs) >>> 0; a.ev += b.ev; a.unsup += b.unsup; a.fracA += b.fracA; a.val += b.val; return a;
}
function addTrial(acc, S, R) {
  acc.n++; acc.w[S.winner]++; acc.cs = (acc.cs + S.cs) >>> 0; acc.ev += S.events; acc.unsup += S.unsup;
  const ta = S.troops[0] + S.troops[1] + S.troops[2], tb = S.troops[3] + S.troops[4] + S.troops[5];
  acc.fracA += ta / (S.t0[0] + S.t0[1] + S.t0[2]);
  // 目的関数上の1試行の価値: 勝1/敗0/引分は設定(half=0.5, troops=残存兵力比)。ゲーム内ルールではなく採点方針
  const ok = R && R.objective && R.objective.kind; // 評価目的(採点方針): 既定(無指定/win)は従来どおり
  if (ok === 'firepower') { acc.val += 1 - tb / (S.t0[3] + S.t0[4] + S.t0[5]); return; } // 与ダメージ重視: 敵の兵力を減らした割合
  if (ok === 'durability') { acc.val += ta / (S.t0[0] + S.t0[1] + S.t0[2]); return; }   // 耐久重視: 自軍の残存兵力割合
  acc.val += S.winner === 0 ? 1 : S.winner === 1 ? 0 : (R && R.objective && R.objective.draw === 'half' ? 0.5 : (ta + tb > 0 ? ta / (ta + tb) : 0.5));
}
function mkCtl(o) {
  return Object.assign({ sliceMs: 30, yield: null, cancelled: () => false, onProgress: null, last: now() }, o || {});
}
// ctl.check(): 時間予算を超えたらyieldして中断判定。true=中断
async function ctlStep(ctl) {
  if (!ctl) return false;
  const t = now();
  if (t - ctl.last < ctl.sliceMs) return false;
  if (ctl.yield) await ctl.yield();
  ctl.last = now();
  return ctl.cancelled();
}
function runTrials(ctx, seed, from, to, acc) {
  for (let i = from; i < to; i++) { runBattle(ctx, hash32(seed, i), null); addTrial(acc, ctx.s, ctx.rules); }
  return acc;
}
async function runTrialsAsync(ctx, seed, from, to, acc, ctl) {
  for (let i = from; i < to; i++) {
    runBattle(ctx, hash32(seed, i), null); addTrial(acc, ctx.s, ctx.rules);
    if ((i & 15) === 15) {
      if (await ctlStep(ctl)) return { acc, cancelled: true };
      if (ctl && ctl.onProgress) ctl.onProgress(acc.n);
    }
  }
  return { acc, cancelled: false };
}

/* ---------- 合成フィクスチャ ---------- */
const WL = { light: 1, medium: 2, heavy: 3 };
const TGT_N = { e1: 1, e2: 2, e3: 3, self: 1, a1: 1, aAll: 3 };
function makeFixture(workload, worldSeed) {
  const W = WL[workload]; if (!W) throw new Error('workload: ' + workload);
  const ws = worldSeed || 0; // 0/未指定=基準(bench-v0.1)と同一の世界。>0で別の合成世界(過剰適合の確認用)
  const rg = mulberry(ws ? hash32(20261129, ws) : 20261129), rt = mulberry(ws ? hash32(hash32(20261130, ws), W) : hash32(20261130, W));
  const ri = (lo, hi, r) => lo + Math.floor(r() * (hi - lo + 1));
  const generals = [];
  for (let i = 0; i < 30; i++) generals.push({ id: i, name: 'G' + (i < 10 ? '0' : '') + i, type: Math.floor(rg() * 4),
    atk: ri(55, 100, rg), def: ri(55, 100, rg), int: ri(40, 100, rg), spd: ri(30, 90, rg), troops: ri(6000, 10000, rg), cost: 2 + Math.floor(rg() * 3), innate: i });
  const tactics = [];
  const pickW = (arr) => { let x = rt(), s = 0; for (const [v, w] of arr) { s += w; if (x < s) return v; } return arr[arr.length - 1][0]; };
  for (let id = 0; id < 60; id++) {
    const x = rt(); const kind = x < 0.3 ? K_PASSIVE : x < 0.7 ? K_ACTIVE : x < 0.9 ? K_PREP : K_PURSUIT;
    const tac = { id, kind, rate: 1, prep: 0, cd: 0, allowed: 15, fx: [], val: 0 };
    if (kind === K_ACTIVE) tac.rate = 0.3 + 0.2 * rt();
    if (kind === K_PREP) { tac.rate = 0.5 + 0.3 * rt(); tac.prep = 1; }
    if (kind === K_PURSUIT) tac.rate = 0.2 + 0.2 * rt();
    if (kind !== K_PASSIVE) tac.cd = rt() < 0.3 ? 1 : 0;
    if (id >= 30) { let m = 0; while (((m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1) + ((m >> 3) & 1)) < 2) m = 1 + Math.floor(rt() * 15); tac.allowed = m; }
    const nfx = 1 + Math.floor(rt() * W);
    for (let k = 0; k < nfx; k++) {
      let e;
      if (kind === K_PASSIVE) {
        const y = rt();
        if (y < 0.3) e = { t: 'buff', tg: 'aAll', a: 0, ref: 0, f: 0.1, turns: 99 };
        else if (y < 0.55) e = { t: 'buff', tg: pickW([['aAll', .5], ['self', .3], ['a1', .2]]), a: ri(0, 3, rt), v: ri(6, 18, rt), turns: 99 };
        else if (y < 0.75) e = { t: 'buff', tg: 'aAll', a: A_DEALT, v: 0.05 + 0.1 * rt(), turns: 99 };
        else if (y < 0.9) e = { t: 'buff', tg: 'e3', a: ri(0, 1, rt), v: -ri(5, 14, rt), turns: 99 };
        else e = { t: 'rate', tg: 'aAll', v: 0.04, turns: 99 };
      } else {
        const ty = pickW([['phys', .4], ['strat', .25], ['heal', .1], ['rest', .07], ['buff', .08], ['state', .06], ['rate', .04]]);
        if (ty === 'phys' || ty === 'strat') {
          const tg = pickW([['e1', .5], ['e2', .3], ['e3', .2]]);
          const c = tg === 'e1' ? 1.2 + .8 * rt() : tg === 'e2' ? .9 + .6 * rt() : .6 + .4 * rt();
          e = { t: ty, tg, c: +c.toFixed(3) };
        } else if (ty === 'heal') e = { t: 'heal', tg: pickW([['a1', .6], ['aAll', .4]]), c: +(.4 + .5 * rt()).toFixed(3) };
        else if (ty === 'rest') e = { t: 'rest', tg: pickW([['a1', .5], ['aAll', .5]]), c: +(.2 + .3 * rt()).toFixed(3), turns: 2 + Math.floor(rt() * 2) };
        else if (ty === 'buff') e = rt() < .5 ? { t: 'buff', tg: 'aAll', a: ri(0, 3, rt), v: ri(8, 20, rt), turns: 2 + Math.floor(rt() * 2) }
          : { t: 'buff', tg: 'e3', a: ri(0, 1, rt), v: -ri(8, 18, rt), turns: 2 };
        else if (ty === 'state') e = { t: 'state', tg: pickW([['e1', .6], ['e2', .4]]), s: pickW([['stun', .4], ['disarm', .35], ['silence', .25]]), turns: 1 + Math.floor(rt() * 2) };
        else e = { t: 'rate', tg: 'aAll', v: 0.08, turns: 2 };
      }
      tac.fx.push(e);
    }
    let v = 0;
    for (const e of tac.fx) {
      const w = (e.t === 'phys' || e.t === 'strat') ? e.c * TGT_N[e.tg] : e.t === 'heal' ? 0.5 * e.c * TGT_N[e.tg] : e.t === 'rest' ? 0.4 * e.c * e.turns * TGT_N[e.tg]
        : e.t === 'state' ? 0.8 * TGT_N[e.tg] : e.t === 'rate' ? 0.3 : 0.4;
      v += w;
    }
    tac.val = v * (kind === K_PASSIVE ? 1 : tac.rate * (kind === K_PREP ? 0.9 : 1));
    tactics.push(tac);
  }
  const fx = { version: FIXTURE_VERSION, workload, worldSeed: ws, generals, tactics, enemies: [], costLimit: 9 };
  fx.enemies = genCandidates(fx, 3, ws ? hash32(999, ws) : 999, { costLimit: 9 });
  return fx;
}

/* ---------- 合法性・候補生成 ---------- */
function isLegal(fx, team, cons) {
  cons = cons || {};
  if (!team || team.u.length !== 3) return '3名でない';
  const gs = new Set(), ts = new Set(); let cost = 0;
  for (const s of team.u) {
    if (gs.has(s.g)) return '武将重複'; gs.add(s.g);
    const g = fx.generals[s.g]; if (!g) return '未所持/不明な武将';
    if (cons.banned && cons.banned.includes(s.g)) return '禁止枠';
    cost += g.cost;
    if (ts.has(g.innate)) return '戦法重複'; ts.add(g.innate);
    if (s.t[0] === s.t[1]) return '追加戦法重複';
    for (const tid of s.t) {
      const t = fx.tactics[tid];
      if (!t || (t.innateOnly === undefined ? tid < 30 : t.innateOnly)) return '追加戦法として不正';
      if (ts.has(tid)) return '戦法重複(部隊内)'; ts.add(tid);
      if (!(t.allowed & (1 << g.type))) return '兵種適性外';
      if (cons.ownedTactics && !cons.ownedTactics.includes(tid)) return '所持外戦法';
    }
  }
  if (cost > (cons.costLimit != null ? cons.costLimit : fx.costLimit)) return 'コスト超過';
  if (cons.locked) for (const l of cons.locked) if (!gs.has(l)) return '固定枠未使用';
  if (cons.commander != null && team.u[0].g !== cons.commander) return '大将固定違反';
  if (cons.troopTypes && !team.u.every(s => cons.troopTypes.includes(fx.generals[s.g].type))) return '兵種指定外';
  if (cons.requiredTactics || cons.bannedTactics) { const all = new Set(); for (const s of team.u) { all.add(fx.generals[s.g].innate); all.add(s.t[0]); all.add(s.t[1]); }
    if (cons.bannedTactics) for (const b of cons.bannedTactics) if (all.has(b)) return '使用禁止戦法';
    if (cons.requiredTactics) for (const r of cons.requiredTactics) if (!all.has(r)) return '必須戦法未使用'; }
  if (cons.extra) { const e = cons.extra(team, fx); if (e) return e; }
  return null;
}
function teamKey(team) { return team.u.map(s => s.g + ':' + s.t[0] + ',' + s.t[1]).join('|'); }
function canon(u) { // 副将順と追加戦法順を正規化(合成データの仮定。実ゲームでは順序が意味を持つ可能性: 未解決)
  const t = u.map(s => ({ g: s.g, t: s.t.slice().sort((a, b) => a - b) }));
  const dep = t.slice(1).sort((a, b) => a.g - b.g); return { u: [t[0], dep[0], dep[1]] };
}
function extraTacticIds(fx) { return fx.tactics.filter(t => t.innateOnly === undefined ? t.id >= 30 : !t.innateOnly).map(t => t.id); }
// 編成を作れるだけの所持があるかの事前確認。足りなければ理由を返し、候補生成・探索はこれで即座に打ち切る(所持不足での無限ループ防止)
function feasibility(fx, cons, pools) {
  cons = cons || {}; const banned = new Set(cons.banned || []), locked = cons.locked || [];
  const gp = ((pools && pools.gen) || fx.generals.map(g => g.id)).filter(g => fx.generals[g] && !banned.has(g));
  let tp = ((pools && pools.tac) || extraTacticIds(fx)).filter(t => fx.tactics[t]); if (cons.ownedTactics) tp = tp.filter(t => cons.ownedTactics.includes(t));
  const info = { generals: new Set([...gp, ...locked]).size, tactics: tp.length, needGenerals: 3, needTactics: 6 };
  const no = (reason) => Object.assign({ ok: false, reason }, info);
  if (locked.length > 3) return no(`固定枠が4名以上です(最大3名)`);
  if (new Set(locked).size !== locked.length) return no('固定枠に同じ武将が重複しています');
  if (locked.some(l => !fx.generals[l] || banned.has(l))) return no('固定枠に未所持または禁止枠の武将が含まれています');
  if (info.generals < 3) return no(`武将が足りません(必要3名、利用可能${info.generals}名)`);
  if (tp.length < 6) return no(`追加戦法が足りません(必要6種、利用可能${tp.length}種)`);
  const lim = cons.costLimit != null ? cons.costLimit : fx.costLimit, costs = gp.filter(g => !locked.includes(g)).map(g => fx.generals[g].cost).sort((a, b) => a - b);
  const min = locked.reduce((a, l) => a + fx.generals[l].cost, 0) + costs.slice(0, 3 - locked.length).reduce((a, b) => a + b, 0);
  if (min > lim) return no(`コスト上限${lim}内に3名を選べません(最小${min})`);
  return Object.assign({ ok: true, reason: '' }, info);
}
function genCandidates(fx, n, seed, cons, pools) {
  if (!feasibility(fx, cons, pools).ok) return []; // 所持不足なら生成しない(下の while が終わらなくなるのを防ぐ)
  const rng = mulberry(hash32(seed, 77));
  const gp = (pools && pools.gen) || fx.generals.map(g => g.id), tp = (pools && pools.tac) || extraTacticIds(fx);
  const out = [], seen = new Set(); let tries = 0, max = Math.max(n * 40, 3000);
  while (out.length < n && tries++ < max) {
    const g3 = ((cons && cons.locked) || []).slice(0, 3); if (cons && cons.commander != null) { const ix = g3.indexOf(cons.commander); if (ix > 0) g3.splice(ix, 1); if (ix !== 0) g3.unshift(cons.commander); } for (let k = 0; g3.length < 3 && k < 200; k++) { const g = gp[(rng() * gp.length) | 0]; if (!g3.includes(g)) g3.push(g); } if (g3.length < 3) continue;
    const t6 = (cons && cons.requiredTactics ? cons.requiredTactics.filter(x => tp.includes(x)) : []).slice(0, 6); for (let k = 0; t6.length < 6 && k < 400; k++) { const t = tp[(rng() * tp.length) | 0]; if (!t6.includes(t)) t6.push(t); } if (t6.length < 6) continue; if (cons && cons.requiredTactics) for (let k = 5; k > 0; k--) { const j = (rng() * (k + 1)) | 0; const x = t6[k]; t6[k] = t6[j]; t6[j] = x; }
    const team = canon([0, 1, 2].map(i => ({ g: g3[i], t: [t6[2 * i], t6[2 * i + 1]] })));
    if (isLegal(fx, team, cons)) continue;
    const k = teamKey(team); if (seen.has(k)) continue; seen.add(k); out.push(team);
  }
  return out;
}
function enumerateCandidates(fx, genIds, tacIds, cons) {
  const out = [];
  const pairs = (arr) => { const r = []; for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) r.push([arr[i], arr[j]]); return r; };
  for (const cap of genIds) {
    const rest = genIds.filter(g => g !== cap);
    for (const [d1, d2] of pairs(rest)) {
      const gl = [cap, d1, d2];
      for (const p0 of pairs(tacIds)) {
        const r1 = tacIds.filter(x => !p0.includes(x));
        for (const p1 of pairs(r1)) {
          const r2 = r1.filter(x => !p1.includes(x));
          for (const p2 of pairs(r2)) {
            const team = canon([{ g: gl[0], t: p0 }, { g: gl[1], t: p1 }, { g: gl[2], t: p2 }]);
            if (!isLegal(fx, team, cons)) out.push(team);
          }
        }
      }
    }
  }
  const seen = new Set(); return out.filter(t => { const k = teamKey(t); if (seen.has(k)) return false; seen.add(k); return true; });
}
function lightScore(fx, team) {
  let s = 0;
  for (const u of team.u) {
    const g = fx.generals[u.g];
    s += 0.01 * (g.atk + g.def + g.int + g.spd * 0.5) + 0.0002 * g.troops;
    s += fx.tactics[g.innate].val + fx.tactics[u.t[0]].val + fx.tactics[u.t[1]].val;
  }
  const kinds = new Set(); // 役割の多様性
  for (const u of team.u) for (const tid of [fx.generals[u.g].innate, u.t[0], u.t[1]]) for (const e of fx.tactics[tid].fx) kinds.add(e.t);
  return s + 0.4 * kinds.size;
}

/* ---------- 評価・探索パイプライン ---------- */
function ci95(scorePct, n) { const p = scorePct / 100; return 1.96 * Math.sqrt(Math.max(p * (1 - p), 1e-9) / n) * 100; }
async function evalBlock(fx, rules, cands, enemies, trials, seedBase, ctl, out) {
  out = out || [];
  for (let ci = 0; ci < cands.length; ci++) {
    const per = [], tot = newAcc();
    for (let ei = 0; ei < enemies.length; ei++) {
      const ctx = prepare(fx, cands[ci], enemies[ei], rules), acc = newAcc(), sb = hash32(seedBase, ei);
      const r = await runTrialsAsync(ctx, sb, 0, trials, acc, null);
      per.push(100 * acc.val / acc.n); mergeAcc(tot, acc);
      if (await ctlStep(ctl)) return out;
    }
    const stab = rules && rules.objective && rules.objective.kind === 'stability'; // 安定性重視: 平均と最悪相手の平均(採点方針)
    out[ci] = { n: tot.n, w: tot.w.slice(), score: stab ? 0.5 * (100 * tot.val / tot.n) + 0.5 * Math.min(...per) : 100 * tot.val / tot.n, per, worst: Math.min(...per), fracA: tot.fracA / tot.n, ev: tot.ev };
    if (ctl && ctl.onProgress) ctl.onProgress(ci + 1);
  }
  return out;
}
// 逐次淘汰パイプライン。evalFn(cands,enemies,trials,seedBase)->Promise<result[]>
async function searchPipeline(o) {
  const st = [], T = () => now();
  const P = Object.assign({ nGen: 1500, keep: 100, explore: 0.2, s1Trials: 16, s2Top: 10, s2Trials: 128, seed: 42, cons: {}, pools: null }, o.params);
  const fx = o.fixture, enemies = o.enemies || fx.enemies;
  let t = T();
  const all = genCandidates(fx, P.nGen, P.seed, P.cons, P.pools);
  st.push({ name: '候補生成', ms: T() - t, n: all.length }); t = T();
  if (!all.length) return { top: [], stages: st, counts: { generated: 0, stage1: 0, stage2: 0, battles: 0 }, evaluated: [], stage1: [], error: 'infeasible', reason: feasibility(fx, P.cons, P.pools).reason || '合法な編成を作れませんでした' };
  const sc = all.map((c, i) => ({ c, i, s: lightScore(fx, c) })).sort((a, b) => b.s - a.s || a.i - b.i);
  const nEx = Math.round(P.keep * P.explore), nTop = P.keep - nEx;
  const chosen = sc.slice(0, nTop), rest = sc.slice(nTop), rr = mulberry(hash32(P.seed, 5));
  for (let i = 0; i < nEx && rest.length; i++) chosen.push(rest.splice((rr() * rest.length) | 0, 1)[0]);
  st.push({ name: '簡易採点・枠選抜', ms: T() - t, n: chosen.length }); t = T();
  if (o.onStage) o.onStage('stage1');
  const c1 = chosen.map(x => x.c);
  const r1 = await o.evalFn(c1, enemies, P.s1Trials, hash32(P.seed, 1));
  const done1 = r1.every(x => x) ;
  st.push({ name: '段階1(少数試行)', ms: T() - t, n: c1.length, battles: c1.length * enemies.length * P.s1Trials }); t = T();
  const ord = c1.map((c, i) => ({ c, r: r1[i], i })).filter(x => x.r).sort((a, b) => b.r.score - a.r.score || b.r.worst - a.r.worst || a.i - b.i);
  const top = ord.slice(0, P.s2Top);
  if (o.onStage) o.onStage('stage2');
  let r2 = [];
  if (done1 && !(o.cancelled && o.cancelled())) r2 = await o.evalFn(top.map(x => x.c), enemies, P.s2Trials, hash32(P.seed, 2));
  st.push({ name: '段階2(精査)', ms: T() - t, n: top.length, battles: top.length * enemies.length * P.s2Trials });
  const final = top.map((x, i) => r2[i] ? { team: x.c, score: r2[i].score, worst: r2[i].worst, per: r2[i].per, n: r2[i].n, ci: ci95(r2[i].score, r2[i].n), s1: x.r.score, fracA: r2[i].fracA } : { team: x.c, score: x.r.score, worst: x.r.worst, per: x.r.per, n: x.r.n, ci: ci95(x.r.score, x.r.n), s1: x.r.score, provisional: true });
  final.sort((a, b) => b.score - a.score);
  const battles = st.reduce((s, x) => s + (x.battles || 0), 0);
  return { top: final, stages: st, counts: { generated: all.length, stage1: c1.length, stage2: top.length, battles }, evaluated: c1, stage1: ord };
}
// 同期評価(Node/テスト用)
function syncEvalFn(fx, rules) { return (c, e, n, sb) => evalBlock(fx, rules, c, e, n, sb, null, []); }

/* ---------- 戦報比較用: 乱数・丸めなしの期待ダメージ ---------- */
// p: {atk,def,int,troops,srcType,dstType,kind(0通常/1兵刃戦法/2計略),coef,dealtPct,takenPct}  rules: 式のモデル選択に使う
function predictDamage(p, rules) {
  const R = mergeDeep(rules || DEFAULT_RULES, { rand: { mode: 'none' }, round: { at: 'none' } }), S = newState();
  S.base[0] = p.atk || 0; S.base[1] = 0; S.level[0] = p.level || 0; S.base[2] = p.int || 0; S.type[0] = p.srcType || 0;
  S.base[4 + 1] = p.def || 0; S.base[4 + 2] = p.dstInt || 0; S.type[1] = p.dstType != null ? p.dstType : (p.srcType || 0);
  S.troops[0] = p.troops; S.troops[1] = 1;
  S.bAttr.fill(-1); S.bExp.fill(-1);
  if (p.dealtPct) { S.bAttr[0] = A_DEALT; S.bAmt[0] = p.dealtPct; S.bExp[0] = 99; }
  if (p.takenPct) { S.bAttr[NB] = A_TAKEN; S.bAmt[NB] = p.takenPct; S.bExp[NB] = 99; }
  return dmg(S, R, 0, 1, p.kind || 0, p.coef == null ? 1 : p.coef, () => 0.5, 1);
}
function predictFloor(troops, kind, rules) { // 最低保証(床)の期待値。kind 0=通常攻撃 1=兵刃戦法(倍率前)
  const m = (rules || DEFAULT_RULES).modelB; let fl = (kind ? m.floorT : m.floorN) * troops / m.floorRef; if (!kind && m.floorMin && fl < m.floorMin) fl = m.floorMin; return fl;
}
function predictHeal(p, rules) { const R = rules || DEFAULT_RULES; return p.c * (R.heal.kInt * p.int + healTroops(R, p.troops)); } // 乱数・丸め・上限なしの回復量
// 計算式・パラメータの検証状況の集計。verifiedが0件なら「未検証の式を含む」を明示する
function formulaStatus(ledger) {
  ledger = ledger || LEDGER; const by = { verified: 0, 'measured-unverified': 0, assumption: 0, unverified: 0 };
  for (const e of ledger) by[e.verified ? 'verified' : e.status] = (by[e.verified ? 'verified' : e.status] || 0) + 1;
  return { counts: by, total: ledger.length, allVerified: by.verified === ledger.length,
    banner: by.verified === ledger.length ? '全パラメータ検証済み' : `未検証の式を含む（検証済み${by.verified}/${ledger.length}、第三者実測のみ${by['measured-unverified']}、仮定${by.assumption}、未確認${by.unverified}）。結果は実ゲームの予測として扱わないこと` };
}
/* ---------- 計算モデルの版管理(第2工程) ----------
 * v1-baseline: bench-v0.1/第1工程と同一(既定。過去の検証結果との互換のため変更しない)
 * v2-candidate: 公開実測(第1便)に基づく改善候補。すべて未検証で、既定にはしない。v1との比較で採否を判断する */
const SRC2 = { floor: 'public-evidence-1: floor-20260705(sanguo-zhi.com/entry/damage-01)', heal: 'public-evidence-1: heal-20260707(sanguo-zhi.com/entry/damage-02)', compat: 'public-evidence-1: compat-20260711', cmd: '指揮/受動の別(public-evidence-1の戦法種別)' };
function L2(id, value, tier, source, note) { return Object.assign(L(id, value, tier, source, 'v2-candidate', note), { modelSet: 'v2-candidate' }); }
const LEDGER_V2 = [
  L2('v2.modelB.floorMin', 11, T3, SRC2.floor, '通常攻撃の床の下限。「兵600以下で約11(範囲7〜14)」の報告のみ。現行の単純比例と食い違う可能性'),
  L2('v2.level.points', '[[25,0.9],[50,1.44]]', AS, SRC2.floor, '属性項のレベル補正。「20台≈0.9」「Lv50≈1.44」の2点のみ。20台=Lv25と仮置き、範囲外は端の値(外挿しない)。補正がかかる項は仮説'),
  L2('v2.heal.curve', '折れ線5点+原点', T3, SRC2.heal, '回復の兵力項。例(知略229・率66%)の5点から逆算。構造(率×(1.02×知略+兵力項))を仮定。最終点(5000)より先は外挿せず固定'),
  L2('v2.injury.end', '{loss:0.29, draw:0.42, win:0}', UN, SRC2.heal, '終戦時の負傷→戦死率。値の意味(誰にかかる率か)は未確認で仮置き。勝利側は未確認のため0'),
  L2('v2.order', 'command-first', AS, SRC2.cmd, '開戦前の処理順を「指揮→それ以外」とする候補。根拠は種別の存在のみで、順序の証拠は無い'),
  L2('v2.compat', '1.125/0.875(基準と同じ)', T3, SRC2.compat, '公開22点は基準値と±2%以内で整合。分母(著者予測/実測中立)で比が揺れるため変更しない'),
];
const MODEL_SETS = {
  'v1-baseline': { label: '基準(bench-v0.1 / 第1工程と同一)', overrides: {}, status: 'baseline' },
  'v2-candidate': { label: '改善候補(第2工程・未検証)', status: 'unverified-candidate',
    overrides: { modelB: { floorMin: 11 }, level: { mode: 'linear', points: [[25, 0.9], [50, 1.44]] },
      heal: { curve: [[0, 0], [261, 28.54], [1000, 102.78], [2000, 204.3], [3500, 284.6], [5000, 336.12]] }, injury: { end: { loss: 0.29, draw: 0.42, win: 0 } }, order: 'command-first' } },
};
function rulesFor(modelId, extra) { const m = MODEL_SETS[modelId]; if (!m) throw new Error('unknown model set: ' + modelId); return mergeDeep(mergeDeep(DEFAULT_RULES, m.overrides), extra); }
/* ---------- 公開 ---------- */
const E = { ENGINE_VERSION, FIXTURE_VERSION, LEDGER, DEFAULT_RULES, makeRules, hash32, mulberry, now, makeFixture, prepare, runBattle, runTrials, runTrialsAsync,
  LEDGER_V2, MODEL_SETS, rulesFor, predictFloor, predictHeal, newAcc, mergeAcc, mkCtl, feasibility, canon, predictDamage, formulaStatus, extraTacticIds, genCandidates, enumerateCandidates, isLegal, lightScore, evalBlock, searchPipeline, syncEvalFn, teamKey, ci95,
  _i: { dmg, effAttr, applyBuff, hasState, pct, A_ATK, A_DEF, A_INT, A_SPD, A_DEALT, A_TAKEN, A_REGEN, A_STUN, A_DODGE, A_DOT, A_NEXT, A_DEALT_P, A_DEALT_S, A_TAKEN_P, A_TAKEN_S, K_PASSIVE, K_ACTIVE, K_PREP, K_PURSUIT, K_TURN } };
G.ShinsenEngine = E;
if (typeof module !== 'undefined' && module.exports) module.exports = E;
})(typeof globalThis !== 'undefined' ? globalThis : this);
