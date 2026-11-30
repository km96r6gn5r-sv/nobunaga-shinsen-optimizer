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
