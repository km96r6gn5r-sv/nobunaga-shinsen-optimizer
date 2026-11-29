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
  if (/^(同一|同じ対象)$/.test(text)) return Object.assign(o, { side: 'same' });
  if (/初撃の対象/.test(text)) return Object.assign(o, { side: 'firstHit' });
  return Object.assign(o, { side: 'other' });
}
function normTiming(raw, tac) {
  const w = String(raw.when || '');
  if (tac.kind === 'active') return 'active';
  if (raw.kind === 'cycle') return 'cycle';
  if (REACTIVE.has(raw.kind) || /^on_/.test(raw.kind)) return 'reactive';
  if (/行動前/.test(w)) return 'before-action';
  if (/毎ターン/.test(w)) return 'turn-start';
  if (/通常攻撃後/.test(w)) return 'after-normal';
  if (/行動後/.test(w)) return 'after-action';
  if (raw.kind === 'conditional_periodic_heal' || raw.trigger) return 'conditional';
  if (tac.kind === 'assault') return 'after-normal';
  return 'prebattle';
}
function normEffect(raw, idx, tac, src) {
  const e = { id: 'e' + (idx + 1), kind: raw.kind, timing: normTiming(raw, tac), target: normTarget(raw), params: {}, desc: {}, unresolved: [] };
  for (const [k, v] of Object.entries(raw)) {
    if (k === 'kind' || k === 'target' || k === 'targets') continue;
    const pf = typeof v === 'number' || v === null ? parseField(k) : null;
    if (pf) {
      const name = paramName(pf, raw.kind), c = e.params[name] || (e.params[name] = L.cell({}, { source: src.source, sourceUpdated: src.sourceUpdated }));
      if (pf.level == null) c.unlabeled = v; else c.byLevel[pf.level] = v;
    } else e.desc[k] = v;
  }
  return e;
}
function applyConflict(t, vc) { // 例: field='effects[0].rateLv10'
  const m = String(vc.field).match(/^effects\[(\d+)\]\.(.+)$/); if (!m) return false;
  const eff = t.versions.current.effects[+m[1]], pf = parseField(m[2]); if (!eff || !pf) return false;
  const name = paramName(pf, eff.kind), c = eff.params[name] || (eff.params[name] = L.cell({}, { source: t.source }));
  if (pf.level != null) c.byLevel[pf.level] = null;
  c.conflict = { candidates: vc.candidates.map(x => ({ value: x.value, source: x.source, sourceUpdated: x.sourceUpdated })), resolution: vc.resolution, level: pf.level, unresolved: true }; return true;
}
function applyEarlier(cur, earlier) { // 調整前の版: 現行の効果をコピーし、旧値で上書き。対応づけできないキーは earlierNotes に保持
  const ver = { label: '調整前(掲載された旧版)', appliedDate: null, status: 'earlier', effects: JSON.parse(JSON.stringify(cur.effects)), earlierNotes: {} };
  for (const [k, v] of Object.entries(earlier)) {
    const pf = typeof v === 'number' || v === null ? parseField(k) : null; let done = false;
    if (pf) for (const e of ver.effects) { const name = paramName(pf, e.kind); if (e.params[name]) { if (pf.level != null) e.params[name].byLevel[pf.level] = v; else e.params[name].unlabeled = v; done = true; break; } }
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
  conditional_periodic_heal: '条件成立後に毎ターン発動する効果(判定時点が未確認・未実装)', commander_override: '大将時に効果を置き換える規則(未実装・条件が未確認)', on_ally_normal_attack_received: '被弾時の反応型イベント(未実装)', at_max_stack: '層が最大のときの効果(反応型・層管理が未実装)', commander: '大将への攻撃時の反応型効果(未実装)',
  counter_on_normal_hit: '反撃(反応型・連鎖可否が未確認)', lifesteal_grant: '吸収の付与(層管理・回復順が未確認)', critical_magic_stack: '確率に依存して積み上がる効果(関数・合成が未確認)', critical: '会心(エンジン未実装)', delayed_debuff: '遅延デバフ(対象保持が未確認)', stat_steal: '能力吸収(丸め・対象変更が未確認)', confuse: '混乱(エンジン未実装)', heal_accumulate: '蓄積回復(数式が未確認)', attribute_debuff: '属性低下(可変対象数・属性依存式が未確認)' };
const NEED = (re, names, ctx) => { // 必要なパラメータの解決状態を確認。未掲載/矛盾なら理由を返す
  for (const n of names) { const p = re.params[n]; if (!p) return `パラメータ ${n} が登録されていません`; if (p.status === 'unknown' || p.status === 'conflict') return p.reason; if (p.status === 'unlabeled') ctx.assume(`${n}: レベルとの対応が未確認の掲載値(${p.value})をそのまま使用`); }
  return null;
};
function tgOf(target, ctx) {
  const T = target || {}; let c = T.count;
  if (T.range && c == null) { if (T.range[0] === T.range[1]) c = T.range[0]; else if (ctx.rangePick) { c = ctx.rangePick === 'max' ? T.range[1] : T.range[0]; ctx.assume(`対象数の範囲(${T.range[0]}〜${T.range[1]})を${ctx.rangePick === 'max' ? '最大' : '最小'}で固定(抽選規則は未確認)`); } else return { reason: `対象数が範囲(${T.range[0]}〜${T.range[1]})で抽選規則が未確認` }; }
  if (T.side === 'enemy') return c === 'all' || c === 3 ? { tg: 'e3' } : c === 1 ? { tg: 'e1' } : c === 2 ? { tg: 'e2' } : { reason: `敵の対象指定「${T.text}」を解釈できません` };
  if (T.side === 'ally') { if (T.defaultCount) ctx.assume('対象の選択規則(自軍2名の抽選)は未確認。無作為2名として扱う'); return c === 'all' || c === 3 ? { tg: 'aAll' } : c === 2 ? { tg: 'a2' } : c === 1 ? { tg: 'a1' } : { reason: `味方の対象指定「${T.text}」を解釈できません` }; }
  if (T.side === 'self') return { tg: 'self' };
  if (T.side === 'same') { ctx.assume('「同一対象」は直前の通常攻撃の対象として扱う(同一対象保持の規則は未確認)'); return { tg: 'same' }; }
  return { reason: `対象「${T.text}」は未対応(${T.side === 'firstHit' ? '初撃の対象の保持が未確認' : '解釈不能'})` };
}
const num = (re, n) => re.params[n] ? re.params[n].value : null;
const HANDLERS = {
  phys(re, ctx) { return dmgFx(re, ctx, 'phys'); }, strat(re, ctx) { return dmgFx(re, ctx, 'strat'); },
  heal(re, ctx) { const bad = NEED(re, ['healRate:rate'], ctx); if (bad) return { reason: bad }; const g = tgOf(re.target, ctx); if (g.reason) return g; return { fx: [{ t: 'heal', tg: g.tg, c: num(re, 'healRate:rate') / 100 }] }; },
  periodic_heal(re, ctx) {
    const bad = NEED(re, ['healRate:rate', 'innerChance:allChance'], ctx); if (bad) return { reason: bad }; const g = tgOf(re.target, ctx); if (g.reason) return g;
    ctx.assume('全体回復の確率(allChance)は「2名の回復」の置換として扱う(置換か追加かは未確認)');
    return { fx: [{ t: 'heal', tg: g.tg, c: num(re, 'healRate:rate') / 100, allp: num(re, 'innerChance:allChance') / 100 }] };
  },
  rest(re, ctx) {
    const bad = NEED(re, ['healRate:rate'], ctx); if (bad) return { reason: bad }; const d = re.desc; if (!(d.durationTurns >= 1)) return { reason: '継続ターンが未登録' };
    ctx.assume('休養の回復量は付与時(開戦前)の値で固定(参照時点は候補)'); return { fx: [{ t: 'rest', tg: 'aAll', c: num(re, 'healRate:rate') / 100, turns: d.durationTurns, from: d.startTurn || 0 }] };
  },
  dodge(re, ctx) { const bad = NEED(re, ['innerChance:chance'], ctx); if (bad) return { reason: bad }; const turns = Math.max(...(re.desc.turns || [1])); ctx.assume('回避はすべてのダメージイベントに適用(個別イベント単位は未確認)'); return { fx: [{ t: 'buff', tg: 'aAll', a: I.A_DODGE, v: num(re, 'innerChance:chance') / 100, turns }] }; },
  buff(re, ctx) {
    if (re.desc.stat !== '与ダメージ') return { reason: `能力「${re.desc.stat}」の付与は未対応` }; const bad = NEED(re, ['attrMod:value'], ctx); if (bad) return { reason: bad }; const g = tgOf(re.target, ctx); if (g.reason) return g;
    ctx.assume(`付与量は属性(${re.desc.scaling || '不明'})による変動を反映せず、掲載値を固定で使用`); return { fx: [{ t: 'buff', tg: g.tg, a: I.A_DEALT, v: num(re, 'attrMod:value') / 100, turns: 99 }] };
  },
  continuous(re, ctx) {
    const bad = NEED(re, ['damageRate:rate'], ctx); if (bad) return { reason: bad }; const g = tgOf(re.target, ctx); if (g.reason) return g; if (!(re.desc.durationTurns >= 1)) return { reason: '継続ターンが未登録' };
    ctx.assume('継続ダメージは付与時の値を固定し、ターン終了時に与える(tick時点・重複・解除順は未確認)');
    return { fx: [{ t: 'dot', tg: g.tg, c: num(re, 'damageRate:rate') / 100, turns: re.desc.durationTurns, dk: re.desc.attribute === '武勇' ? 'phys' : 'strat' }] };
  },
};
function dmgFx(re, ctx, t) {
  const bad = NEED(re, ['damageRate:rate'], ctx); if (bad) return { reason: bad }; const g = tgOf(re.target, ctx); if (g.reason) return g;
  const fx = { t, tg: g.tg, c: num(re, 'damageRate:rate') / 100 }, cc = re.params['commander.damageRate:rate']; if (cc && cc.status === 'known') fx.cc = cc.value / 100;
  let hits = 1, hr = re.desc.hitsRange; if (hr) { if (hr[0] === hr[1]) hits = hr[0]; else if (ctx.rangePick) { hits = ctx.rangePick === 'max' ? hr[1] : hr[0]; ctx.assume(`攻撃回数の範囲(${hr[0]}〜${hr[1]})を${ctx.rangePick === 'max' ? '最大' : '最小'}で固定(抽選規則は未確認)`); } else return { reason: `攻撃回数が範囲(${hr[0]}〜${hr[1]})で抽選規則が未確認` }; }
  if (re.desc.chanceScaling) ctx.assume(`発動確率の属性(${re.desc.chanceScaling})依存は未反映(掲載値を固定)`);
  return { fx: Array.from({ length: hits }, () => Object.assign({}, fx)) };
}
const TIMING_KIND = { active: null, prebattle: 0, 'before-action': 4, 'turn-start': 4, 'after-action': 3, 'after-normal': 3 };
function compileTactic(t, sel) {
  const lv = (sel.tacticLevels && sel.tacticLevels[t.id]) || sel.level || 10;
  let ver = typeof sel.version === 'object' && sel.version ? (sel.version[t.id] || 'current') : (sel.version || 'current'), note = null;
  if (!t.versions[ver]) { note = `この戦法に旧版は無いため現行を使用`; ver = 'current'; }
  const rt = L.resolveTactic(t, { level: lv, version: ver }), assumptions = new Set(), ctx = { rangePick: sel.rangePick || null, assume: (s) => assumptions.add(s) };
  const ok = [], dropped = [];
  for (const re of rt.effects) {
    if (re.timing === 'reactive' || re.timing === 'cycle' || re.timing === 'conditional' || !TIMING_KIND.hasOwnProperty(re.timing)) { dropped.push({ effect: re.id, kind: re.kind, reason: UNSUPPORTED[re.kind] || `処理時点「${re.timing}」は未対応` }); continue; }
    const h = HANDLERS[re.kind]; if (!h) { dropped.push({ effect: re.id, kind: re.kind, reason: UNSUPPORTED[re.kind] || `効果種別 ${re.kind} は未対応` }); continue; }
    const r = h(re, ctx); if (r.reason) dropped.push({ effect: re.id, kind: re.kind, reason: r.reason }); else ok.push({ re, fx: r.fx });
  }
  const base = { id: t.id, name: t.name, origin: t.origin, owner: t.owner || null, level: lv, version: ver, versionNote: note, kind: t.kind, dropped, assumptions: [...assumptions], issues: rt.issues };
  if (!ok.length) return Object.assign(base, { status: 'excluded', reasons: dropped.length ? dropped.map(d => `${d.kind}: ${d.reason}`) : ['計算できる効果がありません'] });
  // 処理時点が複数ある場合は最初の効果の時点だけを採用(他は除外)
  const timing = ok[0].re.timing, keep = ok.filter(x => x.re.timing === timing); for (const x of ok) if (x.re.timing !== timing) dropped.push({ effect: x.re.id, kind: x.re.kind, reason: `処理時点が異なる(${x.re.timing}≠${timing})。1つの戦法枠では1つの時点のみ扱う` });
  if (!sel.partial && dropped.length) return Object.assign(base, { status: 'excluded', reasons: ['厳格モード: 未対応・未確認の効果を含むため除外 → ' + dropped.map(d => `${d.kind}: ${d.reason}`).join(' / ')] });
  const outer = t.outer ? L.getLevel(t.outer, lv) : null; let rate = 1, rateCmd = null, prep = 0, kind = TIMING_KIND[timing];
  if (timing === 'active') { kind = (t.prepTurns || 0) >= 1 ? I.K_PREP : I.K_ACTIVE; prep = t.prepTurns || 0; if (outer && outer.status !== 'unknown') { rate = outer.value / 100; if (outer.status === 'unlabeled') assumptions.add('発動率はレベル非依存の掲載値として使用(レベルとの対応が未確認)'); } else return Object.assign(base, { status: 'excluded', reasons: ['発動率が未掲載'] }); }
  else if (kind !== 0) {
    if (!t.outerNominal) { if (!outer || outer.status === 'unknown' || outer.status === 'conflict') return Object.assign(base, { status: 'excluded', reasons: [`外側発動率: ${outer ? outer.reason : '未登録'}`] }); rate = outer.value / 100; }
    else assumptions.add('外側の100%表記は判定ではないため1として扱い、内部確率のみで発動');
    const inner = keep[0].re.params['innerChance:chance']; if (inner && (inner.status === 'known' || inner.status === 'unlabeled')) { rate *= inner.value / 100; const add = keep[0].re.params['commander.innerChance:chanceAdd']; if (add && add.status !== 'unknown') { rateCmd = Math.min(1, rate + add.value / 100); } }
    for (const k of Object.keys(keep[0].re.params)) if (/^innerChance:chanceAdd/.test(k)) assumptions.add('条件付き・大将時の確率加算のうち、大将時のみ反映(会心時などの条件付き加算は未反映)');
  }
  const fx = keep.flatMap(x => x.fx), tac = { kind, rate, prep, cd: 0, allowed: 15, fx, val: 0, name: t.name, cmd: t.kind === 'command', innateOnly: t.origin === 'innate', extId: t.id, tier: 'unverified', research: true };
  if (rateCmd != null) tac.rateCmd = rateCmd;
  for (const e of fx) tac.val += (e.t === 'phys' || e.t === 'strat') ? e.c : e.t === 'heal' ? 0.5 * e.c : 0.4; tac.val *= (kind === 0 ? 1 : rate);
  return Object.assign(base, { status: dropped.length ? 'partial' : 'included', tactic: tac, assumptions: [...assumptions], reasons: dropped.map(d => `${d.kind}: ${d.reason}`) });
}
function buildResearchFixture(cat, sel) {
  sel = Object.assign({ level: 10, version: 'current', partial: false, rangePick: null, generalLevel: 50, troops: 5000, allowEmptySlots: true, costLimit: null, applyTroopLevel: false, troopLevel: 0 }, sel);
  const comp = cat.tactics.map(t => compileTactic(t, sel)), byId = Object.fromEntries(comp.map(c => [c.id, c]));
  const tactics = [], gens = [], idx = {}, add = (c) => { const t = Object.assign({}, c.tactic, { id: tactics.length }); tactics.push(t); idx[c.id] = t.id; return t.id; };
  const assumptions = new Set(); for (const c of comp) if (c.status !== 'excluded') c.assumptions.forEach(a => assumptions.add(a));
  const gcov = [];
  for (const g of cat.generals) {
    const c = byId[g.innate]; if (c.status === 'excluded') { gcov.push({ id: g.id, name: g.name, status: 'excluded', reasons: ['固有戦法を計算に入れられない → ' + c.reasons.join(' / ')] }); continue; }
    const ap = Object.keys(g.aptitude || {}), type = (sel.troopTypes && sel.troopTypes[g.name] != null) ? sel.troopTypes[g.name] : (ap.length ? TYPE[ap[0]] : 0);
    const es = L.effectiveStats(g.master, { level: sel.generalLevel, troopLevel: sel.troopLevel, rankUp: null }, { applyTroopLevel: sel.applyTroopLevel });
    es.assumptions.forEach(a => assumptions.add(a)); assumptions.add(`武将はLv${sel.generalLevel}・装備/振り分けなし・兵力${sel.troops}で計算(未選択の兵種は適性の先頭を仮選択)`);
    gens.push({ id: gens.length, extId: g.id, name: g.name, type, atk: es.stats.atk, def: es.stats.def, int: es.stats.int, spd: es.stats.spd, troops: sel.troops, cost: g.cost, level: sel.generalLevel, innate: add(c) }); gcov.push({ id: g.id, name: g.name, status: 'included', troopType: type, reasons: [] });
  }
  for (const c of comp) if (c.origin === 'active' && c.status !== 'excluded') add(Object.assign({}, c, { tactic: Object.assign({}, c.tactic, { innateOnly: false }) }));
  if (sel.allowEmptySlots) { assumptions.add('空き枠(戦法なし)を許可: 追加戦法が6種に満たない分は、明示的な空き枠で埋める'); for (let i = 0; i < 6; i++) tactics.push({ id: tactics.length, kind: 0, rate: 1, prep: 0, cd: 0, allowed: 15, fx: [], val: 0, name: '(空き枠)', empty: true, innateOnly: false }); }
  const cl = sel.costLimit != null ? sel.costLimit : Infinity; if (!isFinite(cl)) assumptions.add('コスト上限は未設定(実ゲームの値は未確認)のため制約なし');
  const fixture = { version: 'research', workload: 'research', generals: gens, tactics, enemies: [], costLimit: cl, meta: { research: true } };
  fixture.enemies = E.genCandidates(fixture, 3, 999, { costLimit: cl });
  const conflicts = cat.conflicts.filter(c => c.blocking);
  return { fixture, coverage: { tactics: comp.map(c => ({ id: c.id, name: c.name, origin: c.origin, owner: c.owner, level: c.level, version: c.version, versionNote: c.versionNote, status: c.status, reasons: c.reasons || [], assumptions: c.assumptions })), generals: gcov }, assumptions: [...assumptions], conflicts, selection: sel, feasibility: E.feasibility(fixture, { costLimit: cl }) };
}
const BANNER = '研究モード: 承認済みの推薦ではありません。未検証の公開資料と仮定に基づく試行で、実ゲームの結果の予測ではありません。';
async function researchSearch(cat, sel, opts) {
  opts = Object.assign({ budget: 8640, seed: 42, method: 'baseline' }, opts);
  const b = buildResearchFixture(cat, sel), fx = b.fixture, out = { mode: 'research', banner: BANNER, selection: b.selection, coverage: b.coverage, assumptions: b.assumptions, conflicts: b.conflicts, feasibility: b.feasibility, top: [] };
  if (!b.feasibility.ok || !fx.enemies.length) { out.error = 'infeasible'; out.reason = b.feasibility.ok ? '比較相手の敵編成を作れません' : b.feasibility.reason; return out; }
  const r = await S2.runMethod(opts.method, { fx, enemies: fx.enemies, evalFn: E.syncEvalFn(fx, E.rulesFor('v1-baseline')), budget: opts.budget, seed: opts.seed, cons: { costLimit: fx.costLimit } });
  const nm = (t) => t.team.u.map(u => `${fx.generals[u.g].name}[${u.t.map(x => fx.tactics[x].name).join(',')}]`).join(' / ');
  out.top = r.top.map(t => ({ names: nm(t), key: E.teamKey(t.team), score: +t.score.toFixed(2) })); out.battles = r.battles; return out;
}
// 仮定への感度: 設定を変えたときに上位がどう変わるか
async function sensitivity(cat, sel, variants, opts) {
  const rows = []; let first = null;
  for (const v of variants) {
    const r = await researchSearch(cat, Object.assign({}, sel, v.sel), opts), keys = new Set(r.top.map(t => t.key));
    if (!first && r.top.length) first = keys;
    rows.push({ variant: v.label, feasible: !r.error, reason: r.reason || null, top1: r.top[0] ? r.top[0].names : null, top1Score: r.top[0] ? r.top[0].score : null, overlapWithFirst: first && r.top.length ? [...keys].filter(k => first.has(k)).length : null });
  }
  const t1 = new Set(rows.filter(r => r.top1).map(r => r.top1));
  return { rows, top1Varies: t1.size > 1, note: '上位10の重なりは、同じseedでも設定が変わると候補群が変わるため参考程度。1位が変わる場合は仮定に敏感' };
}
const API = { SCHEMA, importEvidence2, compileTactic, buildResearchFixture, researchSearch, sensitivity, BANNER, HANDLER_KINDS: Object.keys(HANDLERS), UNSUPPORTED_KINDS: Object.keys(UNSUPPORTED) };
G.ShinsenCatalog = API;
if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
