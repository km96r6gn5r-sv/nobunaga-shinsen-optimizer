/* 第4工程: 武将特性・凸数。特性の差分資料(public-evidence-traits-0.1)を第2便のカタログに武将名で結合し、凸数に応じて有効な特性を研究モードの効果へコンパイルする。
 *  ・すべて未検証。公開同梱しない(research用)。実戦報の実効能力値を入力した場合は再加算しない。
 *  ・兵種ボーナスはマスターのtroopBonusと特性の両方に現れるため二重計上しない: 部隊の兵種レベルは「凸数で有効な特性」から計算し、troopBonusは整合の確認だけに使う。 */
(function (G) {
'use strict';
const E = G.ShinsenEngine || require('./engine.js');
const I = E._i;
const TYPE = { '足軽': 0, '騎兵': 1, '弓兵': 2, '鉄砲': 3 };
const DEFAULT_RANKS = { thresholds: [0, 1, 3, 5], max: 5, cumulative: true };

function validateTraitsEvidence(ev) {
  const errs = [];
  if (!ev || ev.schemaVersion !== 'public-evidence-traits-0.1') errs.push('schemaVersion は "public-evidence-traits-0.1"');
  if (ev && ev.meta && ev.meta.synthetic !== false) errs.push('meta.synthetic=false が必要');
  if (ev && !Array.isArray(ev.generals)) errs.push('generals は配列');
  return { ok: !errs.length, errors: errs };
}
// 凸数(0〜max)で有効な特性: rank(解放凸数)が凸数以下の特性が累積して有効(資料の候補規則)
function activeTraits(traits, rankUp, rules) {
  rules = rules || DEFAULT_RANKS;
  if (!Number.isInteger(rankUp) || rankUp < 0 || rankUp > rules.max) throw new Error(`凸数は0〜${rules.max}の整数: ${rankUp}`);
  return traits.filter(t => t.rank <= rankUp);
}
// 取り込み: 武将名で結合。結合できない武将は一覧に出し、黙って捨てない。資料の項目は保持(値の欠落はnullのまま)
function attachTraits(catalog, ev, opts) {
  const v = validateTraitsEvidence(ev); if (!v.ok) throw new Error('特性資料の形式エラー: ' + v.errors.join(' / '));
  const log = { joined: [], unmatched: [], conflicts: [], kinds: {}, troopBonusChecks: [] };
  for (const g of ev.generals) {
    const cg = catalog.generals.find(x => x.name === g.name); if (!cg) { log.unmatched.push(g.name); continue; }
    cg.traitData = { traits: g.traits.map(t => Object.assign({}, t)), rankRules: g.rankUpRulesCandidate ? { thresholds: g.rankUpRulesCandidate.unlockThresholds, max: g.rankUpRulesCandidate.max, cumulative: g.rankUpRulesCandidate.cumulative !== false } : DEFAULT_RANKS, source: g.source, sourceUpdated: g.sourceUpdated, tier: 'unverified', verified: false };
    cg.traits = g.traits.map(t => t.name); cg.rankUps = cg.traitData.rankRules; // 「未収集」から「資料あり(未検証)」へ
    for (const t of g.traits) log.kinds[t.kind] = (log.kinds[t.kind] || 0) + 1;
    log.joined.push(g.name); const ck = checkTroopBonus(cg); log.troopBonusChecks.push(ck);
    if (!ck.consistent) (catalog.traitConflicts = catalog.traitConflicts || []).push({ id: 'troopbonus-' + cg.id, topic: cg.name + ' 兵種ボーナス', param: 'troopBonus', level: null, candidates: [{ value: JSON.stringify(ck.masterTroopBonus), source: cg.source }, { value: JSON.stringify(ck.traitLevels), source: cg.traitData.source }], status: 'open', blocking: false, resolution: 'pending', note: 'マスターの兵種ボーナスと特性(最大凸)の兵種レベルが一致しない。研究モードは特性側のみ使用(二重計上しない)。出典の照合が必要' });
  }
  for (const c of ev.conflicts || []) {
    log.conflicts.push(c); const tac = c.field === 'outerActivationPct' && catalog.tactics.find(x => x.name === c.target); // 戦法の外側発動率の出典間矛盾: 戦法に記録(研究では既存値で比較できるが、近似として明示し推薦には使えない)
    if (tac) tac.outerConflict = c.candidates.map(x => ({ value: x.value, source: x.source }));
  }
  catalog.traitConflicts = (catalog.traitConflicts || []).concat((ev.conflicts || []).map(c => ({ id: c.id, topic: c.target, param: c.field, level: null, candidates: c.candidates.map(x => ({ value: x.value, source: x.source })), status: 'open', blocking: true, resolution: c.decision || 'pending', note: '解消されるまで推薦に使用不可。研究では比較可' })));
  catalog.rankAndLevelRules = ev.rankAndLevelRules || [];
  catalog.conflicts = (catalog.conflicts || []).concat(catalog.traitConflicts);
  return log;
}
// 兵種ボーナスの二重計上防止: 最大凸で有効な特性の兵種レベル合計と、マスターのtroopBonusを「双方のキー」で突き合わせる(整合の確認のみ。計算には特性側だけを使う)。
// 兵器は部隊の兵種(足軽/騎兵/弓兵/鉄砲)ではなく兵種レベルの計算に使わないため、比較対象外として明示する(マスター側・特性側のどちらにあっても除外一覧に残す)
const NON_TROOP = { '兵器': '兵器は部隊の兵種ではなく、兵種レベルによる能力値補正の計算に使わないため比較対象外' };
function checkTroopBonus(cg) {
  const maxRank = cg.traitData.rankRules.max, sum = {};
  for (const t of activeTraits(cg.traitData.traits, maxRank, cg.traitData.rankRules)) if (t.kind === 'troop_level') for (const ty of t.params.types) sum[ty] = (sum[ty] || 0) + t.params.levels;
  const master = cg.aptitude || {}, keys = [...new Set([...Object.keys(master), ...Object.keys(sum)])], diffs = [], excluded = [];
  for (const k of keys) {
    const m = master[k], s = sum[k];
    if (NON_TROOP[k]) { excluded.push({ type: k, master: m == null ? null : m, traits: s == null ? null : s, reason: NON_TROOP[k] }); continue; }
    if (TYPE[k] == null) { diffs.push(`${k}: 未知の兵種キー(マスター${m == null ? 'なし' : m} / 特性${s == null ? 'なし' : s})`); continue; }
    if (m == null && s != null) diffs.push(`${k}: 特性のみ(特性(最大凸)${s} / マスターに記載なし)`);
    else if (m != null && s == null) diffs.push(`${k}: マスターのみ(マスター${m} / 特性(最大凸)に記載なし)`);
    else if (m !== s) diffs.push(`${k}: 値が違う(マスター${m} / 特性(最大凸)${s})`);
  }
  return { general: cg.name, traitLevels: sum, masterTroopBonus: master, consistent: !diffs.length, diffs, excluded, comparedKeys: keys.filter(k => TYPE[k] != null), note: '計算には特性(凸数で有効なもの)だけを使い、マスターのtroopBonusは二重に加えない。比較は双方のキーの和集合で行う' };
}
// 配分点(候補規則): Lv10ごとに10点+凸ごとに10点(+特性による追加)、通常の上限100(特性による追加点は上限の例外かが未確認のため別枠で表示)
function allocationPoints(level, rankUp, activeList, rules) {
  rules = Object.assign({ perTen: 10, perRank: 10, cap: 100 }, rules);
  const base = Math.floor(level / 10) * rules.perTen + rankUp * rules.perRank; let extra = 0;
  for (const t of activeList) if (t.kind === 'allocation_points') extra += Math.floor(level / t.params.levelInterval) * t.params.extraPoints; // 凸解放時の既存レベルへの遡及は未確認(遡及するものとして計算)
  return { base, cappedBase: Math.min(base, rules.cap), extra, total: Math.min(base, rules.cap) + extra, assumptions: ['配分点の規則は未検証', ...(extra ? ['追加点は上限100の外側に加算(上限の例外かは未確認)', '凸解放時に既存レベルへ遡及するものとして計算'] : [])] };
}

/* ---------- 特性のコンパイル ---------- */
const FIELD = { '与ダメージ': I.A_DEALT, '兵刃与ダメージ': I.A_DEALT_P, '計略与ダメージ': I.A_DEALT_S, '被ダメージ': I.A_TAKEN, '兵刃被ダメージ': I.A_TAKEN_P, '計略被ダメージ': I.A_TAKEN_S };
const STAT = { '武勇': I.A_ATK, '統率': I.A_DEF, '知略': I.A_INT, '速度': I.A_SPD };
const TRAIT_UNSUPPORTED = { map_morale: '戦闘外(マップ・士気)の効果。戦闘計算の対象外', faction_change: '勢力の変更(編成・施設連携の判定が未実装)', loss_mitigation: '効果量が未掲載', normal_attack_target_weight: '数値と対象抽選式が未掲載', enable_comrade_commander_skill: '大将技の有効化規則が未確認(自身を含むか・同値・参照順)', first_normal_debuff: '初回の範囲・持続が未確認', periodic_stat: '会心状態に依存する倍率が未確認', control_immunity_chance: '制御効果と装備特技の数が未実装', overheal_stat: '超過回復の判定とメイン属性の定義が未確認', on_first_strat_stat: '付与量の単位(実数か%か)が出典間で矛盾', allocation_points: '配分(戦闘外の能力値の割り当て)に関する特性' };
// 1つの特性 → {fx(開戦前), reacts, notes} | {reason}
function compileTrait(t, ctx) {
  const P = t.params || {};
  switch (t.kind) {
    case 'pct_mod': {
      if (typeof P.pct !== 'number') return { reason: '効果量(pct)が未掲載' };
      const tg = P.target === '自軍全体' ? 'aAll' : P.target === '自身' ? 'self' : null; if (!tg) return { reason: `対象「${P.target}」は未対応` };
      if (STAT[P.field] != null) return { fx: [{ t: 'statpct', tg, a: STAT[P.field], v: P.pct / 100, turns: 99 }], assume: '能力値の%補正は戦闘開始時の基礎値に対して固定(適用順・係数合成は未確認)' };
      if (FIELD[P.field] != null) return { fx: [{ t: 'buff', tg, a: FIELD[P.field], v: P.pct / 100, turns: 99 }], assume: 'ダメージ補正は他の補正と別係数で乗算(適用順・係数合成は未確認)' };
      return { reason: `補正の対象「${P.field}」はエンジン未対応(奇策/会心などの敏感な項目は別途)` };
    }
    case 'troop_level': { // 部隊の兵種レベル: 部隊の兵種に当てはまる場合のみ。能力値(武勇/知略/統率/速度)へ1レベルごと2%(候補規則)
      if (!(P.levels > 0)) return { reason: 'レベル数が未掲載' };
      if (!P.types.some(ty => TYPE[ty] === ctx.teamType)) return { fx: [], notes: `部隊の兵種と一致しないため効果なし(${P.types.join('/')})`, inactive: true };
      return { fx: [0, 1, 2, 3].map(a => ({ t: 'statpct', tg: 'aAll', a, v: P.levels * ctx.troopLevelPct / 100, turns: 99 })), assume: `兵種レベル1につき能力値+${ctx.troopLevelPct}%(候補規則)。他特性・装備・施設との合算上限は未確認(上限10を超える場合は未反映)` };
    }
    case 'heal_reactive_troop_loss': { // 自身の回復時に敵単体へ損失(実回復量の割合・自軍兵力の割合で上限)
      if (typeof P.lossPerHealPct !== 'number' || typeof P.capOwnTroopsPct !== 'number') return { reason: '効果量が未掲載' };
      return { reacts: [{ ev: 'heal-executed', scope: 'self', fx: [{ t: 'loss', tg: 'e1', of: 'heal', pct: P.lossPerHealPct / 100, capOwn: P.capOwnTroopsPct / 100 }] }], assume: '回復量は実回復量(上限か実回復かは未確認)。対象は無作為の敵単体。損失の負傷配分は通常のダメージと同じ' };
    }
    case 'troop_loss_threshold': { // 自身の行動後、各敵武将の兵力が閾値未満になったとき(初回のみ)最大兵力の0〜max%を失う
      if (typeof P.thresholdPct !== 'number' || typeof P.lossPctMax !== 'number') return { reason: '効果量が未掲載' };
      const th = P.thresholdPct / 100, mx = P.lossPctMax / 100;
      return { reacts: [{ ev: 'after-action', scope: 'self', fx: [{ t: 'threshold-loss', tg: 'e3', th, mx }] }], assume: '損失は最大兵力の0〜max%の一様乱数(分布・参照兵力は未確認)。初回のみ', needsThresholdFx: true };
    }
    case 'next_damage_reduction': { // 自軍の武将が通常攻撃した後、確率でその武将の「次の被ダメージ」を軽減
      if (typeof P.chancePct !== 'number' || typeof P.nextDamageTakenPct !== 'number') return { reason: '効果量が未掲載' };
      return { reacts: [{ ev: 'normal-done', scope: 'side', chance: P.chancePct / 100, fx: [{ t: 'next', tg: 'evA', v: P.nextDamageTakenPct / 100, turns: 99 }] }], assume: '付与は通常攻撃した本人に対して。持続期限は消費されるか戦闘終了まで(期限は未確認)' };
    }
    default: return { reason: TRAIT_UNSUPPORTED[t.kind] || `特性種別 ${t.kind} は未対応` };
  }
}
function compileTraits(g, rank, opts) {
  opts = Object.assign({ teamType: 0, partial: true, troopLevelPct: 2 }, opts); const td = g.traitData; const fx = [], reacts = [], assumptions = new Set(), summary = { rank, active: [], inactive: [], excluded: [] };
  const act = activeTraits(td.traits, rank, td.rankRules);
  for (const t of td.traits) if (!act.includes(t)) summary.inactive.push({ rank: t.rank, name: t.name, reason: `凸数${rank}では未解放(解放: ${t.rank}凸以上)` });
  for (const t of act) {
    const nm = { rank: t.rank, name: t.name, kind: t.kind };
    if (t.kind === 'allocation_points' || t.kind === 'map_morale') { (summary.nonBattle = summary.nonBattle || []).push(Object.assign(nm, { note: t.kind === 'map_morale' ? '戦闘外(マップ・士気)の効果。戦闘計算に入れない' : '配分点の追加(ビルドの配分点で別途計算)' })); continue; }
    const r = compileTrait(t, opts);
    if (r.reason) { summary.excluded.push(Object.assign(nm, { reason: r.reason })); continue; }
    if (!opts.partial && (t.unresolved || []).length && ['pct_mod', 'troop_level'].indexOf(t.kind) < 0) { summary.excluded.push(Object.assign(nm, { reason: '厳格モード: 未解決の事項を含むため除外 → ' + t.unresolved.join(' / ') })); continue; }
    if (r.inactive) { summary.inactive.push(Object.assign(nm, { reason: r.notes })); continue; }
    fx.push(...(r.fx || [])); reacts.push(...(r.reacts || [])); if (r.assume) assumptions.add(`特性「${t.name}」: ` + r.assume); summary.active.push(nm);
    for (const u of t.unresolved || []) assumptions.add(`特性「${t.name}」の未解決事項: ${u}`);
  }
  return { fx, reacts, assumptions: [...assumptions], summary };
}
const API = { NON_TROOP, DEFAULT_RANKS, validateTraitsEvidence, activeTraits, attachTraits, checkTroopBonus, allocationPoints, compileTrait, compileTraits, TRAIT_UNSUPPORTED };
G.ShinsenTraits = API;
if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
