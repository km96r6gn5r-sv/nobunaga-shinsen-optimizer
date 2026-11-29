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
