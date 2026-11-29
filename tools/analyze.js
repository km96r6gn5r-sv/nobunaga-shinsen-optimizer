// 探索比較の集計: 基準(baseline)との対応あり差分(同じ世界・同じ探索seed・同じ予算)を平均±標準誤差で出す
const fs = require('fs'); const files = process.argv.slice(2); const rows = [];
const seen = new Set();
for (const f of files) if (fs.existsSync(f)) for (const r of JSON.parse(fs.readFileSync(f, 'utf8')).rows) { const k = [r.world, r.budget, r.seed, r.method].join('|'); if (!seen.has(k)) { seen.add(k); rows.push(r); } } // 同一条件の重複は1回だけ数える
const key = (r) => [r.world, r.budget, r.seed].join('|'), mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const se = (a) => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, a.length - 1) / a.length); };
const small = rows.some(r => 'recall10' in r), metrics = small ? [['recall10', 1], ['hit5pct', 1], ['regret', -1]] : [['inTop1', 1], ['inTop10', 1], ['holdTop1', 1], ['holdTop10', 1]];
const base = new Map(rows.filter(r => r.method === 'baseline').map(r => [key(r), r]));
const out = [];
for (const B of [...new Set(rows.map(r => r.budget))]) for (const m of [...new Set(rows.map(r => r.method))].filter(x => x !== 'baseline')) {
  const pairs = rows.filter(r => r.method === m && r.budget === B && base.has(key(r))); if (!pairs.length) continue;
  const cells = metrics.map(([k, sgn]) => { const d = pairs.map(r => sgn * (r[k] - base.get(key(r))[k])); const mm = mean(d), s = se(d); return `${k}:${mm >= 0 ? '+' : ''}${mm.toFixed(3)}±${s.toFixed(3)}${Math.abs(mm) > 2 * s ? '*' : ''}`; });
  out.push(`budget ${B}\t${m}\tn=${pairs.length}\t${cells.join('\t')}`);
}
console.log((small ? '[小規模・正解あり] ' : '[大規模・再評価] ') + '基準との差(正が改善。regretは符号反転済み。*は|差|>2SE)\n' + out.join('\n'));
