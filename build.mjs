import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const sources = {
  '.upstream': ['https://github.com/nweii/web-clipper-headless.git','1ffc79c347ae0fde22bb0d2a534bdfdebdf0c914'],
  '.official': ['https://github.com/obsidianmd/obsidian-clipper.git','048e5ba7d392b580818da71da97f0eb82d1e9207'],
};
const git = (...args) => execFileSync('git', args, {cwd:root, encoding:'utf8'}).trim();
for (const [dir, [url, pin]] of Object.entries(sources)) {
  if (!existsSync(resolve(root,dir,'.git'))) {
    git('clone','--no-checkout',url,dir);
    git('-C',dir,'checkout','--detach',pin);
  }
  if (git('-C',dir,'rev-parse','HEAD') !== pin || git('-C',dir,'status','--porcelain','--untracked-files=all')) throw new Error(`Upstream pin or clean-tree check failed: ${dir}`);
}
const api = resolve(root,'.official/src/api.ts');
const anchors = [
  ['const asyncResolver = createAsyncResolver(doc);', 'for (const [key, value] of Object.entries((options as ClipOptions & {variableOverrides?: Record<string,string>}).variableOverrides ?? {})) { variables[`{{${key}}}`] = value; }\n\tconst asyncResolver = createAsyncResolver(doc);'],
  ['{ url });\n\tconst defuddleResult', '{ url, ...documentExtractionOptions(doc, url), fetch: async () => { throw new Error("Extractor network is disabled"); } });\n\tconst defuddleResult'],
  ['const defuddleResult = defuddle.parse();', 'const defuddleResult = defuddle.parse();\n\tdefuddleResult.content = restoreArticleParagraphs(doc, defuddleResult);'],
];
const result = await build({
  absWorkingDir:root, entryPoints:['src/cli.mjs'], outfile:'dist/page-notes.mjs',
  bundle:true, platform:'node', target:'node24', format:'esm', legalComments:'inline', metafile:true,
  banner:{js:'import { createRequire as nativeRequire } from "node:module"; const require = nativeRequire(import.meta.url);'},
  define:{DEBUG_MODE:'false'},
  alias:{'obsidian-clipper/api':api,'webextension-polyfill':resolve(root,'.official/src/utils/cli-stubs.ts')},
  plugins:[{ name:'headless-pins', setup(b) {
    b.onResolve({filter:/^\.\/interpreter\.ts$/}, args => args.importer.endsWith('render.ts') ? {path:'disabled', namespace:'no-model'} : undefined);
    b.onLoad({filter:/.*/,namespace:'no-model'},()=>({contents:'export async function interpretSlots() { throw new Error("Model APIs are disabled"); }'}));
    b.onLoad({filter:/[\\/]match\.ts$/}, args => {
      if (resolve(args.path) !== resolve(root,'.upstream/src/match.ts')) return;
      const source = readFileSync(args.path,'utf8').replaceAll('\r\n','\n');
      const anchor = 'url: options.url,\n  }).parse();';
      if (source.split(anchor).length !== 2) throw new Error('Pinned schema-extraction anchor not unique');
      return {contents:source.replace(anchor,'url: options.url,\n    fetch: async () => { throw new Error("Extractor network is disabled"); },\n  }).parse();'),loader:'ts'};
    });
    b.onResolve({filter:/storage-utils$/}, args => args.importer.includes('.official') ? {path:resolve(root,'.official/src/utils/cli-stubs.ts')} : undefined);
    b.onResolve({filter:/^canvas$/},()=>({path:'unused',namespace:'no-canvas'}));
    b.onLoad({filter:/.*/,namespace:'no-canvas'},()=>({contents:'module.exports = { createCanvas() { throw new Error("Canvas is unavailable in web-clip"); } };'}));
    b.onLoad({filter:/[\\/]api\.ts$/}, args => {
      if (resolve(args.path) !== api) return;
      let contents=readFileSync(api,'utf8').replaceAll('\r\n','\n');
      for (const [from,to] of anchors) {
        if (contents.split(from).length!==2) throw new Error(`Pinned API anchor not unique: ${from}`);
        contents=contents.replace(from,to);
      }
      const localImports = `import { restoreArticleParagraphs } from ${JSON.stringify(resolve(root,'src/paragraphs.mjs'))};\nimport { documentExtractionOptions } from ${JSON.stringify(resolve(root,'src/document-extraction.mjs'))};\n`;
      return { contents:localImports+contents+'\nexport { applyFilters };\n', loader:'ts' };
    });
  }}], logLevel:'info',
});
const packages = new Set(Object.keys(result.metafile.inputs).flatMap(p=>p.replaceAll('\\','/').match(/(?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/)?.[0] ?? []));
const notices = ['Third-party source and bundled package notices'];
for (const [dir,[url,pin]] of Object.entries(sources)) notices.push(`${url} @ ${pin}\n${readFileSync(resolve(root,dir,'LICENSE'),'utf8')}`);
for (const dir of [...packages].sort()) {
  const packagePath=resolve(root,dir);
  const pkg=JSON.parse(readFileSync(resolve(packagePath,'package.json'),'utf8'));
  const texts=readdirSync(packagePath).filter(name=>/^(licen[cs]e|copying|notice)(?:[.-]|$)/i.test(name)).map(name=>readFileSync(resolve(packagePath,name),'utf8'));
  if (!texts.length && pkg.name==='boolbase' && pkg.version==='1.0.0') {
    // The published tarball omits the upstream ISC license.
    texts.push('https://github.com/fb55/boolbase/blob/be0bcd8a4e917a0a5895e95b523fbbed05a64871/LICENSE\n'+readFileSync(resolve(root,'licenses/boolbase-1.0.0.txt'),'utf8'));
  }
  if (!texts.length) throw new Error(`No bundled license text for ${pkg.name}@${pkg.version}`);
  notices.push(`${pkg.name} ${pkg.version} (${pkg.license??'see package'})\n${texts.join('\n')}`);
}
writeFileSync(resolve(root,'dist/THIRD-PARTY-NOTICES.txt'),notices.join('\n\n'),'utf8');
