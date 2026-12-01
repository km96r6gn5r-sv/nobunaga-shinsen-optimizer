// テスト用: 編成番号kごとに「完全な」sides(各側3名・名前・兵種・初期兵力・戦法)を作る(架空データ)
module.exports = (k) => ({ sides: [0, 1].map(s => ({ units: [0, 1, 2].map(j => ({ name: `架空${s}-${j}-${k}`, type: (j + s) % 4, troops0: 5000 + 100 * j, tactics: [`T${k % 5}-${j}`] })) })) });
