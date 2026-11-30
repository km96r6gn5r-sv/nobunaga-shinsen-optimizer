// テスト専用の架空の特性資料(第3便と同形式。名前・値は実在のデータではない)。武将名は mini-evidence2 の架空武将に対応
const tr = (rank, name, kind, params, unresolved) => ({ rank, name, kind, params, unresolved: unresolved || [], tier: 'unverified', registryReady: false, source: 'https://example.test/t', sourceUpdated: null, evidence: 'third_party_reference' });
const rules = { min: 0, max: 5, unlockThresholds: [0, 1, 3, 5], cumulative: true };
const g = (name, traits) => ({ name, source: 'https://example.test/g', sourceUpdated: null, evidence: 'third_party_reference', tier: 'unverified', region: 'テスト', gameBuild: null, traits, additionalSources: [], rankUpRulesCandidate: rules, verified: false });
function mkTraitsEvidence() {
  return { schemaVersion: 'public-evidence-traits-0.1', meta: { title: 'テスト用の架空特性資料', synthetic: false, validationEligible: false, republishAllowed: false, notes: [] },
    generals: [
      g('甲', [tr(0, 'テスト統率', 'pct_mod', { target: '自軍全体', field: '統率', pct: 5 }), tr(1, 'テスト与ダメ', 'pct_mod', { target: '自身', field: '兵刃与ダメージ', pct: 10 }), tr(3, 'テスト足軽術', 'troop_level', { target: '部隊', types: ['足軽'], levels: 2 }), tr(5, 'テスト配分', 'allocation_points', { levelInterval: 10, extraPoints: 3 })]),
      g('乙', [tr(0, 'テスト不明量', 'loss_mitigation', { amount: null }), tr(1, 'テスト回復反動', 'heal_reactive_troop_loss', { lossPerHealPct: 10, capOwnTroopsPct: 10 }, ['実回復量か上限か']), tr(3, 'テスト次軽減', 'next_damage_reduction', { chancePct: 100, nextDamageTakenPct: -50 }, ['持続期限'])]),
      g('丙', [tr(0, 'テスト閾値', 'troop_loss_threshold', { thresholdPct: 50, lossPctMax: 5 }, ['乱数分布']), tr(1, 'テスト単位矛盾', 'on_first_strat_stat', { amount: null, unit: null }, ['単位'])]),
      g('丁', [tr(0, 'テスト戦闘外', 'map_morale', { movementSpeedPct: 10 })]),
    ],
    rankAndLevelRules: [{ source: 'https://example.test/r', perRankAllocationPoints: 10, per10LevelAllocationPoints: 10, normalCapCandidate: 100 }],
    conflicts: [{ id: 'tactic-test', target: '全体A', field: 'outerActivationPct', status: 'unresolved', source: 'https://example.test/c2', candidates: [{ value: 30, source: 'https://a.test' }, { value: 35, source: 'https://b.test' }], decision: '版確定まで推薦に使用不可' }, { id: 'trait-test', target: '丙・テスト単位矛盾', field: 'unit', status: 'unresolved', source: 'https://example.test/c', candidates: [{ value: '5%', source: 'https://a.test' }, { value: '+5', source: 'https://b.test' }], decision: '除外' }] };
}
module.exports = { mkTraitsEvidence };
