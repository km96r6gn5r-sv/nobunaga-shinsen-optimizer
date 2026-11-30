/* 第3工程: 研究用カタログ(catalog-0.1)。第2便のような研究用資料を、型付きイベント・レベル表・版・矛盾つきで取り込み、
 * 「研究モード」でだけ計算に使えるようにコンパイルする。
 *  ・研究モードは承認済みの推薦モードではない。結果は未検証の仮定に依存し、画面・結果に常に明記する。
 *  ・既定モデル(v1)・既定ルールは変更しない。未対応/未確認/矛盾/未掲載レベルの効果は計算に入れず、除外理由を出す。
 *  ・研究用資料は公開同梱しない(republishAllowed=false)。 */
(function (G) {
'use strict';
const E = G.ShinsenEngine || require('./engine.js');
const L = G.ShinsenLevels || require('./levels.js');
const S2 = G.ShinsenSearch2 || require('./search2.js');
const TR = G.ShinsenTraits || (typeof module !== 'undefined' ? require('./traits.js') : null);
const SCHEMA = 'catalog-0.1';
const I = E._i;
const PARAM_BASES = { rate: 1, healRate: 1, chance: 1, allChance: 1, chanceAdd: 1, chanceAddIfCriticalThisTurn: 1, value: 1, decrease: 1, amount: 1, grant: 1 };
const HEAL_LIKE = new Set(['heal', 'periodic_heal', 'conditional_periodic_heal', 'rest', 'heal_accumulate']);
const REACTIVE = new Set(['on_ally_normal_attack_received', 'at_max_stack', 'commander', 'counter_on_normal_hit', 'lifesteal_grant', 'critical_magic_stack']);
const TYPE = { '足軽': 0, '騎兵': 1, '弓兵': 2, '鉄砲': 3 };
const KIND = { '能動': 'active', '指揮': 'command', '受動': 'passive', '突撃': 'assault' };

/* ---------- 取り込み ---------- */
function parseField(key) {
  let k = key, commander = false;
  if (/^commander[A-Z]/.test(k)) { commander = true; k = k.replace(/^commander/, ''); k = k[0].toLowerCase() + k.slice(1); }
  const m = k.match(/^([A-Za-z]+?)(Pct)?(?:Lv(\d+))?$/); if (!m || !PARAM_BASES[m[1]]) return null;
  return { base: m[1], level: m[3] ? +m[3] : null, commander };
}
function paramName(pf, effKind) {
  const kind = pf.base === 'healRate' ? 'healRate' : pf.base === 'rate' ? (HEAL_LIKE.has(effKind) ? 'healRate' : 'damageRate') : /^(chance|allChance|chanceAdd)/.test(pf.base) ? 'innerChance' : pf.base === 'grant' ? 'grant' : 'attrMod';
  const variant = pf.base === 'healRate' ? 'rate' : pf.base;
  return (pf.commander ? 'commander.' : '') + kind + ':' + variant;
}
function normTarget(raw, eff) {
  const t = raw.target != null ? raw.target : raw.targets, cnt = raw.count, rng = raw.countRange;
  if (t == null) return { side: 'unknown', text: null };
  const text = String(t), o = { text };
  if (/^敵全体$/.test(text)) return Object.assign(o, { side: 'enemy', count: 'all' });
  if (/^敵(\d)名$/.test(text)) return Object.assign(o, { side: 'enemy', count: +text.match(/\d/)[0] });
  if (/^敵(\d)〜(\d)名$/.test(text)) { const m = text.match(/(\d)〜(\d)/); return Object.assign(o, { side: 'enemy', range: [+m[1], +m[2]] }); }
  if (/^敵軍$/.test(text)) return Object.assign(o, { side: 'enemy' }, rng ? { range: rng } : cnt ? { count: cnt } : {});
  if (/^自軍(\d)名$/.test(text)) return Object.assign(o, { side: 'ally', count: +text.match(/\d/)[0] });
  if (/^(自軍全員)$/.test(text)) return Object.assign(o, { side: 'ally', count: 'all' });
  if (/^自軍$/.test(text)) return Object.assign(o, { side: 'ally' }, raw.defaultCount ? { count: raw.defaultCount, defaultCount: true } : rng ? { range: rng } : {});
  if (/^友軍$/.test(text)) return Object.assign(o, { side: 'ally' }, cnt ? { count: cnt } : {});
  if (/^自身$/.test(text)) return Object.assign(o, { side: 'self', count: 1 });
  if (/^攻撃者$/.test(text)) return Object.assign(o, { side: 'attacker', count: 1 });
  if (/^(同一|同じ対象)$/.test(text)) return Object.assign(o, { side: 'same' });
  if (/初撃の対象/.test(text)) return Object.assign(o, { side: 'firstHit' });
  return Object.assign(o, { side: 'other' });
}
const PREBATTLE_KINDS = new Set(['buff', 'rest', 'dodge', 'critical', 'pct_mod']); // 開戦前に付与される効果(時点の記載が無くても開戦前と確実に言える種別)
function normTiming(raw, tac) {
  const w = Array.isArray(raw.when) ? raw.when.join('/') : String(raw.when || '');
  if (tac.kind === 'active') return 'active';
  if (raw.kind === 'cycle') return 'cycle';
  if (REACTIVE.has(raw.kind) || /^on_/.test(raw.kind)) return 'reactive';
  if (raw.trigger) return 'conditional';
  if (/大将行動終了/.test(w)) return 'after-commander-action';
  if (/行動前/.test(w)) return 'before-action';
  if (/通常攻撃後/.test(w)) return 'after-normal';
  if (/行動後/.test(w)) return 'after-action';
  if (/^毎ターン$/.test(w)) return 'turn-start';
  if (w) return 'unknown'; // 認識できない時点の表記は開戦前にしない(誤発動の防止)
  if (tac.kind === 'assault') return 'after-normal';
  return PREBATTLE_KINDS.has(raw.kind) ? 'prebattle' : 'unknown';
}
function normEffect(raw, idx, tac, src) {
  const e = { id: 'e' + (idx + 1), kind: raw.kind, timing: normTiming(raw, tac), target: normTarget(raw), params: {}, desc: {}, unresolved: [] };
  for (const [k, v] of Object.entries(raw)) {
    if (k === 'kind' || k === 'target' || k === 'targets') continue;
    const pf = typeof v === 'number' || v === null ? parseField(k) : null;
    if (pf) {
      const name = paramName(pf, raw.kind), c = e.params[name] || (e.params[name] = L.cell({}, { source: src.source, sourceUpdated: src.sourceUpdated }));
      if (pf.level == null) c.unlabeled = v; else c.byLevel[pf.level] = v;
      if (/Pct(Lv\d+)?$/.test(k.replace(/^commander/, ''))) c.unit = 'pct'; // 単位が明記された値のみ。明記が無い値の単位は未確認
    } else e.desc[k] = v;
  }
  const sc = raw.scaling; if (raw.resetAccumulation || (Array.isArray(sc) && sc.includes('蓄積回復'))) e.requires = ['heal_accumulate']; if (raw.kind === 'at_max_stack') e.requires = ['on_ally_normal_attack_received']; // 他の効果に依存する効果
  return e;
}
function applyConflict(t, vc) { // 例: field='effects[0].rateLv10'
  const m = String(vc.field).match(/^effects\[(\d+)\]\.(.+)$/); if (!m) return false;
  const eff = t.versions.current.effects[+m[1]], pf = parseField(m[2]); if (!eff || !pf) return false;
  const name = paramName(pf, eff.kind), c = eff.params[name] || (eff.params[name] = L.cell({}, { source: t.source }));
  if (pf.level != null) c.byLevel[pf.level] = null;
  c.conflict = { candidates: vc.candidates.map(x => ({ value: x.value, source: x.source, sourceUpdated: x.sourceUpdated })), resolution: vc.resolution, level: pf.level, unresolved: true }; return true;
}
function applyEarlier(cur, earlier) { // 旧版: 効果の骨格(種別・対象・時点)は現行を参照するが、値は出典に書かれたものだけ。書かれていない値はnull(未収録=実行不可)
  const ver = { label: '調整前(掲載された旧版)', appliedDate: null, status: 'earlier', structureFromCurrent: true, effects: JSON.parse(JSON.stringify(cur.effects)), earlierNotes: {}, complete: false };
  for (const e of ver.effects) for (const c of Object.values(e.params)) { for (const k of Object.keys(c.byLevel)) c.byLevel[k] = null; delete c.unlabeled; delete c.conflict; c.missingInEarlier = true; }
  for (const [k, v] of Object.entries(earlier)) {
    const pf = typeof v === 'number' || v === null ? parseField(k) : null; let done = false;
    if (pf) for (const e of ver.effects) { const name = paramName(pf, e.kind); if (e.params[name]) { if (pf.level != null) e.params[name].byLevel[pf.level] = v; else e.params[name].unlabeled = v; e.params[name].earlierSourced = true; done = true; break; } }
    if (!done) ver.earlierNotes[k] = v;
  }
  return ver;
}
function mkTactic(id, name, origin, kind, srcRec, rawEffects, extra) {
  const t = Object.assign({ id, name, origin, kind, source: srcRec.source, sourceUpdated: srcRec.sourceUpdated, evidence: srcRec.evidence, tier: srcRec.tier || 'unverified', versions: {}, additionalSources: srcRec.additionalSources || [], unresolved: srcRec.unresolved || [], levelPolicy: srcRec.levelPolicy, registryReady: false, effectsReviewed: false }, extra);
  t.versions.current = { label: srcRec.versionStatus || '掲載時点候補(公式ビルド未照合)', appliedDate: null, status: 'current-candidate', effects: rawEffects.map((r, i) => normEffect(r, i, t, srcRec)) };
  return t;
}
function importEvidence2(ev, opts) {
  opts = opts || {};
  if (!ev || ev.schemaVersion !== 'public-evidence-0.1') throw new Error('public-evidence-0.1 の形式ではありません');
  const cat = { schemaVersion: SCHEMA, meta: { title: ev.meta.title, collectedAt: ev.meta.collectedAt, researchOnly: true, republishAllowed: ev.meta.republishAllowed === true, baseCommit: ev.meta.baseCommit || null, notes: ev.meta.notes || [] }, generals: [], tactics: [], observations: [], observationConflicts: [], experiments: ev.publicExperiments || [] };
  ev.tactics.forEach((t, i) => {
    const tac = mkTactic('a' + (i + 1), t.name, 'active', KIND[t.kind] || 'active', t, t.effects || [], { rank: t.rank, prepTurns: t.prepTurns || 0, outer: L.cell({}, { unlabeled: t.activationPct, source: t.source, sourceUpdated: t.sourceUpdated }), outerNominal: false, reviewNotes: t.reviewNotes || null });
    if (t.valueConflict) applyConflict(tac, t.valueConflict);
    cat.tactics.push(tac);
  });
  ev.generals.forEach((g, i) => {
    const n = g.innate, kind = KIND[n.kind] || 'passive', nominal = kind === 'command' || kind === 'passive';
    const rec = Object.assign({}, n, { unresolved: n.unresolved });
    const tac = mkTactic('i' + (i + 1), n.name, 'innate', kind, rec, n.effects || [], { owner: g.name, prepTurns: 0, outerNominal: nominal, outer: L.cell({ 1: n.rateLv1Pct, 10: n.rateLv10Pct }, { source: n.source, sourceUpdated: n.sourceUpdated }) });
    if (n.earlierVersion) tac.versions.earlier = applyEarlier(tac.versions.current, n.earlierVersion);
    cat.tactics.push(tac);
    cat.generals.push({ id: 'g' + (i + 1), name: g.name, source: g.source, sourceUpdated: g.sourceUpdated, tier: 'unverified', stars: g.stars, cost: g.cost, group: g.group, master: { lv1: g.lv1, growthPerLevel: g.growthPerLevel, lv50Base: g.lv50Base }, aptitude: g.troopBonus || {}, innate: tac.id,
      traits: null, rankUps: null, independent: { traits: '未収集', rankUps: '未収集', commanderSkill: 'effects内の commander.* として独立に管理' } });
  });
  for (const o of ev.additionalObservations || []) {
    cat.observations.push({ id: o.id, source: o.source, sourceUpdated: o.sourceUpdated, evidence: o.evidence, tier: 'unverified', data: o.data, remaining: o.remaining });
    if (/conflict/.test(o.id)) cat.observationConflicts.push({ id: 'obs/' + o.id, tactic: null, topic: o.id, candidates: (o.data.compareModels || []).map(x => ({ value: x, source: o.source })), status: 'open', blocking: false, resolution: 'candidate-comparison', note: o.remaining });
  }
  const effKinds = {}; let unresolved = 0, cells = 0, known = 0;
  for (const t of cat.tactics) for (const e of t.versions.current.effects) { effKinds[e.kind] = (effKinds[e.kind] || 0) + 1; unresolved += e.unresolved.length; for (const c of Object.values(e.params)) { cells++; known += L.knownLevels(c).length; } }
  cat.conflicts = L.detectConflicts(cat);
  return { catalog: cat, report: { generals: cat.generals.length, tactics: cat.tactics.length, effectKinds: effKinds, parameterCells: cells, knownLevelValues: known, conflicts: cat.conflicts.length, versionsWithEarlier: cat.tactics.filter(t => t.versions.earlier).map(t => t.name), republishAllowed: cat.meta.republishAllowed } };
}

/* ---------- 研究モードのコンパイル ---------- */
const UNSUPPORTED = { cycle: '周期的に切り替わる効果(処理規則が未確認)', flag_wind: '状態の切り替え効果(処理規則が未確認)', flag_forest: '状態の切り替え効果(処理規則が未確認)', flag_fire: '状態の切り替え効果(処理規則が未確認)', flag_mountain: '状態の切り替え効果(処理規則が未確認)',
  commander_override: '大将時に効果を置き換える規則(未実装・条件が未確認)', on_ally_normal_attack_received: '被弾時の反応型イベント(未実装)', at_max_stack: '層が最大のときの効果(反応型・層管理が未実装)', commander: '大将への攻撃時の反応型効果(未実装)',
  lifesteal_grant: '吸収の付与(層管理・回復順が未確認)', critical_magic_stack: '確率に依存して積み上がる効果(関数・合成が未確認)', critical: '会心(エンジン未実装)', delayed_debuff: '遅延デバフ(対象保持が未確認)', stat_steal: '能力吸収(丸め・対象変更が未確認)', confuse: '混乱(エンジン未実装)', heal_accumulate: '蓄積回復(数式が未確認)', attribute_debuff: '属性低下(可変対象数・属性依存式が未確認)' };
const mkCtx = (sel) => { const A = new Set(), X = new Set(); return { rangePick: sel.rangePick || null, assume: (s) => A.add(s), approx: (s) => { A.add(s); X.add(s); }, A, X }; };
const NEED = (re, names, ctx) => { // 必要なパラメータの解決状態を確認。未掲載/矛盾なら理由を返す
  for (const n of names) { const p = re.params[n]; if (!p) return `パラメータ ${n} が登録されていません`; if (p.status === 'unknown' || p.status === 'conflict') return p.reason; if (p.status === 'unlabeled') ctx.assume(`${n}: レベルとの対応が未確認の掲載値(${p.value})をそのまま使用`); }
  return null;
};
function tgOf(target, ctx) {
  const T = target || {}; let c = T.count;
  if (T.range && c == null) { if (T.range[0] === T.range[1]) c = T.range[0]; else if (ctx.rangePick) { c = ctx.rangePick === 'max' ? T.range[1] : T.range[0]; ctx.approx(`対象数の範囲(${T.range[0]}〜${T.range[1]})を${ctx.rangePick === 'max' ? '最大' : '最小'}で固定(抽選規則は未確認)`); } else return { reason: `対象数が範囲(${T.range[0]}〜${T.range[1]})で抽選規則が未確認` }; }
  if (T.side === 'enemy') return c === 'all' || c === 3 ? { tg: 'e3' } : c === 1 ? { tg: 'e1' } : c === 2 ? { tg: 'e2' } : { reason: `敵の対象指定「${T.text}」を解釈できません` };
  if (T.side === 'ally') { if (T.defaultCount) ctx.assume('対象の選択規則(自軍2名の抽選)は未確認。無作為2名として扱う'); return c === 'all' || c === 3 ? { tg: 'aAll' } : c === 2 ? { tg: 'a2' } : c === 1 ? { tg: 'a1' } : { reason: `味方の対象指定「${T.text}」を解釈できません` }; }
  if (T.side === 'self') return { tg: 'self' };
  if (T.side === 'same') { ctx.assume('「同一対象」は直前の通常攻撃の対象として扱う(同一対象保持の規則は未確認)'); return { tg: 'same' }; }
  if (T.side === 'firstHit') { ctx.assume('「初撃の対象」は同じ発動の最初の効果の最初の対象として扱う(保持の規則は未確認)'); return { tg: 'set:first', needsSet: 'first' }; }
  if (T.side === 'attacker') return { tg: 'evB' };
  return { reason: `対象「${T.text}」は未対応` };
}
const num = (re, n) => re.params[n] ? re.params[n].value : null;
function dmgFx(re, ctx, t) {
  const bad = NEED(re, ['damageRate:rate'], ctx); if (bad) return { reason: bad }; const g = tgOf(re.target, ctx); if (g.reason) return g;
  const fx = { t, tg: g.tg, c: num(re, 'damageRate:rate') / 100 }, cc = re.params['commander.damageRate:rate'];
  if (cc && (cc.status === 'unknown' || cc.status === 'conflict')) return { reason: `大将時の倍率: ${cc.reason}` }; // 大将技の値が無いまま通常値で代用しない
  if (cc && cc.status === 'known') fx.cc = cc.value / 100;
  let hits = 1, hr = re.desc.hitsRange; if (hr) { if (hr[0] === hr[1]) hits = hr[0]; else if (ctx.rangePick) { hits = ctx.rangePick === 'max' ? hr[1] : hr[0]; ctx.approx(`攻撃回数の範囲(${hr[0]}〜${hr[1]})を${ctx.rangePick === 'max' ? '最大' : '最小'}で固定(抽選規則は未確認)`); } else return { reason: `攻撃回数が範囲(${hr[0]}〜${hr[1]})で抽選規則が未確認` }; }
  if (re.desc.chanceScaling) ctx.approx(`発動確率の属性(${re.desc.chanceScaling})への依存関数は未反映(掲載値を固定)`);
  return { fx: Array.from({ length: hits }, () => Object.assign({}, fx)), needsSet: g.needsSet };
}
const HANDLERS = {
  phys(re, ctx) { return dmgFx(re, ctx, 'phys'); }, strat(re, ctx) { return dmgFx(re, ctx, 'strat'); },
  heal(re, ctx) { const bad = NEED(re, ['healRate:rate'], ctx); if (bad) return { reason: bad }; const g = tgOf(re.target, ctx); if (g.reason) return g; return { fx: [{ t: 'heal', tg: g.tg, c: num(re, 'healRate:rate') / 100 }] }; },
  periodic_heal(re, ctx) {
    const bad = NEED(re, ['healRate:rate', 'innerChance:allChance'], ctx); if (bad) return { reason: bad }; const g = tgOf(re.target, ctx); if (g.reason) return g;
    ctx.assume('全体回復の確率(allChance)は「2名の回復」の置換として扱う(置換か追加かは未確認)');
    return { fx: [{ t: 'heal', tg: g.tg, c: num(re, 'healRate:rate') / 100, allp: num(re, 'innerChance:allChance') / 100 }] };
  },
  conditional_periodic_heal(re, ctx) { // 敵総兵力が初めて閾値を下回った後、毎ターン自身の行動時に回復
    const bad = NEED(re, ['healRate:rate'], ctx); if (bad) return { reason: bad }; const th = re.desc.trigger && String(re.desc.trigger).match(/(\d+)%/); if (!th) return { reason: '条件の閾値が読み取れません' };
    ctx.approx('回復の属性(統率/知略の切替)は反映せず知略で計算(大将時の置換規則は未確認)'); ctx.assume(`条件はターン終了時に「敵部隊の総兵力が最大の${th[1]}%未満」を初めて満たした時点で成立(判定時点は未確認)`);
    const pct = +th[1] / 100;
    return { reacts: [{ ev: 'turn-end', once: true, cond: (S, u) => { const o = u < 3 ? 3 : 0; return (S.troops[o] + S.troops[o + 1] + S.troops[o + 2]) / (S.t0[o] + S.t0[o + 1] + S.t0[o + 2]) < pct; }, fx: [{ t: 'flag', tg: 'self' }] },
      { ev: 'before-action', scope: 'self', needFlag: true, fx: [{ t: 'heal', tg: 'self', c: num(re, 'healRate:rate') / 100 }] }] };
  },
  counter_on_normal_hit(re, ctx) {
    const bad = NEED(re, ['innerChance:chance', 'damageRate:rate'], ctx); if (bad) return { reason: bad }; const g = tgOf(re.target, ctx); if (g.reason) return g;
    ctx.approx('反撃は通常攻撃の追加効果・突撃を発動しない(未確認)。反撃への反撃は起きない'); const ch = num(re, 'innerChance:chance') / 100;
    return { reacts: [{ ev: 'damage-taken', scope: 'self', kindOnly: 0, chance: ch, fx: [{ t: 'phys', tg: g.tg, c: num(re, 'damageRate:rate') / 100 }] }], ownChance: true };
  },
  rest(re, ctx) {
    const bad = NEED(re, ['healRate:rate'], ctx); if (bad) return { reason: bad }; const d = re.desc; if (!(d.durationTurns >= 1)) return { reason: '継続ターンが未登録' };
    ctx.assume('休養の回復量は付与時(開戦前)の値で固定(参照時点は候補)'); return { fx: [{ t: 'rest', tg: 'aAll', c: num(re, 'healRate:rate') / 100, turns: d.durationTurns, from: d.startTurn || 0 }] };
  },
  dodge(re, ctx) { const bad = NEED(re, ['innerChance:chance'], ctx); if (bad) return { reason: bad }; const turns = Math.max(...(re.desc.turns || [1])); ctx.assume('回避はすべてのダメージイベントに適用(個別イベント単位は未確認)'); return { fx: [{ t: 'buff', tg: 'aAll', a: I.A_DODGE, v: num(re, 'innerChance:chance') / 100, turns }] }; },
  buff(re, ctx) {
    if (re.desc.stat !== '与ダメージ') return { reason: `能力「${re.desc.stat}」の付与は未対応` }; const bad = NEED(re, ['attrMod:value'], ctx); if (bad) return { reason: bad };
    if (re.params['attrMod:value'].unit !== 'pct' && re.params['attrMod:value'].unit !== undefined && false) return { reason: '単位が未確認' };
    const cell = re.params['attrMod:value']; if (cell.unit !== 'pct') return { reason: '付与量の単位(%か実数か)が未確認' };
    const g = tgOf(re.target, ctx); if (g.reason) return g;
    ctx.approx(`付与量は属性(${re.desc.scaling || '不明'})による変動を反映せず、掲載値を固定で使用`); return { fx: [{ t: 'buff', tg: g.tg, a: I.A_DEALT, v: num(re, 'attrMod:value') / 100, turns: 99 }] };
  },
  continuous(re, ctx) {
    const bad = NEED(re, ['damageRate:rate'], ctx); if (bad) return { reason: bad }; const g = tgOf(re.target, ctx); if (g.reason) return g; if (!(re.desc.durationTurns >= 1)) return { reason: '継続ターンが未登録' };
    ctx.assume('継続ダメージは付与時の値を固定し、ターン終了時に与える(tick時点・重複・解除順は未確認)');
    return { fx: [{ t: 'dot', tg: g.tg, c: num(re, 'damageRate:rate') / 100, turns: re.desc.durationTurns, dk: re.desc.attribute === '武勇' ? 'phys' : 'strat' }], needsSet: g.needsSet };
  },
};
const REACT = { 'before-action': { ev: 'before-action', scope: 'self' }, 'turn-start': { ev: 'turn-start' }, 'after-action': { ev: 'after-action', scope: 'self' }, 'after-normal': { ev: 'normal-done', scope: 'self', requireHit: true }, 'after-commander-action': { ev: 'commander-action-end', scope: 'side' } };
function compileTactic(t, sel) {
  const lv = (sel.tacticLevels && sel.tacticLevels[t.id]) || sel.level || 10;
  const ver = typeof sel.version === 'object' && sel.version ? (sel.version[t.id] || 'current') : (sel.version || 'current');
  const base0 = { id: t.id, name: t.name, origin: t.origin, owner: t.owner || null, level: lv, version: ver, versionNote: null, kind: t.kind, dropped: [], assumptions: [], issues: [] };
  if (!t.versions[ver]) return Object.assign(base0, { status: 'excluded', reasons: [`版「${ver}」が登録されていません(現行へ黙って切り替えません)`] }); // 旧版が無い戦法は実行不可
  const rt = L.resolveTactic(t, { level: lv, version: ver }), ctx = mkCtx(sel), ok = [], dropped = [], drop = (re, reason) => dropped.push({ effect: re.id, kind: re.kind, reason });
  for (const re of rt.effects) {
    if (['unknown', 'cycle', 'conditional'].includes(re.timing) && !HANDLERS[re.kind]) { drop(re, UNSUPPORTED[re.kind] || (re.timing === 'unknown' ? '処理時点が不明(認識できない表記のため計算しません)' : `処理時点「${re.timing}」は未対応`)); continue; }
    if (re.timing === 'unknown') { drop(re, '処理時点が不明(認識できない表記のため計算しません)'); continue; }
    const h = HANDLERS[re.kind]; if (!h) { drop(re, UNSUPPORTED[re.kind] || `効果種別 ${re.kind} は未対応`); continue; }
    const ic = re.params['innerChance:chance']; if (ic && (ic.status === 'unknown' || ic.status === 'conflict')) { drop(re, `内部確率: ${ic.reason}`); continue; } // 確率が不明なのに不発/確定発動として扱わない
    const r = h(re, ctx); if (r.reason) drop(re, r.reason); else ok.push({ re, r });
  }
  // 依存する効果: 依存先が計算できないなら、依存する側も計算しない
  for (let changed = true; changed;) { changed = false; for (const x of ok.slice()) { const miss = (x.re.requires || []).filter(k => !ok.some(y => y !== x && y.re.kind === k)); if (miss.length) { ok.splice(ok.indexOf(x), 1); drop(x.re, `依存する効果(${miss.join('/')})が計算できないため計算しません`); changed = true; } } }
  const out = Object.assign(base0, { dropped, issues: rt.issues });
  if (!ok.length) return Object.assign(out, { status: 'excluded', assumptions: [...ctx.A], reasons: dropped.length ? dropped.map(d => `${d.kind}: ${d.reason}`) : ['計算できる効果がありません'] });
  const outer = t.outer ? L.getLevel(t.outer, lv) : null; let first = null;
  // 初撃の対象(対象集合)の保存: 同じ発動の先行する効果に保存名を付ける
  for (const x of ok) { if (x.r.needsSet) { if (!first || !first.r.fx) { ctx.A.add('x'); drop(x.re, '「初撃の対象」を保持する先行効果がありません'); x.bad = true; } else for (const f of first.r.fx.slice(0, 1)) { f.save = x.r.needsSet === 'first' ? 'first' : f.save; f.saveFirst = true; } } else if (!first && x.r.fx) first = x; }
  const good = ok.filter(x => !x.bad); ctx.A.delete('x');
  const tacDef = { kind: 0, rate: 1, prep: 0, cd: 0, allowed: 15, fx: [], reacts: [], val: 0, name: t.name, cmd: t.kind === 'command', innateOnly: t.origin === 'innate', extId: t.id, tier: 'unverified', research: true };
  const chanceOf = (re, own) => { // 外側発動率(100%表記は判定に使わない)×内部確率。大将時の加算は別に保持
    let rate = 1, cmd;
    if (!t.outerNominal) { if (!outer || outer.status === 'unknown' || outer.status === 'conflict') return { reason: `外側発動率: ${outer ? outer.reason : '未登録'}` }; rate = outer.value / 100; } else ctx.assume('外側の100%表記は判定ではないため1として扱い、内部確率のみで発動');
    const inner = re.params['innerChance:chance']; if (inner && !own) { rate *= inner.value / 100; const add = re.params['commander.innerChance:chanceAdd']; if (add && add.status !== 'unknown') cmd = Math.min(1, rate + add.value / 100); }
    for (const k of Object.keys(re.params)) if (/^innerChance:chanceAdd/.test(k) && !/^commander\./.test(k)) ctx.approx('条件付きの確率加算(会心時など)は未反映'); return { rate, cmd };
  };
  if (good[0] && good[0].re.timing === 'active') {
    if (good.some(x => x.re.timing !== 'active')) { for (const x of good.filter(y => y.re.timing !== 'active')) drop(x.re, '能動戦法に能動以外の時点の効果が混在'); }
    const ac = good.filter(x => x.re.timing === 'active'); tacDef.kind = (t.prepTurns || 0) >= 1 ? I.K_PREP : I.K_ACTIVE; tacDef.prep = t.prepTurns || 0;
    if (outer && outer.status !== 'unknown') { tacDef.rate = outer.value / 100; if (outer.status === 'unlabeled') ctx.assume('発動率はレベル非依存の掲載値として使用(レベルとの対応が未確認)'); } else return Object.assign(out, { status: 'excluded', assumptions: [...ctx.A], reasons: ['発動率が未掲載'] });
    tacDef.fx = ac.flatMap(x => x.r.fx);
    if (t.outerConflict) ctx.approx(`外側発動率に出典間の矛盾(${t.outerConflict.map(x => x.value).join('/')})。掲載済みの既存値を使用(推薦には使用不可・版の確定が必要)`);
  } else for (const x of good) {
    const tm = x.re.timing;
    if (x.r.reacts) { // 効果自体が反応(イベント)を定義
      const cc = chanceOf(x.re, x.r.ownChance); if (cc.reason) { drop(x.re, cc.reason); continue; }
      for (const r of x.r.reacts) tacDef.reacts.push(Object.assign({}, r, r.chance == null && x.r.ownChance ? { chance: cc.rate } : {}));
    } else if (tm === 'prebattle') tacDef.fx.push(...x.r.fx);
    else if (REACT[tm]) { const cc = chanceOf(x.re); if (cc.reason) { drop(x.re, cc.reason); continue; } tacDef.reacts.push(Object.assign({}, REACT[tm], { chance: cc.rate < 1 ? cc.rate : undefined, fx: x.r.fx }, cc.cmd != null ? { chanceCmd: cc.cmd } : {})); }
    else drop(x.re, `処理時点「${tm}」は未対応`);
  }
  const kept = tacDef.fx.length + tacDef.reacts.length; const base = Object.assign(out, { assumptions: [...ctx.A], approximations: [...ctx.X] });
  if (!kept) return Object.assign(base, { status: 'excluded', reasons: dropped.map(d => `${d.kind}: ${d.reason}`) });
  const bad = dropped.length || ctx.X.size;
  if (!sel.partial && bad) return Object.assign(base, { status: 'excluded', reasons: ['厳格モード: 未対応・未確認の効果または近似を含むため除外 → ' + [...dropped.map(d => `${d.kind}: ${d.reason}`), ...ctx.X].join(' / ')] });
  for (const e of [...tacDef.fx, ...tacDef.reacts.flatMap(r => r.fx)]) tacDef.val += (e.t === 'phys' || e.t === 'strat') ? e.c : e.t === 'heal' ? 0.5 * e.c : 0.4; tacDef.val *= tacDef.kind === 0 ? 1 : tacDef.rate;
  return Object.assign(base, { status: bad ? 'partial' : 'included', tactic: tacDef, reasons: [...dropped.map(d => `${d.kind}: ${d.reason}`), ...[...ctx.X].map(x => '近似: ' + x)] });
}
// 部隊の兵種は部隊で1つ(武将ごとの適性先頭ではない)。未指定('auto')は適性の先頭が最も多い兵種を、仮定として明示して選ぶ
function pickTeamType(cat, sel, A) {
  if (sel.troopType != null && sel.troopType !== 'auto') return sel.troopType;
  const cnt = [0, 0, 0, 0]; for (const g of cat.generals) { const ap = Object.keys(g.aptitude || {}); if (ap.length && TYPE[ap[0]] != null) cnt[TYPE[ap[0]]]++; }
  const ty = cnt.indexOf(Math.max(...cnt)); A.add('部隊の兵種が未指定のため、適性の先頭が最も多い兵種(' + ['足軽', '騎兵', '弓兵', '鉄砲'][ty] + ')を仮に選択(部隊で1つ)'); return ty;
}
function buildResearchFixture(cat, sel) {
  sel = Object.assign({ level: 10, version: 'current', partial: false, rangePick: null, generalLevel: 50, troops: 5000, allowEmptySlots: true, costLimit: null, applyTroopLevel: false, troopLevel: 0, troopType: 'auto', rankUp: 0, rankUps: {}, traitsEnabled: true }, sel);
  const comp = cat.tactics.map(t => compileTactic(t, sel)), byId = Object.fromEntries(comp.map(c => [c.id, c]));
  const tactics = [], idx = {}, gens = [], gcov = [], assumptions = new Set();
  const add = (c, tac) => { const t = Object.assign({}, tac || c.tactic, { id: tactics.length }); tactics.push(t); idx[c.id] = t.id; return t.id; };
  for (const c of comp) if (c.status !== 'excluded') c.assumptions.forEach(a => assumptions.add(a));
  const teamType = pickTeamType(cat, sel, assumptions), traitLog = [];
  for (const g of cat.generals) {
    const c = byId[g.innate]; if (c.status === 'excluded') { gcov.push({ id: g.id, name: g.name, status: 'excluded', reasons: ['固有戦法を計算に入れられない → ' + c.reasons.join(' / ')] }); continue; }
    const es = L.effectiveStats(g.master, { level: sel.generalLevel, troopLevel: sel.troopLevel, rankUp: null }, { applyTroopLevel: sel.applyTroopLevel }); es.assumptions.forEach(a => assumptions.add(a));
    assumptions.add(`武将はLv${sel.generalLevel}・装備/振り分けなし・兵力${sel.troops}で計算`);
    let inn = Object.assign({}, c.tactic); inn.fx = inn.fx.slice(); inn.reacts = inn.reacts.slice();
    const rank = sel.rankUps[g.name] != null ? sel.rankUps[g.name] : sel.rankUp; let tr = null;
    if (TR && g.traitData && sel.traitsEnabled) { tr = TR.compileTraits(g, rank, { teamType, partial: sel.partial, generalLevel: sel.generalLevel }); inn.fx.push(...tr.fx); inn.reacts.push(...tr.reacts); tr.assumptions.forEach(a => assumptions.add(a)); traitLog.push({ general: g.name, rank, ...tr.summary }); }
    gens.push({ id: gens.length, extId: g.id, name: g.name, type: teamType, atk: es.stats.atk, def: es.stats.def, int: es.stats.int, spd: es.stats.spd, troops: sel.troops, cost: g.cost, level: sel.generalLevel, rank, innate: add(c, inn) });
    gcov.push({ id: g.id, name: g.name, status: 'included', troopType: teamType, rank, traits: tr ? tr.summary : null, reasons: [] });
  }
  for (const c of comp) if (c.origin === 'active' && c.status !== 'excluded') add(c, Object.assign({}, c.tactic, { innateOnly: false }));
  if (sel.allowEmptySlots) { assumptions.add('空き枠(戦法なし)を許可: 追加戦法が6種に満たない分は、明示的な空き枠で埋める'); for (let i = 0; i < 6; i++) tactics.push({ id: tactics.length, kind: 0, rate: 1, prep: 0, cd: 0, allowed: 15, fx: [], reacts: [], val: 0, name: '(空き枠)', extId: 'empty' + (i + 1), empty: true, innateOnly: false }); }
  const cl = sel.costLimit != null ? sel.costLimit : Infinity; if (!isFinite(cl)) assumptions.add('コスト上限は未設定(実ゲームの値は未確認)のため制約なし');
  const fixture = { version: 'research', workload: 'research', generals: gens, tactics, enemies: [], costLimit: cl, meta: { research: true, teamType } };
  fixture.enemies = E.genCandidates(fixture, 3, 999, { costLimit: cl });
  return { fixture, coverage: { tactics: comp.map(c => ({ id: c.id, name: c.name, origin: c.origin, owner: c.owner, level: c.level, version: c.version, versionNote: c.versionNote, status: c.status, reasons: c.reasons || [], assumptions: c.assumptions || [] })), generals: gcov, traits: traitLog }, assumptions: [...assumptions], conflicts: cat.conflicts.filter(c => c.blocking), selection: sel, teamType, feasibility: E.feasibility(fixture, { costLimit: cl }) };
}
// 編成の正規化キー: 固定の武将/戦法ID・版・Lv・兵種・配置(大将/副将の順)で表し、整数IDの振り直しに依存しない
function researchKey(team, fx, sel) {
  const ids = (t) => fx.tactics[t].extId || ('#' + t);
  return [`v=${typeof sel.version === 'object' ? JSON.stringify(sel.version) : sel.version || 'current'}`, `Lv=${sel.level || 10}`, `type=${fx.meta ? fx.meta.teamType : '?'}`, team.u.map((u, i) => `${i === 0 ? 'C' : 'D'}:${fx.generals[u.g].extId}[${u.t.map(ids).sort().join(',')}]`).join('|')].join(';');
}
const BANNER = '研究モード: 承認済みの推薦ではありません。未検証の公開資料と仮定に基づく試行で、実ゲームの結果の予測ではありません。';
async function researchSearch(cat, sel, opts) {
  opts = Object.assign({ budget: 8640, seed: 42, method: 'baseline' }, opts);
  const b = buildResearchFixture(cat, sel), fx = b.fixture, out = { mode: 'research', banner: BANNER, selection: b.selection, coverage: b.coverage, assumptions: b.assumptions, conflicts: b.conflicts, feasibility: b.feasibility, teamType: b.teamType, top: [] };
  if (!b.feasibility.ok || !fx.enemies.length) { out.error = 'infeasible'; out.reason = b.feasibility.ok ? '比較相手の敵編成を作れません' : b.feasibility.reason; return out; }
  const r = await S2.runMethod(opts.method, { fx, enemies: fx.enemies, evalFn: E.syncEvalFn(fx, E.rulesFor('v1-baseline')), budget: opts.budget, seed: opts.seed, cons: { costLimit: fx.costLimit } });
  const nm = (t) => t.team.u.map(u => `${fx.generals[u.g].name}[${u.t.map(x => fx.tactics[x].name).join(',')}]`).join(' / ');
  out.top = r.top.map(t => ({ names: nm(t), key: researchKey(t.team, fx, b.selection), score: +t.score.toFixed(2) })); out.battles = r.battles; return out;
}
const spearman = (a, b) => { const rk = (x) => { const o = x.map((v, i) => [v, i]).sort((p, q) => p[0] - q[0]), r = new Array(x.length); o.forEach((p, k) => { r[p[1]] = k; }); return r; }, ra = rk(a), rb = rk(b), n = a.length, m = (n - 1) / 2; let c = 0, va = 0, vb = 0; for (let i = 0; i < n; i++) { c += (ra[i] - m) * (rb[i] - m); va += (ra[i] - m) ** 2; vb += (rb[i] - m) ** 2; } return va && vb ? c / Math.sqrt(va * vb) : null; };
// 仮定への感度: 設定ごとに合法な候補が変わるため、全設定で合法な「共通候補」を同じ敵セットで評価して比較する
async function sensitivity(cat, sel, variants, opts) {
  opts = Object.assign({ candidates: 200, trials: 16, seed: 42 }, opts);
  const all = variants.map(v => buildResearchFixture(cat, Object.assign({}, sel, v.sel))), live = variants.map((v, i) => i).filter(i => all[i].feasibility.ok && all[i].fixture.enemies.length);
  const skipped = variants.map((v, i) => live.includes(i) ? null : { variant: v.label, feasible: false, reason: all[i].feasibility.ok ? '比較相手の敵編成を作れません' : all[i].feasibility.reason, top1: null, top1Key: null, top1Score: null, overlapWithFirst: null, rho: null });
  if (!live.length || live[0] !== 0) return { rows: variants.map((v, i) => skipped[i] || { variant: v.label, feasible: false, reason: '基準となる最初の設定が探索不能のため比較できません' }), top1Varies: false, common: { commonGenerals: 0, commonTactics: 0 }, note: '最初の設定が探索不能です' };
  const baseType = all[0].teamType, fxs = variants.map((v, i) => !live.includes(i) ? null : i === 0 ? all[0] : buildResearchFixture(cat, Object.assign({}, sel, v.sel, { troopType: baseType }))); // 兵種は全設定で共通
  const ext = (f) => ({ g: new Set(f.fixture.generals.map(g => g.extId)), t: new Set(f.fixture.tactics.filter(t => !t.empty && !t.innateOnly).map(t => t.extId)) });
  const ex = live.map(i => ext(fxs[i])), cg = [...ex[0].g].filter(x => ex.every(e => e.g.has(x))), ct = [...ex[0].t].filter(x => ex.every(e => e.t.has(x)));
  const info = { commonGenerals: cg.length, commonTactics: ct.length, comparedVariants: live.length, skippedVariants: variants.length - live.length };
  const f0 = fxs[0].fixture, cl = f0.costLimit, pg = f0.generals.filter(g => cg.includes(g.extId)).map(g => g.id), pt = f0.tactics.filter(t => ct.includes(t.extId) || t.empty).map(t => t.id), feas = E.feasibility(f0, { costLimit: cl }, { gen: pg, tac: pt });
  if (!feas.ok) return { rows: variants.map((v, i) => skipped[i] || { variant: v.label, feasible: false, reason: '共通の合法候補が作れません: ' + feas.reason }), top1Varies: false, common: info, note: '全設定で使える武将・戦法が少ないため、共通の候補を作れませんでした' };
  const cands0 = E.genCandidates(f0, opts.candidates, opts.seed, { costLimit: cl }, { gen: pg, tac: pt }), enemies0 = cands0.slice(0, 3), stable = cands0.map(c => researchKey(c, f0, sel));
  const toIdx = (f, team0) => ({ u: team0.u.map(u => ({ g: f.fixture.generals.findIndex(g => g.extId === f0.generals[u.g].extId), t: u.t.map(tid => { const x = f0.tactics[tid].extId; return f.fixture.tactics.findIndex(t => t.extId === x); }) })) });
  const scores = {};
  for (const i of live) { const f = fxs[i], res = await E.evalBlock(f.fixture, E.rulesFor('v1-baseline'), cands0.map(c => toIdx(f, c)), enemies0.map(c => toIdx(f, c)), opts.trials, E.hash32(opts.seed, 7), null, []); scores[i] = res.map(r => r.score); }
  const nm = (k) => cands0[k].u.map(u => `${f0.generals[u.g].name}[${u.t.map(x => f0.tactics[x].name).join(',')}]`).join(' / '), topSet = (i) => new Set(scores[i].map((s, k) => [s, k]).sort((a, b) => b[0] - a[0]).slice(0, 10).map(x => stable[x[1]])), top0 = topSet(0);
  const rows = variants.map((v, i) => { if (skipped[i]) return skipped[i]; const ord = scores[i].map((s, k) => [s, k]).sort((a, b) => b[0] - a[0]); return { variant: v.label, feasible: true, common: cands0.length, top1: nm(ord[0][1]), top1Key: stable[ord[0][1]], top1Score: +ord[0][0].toFixed(2), overlapWithFirst: [...topSet(i)].filter(k => top0.has(k)).length, rho: +(spearman(scores[0], scores[i]) || 0).toFixed(3) }; });
  return { rows, top1Varies: new Set(rows.filter(r => r.feasible).map(r => r.top1Key)).size > 1, common: info, note: `全設定で合法な共通候補${cands0.length}件・同一の敵セット・同一seedで評価。上位10の重なりと順位相関(Spearman)で比較。探索不能の設定は比較から除き理由を表示` };
}
const API = { SCHEMA, importEvidence2, compileTactic, buildResearchFixture, researchKey, researchSearch, sensitivity, BANNER, HANDLER_KINDS: Object.keys(HANDLERS), UNSUPPORTED_KINDS: Object.keys(UNSUPPORTED) };
G.ShinsenCatalog = API;
if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
