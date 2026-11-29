// Worker不可環境(アプリ内WebView等)の退避確認: Worker生成が例外 / blobのみ失敗 / 通常
const { chromium } = require('playwright'); const path = require('path');
const MODES = {
  throws: `const W=window.Worker; window.Worker=function(){ throw new DOMException('blocked','SecurityError'); };`,
  silentFail: `const W=window.Worker; window.Worker=function(){ return { postMessage(){}, terminate(){} }; };`, // 応答なし(ping timeout)
  blobBlocked: `const W=window.Worker; window.Worker=function(u,o){ if(String(u).startsWith('blob:')){ const f={postMessage(){},terminate(){}}; setTimeout(()=>f.onerror&&f.onerror({message:'',filename:'',lineno:0,colno:0}),10); return f;} return new W(u,o); };`,
  normal: ``,
};
(async () => {
  const b = await chromium.launch(); let fail = 0; const chk = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); if (!ok) fail++; };
  for (const [mode, init] of Object.entries(MODES)) {
    const pg = await b.newPage(); const perr = []; pg.on('pageerror', e => perr.push(e.message)); await pg.addInitScript(init);
    await pg.goto('file://' + path.resolve(__dirname, '../dist/shinsen-bench.html'));
    await pg.selectOption('#workload', 'medium'); await pg.fill('#repeats', '1'); await pg.fill('#cancelSec', '1'); await pg.fill('#p5trials', '8');
    for (const c of ['P01', 'P02', 'P04', 'P06', 'P03']) await pg.evaluate(n => window.__bench.start(n), c);
    const sum = await pg.evaluate(() => window.__bench.buildSummary()); const R = (c) => sum.records.filter(r => r.case === c);
    const p1 = R('P01').find(r => r.requestedTrials === 1000), exp = { throws: 'main-thread', silentFail: 'main-thread', blobBlocked: 'data', normal: 'blob' }[mode];
    console.log(`--- ${mode}: ${sum.env.exec.attempts.map(a => a.kind + ':' + (a.ok ? 'ok' : 'NG')).join(' ')}`);
    chk(`${mode}: 実行方式=${exp}`, sum.env.exec.mode === exp, sum.env.exec.mode);
    chk(`${mode}: P01/P02/P04/P06/P03が完走(エラーなし)`, !sum.records.some(r => r.verdict === 'エラー') && R('P02').length && R('P04').length && R('P06').length && R('P03').length, sum.records.map(r => r.case + ':' + r.verdict.slice(0, 14)).join(' '));
    chk(`${mode}: 結果に実行方式が記録される`, p1 && p1.execMode === exp);
    chk(`${mode}: 起動失敗の原因(errors)が記録される`, exp === 'blob' || sum.errors.some(e => e.source === 'pool' || e.source === 'worker.onerror'), (sum.errors[0] || {}).message);
    if (exp === 'main-thread') { chk(`${mode}: P04はWorker分割未検証として「参考」`, /^参考/.test(R('P04')[0].verdict)); chk(`${mode}: 通信遮断P06は合格`, /^合格/.test(R('P06')[0].verdict), R('P06')[0].verdict.slice(0, 40)); chk(`${mode}: 重負荷中断が機能`, R('P03').some(r => /中断成功/.test(r.verdict)), R('P03').map(r => r.cancelLatencyMs).join()); }
    chk(`${mode}: 要約にenv(ページ情報)`, sum.env.page && 'inIframe' in sum.env.page);
    if (perr.length) console.log('pageerrors', perr); await pg.close();
  }
  console.log(fail ? fail + ' FAIL' : 'ALL PASS'); await b.close(); process.exit(fail ? 1 : 0);
})();
