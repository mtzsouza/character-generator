// Parses every JavaScript file in the project so a syntax error fails fast.
import { readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const files = [...readdirSync('.'), ...readdirSync('prompts').map(f => `prompts/${f}`)].filter(f => /\.m?js$/.test(f));
let failed = 0;
for(const file of files){
  try { execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' }); }
  catch(err){ failed++; console.error(`✗ ${file}\n${err.stderr}`); }
}
console.log(failed ? `${failed} arquivo(s) com erro` : `${files.length} arquivos sem erro de sintaxe`);
process.exit(failed ? 1 : 0);
