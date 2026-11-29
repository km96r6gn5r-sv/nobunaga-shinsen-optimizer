(function () {
'use strict';
const E = ShinsenEngine, $ = (id) => document.getElementById(id);
const records = [], logLines = [];
let pool = null, poolSpawnMs = null, cancelReq = false, running = false, tests = null;
const errors = []; let currentCase = null;
function recErr(e, where, extra) {
  const st = String((e && e.stack) || '');
  const o = Object.assign({ name: (e && e.name) || 'Error', message: String((e && e.message) || e), where: where || (e && e.where) || '', stack: st.split('\n').slice(0, 6).map(x => x.trim().slice(0, 160)).join(' | '), case: currentCase, at: new Date().toISOString() }, extra || {});
  errors.push(o); return o;
}
window.addEventListener('error', (ev) => { recErr(ev.error || { name: 'Error', message: ev.message }, `${ev.filename || ''}:${ev.lineno || 0}:${ev.colno || 0}`, { source: 'window.onerror' }); });
window.addEventListener('unhandledrejection', (ev) => { recErr(ev.reason || { name: 'UnhandledRejection', message: 'unknown' }, 'promise', { source: 'unhandledrejection' }); });
let abortAll = false, allMode = false; // 全部実行用: start()内でcancelReqが戻っても中断を保持する

/* ---------- ユーティリティ ---------- */
const median = (a) => { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const fmt = (x, d = 0) => x == null ? '-' : Number(x).toFixed(d);
function say(m) { const t = new Date().toLocaleTimeString('ja-JP'); logLines.push(t + ' ' + m); const el = $('log'); el.textContent = logLines.slice(-300).join('\n'); el.scrollTop = el.scrollHeight; }
function prog(done, total, label) { $('bar').style.width = (total ? Math.min(100, 100 * done / total) : 0) + '%'; $('plabel').textContent = label + (total ? ` ${done}/${total}` : ''); }
const lag = { max: 0, last: performance.now() };
setInterval(() => { const t = performance.now(); lag.max = Math.max(lag.max, t - lag.last - 50); lag.last = t; }, 50);
const cfg = () => ({
  workers: +$('workers').value, seed: +$('seed').value | 0, repeats: Math.max(1, +$('repeats').value | 0),
  wls: $('workload').value === 'all' ? ['light', 'medium', 'heavy'] : [$('workload').value],
  sizes: [...document.querySelectorAll('.sz:checked')].map(x => +x.value), mode: $('mode').value, cancelSec: Math.min(60, Math.max(1, +$('cancelSec').value || 3)),
  p5trials: Math.max(8, +$('p5trials').value | 0),
});
function deviceInfo() {
  const ua = navigator.userAgent;
  const os = (ua.match(/(iPhone OS|CPU OS|Android|Mac OS X|Windows NT|Linux)[ _\/]?([\d._]*)/) || [])[0] || 'unknown';
  const br = (ua.match(/(Version\/[\d.]+ .*Safari|CriOS\/[\d.]+|Chrome\/[\d.]+|Firefox\/[\d.]+|FxiOS\/[\d.]+)/) || [])[0] || 'unknown';
  return { device: $('device').value || '(未入力)', os: os.replace(/_/g, '.'), browser: br, ua, secureContext: window.isSecureContext, hardwareConcurrency: navigator.hardwareConcurrency || null,
    deviceMemoryGB: navigator.deviceMemory || null, charging: $('charging').value, lowPowerMode: $('lowpower').value, visibility: document.visibilityState,
    networkState: navigator.onLine ? 'online' : 'offline', screen: `${screen.width}x${screen.height}@${devicePixelRatio}` };
}
function heapMB() { return (performance.memory && performance.memory.usedJSHeapSize) ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null; }
function rec(o) {
  const c = cfg(), r = Object.assign({ engineVersion: E.ENGINE_VERSION, fixtureVersion: E.FIXTURE_VERSION }, deviceInfo(), { workers: c.workers, seed: c.seed,
    case: null, workload: null, requestedTrials: null, completedTrials: null, elapsedMs: null, throughput: null, cancelLatencyMs: null, reload: reloadFlag,
    checksum: null, notes: null, at: new Date().toISOString(), heapMB: heapMB(), uiLagMaxMs: Math.round(lag.max), execMode: pool ? pool.mode : null, effectiveWorkers: pool ? pool.n : null }, o);
  if (r.execMode === 'main-thread' && r.notes) r.notes = '[主スレッド実行(Worker不可)] ' + r.notes;
  if (r.execMode === 'main-thread' && /^(合格|目標付近|暫定合格)/.test(r.verdict || '')) r.verdict += '【主スレッド実行・参考】';
  records.push(r); renderRecords(); saveLocal(); return r;
}

/* ---------- Pool ---------- */
class PoolBase {
  constructor() { this.pend = new Map(); this.seq = 1; }
  call(i, cmd, args, onProg) { return new Promise((res, rej) => { const id = this.seq++; this.pend.set(id, { res, rej, onProg }); this._send(i, { id, cmd, args }); }); }
  _msg(m) {
    const p = this.pend.get(m.id); if (!p) return;
    if (m.type === 'progress') { p.onProg && p.onProg(m); return; }
    this.pend.delete(m.id);
    m.type === 'error' ? p.rej(Object.assign(new Error(m.error.message), { name: m.error.name, stack: m.error.stack, where: 'worker:' + m.error.cmd })) : p.res(m.result);
  }
}
class Pool extends PoolBase {
  constructor(n, kind) {
    super(); this.n = n; this.mode = kind; this.ws = [];
    const src = $('engine').textContent + '\n' + $('worker-src').textContent;
    this.url = kind === 'data' ? 'data:text/javascript;charset=utf-8,' + encodeURIComponent(src) : URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    for (let i = 0; i < n; i++) {
      const w = new Worker(this.url);
      w.onmessage = (e) => this._msg(e.data);
      w.onerror = (e) => { const o = recErr({ name: 'WorkerError', message: e.message || 'worker error(詳細なし)' }, `worker#${i}(${kind}) ${e.filename || ''}:${e.lineno || 0}:${e.colno || 0}`, { source: 'worker.onerror' }); say(`Workerエラー: ${o.message} @ ${o.where}`); for (const p of this.pend.values()) p.rej(Object.assign(new Error(o.message), { name: o.name, where: o.where })); this.pend.clear(); };
      this.ws.push(w);
    }
  }
  _send(i, m) { this.ws[i].postMessage(m); }
  cancel() { this.ws.forEach(w => w.postMessage({ cmd: 'cancel' })); }
  terminate() { this.ws.forEach(w => w.terminate()); if (this.mode === 'blob') URL.revokeObjectURL(this.url); }
}
// Workerが使えない環境(アプリ内WebView等)向けの退避。同じ処理を主スレッドで実行(30msごとにyield)。性能値は参考扱い
class LocalPool extends PoolBase {
  constructor() { super(); this.n = 1; this.mode = 'main-thread'; this.core = ShinsenWorkerCore((m) => this._msg(m)); }
  _send(i, m) { this.core(m); }
  cancel() { this.core({ cmd: 'cancel' }); }
  terminate() {}
}
const poolDiag = []; let forceLocal = false;
const withTimeout = (pr, ms, label) => Promise.race([pr, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error(label), { name: 'TimeoutError' })), ms))]);
async function getPool(n) {
  if (pool && pool.requested === n) return pool;
  if (pool) { pool.terminate(); pool = null; }
  const t = performance.now();
  if (!forceLocal) for (const kind of ['blob', 'data']) {
    let p = null; const t1 = performance.now();
    try {
      p = new Pool(n, kind); await Promise.all(p.ws.map((_, i) => withTimeout(p.call(i, 'ping', {}), 4000, 'Worker応答なし(ping 4秒)')));
      poolDiag.push({ kind, ok: true, n, ms: Math.round(performance.now() - t1) }); p.requested = n; pool = p; poolSpawnMs = performance.now() - t;
      say(`Worker(${kind}) ${n}個 起動 ${fmt(poolSpawnMs)}ms`); return pool;
    } catch (e) {
      const o = recErr(e, `Worker起動(${kind})`, { source: 'pool' }); poolDiag.push({ kind, ok: false, error: `${o.name}: ${o.message}` });
      try { p && p.terminate(); } catch (_) {} say(`Worker(${kind})の起動に失敗: ${o.name}: ${o.message}`);
    }
  }
  forceLocal = true; pool = new LocalPool(); pool.requested = n; if (!poolDiag.some(d => d.kind === 'main-thread')) poolDiag.push({ kind: 'main-thread', ok: true });
  say('Workerが使えないため主スレッド実行に切替えました（性能値は参考扱い・Worker分割の検証は不可）'); return pool;
}
const fxCache = {}; const fxMain = (w) => fxCache[w] || (fxCache[w] = E.makeFixture(w));
const TEAMS = [0, 1];

async function trialsPool(p, wl, N, seed, rules, onProg) {
  const W = p.n, per = Math.ceil(N / W), done = new Array(W).fill(0), t0 = performance.now(), ps = [];
  for (let i = 0; i < W; i++) {
    const from = i * per, to = Math.min(N, from + per); if (from >= to) continue;
    ps.push(p.call(i, 'trials', { workload: wl, seed, from, to, teams: TEAMS, rules }, (m) => { done[i] = m.done; onProg && onProg(done.reduce((a, b) => a + b, 0), N); }));
  }
  const rs = await Promise.all(ps), acc = E.newAcc(); let cancelled = false;
  for (const r of rs) { E.mergeAcc(acc, r.acc); cancelled = cancelled || r.cancelled; }
  return { acc, ms: performance.now() - t0, cancelled };
}
function evalFnPool(p, wl, rules) {
  return async (cands, enemies, trials, seedBase) => {
    const W = p.n, per = Math.ceil(cands.length / W), ps = [], offs = [];
    for (let i = 0; i < W; i++) {
      const a = i * per, b = Math.min(cands.length, a + per); if (a >= b) continue; offs.push(a);
      ps.push(p.call(i, 'eval', { workload: wl, rules, cands: cands.slice(a, b), enemies, trials, seedBase }));
    }
    const rs = await Promise.all(ps), out = new Array(cands.length).fill(undefined);
    rs.forEach((r, k) => { for (let j = 0; j < r.res.length; j++) out[offs[k] + j] = r.res[j]; });
    return out;
  };
}
const sumTrials = (acc) => acc.w.join('/');

/* ---------- P01 ---------- */
async function runP01(c) {
  const p = await getPool(c.workers);
  for (const wl of c.wls) {
    await trialsPool(p, wl, 300, c.seed, null); // ウォームアップ
    for (const N of c.sizes) {
      if (cancelReq) return; const ms = [], css = new Set(); let done = 0, ev = 0, wins = '';
      for (let r = 0; r < c.repeats && !cancelReq; r++) {
        prog(0, N, `P01 ${wl} ${N}試合 (${r + 1}/${c.repeats})`);
        const x = await trialsPool(p, wl, N, c.seed, null, (d, t) => prog(d, t, `P01 ${wl} ${N}試合 (${r + 1}/${c.repeats})`));
        if (x.cancelled) { rec({ case: 'P01', workload: wl, requestedTrials: N, completedTrials: x.acc.n, verdict: '中断(参考値なし・判定対象外)', notes: `中断。完了${x.acc.n}/${N}試合。時間は性能値として扱わない` }); return; } ms.push(x.ms); css.add(x.acc.cs); done = x.acc.n; ev = x.acc.ev; wins = sumTrials(x.acc);
      }
      if (!ms.length) continue; const med = median(ms), mx = Math.max(...ms);
      const lim = N === 1000 ? 2000 : N === 10000 ? 15000 : null;
      const verdict = lim == null ? '参考(目標なし)' : med <= lim ? `合格(目標${lim}ms以内)` : `未達(目標${lim}ms)`;
      rec({ case: 'P01', workload: wl, requestedTrials: N, completedTrials: done, elapsedMs: +med.toFixed(1), maxElapsedMs: +mx.toFixed(1), runsMs: ms.map(v => +v.toFixed(1)),
        throughput: +(N / (med / 1000)).toFixed(0), checksum: [...css].join(','), checksumStable: css.size === 1, eventsPerTrial: +(ev / done).toFixed(1), winsABD: wins,
        verdict, notes: `中央値/最遅値(${ms.length}回)。ウォームアップ1回(300試合)除外。Worker起動${fmt(poolSpawnMs)}ms除外` });
      say(`P01 ${wl} ${N}: 中央値${fmt(med)}ms 最遅${fmt(mx)}ms ${fmt(N / (med / 1000))}試合/s → ${verdict}`);
    }
  }
}

/* ---------- P02 ---------- */
function p2params(c, nGen) {
  const x = c.mode === 'precise' ? 4 : 1;
  return { nGen: nGen || 1500, keep: 100, explore: 0.2, s1Trials: 16 * (x > 1 ? 2 : 1), s2Top: 10, s2Trials: 128 * x, seed: c.seed };
}
// 完了試合数は評価関数の戻り値(完了した候補のn)から実測する。計画値(counts.battles)とは別に持つ
function countingEval(p, wl, rules, tally) {
  const base = evalFnPool(p, wl, rules);
  return async (cands, enemies, trials, seedBase) => {
    if (cancelReq) return new Array(cands.length).fill(undefined);
    const r = await base(cands, enemies, trials, seedBase);
    for (const x of r) if (x) tally.battles += x.n;
    return r;
  };
}
async function pipelineOnce(p, wl, c, onStage) {
  const fx = fxMain(wl), rules = E.makeRules(), tally = { battles: 0 };
  const res = await E.searchPipeline({ fixture: fx, enemies: fx.enemies, evalFn: countingEval(p, wl, rules, tally), params: p2params(c), onStage, cancelled: () => cancelReq });
  res.completedBattles = tally.battles; res.complete = !cancelReq && tally.battles === res.counts.battles && res.top.length > 0 && !res.top.some(t => t.provisional);
  return res;
}
async function runP02(c) {
  const p = await getPool(c.workers);
  for (const wl of c.wls) {
    await pipelineOnce(p, wl, Object.assign({}, c, { seed: c.seed + 1000 })); // ウォームアップ
    const totals = [], stageMs = []; let last = null;
    for (let r = 0; r < c.repeats && !cancelReq; r++) {
      prog(0, 0, `P02 ${wl} 探索 (${r + 1}/${c.repeats})`); const t0 = performance.now();
      last = await pipelineOnce(p, wl, c, (s) => prog(0, 0, `P02 ${wl} ${s} (${r + 1}/${c.repeats})`));
      if (!last.complete) {
        rec({ case: 'P02', workload: wl, requestedTrials: last.counts.battles, completedTrials: last.completedBattles, elapsedMs: null, verdict: '中断(参考値なし・判定対象外)',
          notes: `中断。完了した候補の試合数のみ集計(計画${last.counts.battles}、完了${last.completedBattles})。途中の経過時間は性能値として扱わない`, counts: last.counts }); say(`P02 ${wl}: 中断 完了${last.completedBattles}/${last.counts.battles}試合`); last = null; break;
      }
      totals.push(performance.now() - t0); stageMs.push(last.stages.map(s => Math.round(s.ms)));
    }
    if (!last || !totals.length) continue; const med = median(totals);
    const verdict = med <= 15000 ? '目標付近(15秒以内)' : med <= 25000 ? '要検討(15〜25秒)' : '未達(25秒超)';
    rec({ case: 'P02', workload: wl, requestedTrials: last.counts.battles, completedTrials: last.completedBattles, elapsedMs: +med.toFixed(0), maxElapsedMs: +Math.max(...totals).toFixed(0), runsMs: totals.map(Math.round),
      throughput: +(last.counts.battles / (med / 1000)).toFixed(0), mode: c.mode, stages: last.stages.map(s => ({ name: s.name, medianMs: Math.round(median(stageMs.map(a => a[last.stages.indexOf(s)]))), n: s.n, battles: s.battles || 0 })),
      counts: last.counts, top3: last.top.slice(0, 3).map(t => ({ team: E.teamKey(t.team), score: +t.score.toFixed(1), ci95: +t.ci.toFixed(1), worstEnemy: +t.worst.toFixed(1) })),
      checksum: E.hash32(1, Math.round(last.top[0].score * 100)) + ':' + E.teamKey(last.top[0].team), verdict, notes: '1回ウォームアップ除外。生成/採点/試行の時間を分離。「検索済み候補内の上位」であり最強の保証ではない' });
    say(`P02 ${wl}: 中央値${fmt(med)}ms (内訳 ${last.stages.map(s => s.name + Math.round(s.ms) + 'ms').join(' / ')}) → ${verdict}`);
  }
}

/* ---------- P03 ---------- */
async function runP03(c) {
  const p = await getPool(c.workers), wl = c.wls[c.wls.length > 1 ? 1 : 0];
  lag.max = 0; let ok = true, sig = null, notes = [];
  for (let i = 0; i < 3 && !cancelReq; i++) {
    prog(0, 0, `P03 連続実行 ${i + 1}/3`);
    try { const r = await pipelineOnce(p, wl, c); if (!r.complete) { ok = false; notes.push('中断または未完了'); break; } const s = E.teamKey(r.top[0].team) + '@' + r.top[0].score.toFixed(2); if (sig && s !== sig) { ok = false; notes.push('連続実行で結果不一致'); } sig = s; }
    catch (e) { ok = false; notes.push('例外: ' + e.message); break; }
  }
  const lagA = Math.round(lag.max);
  rec({ case: 'P03', workload: wl, requestedTrials: 3, completedTrials: ok ? 3 : null, elapsedMs: null, verdict: ok ? '連続3回完走・結果一致' : (cancelReq ? '中断(判定対象外)' : '不合格'), notes: ['連続3回(通常モード探索)', ...notes].join(' / '), uiLagMaxMs: lagA, checksum: sig });
  say(`P03a: 連続3回 ${ok ? 'OK' : 'NG'} UI遅延最大${lagA}ms`);
  if (cancelReq) return;
  // 重負荷を中断
  lag.max = 0; const heavyN = 5000000, t0 = performance.now(); let done = 0, cancelAt = null;
  const pr = trialsPool(p, 'heavy', heavyN, c.seed, null, (d) => { done = d; prog(d, heavyN, `P03 重負荷(${c.cancelSec}秒後に自動中断)`); });
  await new Promise(r => setTimeout(r, c.cancelSec * 1000));
  cancelAt = performance.now(); p.cancel(); const x = await pr, latency = performance.now() - cancelAt;
  const ok2 = x.cancelled && latency <= 500;
  rec({ case: 'P03', workload: 'heavy', requestedTrials: heavyN, completedTrials: x.acc.n, elapsedMs: +(performance.now() - t0).toFixed(0), cancelLatencyMs: +latency.toFixed(0), uiLagMaxMs: Math.round(lag.max),
    verdict: ok2 ? `中断成功(${fmt(latency)}ms ≤ 500ms目標)` : `要確認(中断${x.cancelled ? '成功' : '失敗'}, ${fmt(latency)}ms)`, notes: `${c.cancelSec}秒後に自動中断。スクロール反応・熱・電池は手動観察して記録すること` });
  say(`P03b: 中断遅延${fmt(latency)}ms 完了試合${x.acc.n}`);
}

/* ---------- P04 ---------- */
async function runP04(c) {
  const wl = c.wls[0], N = 1000, res = [];
  for (const W of [1, 2, 4]) {
    const p = await getPool(W); prog(0, 0, `P04 Worker${W}`);
    for (let k = 0; k < (W === 1 ? 2 : 1); k++) { const x = await trialsPool(p, wl, N, c.seed, null); res.push({ W, run: k, cs: x.acc.cs, w: x.acc.w.join('/'), ev: x.acc.ev }); }
  }
  const same = res.every(r => r.cs === res[0].cs && r.w === res[0].w && r.ev === res[0].ev);
  // 1試合の詳細ログ: Worker内と主スレッドで一致
  const p1 = await getPool(1), rw = await p1.call(0, 'replay', { workload: wl, seed: c.seed, idx: 0, teams: TEAMS });
  const fx = fxMain(wl), cx = E.prepare(fx, fx.enemies[0], fx.enemies[1], E.makeRules()), log = []; E.runBattle(cx, E.hash32(c.seed, 0), log);
  const s = JSON.stringify(log); let h = 7; for (let i = 0; i < s.length; i++) h = E.hash32(h, s.charCodeAt(i)); const mainHash = E.hash32(s.length, h);
  const logSame = rw.hash === mainHash && rw.len === log.length;
  rec({ case: 'P04', workload: wl, requestedTrials: N, completedTrials: N, checksum: String(res[0].cs), verdict: pool.mode === 'main-thread' ? (same && logSame ? '参考(主スレッド実行のためWorker分割の不変性は未検証。再実行・1試合ログは一致)' : '不合格') : same && logSame ? '合格(Worker1/2/4・再実行で集計一致、1試合ログ一致)' : '不合格', notes: `集計一致=${same} 1試合ログ一致=${logSame} / ${res.map(r => `W${r.W}:${r.cs}`).join(' ')}`, details: res });
  say(`P04: ${same && logSame ? '一致' : '不一致あり'}`);
}

/* ---------- P05 ---------- */
async function runP05(c) {
  const wl = c.wls[c.wls.length > 1 ? 1 : 0], p = await getPool(c.workers), fx = fxMain(wl), rules = E.makeRules();
  // 小規模プール: 同一兵種の武将4名＋その兵種に適性のある追加戦法6種(適性外で全候補が非合法になるのを避ける)
  const ty = fx.generals[0].type, genIds = fx.generals.filter(g => g.type === ty).slice(0, 4).map(g => g.id);
  const tacIds = fx.tactics.filter(t => t.id >= 30 && (t.allowed & (1 << ty))).slice(0, 6).map(t => t.id), cons = { costLimit: 99 };
  const all = E.enumerateCandidates(fx, genIds, tacIds, cons);
  if (all.length < 20) throw new Error('小規模プールの候補が少なすぎる: ' + all.length);
  prog(0, 0, `P05 全列挙 ${all.length}候補`); const ef = evalFnPool(p, wl, rules), T0 = performance.now();
  const base = await ef(all, fx.enemies, c.p5trials, E.hash32(c.seed, 3)); const baseMs = performance.now() - T0;
  if (cancelReq || base.some(x => !x)) { rec({ case: 'P05', workload: wl, requestedTrials: all.length * 3 * c.p5trials, completedTrials: base.filter(x => x).length * 3 * c.p5trials, verdict: '中断(判定対象外)', notes: '全列挙の途中で中断' }); return; }
  const idx = all.map((t, i) => i).sort((a, b) => base[b].score - base[a].score), bk = (i) => E.teamKey(all[i]);
  const baseTop = idx.slice(0, 10), bestScore = base[idx[0]].score, baseScoreByKey = new Map(all.map((t, i) => [bk(i), base[i].score]));
  // 限定探索: 小規模プールから部分サンプリング
  const T1 = performance.now();
  const tally = { battles: 0 };
  const r = await E.searchPipeline({ fixture: fx, enemies: fx.enemies, evalFn: countingEval(p, wl, rules, tally), params: { nGen: 400, keep: 100, explore: 0.2, s1Trials: 16, s2Top: 10, s2Trials: 128, seed: c.seed, cons, pools: { gen: genIds, tac: tacIds } }, cancelled: () => cancelReq });
  const limMs = performance.now() - T1; r.complete = !cancelReq && tally.battles === r.counts.battles && r.top.length > 0;
  if (!r.complete) { rec({ case: 'P05', workload: wl, verdict: '中断(判定対象外)', notes: '限定探索の途中で中断' }); return; }
  const evalSet = new Set(r.evaluated.map(E.teamKey)), topSet = new Set(r.top.map(t => E.teamKey(t.team)));
  const missedEval = baseTop.filter(i => !evalSet.has(bk(i))).length, recall = baseTop.filter(i => topSet.has(bk(i))).length;
  const pipeBestBase = baseScoreByKey.get(E.teamKey(r.top[0].team)), gap = 100 * (bestScore - pipeBestBase) / Math.max(bestScore, 1e-9);
  const ok = gap <= 5;
  rec({ case: 'P05', workload: wl, requestedTrials: all.length * 3 * c.p5trials, completedTrials: all.length * 3 * c.p5trials, elapsedMs: +baseMs.toFixed(0), verdict: ok ? `暫定合格(基準最良に対し${gap.toFixed(2)}% ≤ 5%)` : `未達(差${gap.toFixed(2)}% > 5%)`,
    notes: `全列挙${all.length}候補(同一兵種の武将4/追加戦法6、副将順・戦法順を正規化済)・基準は各候補×敵3×${c.p5trials}試合(共通seed)。スコア=勝1・敗0・引分=残存兵力比の百分率。基準自体にも標本誤差あり(±数pt)。限定探索${fmt(limMs)}ms(全列挙${fmt(baseMs)}ms)`,
    metrics: { candidates: all.length, evaluatedByLimited: r.evaluated.length, baseBest: +bestScore.toFixed(2), limitedBestBaseScore: +pipeBestBase.toFixed(2), scoreGapPct: +gap.toFixed(2), top10Recall: recall, baseTop10MissedBeforeStage1: missedEval,
      baseTop10: baseTop.map(i => ({ team: bk(i), score: +base[i].score.toFixed(1) })), limitedTop10: r.top.map(t => ({ team: E.teamKey(t.team), score: +t.score.toFixed(1), baseScore: +(baseScoreByKey.get(E.teamKey(t.team)) || 0).toFixed(1) })), limitedMs: Math.round(limMs), fullMs: Math.round(baseMs) } });
  say(`P05: 上位10再現率${recall}/10 取り逃し(段階1前)${missedEval} スコア差${gap.toFixed(2)}% → ${ok ? '暫定合格' : '未達'}`);
}

/* ---------- P06 ---------- */
// 通信遮断の確認: ①CSPの存在 ②計算中の通信API呼出しを数える ③resourceタイミングを監視
// ④通信を意図的に試行し「CSP違反イベント」で遮断を確認(オフラインや名前解決失敗と区別するため)。Workerでも同様。
const viol = []; let probing = false, netAttempts = 0; const netLog = [], resSeen = [];
const onViol = (e) => viol.push({ d: e.effectiveDirective || e.violatedDirective || '?', u: String(e.blockedURI || '').slice(0, 60) });
document.addEventListener('securitypolicyviolation', onViol);
(function hookNet() {
  const cnt = (n) => { if (!probing) { netAttempts++; netLog.push(n); } };
  try { const f = window.fetch; if (f) window.fetch = function () { cnt('fetch'); return f.apply(this, arguments); }; } catch (e) {}
  try { const o = XMLHttpRequest.prototype.open; XMLHttpRequest.prototype.open = function () { cnt('xhr'); return o.apply(this, arguments); }; } catch (e) {}
  try { if (window.WebSocket) window.WebSocket = new Proxy(window.WebSocket, { construct(t, a) { cnt('websocket'); return Reflect.construct(t, a); } }); } catch (e) {}
  try { if (navigator.sendBeacon) { const b = navigator.sendBeacon.bind(navigator); navigator.sendBeacon = function () { cnt('beacon'); return b.apply(null, arguments); }; } } catch (e) {}
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!probing) resSeen.push(e.name.slice(0, 60)); }).observe({ type: 'resource' }); } catch (e) {}
})();
const resCount = () => performance.getEntriesByType('resource').length;
const PU = 'https://example.invalid/ping';
async function probeMain() {
  probing = true; const out = {};
  const run = async (name, fn) => { const b = viol.length; try { await fn(); } catch (e) {} await new Promise(r => setTimeout(r, 100)); out[name] = viol.length > b ? viol[viol.length - 1].d : false; };
  await run('fetch', () => fetch(PU, { mode: 'no-cors' }));
  await run('xhr', () => new Promise(r => { try { const x = new XMLHttpRequest(); x.onerror = x.onload = () => r(); x.open('GET', PU); x.send(); } catch (e) { r(); } }));
  await run('websocket', () => new Promise(r => { try { const w = new WebSocket('wss://example.invalid/'); w.onerror = w.onclose = () => r(); } catch (e) { r(); } setTimeout(r, 800); }));
  await run('beacon', () => { navigator.sendBeacon(PU, 'x'); });
  await run('image', () => new Promise(r => { const i = new Image(); i.onerror = i.onload = () => r(); i.src = PU + '.png'; setTimeout(r, 800); }));
  probing = false; return out;
}
// Worker側の遮断判定: CSP違反イベント、またはイベントが無い環境では同一オリジン資源の取得が拒否されたこと(オンライン時のみ有効)で確認。
// WebSocketはfetch/XHRと同じ connect-src で制御されるため、イベントが得られない環境では個別判定の対象外(notesに明記)
function judgeWorkerProbe(wp) {
  if (!wp || !wp.res) return { ok: false, how: {}, note: 'Worker応答なし' };
  const how = {}, side = wp.side || {}, online = navigator.onLine;
  const via = (ev, sameKey, test) => ev ? 'event:' + ev : (wp.sameOriginChecked && online && test(side[sameKey]) ? 'same-origin取得が拒否(推定)' : false);
  how.fetch = via(wp.res.fetch, 'fetchSameOrigin', v => v === 'rejected');
  how.xhr = via(wp.res.xhr, 'xhrSameOrigin', v => v === 'rejected');
  how.importScripts = via(wp.res.importScripts, 'importScriptsSameOrigin', v => v === 'NetworkError');
  how.websocket = wp.res.websocket ? 'event:' + wp.res.websocket : (how.fetch ? 'connect-src共通のためfetch遮断で代替' : false);
  if (wp.res['main-thread']) return { ok: true, how: wp.res, note: '主スレッド実行' };
  return { ok: Object.values(how).every(Boolean), how, note: wp.eventSupported ? '' : 'Workerでイベント非対応' };
}
async function runP06(c) {
  const meta = document.querySelector('meta[http-equiv="Content-Security-Policy"]'), csp = meta ? meta.content : '';
  const cspOk = /connect-src 'none'/.test(csp) && /default-src 'none'/.test(csp);
  const before = resCount(), n0 = netAttempts, rs0 = resSeen.length, v0 = viol.length, c2 = Object.assign({}, c, { wls: ['medium'], repeats: 1 });
  const p = await getPool(c.workers);
  const x = await trialsPool(p, 'medium', 1000, c.seed, null); const r = await pipelineOnce(p, 'medium', Object.assign({}, c2, { mode: 'normal' }));
  const json = JSON.stringify(buildExport()); const blobOk = (new Blob([json])).size > 0;
  await new Promise(r2 => setTimeout(r2, 150));
  const addedRes = performance.getEntriesByType('resource').slice(before).map(e => e.name.slice(0, 60)).concat(resSeen.slice(rs0));
  const computeAttempts = netAttempts - n0, computeViol = viol.length - v0;
  const mainProbe = await probeMain();
  let workerProbe = null; if (p.mode === 'main-thread') workerProbe = { res: { 'main-thread': 'Workerなし(主スレッドの試験で代替)' }, eventSupported: true }; else try { workerProbe = await p.call(0, 'netprobe', { href: location.href, noEvents: !!window.__noWorkerEvents }); } catch (e) { workerProbe = { error: String(e.message || e) }; }
  const mainOk = Object.values(mainProbe).every(v => v), wj = judgeWorkerProbe(workerProbe), workerOk = wj.ok;
  const computeOk = computeAttempts === 0 && addedRes.length === 0 && computeViol === 0 && x.acc.n === 1000 && r.complete && blobOk;
  const ok = cspOk && computeOk && mainOk && workerOk;
  rec({ case: 'P06', workload: 'medium', requestedTrials: 1000, completedTrials: x.acc.n, checksum: String(x.acc.cs),
    verdict: ok ? '合格(CSP有・計算中の通信0・全プローブがCSPで遮断確認・JSON書出し可)' : '要確認(下記notes参照)',
    notes: `CSP有=${cspOk} / 計算中: 通信API呼出し${computeAttempts}件・新規resource${addedRes.length}件・CSP違反${computeViol}件 / プローブ遮断(main)=${JSON.stringify(mainProbe)} (worker)=${JSON.stringify(wj.how)}${wj.note ? '[' + wj.note + ']' : ''} / 起動時オンライン=${navigator.onLine}。遮断はCSP違反イベントで確認(オフライン・DNS失敗では成立しない)。Workerでイベント非対応の端末では worker側がfalseとなり「要確認」。実機では機内モードでも再実行すること`,
    net: { cspOk, csp, computeAttempts, addedResources: addedRes, netLog, mainProbe, workerProbe, workerJudge: wj.how } });
  say(`P06: ${ok ? '合格' : '要確認'} 計算中通信${computeAttempts}件 main遮断=${mainOk} worker遮断=${workerOk}`);
}

/* ---------- 単体テスト ---------- */
async function runUnit() {
  const list = $('tests'); list.innerHTML = '';
  const res = await ShinsenTests.run((r) => { const li = document.createElement('li'); li.className = r.ok ? 'ok' : 'ng'; li.textContent = `${r.ok ? '✔' : '✘'} ${r.name} — ${r.detail}`; list.appendChild(li); });
  tests = res; const f = res.filter(r => !r.ok).length;
  rec({ case: 'UNIT', verdict: f ? `${f}件失敗` : `${res.length}/${res.length}合格`, notes: '主スレッド上で実行', details: res });
  say(`単体テスト ${res.length - f}/${res.length}`);
}

/* ---------- 実行制御 ---------- */
const CASES = { P01: runP01, P02: runP02, P03: runP03, P04: runP04, P05: runP05, P06: runP06, UNIT: runUnit };
let reloadFlag = false;
try { if (sessionStorage.getItem('sb-running')) reloadFlag = true; } catch (e) {}
async function start(name) {
  if (running) return; running = true; cancelReq = false; setBusy(true);
  try { sessionStorage.setItem('sb-running', name); } catch (e) {}
  currentCase = name; const c = cfg(); lag.max = 0; const n0 = records.length;
  try { say(`開始 ${name} (workers=${c.workers}, seed=${c.seed})`); await CASES[name](c); if (cancelReq && records.length === n0) rec({ case: name, verdict: '中断(判定対象外)', notes: '結果が出る前に中断。性能値なし' }); }
  catch (e) { const o = recErr(e, 'case:' + name, { source: 'start' }); say(`エラー: ${o.name}: ${o.message} @ ${o.where}`); rec({ case: name, verdict: 'エラー', error: o, notes: `${o.name}: ${o.message} @ ${o.where}` }); }
  try { sessionStorage.removeItem('sb-running'); } catch (e) {}
  running = false; setBusy(false); prog(0, 0, cancelReq ? '中断しました' : '完了'); cancelReq = false;
}
async function runAll() {
  if (running || allMode) return; abortAll = false; allMode = true; setBusy(true);
  try {
    await start('UNIT');
    for (const n of ['P01', 'P02', 'P04', 'P05', 'P03', 'P06']) { if (abortAll) { say('全部実行を中断: ' + n + ' 以降は実行しません'); break; } await start(n); }
  } finally { allMode = false; setBusy(false); }
}
function setBusy(b) { const x = b || allMode; document.querySelectorAll('button.run').forEach(e => e.disabled = x); $('cancel').disabled = !x; }
function cancel() { abortAll = true; cancelReq = true; if (pool) pool.cancel(); say('中断要求'); }

/* ---------- 結果表示・書出し ---------- */
function envInfo() {
  let inIframe = false; try { inIframe = window.top !== window; } catch (e) { inIframe = true; }
  const ua = navigator.userAgent, embedded = inIframe || location.protocol === 'about:' || /Claude\//.test(ua) || (/iPhone|iPad/.test(ua) && !/Safari\//.test(ua));
  return { page: { href: String(location.href).slice(0, 80), protocol: location.protocol, origin: String(location.origin), inIframe, embeddedSuspected: embedded }, exec: { mode: pool ? pool.mode : null, effectiveWorkers: pool ? pool.n : null, attempts: poolDiag } };
}
const META_NOTE = '合成データによる性能検証。実ゲームの再現精度の検証結果ではない';
function buildExport() { return { meta: { kind: 'full', engineVersion: E.ENGINE_VERSION, fixtureVersion: E.FIXTURE_VERSION, note: META_NOTE, exportedAt: new Date().toISOString() }, device: deviceInfo(), env: envInfo(), records, errors, parameterLedger: E.LEDGER, defaultRules: E.DEFAULT_RULES }; }
// 共有用の要約: 測定値と判定のみ。計算式(defaultRules)・根拠台帳・候補/編成の詳細リストは含めない
const KEEP = ['case', 'workload', 'requestedTrials', 'completedTrials', 'elapsedMs', 'maxElapsedMs', 'runsMs', 'throughput', 'cancelLatencyMs', 'uiLagMaxMs', 'reload', 'checksum', 'checksumStable', 'eventsPerTrial', 'winsABD', 'mode', 'verdict', 'notes', 'error', 'heapMB', 'workers', 'effectiveWorkers', 'execMode', 'seed', 'at'];
function slim(r) {
  const o = {}; for (const k of KEEP) if (r[k] != null) o[k] = r[k];
  if (r.stages) o.stages = r.stages; if (r.counts) o.counts = r.counts; if (r.top3) o.top3 = r.top3;
  if (r.metrics) { const m = Object.assign({}, r.metrics); delete m.baseTop10; delete m.limitedTop10; o.metrics = m; }
  if (r.net) o.net = { cspOk: r.net.cspOk, computeAttempts: r.net.computeAttempts, addedResources: r.net.addedResources.length, mainProbe: r.net.mainProbe, workerProbe: r.net.workerProbe && (r.net.workerProbe.res || r.net.workerProbe.error), workerJudge: r.net.workerJudge };
  if (r.case === 'UNIT' && r.details) o.unit = { total: r.details.length, failed: r.details.filter(x => !x.ok).map(x => x.name + ': ' + x.detail) };
  return o;
}
function buildSummary() { return { meta: { kind: 'summary', engineVersion: E.ENGINE_VERSION, fixtureVersion: E.FIXTURE_VERSION, note: META_NOTE + '。詳細は「完全版JSONを書き出す」', exportedAt: new Date().toISOString() }, device: deviceInfo(), env: envInfo(), records: records.map(slim), errors }; }
function shareMsg(m) { $('shareMsg').textContent = m; say(m); }
function copyViaTextarea(t) {
  try { const ta = $('json'); ta.value = t; ta.focus(); ta.select(); ta.setSelectionRange(0, t.length); return document.execCommand('copy'); }
  catch (e) { recErr(e, 'execCommand(copy)', { source: 'copy' }); return false; }
}
async function copySummary() {
  if (!records.length && !errors.length) { shareMsg('まだ測定結果がありません'); return; }
  const t = JSON.stringify(buildSummary(), null, 1); $('json').value = t; let ok = false;
  try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(t); ok = true; } } catch (e) { recErr(e, 'clipboard.writeText', { source: 'copy' }); }
  if (!ok) ok = copyViaTextarea(t);
  shareMsg(ok ? `結果をコピーしました（${t.length}文字・要約版）` : 'コピーに失敗しました。下のテキスト欄を長押しして全選択→コピーしてください');
}
async function shareJson() {
  if (!records.length && !errors.length) { shareMsg('まだ測定結果がありません'); return; }
  const t = JSON.stringify(buildSummary(), null, 1); $('json').value = t; let file = null;
  try { file = new File([t], `shinsen-bench-summary-${Date.now()}.json`, { type: 'application/json' }); } catch (e) { recErr(e, 'new File', { source: 'share' }); }
  if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: '真戦ベンチ測定結果(要約)' }); shareMsg('共有メニューを開きました（要約版）'); }
    catch (e) { if (e && e.name === 'AbortError') shareMsg('共有をキャンセルしました'); else { recErr(e, 'navigator.share', { source: 'share' }); shareMsg(`共有に失敗しました(${e.name}: ${e.message})。「結果をコピー」か完全版の書き出しを使ってください`); } }
  } else shareMsg('この端末・ブラウザはファイル共有に非対応です。「結果をコピー」か「完全版JSONを書き出す」を使ってください');
}
function renderRecords() {
  const tb = $('rows'); tb.innerHTML = '';
  records.slice().reverse().forEach((r) => {
    const tr = document.createElement('tr');
    const cells = [r.case, r.workload || '-', r.requestedTrials != null ? r.requestedTrials : '-', r.elapsedMs != null ? fmt(r.elapsedMs) + (r.maxElapsedMs ? ` (最遅${fmt(r.maxElapsedMs)})` : '') : '-', r.throughput != null ? r.throughput : '-', r.cancelLatencyMs != null ? r.cancelLatencyMs : '-', r.verdict || '-'];
    cells.forEach((v, i) => { const td = document.createElement('td'); td.textContent = v; if (i === 6) td.className = /不合格|未達|エラー|失敗/.test(v) ? 'ng' : /合格|成功|一致|目標付近/.test(v) ? 'ok' : ''; tr.appendChild(td); });
    tb.appendChild(tr);
  });
}
function saveLocal() { try { localStorage.setItem('sb-results', JSON.stringify(buildExport())); } catch (e) {} }
function download() {
  const s = JSON.stringify(buildExport(), null, 2); $('json').value = s;
  try { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([s], { type: 'application/json' })); a.download = `shinsen-bench-${Date.now()}.json`; document.body.appendChild(a); a.click(); a.remove(); } catch (e) { recErr(e, 'download', { source: 'download' }); shareMsg('ダウンロードに失敗。下のテキスト欄(完全版)をコピーしてください'); }
}
function showSaved() { try { const s = localStorage.getItem('sb-results'); if (!s) { say('保存結果なし'); return; } $('json').value = JSON.stringify(JSON.parse(s), null, 2); say('前回保存分を下に表示'); } catch (e) { say('読み出し失敗'); } }

/* ---------- 起動 ---------- */
document.querySelectorAll('button.run').forEach(b => b.addEventListener('click', () => b.dataset.case === 'ALL' ? runAll() : start(b.dataset.case)));
$('cancel').addEventListener('click', cancel); $('dl').addEventListener('click', download); $('showSaved').addEventListener('click', showSaved); $('copy').addEventListener('click', copySummary); $('share').addEventListener('click', shareJson);
$('info').textContent = `engine ${E.ENGINE_VERSION} / fixture ${E.FIXTURE_VERSION} / secure=${window.isSecureContext} / cores=${navigator.hardwareConcurrency || '?'} / ${navigator.userAgent}`;
if (envInfo().page.embeddedSuspected) $('embedWarn').hidden = false;
if (reloadFlag) { $('reload').hidden = false; try { sessionStorage.removeItem('sb-running'); } catch (e) {} }
window.__bench = { setNoWorkerEvents: (v) => { window.__noWorkerEvents = v; }, getPool, start, runAll, records, errors, cfg, buildExport, buildSummary, copySummary, shareJson, cancel };
setBusy(false);
})();
