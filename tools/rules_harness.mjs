import {readFileSync} from 'node:fs';
import vm from 'node:vm';
export async function installRules(MW){
  vm.runInNewContext(readFileSync(new URL('../frontend/js/kernel-rules.js',import.meta.url),'utf8'),{window:{MW},TextEncoder,TextDecoder,WebAssembly});
  await MW.Rules.init(readFileSync(new URL('../frontend/assets/moworkshop-rules.wasm',import.meta.url)));
}
