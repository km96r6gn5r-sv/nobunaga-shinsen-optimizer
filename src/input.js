/* 第5工程: 入力基盤のUI。すべて端末内(localStorage・ファイル)で完結し、通信しない。 */
(function () {
'use strict';
const E = ShinsenEngine, H = ShinsenHoldings, TD = ShinsenTacticData, RIO = ShinsenReportIO, K = ShinsenConstraints, P = ShinsenReport;
const $ = (id) => document.getElementById(id), esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const KEY = { h: 'shinsen.holdings', t: 'shinsen.tacticdata', r: 'shinsen.reports' };
const store = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } } };
const num = (v) => { v = String(v).trim(); if (v === '') return null; const n = +v; return isFinite(n) ? n : NaN; };
const tri = (v) => v === '' ? null : v === '1';
const list = (v) => { v = String(v).trim(); return v === '' ? null : v.split(/[,、]/).map(x => x.trim()).filter(Boolean); };
const names = (v) => String(v).split(/[,、]/).map(x => x.trim()).filter(Boolean);
function download(name, text) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); }
const readText = (f) => new Promise((ok, ng) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ng(r.error); r.readAsText(f); });
const readBytes = (f) => new Promise((ok, ng) => { const r = new FileReader(); r.onload = () => ok(new Uint8Array(r.result)); r.onerror = () => ng(r.error); r.readAsArrayBuffer(f); });

let h = (() => { const t = store.get(KEY.h); if (t) { const r = H.restore(t); if (r.ok) return r.holdings; } return H.create(); })();
let td = (() => { const t = store.get(KEY.t); if (t) { const r = TD.restore(t); if (r.ok) return r.db; } return TD.create(); })();
let reports = (() => { try { return JSON.parse(store.get(KEY.r) || '[]'); } catch (e) { return []; } })();
let drafts = [];
const saveH = () => { try { store.set(KEY.h, H.serialize(h)); } catch (e) { $('hOut').textContent = '保存できません: ' + e.message; } };
const saveT = () => { try { store.set(KEY.t, TD.serialize(td)); } catch (e) { $('tOut').textContent = '保存できません: ' + e.message; } };
const saveR = () => store.set(KEY.r, JSON.stringify(reports));

/* ---- 1. 所持 ---- */
function showH() {
  $('hCost').value = h.costLimit == null ? '' : h.costLimit; $('hFac').value = h.facilityLevel == null ? '' : h.facilityLevel;
  ['足軽', '騎兵', '弓兵', '鉄砲'].forEach((n, i) => { $('hT' + i).value = h.troopLevels[n] == null ? '' : h.troopLevels[n]; });
  const s = H.summary(h), v = H.validate(h);
  $('hOut').innerHTML = `武将 ${s.generals}名(所持${s.owned}/未所持${s.notOwned}/所持不明${s.unknownOwnership})` + (v.ok ? '' : `<br><span class="ng">${esc(v.errors.slice(0, 3).join(' / '))}</span>`);
  const q = (x) => x == null ? '<span class="small">不明</span>' : esc(x);
  $('hTable').innerHTML = '<tr><th>武将</th><th>所持</th><th>Lv</th><th>凸</th><th>能力値</th><th>戦法</th></tr>' + Object.entries(h.generals).map(([n, g]) => `<tr><td>${esc(n)}</td><td>${g.owned == null ? q(null) : g.owned ? '所持' : '未所持'}</td><td>${q(g.level)}</td><td>${q(g.rankUp)}</td><td>${g.stats ? H.STATS.map(k => q(g.stats[k])).join('/') : q(null)}</td><td>${esc(Object.entries(g.tactics || {}).map(([t, x]) => t + (x.level != null ? ':' + x.level : '')).join(', '))}</td></tr>`).join('');
}
$('hApplyG').onclick = () => {
  const c = num($('hCost').value), f = num($('hFac').value), tl = [0, 1, 2, 3].map(i => num($('hT' + i).value));
  if ([c, f, ...tl].some(Number.isNaN)) { $('hOut').textContent = '数値で入力してください'; return; }
  h.costLimit = c; h.facilityLevel = f; ['足軽', '騎兵', '弓兵', '鉄砲'].forEach((n, i) => { h.troopLevels[n] = tl[i]; });
  const v = H.validate(h); if (!v.ok) { $('hOut').textContent = v.errors[0]; return; } saveH(); showH();
};
function readGeneral() {
  const st = [0, 1, 2, 3].map(i => num($('gS' + i).value)), al = [0, 1, 2, 3].map(i => num($('gA' + i).value));
  const allNull = (a) => a.every(x => x === null);
  const tac = {}; const tt = list($('gTac').value); if (tt) for (const x of tt) { const [n, l] = x.split(/[:：]/); tac[n.trim()] = { owned: true, level: l == null || l.trim() === '' ? null : +l }; }
  return { owned: tri($('gOwned').value), level: num($('gLv').value), rankUp: num($('gRank').value), awakened: tri($('gAwk').value), tacticSlots: num($('gSlots').value),
    stats: allNull(st) ? null : { atk: st[0], def: st[1], int: st[2], spd: st[3] }, allocation: allNull(al) ? null : { atk: al[0], def: al[1], int: al[2], spd: al[3] },
    equipment: list($('gEq').value), skills: list($('gSk').value), tactics: tac };
}
$('gSave').onclick = () => {
  const n = $('gName').value.trim(); if (!n) { $('hOut').textContent = '武将名を入力してください'; return; }
  const g = readGeneral(), flat = [g.level, g.rankUp, g.tacticSlots, ...(g.stats ? Object.values(g.stats) : []), ...(g.allocation ? Object.values(g.allocation) : [])]; if (flat.some(Number.isNaN)) { $('hOut').textContent = '数値で入力してください'; return; }
  const trial = JSON.parse(JSON.stringify(h)); trial.generals[n] = Object.assign(H.generalEntry(), g); const v = H.validate(trial); if (!v.ok) { $('hOut').textContent = v.errors[0]; return; }
  H.setGeneral(h, n, Object.assign(H.generalEntry(), g)); saveH(); showH();
};
$('gLoad').onclick = () => {
  const n = $('gName').value.trim(), g = h.generals[n]; if (!g) { $('hOut').textContent = '登録がありません'; return; }
  const s = (x) => x == null ? '' : x; $('gOwned').value = g.owned == null ? '' : g.owned ? '1' : '0'; $('gLv').value = s(g.level); $('gRank').value = s(g.rankUp); $('gAwk').value = g.awakened == null ? '' : g.awakened ? '1' : '0'; $('gSlots').value = s(g.tacticSlots);
  H.STATS.forEach((k, i) => { $('gS' + i).value = g.stats ? s(g.stats[k]) : ''; $('gA' + i).value = g.allocation ? s(g.allocation[k]) : ''; });
  $('gEq').value = g.equipment ? g.equipment.join(',') : ''; $('gSk').value = g.skills ? g.skills.join(',') : ''; $('gTac').value = Object.entries(g.tactics || {}).map(([t, x]) => t + (x.level != null ? ':' + x.level : '')).join(',');
};
$('gDel').onclick = () => { const n = $('gName').value.trim(); if (h.generals[n]) { delete h.generals[n]; saveH(); showH(); } };
$('hDl').onclick = () => { try { download('holdings.json', H.serialize(h)); } catch (e) { $('hOut').textContent = e.message; } };
$('hFile').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; const r = H.restore(await readText(f)); if (!r.ok) { $('hOut').textContent = '読み込めません: ' + r.errors[0]; return; } h = r.holdings; saveH(); showH(); };

/* ---- 2. 戦法データ ---- */
$('tParam').innerHTML = Object.entries(TD.PARAMS).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
$('tLv').innerHTML = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(l => `<div><label>Lv${l}</label><input id="tL${l}" inputmode="decimal"></div>`).join('');
let pendingImage = null;
const refreshSrc = () => { $('tSrc').innerHTML = '<option value="">(選択)</option>' + Object.values(td.sources).map(s => `<option value="${esc(s.id)}">${esc(s.id)} ${esc(s.label)}${s.image ? ' [画像]' : ''}</option>`).join(''); };
function showT() {
  refreshSrc(); const cf = TD.conflicts(td), rw = TD.rateWarnings(td), di = TD.duplicateImages(td);
  $('tOut').innerHTML = `戦法 ${Object.keys(td.tactics).length}件 / 出典 ${Object.keys(td.sources).length}件 / 矛盾 ${cf.filter(c => c.open).length}件(未解決)` + (rw.length ? '<br>' + esc(rw.join(' / ')) : '') + (di.length ? '<br>同じ画像が複数の出典に登録されています' : '');
  $('tTable').innerHTML = '<tr><th>戦法</th><th>項目@地域|シーズン|版</th><th>Lv1〜10</th><th>状態</th></tr>' + Object.values(td.tactics).flatMap(t => Object.entries(t.params).map(([k, s]) => `<tr><td>${esc(t.name)}</td><td>${esc(k)}</td><td>${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(l => { const r = TD.get(td, t.name, s.param, s.context, l); return r.status === 'known' ? r.value : r.status === 'conflict' ? '<b class="ng">矛盾</b>' : '·'; }).join(' ')}</td><td>${s.cell.conflict && s.cell.conflict.unresolved !== false ? '<span class="ng">矛盾(未解決): ' + s.cell.conflict.candidates.map(c => esc(c.value + '(' + c.source + ')')).join(' / ') + '</span>' : '<span class="small">未検証</span>'}</td></tr>`)).join('');
}
$('sAdd').onclick = () => { try { const id = $('sId').value.trim(); const src = pendingImage ? TD.imageSource(id, pendingImage.name, pendingImage.bytes, $('sLabel').value) : { id, label: $('sLabel').value, kind: 'text' }; TD.addSource(td, src); pendingImage = null; $('sImg').value = ''; saveT(); showT(); } catch (e) { $('tOut').textContent = e.message; } };
$('sImg').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; pendingImage = { name: f.name, bytes: await readBytes(f) }; $('tOut').textContent = `画像「${f.name}」を端末内で読みました(ハッシュ ${TD.hashBytes(pendingImage.bytes)})。出典IDを入れて「出典を追加」で登録。画像は保存・送信されません。`; };
$('tPut').onclick = () => {
  const name = $('tName').value.trim(), param = $('tParam').value, src = $('tSrc').value, meta = { source: src, region: $('tReg').value.trim(), season: $('tSea').value.trim(), version: $('tVer').value.trim() }; let n = 0;
  try { if (!name) throw new Error('戦法名を入力してください'); for (let l = 1; l <= 10; l++) { const v = num($('tL' + l).value); if (v === null) continue; if (Number.isNaN(v)) throw new Error(`Lv${l}: 数値で入力してください`); TD.put(td, name, param, l, v, meta); n++; } if (!n) throw new Error('値が1つも入力されていません'); saveT(); showT(); $('tOut').innerHTML += `<br>${n}件登録しました`; } catch (e) { $('tOut').textContent = e.message; }
};
$('tDl').onclick = () => { try { download('tacticdata.json', TD.serialize(td)); } catch (e) { $('tOut').textContent = e.message; } };
$('tFile').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; const r = TD.restore(await readText(f)); if (!r.ok) { $('tOut').textContent = '読み込めません: ' + r.errors[0]; return; } td = r.db; saveT(); showT(); };

/* ---- 3. 戦報 ---- */
function showR() {
  const rows = reports.map(r => ({ id: r.id, st: RIO.status(r), ev: (r.events || []).length })).concat(drafts.map(d => ({ id: d.id, st: { status: 'draft', level: null, missing: d.missing }, ev: 0 })));
  $('rTable').innerHTML = '<tr><th>ID</th><th>状態</th><th>用途</th><th>不足</th></tr>' + rows.map(x => `<tr><td>${esc(x.id)}</td><td class="${x.st.status === 'ready' ? 'ok' : 'ng'}">${x.st.status === 'ready' ? '検証可能(ready)' : '入力途中(draft)'}</td><td>${x.st.level === 'battle' ? 'イベント+戦闘比較' : x.st.level === 'events' ? 'イベント比較' : '-'}</td><td class="small">${esc((x.st.missing || []).slice(0, 2).join(' / '))}</td></tr>`).join('');
}
async function doImport(texts) {
  const out = RIO.importTexts(texts, reports); reports = reports.concat(out.ready); drafts = drafts.concat(out.drafts); saveR(); showR();
  $('rOut').textContent = `取り込み ${out.ready.length}件 / 入力途中 ${out.drafts.length}件 / 重複 ${out.duplicates.length}件 / 取り込めない ${out.rejected.length}件` + out.rejected.slice(0, 3).map(x => '\n  ・' + x.error).join('') + out.duplicates.slice(0, 3).map(x => '\n  ・重複: ' + x.reason).join('');
}
$('rImport').onclick = () => { const t = $('rText').value.trim(); if (t) doImport([t]); else $('rOut').textContent = '戦報JSONを貼り付けるか、ファイルを選んでください'; };
$('rFiles').onchange = async (e) => { const fs = [...e.target.files]; if (!fs.length) return; const ts = []; for (const f of fs) { try { ts.push(await readText(f)); } catch (er) { ts.push(''); } } doImport(ts); };
$('rTpl').onclick = () => { const r = RIO.fromForm({ region: $('rReg').value, season: $('rSea').value, gameVersion: $('rVer').value, collectedAt: $('rDate').value, consent: $('rCons').value === '1', battleId: $('rBid').value, events: [], sides: [{ units: [{ name: '', type: '', troops0: '', tactics: [''] }] }, { units: [] }] }); $('rText').value = JSON.stringify(r, null, 1); $('rOut').textContent = 'ひな形を出しました。内容を埋めてから「読み込む」。足りない項目は入力途中(draft)として残ります。'; };
const bundle = () => RIO.exportBundle(reports);
$('rBundle').onclick = () => { const b = JSON.parse(bundle()); if (!b.count) { $('rOut').textContent = '書き出せる戦報(ready)がありません'; return; } download('reports-bundle.json', JSON.stringify(b, null, 1)); $('rOut').textContent = `${b.count}件を匿名化して書き出しました(入力途中・所持データは含みません)`; };
$('rShare').onclick = async () => { const b = JSON.parse(bundle()); if (!b.count) { $('rOut').textContent = '共有できる戦報(ready)がありません'; return; } const txt = JSON.stringify(b, null, 1); try { if (navigator.share) { await navigator.share({ title: '戦報(匿名化済み)', text: txt }); return; } } catch (e) { if (e && e.name === 'AbortError') return; } try { await navigator.clipboard.writeText(txt); $('rOut').textContent = '共有シートが使えないため、クリップボードにコピーしました'; } catch (e) { $('rText').value = txt; $('rOut').textContent = '入力欄に出しました。コピーしてください'; } };

/* ---- 4. 編成条件 ---- */
const fx = E.makeFixture('medium'); fx.tactics.forEach(t => { t.name = 'T' + t.id; });
$('cObj').innerHTML = Object.entries(K.OBJECTIVES).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
$('cRun').onclick = async () => {
  const useH = $('cUse').value === '1', spec = { requiredGenerals: names($('cReqG').value), bannedGenerals: names($('cBanG').value), commander: $('cCmd').value.trim() || null, requiredTactics: names($('cReqT').value), bannedTactics: names($('cBanT').value), troopTypes: names($('cTy').value), costLimit: num($('cCost').value), objective: $('cObj').value };
  const nT = Math.max(1, Math.min(4, +$('cN').value || 1)); if (Number.isNaN(spec.costLimit)) { $('cOut').textContent = 'コスト上限は数値で'; return; }
  const c = K.compile(spec, fx, useH ? h : null); if (!c.ok) { $('cOut').innerHTML = '<span class="ng">' + esc(c.errors.join('\n')) + '</span>' + (c.unusable.length ? '\n使えない武将(例): ' + esc(c.unusable.slice(0, 5).map(u => u.name + '(' + u.reasons.join('、') + ')').join(' / ')) : ''); return; }
  const search = async (cons, pools) => { const cd = E.genCandidates(fx, 60, 11, cons, pools); return cd.length ? { team: cd[0] } : null; };
  const pl = await K.planTeams(fx, nT, spec, useH ? h : null, search, {});
  $('cOut').innerHTML = (pl.ok ? `条件を満たす編成を${pl.teams.length}部隊分作れました(貪欲法・全体最適ではありません)。評価目的: ${esc(K.OBJECTIVES[spec.objective])}\n` + pl.teams.map((t, i) => `部隊${i + 1}: ` + t.u.map(s => fx.generals[s.g].name + '[' + [fx.tactics[fx.generals[s.g].innate].name, fx.tactics[s.t[0]].name, fx.tactics[s.t[1]].name].join('/') + ']').join(' ')).join('\n') + (pl.violations.length ? '\n重複: ' + pl.violations.join(' / ') : '\n部隊間の武将・戦法の重複なし') : '<span class="ng">' + esc(pl.error) + '</span>') + (c.warnings.length ? '\n注意: ' + esc(c.warnings.join(' / ')) : '');
};

/* ---- 5. 性能測定 ---- */
const sleep = () => new Promise(r => setTimeout(r, 0));
let perfJson = '';
$('pRun').onclick = async () => {
  $('pRun').disabled = true; $('pOut').textContent = '測定中…'; await sleep();
  const res = { tool: 'input-perf-0.1', ua: navigator.userAgent, cores: navigator.hardwareConcurrency || null, at: new Date().toISOString(), runs: [] };
  try {
    const f = E.makeFixture('medium'), ctx = E.prepare(f, f.enemies[0], f.enemies[1], E.makeRules());
    for (let k = 0; k < 3; k++) { const t0 = performance.now(); const acc = E.runTrials(ctx, 42, 0, 3000, E.newAcc()); const ms = performance.now() - t0; res.runs.push({ trials: 3000, ms: +ms.toFixed(1), battlesPerSec: Math.round(3000 / (ms / 1000)), checksum: acc.cs }); await sleep(); }
    const t1 = performance.now(), cd = E.genCandidates(f, 1500, 7, { costLimit: 9 }); res.candidates = { n: cd.length, ms: +(performance.now() - t1).toFixed(1) };
    const hh = H.create(); H.setGeneral(hh, f.generals[0].name, { owned: true, stats: { atk: 1, def: 1, int: 1, spd: 1 } }); const t2 = performance.now(); for (let i = 0; i < 200; i++) H.restore(H.serialize(hh)); res.holdingsRoundtrip200ms = +(performance.now() - t2).toFixed(1);
    const sorted = res.runs.map(r => r.ms).sort((a, b) => a - b); res.medianMsPer3000 = sorted[1]; res.checksumStable = res.runs.every(r => r.checksum === res.runs[0].checksum); res.ok = true;
  } catch (e) { res.ok = false; res.error = String(e && e.message || e); }
  perfJson = JSON.stringify(res, null, 1); $('pText').value = perfJson; $('pOut').textContent = res.ok ? `完了: 中央値 ${res.medianMsPer3000}ms/3000戦(約${Math.round(3000 / (res.medianMsPer3000 / 1000))}戦/秒)、候補生成 ${res.candidates.ms}ms` : '失敗: ' + res.error; $('pRun').disabled = false;
};
$('pCopy').onclick = async () => { if (!perfJson) { $('pOut').textContent = '先に測定してください'; return; } try { await navigator.clipboard.writeText(perfJson); $('pOut').textContent = 'コピーしました'; } catch (e) { $('pText').focus(); $('pText').select(); $('pOut').textContent = '自動コピーできないため、選択状態にしました。コピーしてください'; } };

$('info').textContent = '外部通信なし / 未検証データ専用 / 検証済みの式: ' + E.formulaStatus().counts.verified + '件';
showH(); showT(); showR();
})();
