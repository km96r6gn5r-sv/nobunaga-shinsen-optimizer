/* Worker本体。エンジンの後ろに連結して使う。通信は一切しない。 */
(function () {
function makeCore(post) {
const E = self.ShinsenEngine; let cancelled = false; const cache = {};
const fxOf = (w) => cache[w] || (cache[w] = E.makeFixture(w));
const yieldFn = () => new Promise(r => setTimeout(r, 0));
const ctlFor = (id) => E.mkCtl({ yield: yieldFn, cancelled: () => cancelled, onProgress: (n) => post({ id, type: 'progress', done: n }) });
const handlers = {
  async ping() { return 'pong'; },
  // 通信遮断の確認用プローブ(計測側の機能。計算には使わない)。遮断はCSP違反イベントで確認する
  async netprobe(a) {
    // イベント(securitypolicyviolation)がWorkerで発火しない環境(Safari等)向けに、同一オリジン資源の取得可否でも遮断を推定する
    const U = 'https://example.invalid/ping', viol = [], href = a && /^https?:/.test(a.href || '') ? a.href : null; let supported = true;
    if (!(a && a.noEvents)) { try { self.addEventListener('securitypolicyviolation', (e) => viol.push(e.effectiveDirective || e.violatedDirective || '?')); } catch (e) { supported = false; } }
    const res = {}, side = {}, run = async (name, fn) => {
      const b = viol.length; let out = 'n/a'; try { out = await fn(); } catch (e) { out = 'threw:' + (e && e.name || ''); }
      await new Promise(r => setTimeout(r, 100)); res[name] = viol.length > b ? viol[viol.length - 1] : false; side[name] = out;
    };
    await run('fetch', () => fetch(U, { mode: 'no-cors' }));
    await run('xhr', () => new Promise(r => { try { const x = new XMLHttpRequest(); x.onerror = x.onload = () => r(); x.open('GET', U); x.send(); } catch (e) { r(); } }));
    await run('websocket', () => new Promise(r => { try { const w = new WebSocket('wss://example.invalid/'); w.onerror = w.onclose = () => r(); } catch (e) { r(); } setTimeout(r, 800); }));
    await run('importScripts', async () => { importScripts(U + '.js'); });
    if (href) {
      await run('fetchSameOrigin', () => fetch(href, { mode: 'no-cors', cache: 'no-store' }).then(() => 'resolved', () => 'rejected'));
      await run('xhrSameOrigin', () => new Promise(r => { try { const x = new XMLHttpRequest(); x.onload = () => r('loaded'); x.onerror = () => r('rejected'); x.open('GET', href); x.send(); } catch (e) { r('threw'); } }));
      await run('importScriptsSameOrigin', async () => { try { importScripts(href); return 'loaded'; } catch (e) { return e && e.name || 'threw'; } });
    }
    return { res, side, eventSupported: supported, sameOriginChecked: !!href };
  },
  async trials(a, id) {
    const fx = fxOf(a.workload), c = E.prepare(fx, fx.enemies[a.teams[0]], fx.enemies[a.teams[1]], E.makeRules(a.rules));
    const t0 = E.now(), r = await E.runTrialsAsync(c, a.seed, a.from, a.to, E.newAcc(), ctlFor(id));
    return { acc: r.acc, cancelled: r.cancelled, ms: E.now() - t0 };
  },
  async eval(a, id) {
    const fx = fxOf(a.workload), out = new Array(a.cands.length), t0 = E.now();
    await E.evalBlock(fx, E.makeRules(a.rules), a.cands, a.enemies, a.trials, a.seedBase, ctlFor(id), out);
    return { res: out, cancelled: cancelled, ms: E.now() - t0 };
  },
  async replay(a) {
    const fx = fxOf(a.workload), c = E.prepare(fx, fx.enemies[a.teams[0]], fx.enemies[a.teams[1]], E.makeRules(a.rules)), log = [];
    E.runBattle(c, E.hash32(a.seed, a.idx), log);
    const s = JSON.stringify(log); return { len: log.length, hash: E.hash32(s.length, s.split('').reduce((h, ch) => E.hash32(h, ch.charCodeAt(0)), 7)), cs: c.s.cs };
  },
};
return async (m) => {
  if (m.cmd === 'cancel') { cancelled = true; return; }
  cancelled = false;
  try { post({ id: m.id, type: 'done', result: await handlers[m.cmd](m.args, m.id) }); }
  catch (err) { post({ id: m.id, type: 'error', error: { name: String(err && err.name || 'Error'), message: String(err && err.message || err), stack: String(err && err.stack || '').split('\n').slice(0, 6).join(' | ').slice(0, 600), cmd: m.cmd } }); }
};
}
// 主スレッド実行(Worker不可環境の退避)用にも公開。Worker内では従来どおり self.onmessage に接続
self.ShinsenWorkerCore = makeCore;
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) { const core = makeCore((m) => postMessage(m)); self.onmessage = (e) => core(e.data); }
})();
