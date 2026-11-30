(function () {
'use strict';
const E = ShinsenEngine, R = ShinsenRegistry, P = ShinsenReport, S = ShinsenSearch2, V = ShinsenEvidence, LV = ShinsenLevels, TRT = ShinsenTraits, CT = ShinsenCatalog, $ = (id) => document.getElementById(id);
let info = null, cancelReq = false; // info: toFixture結果(読み込み済みデータ)
const esc = (s) => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const pct = (x) => x == null ? '-' : (x * 100).toFixed(1) + '%';
const parse = (t) => { try { return JSON.parse(t); } catch (e) { throw new Error('JSONとして読めません: ' + e.message); } };
const note = (id, html, cls) => { const el = $(id); el.innerHTML = html; el.className = 'out ' + (cls || ''); };

/* 1. 式の検証状況 */
function renderFormulas() {
  const st = E.formulaStatus(), B = { 'measured-unverified': '第三者実測(未検証)', assumption: '設計上の仮定', unverified: '未確認' };
  $('fbanner').textContent = st.banner;
  $('ftable').innerHTML = '<tr><th>パラメータ</th><th>値</th><th>状態</th><th>出典/条件</th></tr>' + E.LEDGER.map(e =>
    `<tr><td>${esc(e.id)}</td><td>${esc(JSON.stringify(e.value))}</td><td class="${e.verified ? 'ok' : 'ng'}">${e.verified ? '検証済み' : B[e.status] || e.status}</td><td>${esc(e.source)}<br><span class="small">${esc(e.condition)}${e.note ? ' / ' + esc(e.note) : ''}</span></td></tr>`).join('');
}

function renderV2() {
  $('f2table').innerHTML = '<tr><th>候補パラメータ</th><th>値</th><th>状態</th><th>出典/注意</th></tr>' + E.LEDGER_V2.map(e => `<tr><td>${esc(e.id)}</td><td>${esc(JSON.stringify(e.value))}</td><td class="ng">未検証(${e.status === 'assumption' ? '仮定' : e.status === 'unverified' ? '未確認' : '第三者実測'})</td><td>${esc(e.source)}<br><span class="small">${esc(e.note)}</span></td></tr>`).join('');
}
/* 2. データ登録 */
function loadRegistry(reg) {
  const v = R.validate(reg);
  let html = `<b>${v.ok ? '検証OK' : '検証エラー'}</b>（武将${v.stats.generals || 0}・戦法${v.stats.tactics || 0}・合成=${!!v.stats.synthetic}）`;
  if (v.errors.length) html += '<ul class="ng">' + v.errors.slice(0, 40).map(x => '<li>' + esc(x) + '</li>').join('') + (v.errors.length > 40 ? `<li>…他${v.errors.length - 40}件</li>` : '') + '</ul>';
  if (v.warns.length) html += '<ul>' + v.warns.slice(0, 10).map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>';
  if (v.ok) {
    const trusted = $('assumed').checked ? ['official', 'verified', 'measured', 'assumption', 'unverified'] : R.TRUSTED;
    info = R.toFixture(reg, { trusted }); const c = info.coverage, fx = info.fixture;
    fx.enemies = E.genCandidates(fx, 3, 999, { costLimit: fx.costLimit }); // 所持不足なら空(無限ループしない)
    html += `<p>採用: 武将${c.generalsIncluded.length}／戦法${c.tacticsIncluded.length}　除外: 武将${c.generalsExcluded.length}／戦法${c.tacticsExcluded.length}　敵編成(探索用): ${fx.enemies.length}</p>`;
    if (!c.feasibility.ok) html += `<p class="ng">探索できません: ${esc(c.feasibility.reason)}（武将${c.feasibility.generals}名・追加戦法${c.feasibility.tactics}種）</p>`;
    if (c.notice.length) html += '<ul class="ng">' + c.notice.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>';
    if (c.tacticsExcluded.length) html += '<details><summary>除外された戦法(理由つき)</summary><ul>' + c.tacticsExcluded.slice(0, 80).map(x => `<li>${esc(x.name)}(${esc(x.id)}): ${esc(x.reason)}</li>`).join('') + '</ul></details>';
  } else info = null;
  note('regout', html, v.ok ? '' : 'bad');
}
$('regSample').onclick = () => { $('assumed').checked = true; const reg = R.fromSyntheticFixture(E.makeFixture('medium'), 'lab-sample'); $('regText').value = JSON.stringify(reg, null, 1).slice(0, 2e6); loadRegistry(reg); };
$('regCheck').onclick = () => { try { loadRegistry(parse($('regText').value)); } catch (e) { note('regout', esc(e.message), 'bad'); } };
$('regTemplate').onclick = () => { $('regText').value = JSON.stringify({ schemaVersion: R.SCHEMA, meta: { region: '', season: '', gameVersion: '', source: '', collectedAt: '', synthetic: false },
  generals: [{ id: 'g001', name: '', type: 0, atk: 0, def: 0, int: 0, spd: 0, troops: 0, cost: 0, innate: 't001', tier: 'unverified', source: '' }],
  tactics: [{ id: 't001', name: '', kind: 'active', rate: 0, cd: 0, allowedTypes: [0, 1, 2, 3], fx: [{ t: 'unsup', tg: 'self' }], text: 'ゲーム内の説明文', status: 'unsupported', tier: 'unverified', source: '' }] }, null, 1); };

/* 3. 戦報比較 */
function renderCompare(c, battle) {
  const rj = c.rejected, ind = c.independent;
  let h = `<p><b>昇格判定に使う戦報</b>: 独立した実戦報 ${c.accepted}件（編成群${ind.groups}・検証群${ind.validationReports}件／学習群${ind.trainReports}件）<br>除外: 合成 ${rj.synthetic}件・検証エラー ${rj.invalid}件・重複 ${rj.duplicate}件　非clean観測: ${c.excluded.notClean}件</p>`;
  const det = [...c.rejectedDetail.invalid.map(x => `${esc(x.id)}: ${esc(x.errors.join(' / '))}`), ...c.rejectedDetail.duplicate.map(x => `${esc(x.id)}: 重複(${esc(x.reason)})`)];
  if (det.length) h += '<details><summary>除外の内訳</summary><ul>' + det.slice(0, 30).map(x => '<li>' + x + '</li>').join('') + '</ul></details>';
  h += `<table><tr><th>式</th><th>検証群 n</th><th>加重絶対誤差</th><th>偏り</th><th>平均絶対%誤差</th><th>状態</th></tr>`;
  for (const k in c.models) { const m = c.models[k]; h += `<tr><td>${esc(m.label)}</td><td>${m.n}</td><td>${pct(m.wAbsErr)}</td><td>${pct(m.bias)}</td><td>${pct(m.mape)}</td><td>${esc(m.status)}</td></tr>`; }
  h += '</table><p class="small">判定は「合成でなく・検証を通り・重複しない独立した実戦報」の検証群のみ。条件: 検証群30件以上・5戦報以上・3編成群以上・加重絶対誤差10%以下。ゲート通過でも台帳は自動更新されず、監督の承認で「検証済み」にします。</p>';
  const st = Object.values(c.selfTest).filter(x => x.n);
  if (st.length) h += '<p><b>合成戦報の自己整合（動作確認・昇格判定には使われません）</b></p><table><tr><th>式</th><th>n</th><th>加重絶対誤差</th></tr>' + st.map(x => `<tr><td>${esc(x.label)}</td><td>${x.n}</td><td>${pct(x.wAbsErr)}</td></tr>`).join('') + '</table>';
  if (battle && battle.length) h += '<b>戦闘全体の比較</b><ul>' + battle.map(b => b.comparable ? `<li>観測の勝者 ${b.observedWinner}（シミュ上の確率 ${pct(b.observedWinnerSimProb)}）／最終兵力が90%区間内: ${b.insideCount}/6</li>` : `<li class="ng">比較不可: ${esc(b.reason)}</li>`).join('') + '</ul>';
  return h;
}
function runCompare(reports) {
  if (!reports.length) { note('cmpout', '戦報がありません', 'bad'); return; }
  const c = P.compareEvents(reports), battle = reports.filter(r => r.sides && r.result && !P.isSyntheticOrigin(r)).map(r => P.compareBattle(r, info, {}, 300));
  note('cmpout', renderCompare(c, battle) + `<p class="small">${esc(E.formulaStatus().banner)}</p>`);
}
$('cmpRun').onclick = () => { try { const j = parse($('cmpText').value); runCompare(Array.isArray(j) ? j : [j]); } catch (e) { note('cmpout', esc(e.message), 'bad'); } };
$('cmpSynth').onclick = () => { const m = $('cmpModel').value; const r = P.makeSyntheticEvents(600, 11, { physModel: m }); $('cmpText').value = JSON.stringify(r).slice(0, 4e5); runCompare([r]); };

/* 4. 探索 + 測定履歴 */
const hist = []; try { const h = JSON.parse(localStorage.getItem('lab-hist') || '[]'); if (Array.isArray(h)) hist.push(...h); } catch (e) {}
const saveHist = () => { try { localStorage.setItem('lab-hist', JSON.stringify(hist.slice(-200))); } catch (e) {} };
const baseName = (v) => String(v).replace(' (推奨)', '');
const median = (a) => { const x = a.slice().sort((p, q) => p - q), m = x.length >> 1; return x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2; };
function renderHist() {
  $('histTable').innerHTML = '<tr><th>#</th><th>方式</th><th>予算</th><th>seed</th><th>試合</th><th>ms</th><th>1位</th><th>上位10平均</th></tr>' +
    hist.slice(-30).map((h, i) => `<tr><td>${hist.length - Math.min(30, hist.length) + i + 1}</td><td>${esc(h.method)}</td><td>${h.budget}</td><td>${h.seed}</td><td>${h.battles}</td><td><b>${h.ms}</b></td><td>${h.top1}</td><td>${h.top10}</td></tr>`).join('');
  $('histInfo').textContent = `${hist.length}件の測定を記録（直近30件を表示。コピーには全件が入ります）`;
}
function histSummary() {
  const g = {}; hist.forEach(h => { (g[h.method + '|' + h.budget + '|' + h.seed] = g[h.method + '|' + h.budget + '|' + h.seed] || []).push(h); });
  const medians = Object.entries(g).map(([k, a]) => { const [m, b, sd] = k.split('|'); return { model: a[0].model || 'v1-baseline', method: m, budget: +b, seed: +sd, runs: a.length, msList: a.map(x => x.ms), medianMs: median(a.map(x => x.ms)), maxMs: Math.max(...a.map(x => x.ms)), top1: a[a.length - 1].top1, top10Mean: a[a.length - 1].top10 }; });
  return { note: '検証ラボ(主スレッド実行・30msごとにyield)での探索時間。合成データによる参考値。基準ページのWorker計測とは条件が異なる',
    device: { ua: navigator.userAgent, cores: navigator.hardwareConcurrency || null, visibility: document.visibilityState, online: navigator.onLine, secure: window.isSecureContext, screen: `${screen.width}x${screen.height}@${devicePixelRatio}`, charging: $('charging').value, lowPower: $('lowpower').value, device: $('device').value || '(未入力)' },
    medians, runs: hist, formulaStatus: E.formulaStatus().banner, exportedAt: new Date().toISOString() };
}
async function copyText(t) {
  let ok = false; try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(t); ok = true; } } catch (e) {}
  if (!ok) { try { const ta = $('histText'); ta.value = t; ta.focus(); ta.select(); ta.setSelectionRange(0, t.length); ok = document.execCommand('copy'); } catch (e) {} }
  $('histText').value = t; return ok;
}
$('histCopy').onclick = async () => { if (!hist.length) { $('histMsg').textContent = 'まだ測定がありません'; return; } const t = JSON.stringify(histSummary(), null, 1); const ok = await copyText(t); $('histMsg').textContent = ok ? `コピーしました（${hist.length}件・${t.length}文字）` : 'コピーに失敗。下の欄を長押しして全選択→コピーしてください'; };
$('histClear').onclick = () => { hist.length = 0; saveHist(); renderHist(); $('histMsg').textContent = '履歴を消去しました'; };
$('srCancel').onclick = () => { cancelReq = true; };
function currentFixture() { const fx = info ? info.fixture : E.makeFixture('medium'); return fx; }
// 1回の探索を実行して履歴に積む。戻り値: {r, ms}
async function execSearch(method, budget, seed, fx, model) {
  const ctl = E.mkCtl({ yield: () => new Promise(r => setTimeout(r, 0)), cancelled: () => cancelReq }), rules = E.rulesFor(model || 'v1-baseline');
  const evalFn = (c, e, t, sb) => E.evalBlock(fx, rules, c, e, t, sb, ctl, []);
  const t0 = performance.now(); const r = await S.runMethod(method, { fx, enemies: fx.enemies, evalFn, budget, seed, nGen: 1500 }); const ms = performance.now() - t0;
  if (!cancelReq && r.top.length) { hist.push({ at: new Date().toISOString(), method, model: model || 'v1-baseline', budget, seed, battles: r.battles, ms: Math.round(ms), top1: +r.top[0].score.toFixed(1), top10: +(r.top.reduce((a, t) => a + t.score, 0) / r.top.length).toFixed(2) }); saveHist(); renderHist(); }
  return { r, ms };
}
function showResult(r, ms, fx, method) {
  const cov = info ? info.coverage.notice : ['合成データ(実ゲームの結果ではありません)'];
  const nm = (t) => t.team.u.map(u => esc((fx.generals[u.g].name || u.g) + '[' + u.t.map(x => fx.tactics[x].name || x).join(',') + ']')).join(' / ');
  note('srout', `<p><b>${esc(method)}・${r.battles}試合・${ms.toFixed(0)}ms</b>${cancelReq ? '（中断・履歴には記録しません）' : '（履歴に記録しました）'}。「探索した範囲内の上位」であり最強の保証ではありません。</p><p class="ng">${esc(E.formulaStatus().banner)}</p>${cov.length ? '<ul class="ng">' + cov.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>' : ''}<table><tr><th>#</th><th>編成(大将/副将/副将)</th><th>スコア</th></tr>${r.top.map((t, i) => `<tr><td>${i + 1}</td><td>${nm(t)}</td><td>${t.score.toFixed(1)}</td></tr>`).join('')}</table>`);
}
const busy = (b) => { document.querySelectorAll('button.run').forEach(x => x.disabled = b); $('srCancel').disabled = !b; };
$('srRun').onclick = async () => {
  const fx = currentFixture(), fe = E.feasibility(fx, { costLimit: fx.costLimit }); if (!fe.ok || !fx.enemies.length) { note('srout', '探索できません: ' + esc(fe.ok ? '比較相手の敵編成を作れません' : fe.reason), 'bad'); return; }
  cancelReq = false; busy(true); note('srout', '探索中…');
  try { const m = baseName($('srMethod').value), { r, ms } = await execSearch(m, +$('srBudget').value, +$('srSeed').value | 0, fx, $('srModel').value); if (r.error) note('srout', '探索できません: ' + esc(r.reason || r.error), 'bad'); else showResult(r, ms, fx, m + ' / ' + $('srModel').value + ($('srModel').value === 'v2-candidate' ? '(未検証の候補モデル)' : '')); } catch (e) { note('srout', esc(e.message), 'bad'); }
  busy(false);
};
// 自動測定: 条件ごとに reps 回(既定3)。終わったら履歴をコピー
const AUTO = [['baseline', 8640], ['halving+light+mut+final', 25920], ['halving+light+mut+final', 86400]];
async function autoBench(opts) {
  opts = Object.assign({ reps: 3, conds: AUTO, seed: 42, copy: true }, opts); const fx = currentFixture();
  const fe = E.feasibility(fx, { costLimit: fx.costLimit }); if (!fe.ok || !fx.enemies.length) { note('srout', '探索できません: ' + esc(fe.ok ? '比較相手の敵編成を作れません' : fe.reason), 'bad'); return; }
  cancelReq = false; busy(true); const total = opts.conds.length * opts.reps; let n = 0;
  try {
    await execSearch('baseline', 8640, opts.seed + 1000, fx, 'v1-baseline').then(() => hist.pop()) // ウォームアップ(履歴には残さない)
      .catch(() => {}); renderHist();
    for (const [m, b] of opts.conds) for (let i = 0; i < opts.reps && !cancelReq; i++) { note('srout', `自動測定中… ${++n}/${total}（${esc(m)}・${b}）`); await execSearch(m, b, opts.seed, fx, 'v1-baseline'); }
    note('srout', cancelReq ? '自動測定を中断しました' : `自動測定が完了しました（${total}回）。「履歴をコピー」を押して貼り付けてください`);
    if (!cancelReq && opts.copy) $('histCopy').click();
  } catch (e) { note('srout', esc(e.message), 'bad'); }
  busy(false);
}
$('autoBench').onclick = () => autoBench();
renderHist();
/* 6. 公開資料 */
let evData = null, evImp = null;
const tbl = (head, rows) => '<table><tr>' + head.map(h => `<th>${esc(h)}</th>`).join('') + '</tr>' + rows.map(r => '<tr>' + r.map(c => `<td>${esc(c)}</td>`).join('') + '</tr>').join('') + '</table>';
function evLoad() { try { evData = parse($('evText').value); const v = V.validateEvidence(evData); if (!v.ok) throw new Error(v.errors.join(' / ')); return true; } catch (e) { note('evout', esc(e.message), 'bad'); return false; } }
$('evSample').onclick = () => { $('evText').value = document.getElementById('evidence1').textContent; $('evImport').click(); };
$('evImport').onclick = () => {
  if (!evLoad()) return; evImp = V.importEvidence(evData);
  const g = evImp.log.generals, t = evImp.log.tactics;
  note('evout', `<p><b>取り込み結果（すべて tier=未確認）</b>　武将${g.length}名・戦法${t.length}件(+固有${g.length}件)　${esc(evImp.log.notes[0])}</p><ul class="ng">${evImp.log.notes.slice(1).map(x => '<li>' + esc(x) + '</li>').join('')}</ul>` +
    '<b>戦法の変換</b>' + tbl(['戦法', '種別', '変換結果', '理由'], t.map(x => [x.name, x.kind, x.status, x.reasons.join(' / ')])) +
    '<details><summary>武将(Lv50素値の整合・兵種・固有戦法)</summary>' + tbl(['武将', 'Lv50整合', '兵種', '固有戦法'], g.map(x => [x.name, x.lv50Check.ok ? 'OK(差' + x.lv50Check.maxDev + ')' : 'NG', x.troopType, x.innate])) + '</details>');
};
$('evToReg').onclick = () => { if (!evImp) { $('evImport').click(); if (!evImp) return; } $('assumed').checked = false; $('regText').value = JSON.stringify(evImp.registry, null, 1); loadRegistry(evImp.registry); };
$('evCompare').onclick = () => {
  if (!evLoad()) return; const c = V.compareModels(evData), a = c.models['v1-baseline'], b = c.models['v2-candidate'];
  const heal = a.heal.rows.map((r, i) => [r.troops, r.observed, r.predicted + ' (' + r.errPct + '%)', b.heal.rows[i].predicted + ' (' + b.heal.rows[i].errPct + '%)']);
  note('evout', `<p class="small">${esc(c.scope)}</p><b>回復量（知略229・率66%の公開5点）</b>` + tbl(['兵力', '公開値', 'v1(線形)', 'v2(折れ線)'], heal) +
    `<p class="ng">v2は同じ5点から作った折れ線のため、この表の一致は検証ではありません。1点抜き(leave-one-out)の内側の最大誤差は ${c.loo.looMaxAbsErrPctInterior}%、v1(線形)の最大誤差は ${c.loo.linearMaxAbsErrPct}% です(点が5つしかなく、最終点より先は外挿しません)。</p>` +
    '<b>床・相性</b>' + tbl(['項目', 'v1', 'v2'], [['床: 公開7点が範囲内', a.floor.hits + '/' + a.floor.n, b.floor.hits + '/' + b.floor.n], ['床: 兵300の床', a.floor.lowTroopsFloorAt300, b.floor.lowTroopsFloorAt300 + '（下限11。根拠は「兵600以下で約11」の報告のみ）'], ['相性(有利/不利)が基準値±3%', a.compat.advOk && a.compat.disOk ? '整合' : '不整合', b.compat.advOk && b.compat.disOk ? '整合' : '不整合']]) +
    `<p class="small">${esc(a.compat.summary)}。著者の中立予測は実測ではなく、分母の取り方で比が±2%揺れるため係数は確定しません。</p>`);
};
/* 7. 研究モード */
let rcat = null;
$('rcLevel').innerHTML = '<option value="10">戦法レベル: Lv10</option><option value="1">戦法レベル: Lv1</option>' + [2, 3, 4, 5, 6, 7, 8, 9].map(l => `<option value="${l}">戦法レベル: Lv${l}(未掲載)</option>`).join('');
const rcSel = () => { const tl = {}; document.querySelectorAll('.rcTl').forEach(s => { if (s.value) tl[s.dataset.id] = +s.value; }); const ty = $('rcType').value; return { level: +$('rcLevel').value, version: $('rcVersion').value, rangePick: $('rcPick').value || null, partial: $('rcPartial').checked, tacticLevels: tl, rankUp: +$('rcRank').value, troopType: ty === 'auto' ? 'auto' : +ty }; };
$('rcTraitImport').onclick = () => {
  if (!rcat) { note('rcSummary', '先に研究用資料を取り込んでください', 'bad'); return; }
  try { const lg = TRT.attachTraits(rcat, parse($('rcTraitText').value)); const bad = lg.troopBonusChecks.filter(x => !x.consistent);
    note('rcSummary', `<p><b>特性を結合しました（未検証・保存しません）</b> 結合${lg.joined.length}名・未結合${lg.unmatched.length}名${lg.unmatched.length ? '(' + esc(lg.unmatched.join('、')) + ')' : ''}・出典間の矛盾${lg.conflicts.length}件</p><p class="small">凸数を選ぶと、解放された特性が研究モードに反映されます。兵種ボーナスは特性側のみ使用し、マスターの値は二重に加えません。${bad.length ? '兵種ボーナスがマスターと特性で食い違う武将: ' + esc(bad.map(x => x.general).join('、')) + '(矛盾として登録)' : ''}</p>`); }
  catch (e) { note('rcSummary', esc(e.message), 'bad'); }
};
$('rcImport').onclick = () => {
  try {
    const ev = parse($('rcText').value), r = CT.importEvidence2(ev); rcat = r.catalog; const rp2 = r.report;
    note('rcSummary', `<p><b>取り込み完了（研究用・公開不可=${rp2.republishAllowed ? 'いいえ' : 'はい'}）</b> 武将${rp2.generals}・戦法${rp2.tactics}・パラメータ${rp2.parameterCells}件(掲載レベルの値${rp2.knownLevelValues}個)・出典間の矛盾${rp2.conflicts}件・調整前後のある戦法: ${esc(rp2.versionsWithEarlier.join('、') || 'なし')}</p><p class="small">武将特性・凸数は未収集(「なし」ではなく未収集として保持)。全項目が未確認です。</p>`);
    $('rcTactics').innerHTML = '<tr><th>戦法</th><th>種別</th><th>掲載レベル</th><th>版</th><th>レベル</th></tr>' + rcat.tactics.map(t => { const lv = new Set(); for (const v of Object.values(t.versions)) for (const e of v.effects) for (const c of Object.values(e.params)) LV.knownLevels(c).forEach(x => lv.add(x)); const o = t.outer ? LV.knownLevels(t.outer) : []; o.forEach(x => lv.add(x)); return `<tr><td>${esc(t.name)}${t.owner ? '<br><span class="small">' + esc(t.owner) + 'の固有</span>' : ''}</td><td>${esc(t.kind)}</td><td>${[...lv].sort((a, b) => a - b).map(x => 'Lv' + x).join('/') || '-'}</td><td>${Object.keys(t.versions).map(v => v === 'current' ? '現行' : '旧版').join('+')}</td><td><select class="rcTl" data-id="${esc(t.id)}" style="width:auto"><option value="">全体</option>${LV.LEVELS.map(l => `<option value="${l}">Lv${l}</option>`).join('')}</select></td></tr>`; }).join('');
    $('rcControls').hidden = false;
  } catch (e) { note('rcSummary', esc(e.message), 'bad'); }
};
function rcResult(r) {
  const cov = r.coverage.tactics, st = { included: '採用', partial: '一部採用', excluded: '除外' };
  let h = `<p class="ng"><b>${esc(r.banner)}</b></p><p class="ng">${esc(E.formulaStatus().banner)}</p>`;
  if (r.error) h += `<p class="ng">探索できません: ${esc(r.reason)}</p>`; else h += `<p>${r.battles}試合（v1基準モデル・研究モード）</p><table><tr><th>#</th><th>編成</th><th>スコア</th></tr>${r.top.map((t, i) => `<tr><td>${i + 1}</td><td>${esc(t.names)}</td><td>${t.score}</td></tr>`).join('')}</table>`;
  h += '<details open><summary>戦法の採否と除外理由</summary>' + tbl(['戦法', 'Lv', '版', '採否', '理由'], cov.map(c => [c.name + (c.owner ? '(' + c.owner + ')' : ''), 'Lv' + c.level, c.version + (c.versionNote ? '※' + c.versionNote : ''), st[c.status], c.reasons.join(' / ')])) + '</details>';
  if (r.coverage.traits && r.coverage.traits.length) h += '<details><summary>武将特性（凸数ごとの有効・未解放・除外）</summary>' + tbl(['武将', '凸', '有効', '未解放', '除外/戦闘外'], r.coverage.traits.map(x => [x.general, x.rank, x.active.map(a => a.name).join('、') || '-', x.inactive.length + '件', x.excluded.map(e => e.name + '(' + e.reason + ')').concat((x.nonBattle || []).map(n => n.name + '(' + n.note + ')')).join(' / ') || '-'])) + '</details>';
  const bad = r.coverage.generals.filter(g => g.status === 'excluded'); if (bad.length) h += '<details><summary>除外された武将</summary>' + tbl(['武将', '理由'], bad.map(g => [g.name, g.reasons.join(' / ')])) + '</details>';
  h += '<details><summary>この結果が依存している仮定(' + r.assumptions.length + ')</summary><ul>' + r.assumptions.map(a => '<li>' + esc(a) + '</li>').join('') + '</ul></details>';
  if (r.conflicts.length) h += '<p class="ng">未解決の出典間矛盾(' + r.conflicts.length + '件): ' + esc(r.conflicts.map(c => c.tactic + ' ' + c.param + (c.level ? ' Lv' + c.level : '')).join('、')) + '。該当レベルは使用していません。</p>';
  return h;
}
$('rcRun').onclick = async () => { if (!rcat) return; note('rcOut', '探索中…'); try { note('rcOut', rcResult(await CT.researchSearch(rcat, rcSel(), { budget: 8640 }))); } catch (e) { note('rcOut', esc(e.message), 'bad'); } };
$('rcSens').onclick = async () => {
  if (!rcat) return; note('rcOut', '感度を計算中…'); const base = rcSel();
  try { const r = await CT.sensitivity(rcat, base, [{ label: '現在の設定', sel: {} }, { label: 'Lv1', sel: { level: 1, tacticLevels: {} } }, { label: 'Lv10', sel: { level: 10, tacticLevels: {} } }, { label: '旧版', sel: { version: 'earlier' } }, { label: '範囲=最大', sel: { rangePick: 'max' } }, { label: '範囲=最小', sel: { rangePick: 'min' } }, { label: '厳格モード', sel: { partial: false } }], { budget: 8640 });
    note('rcOut', `<p class="ng"><b>${esc(CT.BANNER)}</b></p><p>${r.top1Varies ? '設定によって1位が変わります(仮定に敏感)。' : '1位は変わりませんでした。'}</p>` + tbl(['設定', '探索', '1位の編成', 'スコア', '上位10の重なり'], r.rows.map(x => [x.variant, x.feasible ? '可' : '不可: ' + x.reason, x.top1 || '-', x.top1Score == null ? '-' : x.top1Score, x.overlapWithFirst == null ? '-' : x.overlapWithFirst + '/10'])) + `<p class="small">${esc(r.note)}</p>`); } catch (e) { note('rcOut', esc(e.message), 'bad'); }
};
$('rcConf').onclick = () => {
  if (!rcat) return; let h = '<b>出典間の矛盾（検証対象）</b>' + tbl(['対象', 'パラメータ', 'Lv', '候補値', '状態'], rcat.conflicts.map(c => [c.tactic || c.topic, c.param || '-', c.level || '-', c.candidates.map(x => x.value).join(' / '), c.blocking ? '未解決・使用禁止' : '未解決(参考)']));
  const lv = +$('rcLevel').value, rows = rcat.tactics.map(t => LV.diffVersions(t, Math.min(10, Math.max(1, lv)))).filter(Boolean);
  h += `<b>調整前後の差（Lv${lv}）</b>` + (rows.length ? tbl(['戦法', 'パラメータ', '調整前', '現行'], rows.flatMap(d => d.rows.map(r => [d.tactic, r.param, r.earlier == null ? '未掲載' : r.earlier, r.current == null ? '未掲載' : r.current]))) + '<p class="small">調整日・対象ビルドは未確認で、どちらが実機の版かは未確定です。</p>' : '<p class="small">旧版のある戦法がありません。</p>');
  note('rcOut', h);
};
renderFormulas(); renderV2();
$('info').textContent = `engine ${E.ENGINE_VERSION} / registry ${R.SCHEMA} / report ${P.SCHEMA}`;
$('srBudget').value = String(S.DEFAULT_BUDGET); // 既定予算(search2.jsの定数)
window.__lab = { loadRegistry, runCompare, getInfo: () => info, autoBench, hist };
})();
