// テスト専用の架空資料(第2便と同形式。名前・値は実在のデータではない)
const src = (n) => ({ source: 'https://example.test/' + n, sourceUpdated: '2026-01-01', evidence: 'third_party_reference', tier: 'unverified' });

// ----- テスト用の架空資料(第2便と同形式。値・名前は実在のデータではない) -----
function mkGeneral(name, innate, cost) {
  return Object.assign(src('g' + name), { name, stars: 5, cost: cost || 6, group: 'テスト', lv1: { 武勇: 80, 知略: 80, 統率: 80, 速度: 60, 政務: 50, 魅力: 50 }, growthPerLevel: { 武勇: 2, 知略: 1.5, 統率: 1.5, 速度: 1, 政務: 1, 魅力: 1 }, lv50Base: { 武勇: 178, 知略: 153.5, 統率: 153.5, 速度: 109, 政務: 99, 魅力: 99 }, troopBonus: { 足軽: 2 },
    innate: Object.assign(src('i' + name), innate, { name: innate.name, effectsReviewed: false, effectsDocumented: true, registryReady: false, prepTurns: null, additionalSources: [], unresolved: ['テスト用の未確認事項'], levelPolicy: '未掲載レベルはnull', versionStatus: '掲載時点候補' }), runtimeStats: null, selectedTroopType: null, troops: null, traits: null });
}
function mkEvidence() {
  const gens = [
    mkGeneral('甲', { name: 'テスト指揮', kind: '指揮', rateLv1Pct: 100, rateLv10Pct: 100, effects: [{ kind: 'periodic_heal', when: '毎ターン', target: '自軍', defaultCount: 2, allChanceLv1: 10, allChanceLv10: 50, rateLv1: 30, rateLv10: 60, scaling: '知略' }] }),
    mkGeneral('乙', { name: 'テスト休養', kind: '指揮', rateLv1Pct: 100, rateLv10Pct: 100, effects: [{ kind: 'dodge', target: '自軍全員', turns: [1, 2], chanceLv1: 10, chanceLv10: 40 }, { kind: 'rest', target: '自軍全員', startTurn: 3, durationTurns: 3, rateLv1: 20, rateLv10: 40, scaling: '知略' }] }),
    mkGeneral('丙', { name: 'テスト突撃', kind: '突撃', rateLv1Pct: 30, rateLv10Pct: 60, effects: [{ kind: 'phys', when: '通常攻撃後', target: '同一', rateLv10: 200, commanderRateLv10: 240 }, { kind: 'stat_steal', condition: '敵副将', stat: '統率', amountLv10: 30, scaling: '武勇', durationTurns: 2 }], earlierVersion: { rateLv10: 180, deputySteal: false } }),
    mkGeneral('丁', { name: 'テスト受動', kind: '受動', rateLv1Pct: 100, rateLv10Pct: 100, effects: [{ kind: 'strat', when: '各ターン自身行動前', chanceLv1: 20, chanceLv10: 50, commanderChanceAddPctLv10: 10, target: '敵1名', hitsRange: [1, 2], rateLv1: 40, rateLv10: 80, scaling: '知略' }, { kind: 'critical_magic_stack', when: ['各ターン自身行動前'], chanceLv10: 40, grantPctLv10: 5, maxStacks: 8 }] }),
    mkGeneral('戊', { name: 'テスト旗', kind: '指揮', rateLv1Pct: 100, rateLv10Pct: 100, effects: [{ kind: 'cycle', intervalTurns: 2, sequence: ['a', 'b'] }] }),
    mkGeneral('庚', { name: 'テスト旧版', kind: '突撃', rateLv1Pct: 30, rateLv10Pct: 60, effects: [{ kind: 'phys', when: '通常攻撃後', target: '同一', rateLv10: 200 }], earlierVersion: { rateLv10: 150 } }),
    mkGeneral('己', { name: 'テスト買い', kind: '受動', rateLv1Pct: 100, rateLv10Pct: 100, effects: [{ kind: 'buff', target: '友軍', count: 2, stat: '与ダメージ', valuePctLv10: 14, scaling: '統率', duration: '戦闘中' }, { kind: 'valuePctOnly', valuePct: 75 }] }),
  ];
  const tac = (name, kind, pct, prep, effects, extra) => Object.assign(src('t' + name), { name, rank: 'S', kind, activationPct: pct, prepTurns: prep, effects, notes: '', registryReady: false, levelPolicy: '明示された端点以外は未確認', additionalSources: [] }, extra || {});
  const tacs = [
    tac('全体A', '能動', 30, 1, [{ kind: 'phys', targets: '敵全体', rateLv1: 100, rateLv10: 200 }]),
    tac('全体B', '能動', 30, 1, [{ kind: 'strat', targets: '敵全体', rateLv1: 100, rateLv10: 200, attribute: '知略' }]),
    tac('回復C', '能動', 45, 0, [{ kind: 'heal', targets: '自軍2名', rateLv1: 54, rateLv10: null, attribute: '知略' }], { valueConflict: { field: 'effects[0].rateLv10', candidates: [{ value: 108, source: 'https://a.test', sourceUpdated: null }, { value: 108, source: 'https://b.test', sourceUpdated: null }, { value: 60, source: 'https://c.test', sourceUpdated: '2026-07-07' }], resolution: 'blocked_pending_level_and_build_verification' } }),
    tac('持続D', '能動', 40, 0, [{ kind: 'continuous', status: '潰走', targets: '敵1名', durationTurns: 3, rateLv1: 30, rateLv10: 60, attribute: '武勇' }]),
    tac('混合E', '能動', 35, 1, [{ kind: 'strat', targets: '敵全体', rateLv1: 50, rateLv10: 100, attribute: '知略' }, { kind: 'attribute_debuff', targets: '敵2〜3名', attributes: ['統率'], amountLv1: 20, amountLv10: 40, durationTurns: 2 }]),
    tac('範囲F', '能動', 35, 0, [{ kind: 'phys', targets: '敵2〜3名', rateLv1: 60, rateLv10: 120 }]),
  ];
  return { schemaVersion: 'public-evidence-0.1', meta: { title: 'テスト用の架空資料', collectedAt: '2026-11-29', synthetic: false, validationEligible: false, republishAllowed: false, baseCommit: 'test', notes: [] }, generals: gens, tactics: tacs, publicExperiments: [], additionalObservations: [{ id: 'compatibility_conflict', source: 'https://t.test', sourceUpdated: null, evidence: 'x', tier: 'unverified', data: { compareModels: ['m1', 'm2'] }, remaining: 'テスト' }], sourceCatalog: [], handoff: [] };
}
module.exports = { mkEvidence, mkGeneral };
