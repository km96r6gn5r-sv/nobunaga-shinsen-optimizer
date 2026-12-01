const fs = require('fs'), path = require('path');
const r = (f) => fs.readFileSync(path.join(__dirname, 'src', f), 'utf8');
let html = r('template.html');
const put = (k, v) => { if (/<\/script/i.test(v)) throw new Error(k + ' contains </script'); html = html.replace('{{' + k + '}}', () => v); };
put('ENGINE', r('engine.js')); put('TESTS', r('tests.js')); put('WORKER', r('worker.js')); put('APP', r('app.js'));
fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'dist', 'shinsen-bench.html'), html);
fs.mkdirSync(path.join(__dirname, 'docs'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'docs', 'index.html'), html); // GitHub Pages公開用(このページだけを公開)
console.log('built', (html.length / 1024).toFixed(1) + 'KB');

// 第1工程: 検証ラボ(データ登録・戦報比較・探索)
let lab = r('lab-template.html');
const putL = (k, v) => { if (/<\/script/i.test(v)) throw new Error(k + ' contains </script'); lab = lab.replace('{{' + k + '}}', () => v); };
putL('ENGINE', r('engine.js')); putL('SEARCH2', r('search2.js')); putL('REGISTRY', r('registry.js')); putL('REPORT', r('report.js')); putL('EVIDENCE_JS', r('evidence.js')); putL('LEVELS', r('levels.js')); putL('TRAITS', r('traits.js')); putL('CATALOG', r('catalog.js')); putL('LAB', r('lab.js'));
putL('EVIDENCE_DATA', fs.readFileSync(path.join(__dirname, 'data', 'public-evidence-1.json'), 'utf8').replace(/<\//g, '<\\/'));
fs.writeFileSync(path.join(__dirname, 'dist', 'shinsen-lab.html'), lab); fs.writeFileSync(path.join(__dirname, 'docs', 'lab.html'), lab);
console.log('lab built', (lab.length / 1024).toFixed(1) + 'KB');

// 第5工程: 入力基盤(所持・戦法データ・戦報・編成条件・性能測定)。外部通信なし
let inp = r('input-template.html');
const putI = (k, v) => { if (/<\/script/i.test(v)) throw new Error(k + ' contains </script'); inp = inp.replace('{{' + k + '}}', () => v); };
putI('ENGINE', r('engine.js')); putI('LEVELS', r('levels.js')); putI('REPORT', r('report.js')); putI('HOLDINGS', r('holdings.js')); putI('TACTICDATA', r('tacticdata.js')); putI('REPORTIO', r('reportio.js')); putI('CONSTRAINTS', r('constraints.js')); putI('INPUT', r('input.js'));
fs.writeFileSync(path.join(__dirname, 'dist', 'shinsen-input.html'), inp); fs.writeFileSync(path.join(__dirname, 'docs', 'input.html'), inp);
console.log('input built', (inp.length / 1024).toFixed(1) + 'KB');
