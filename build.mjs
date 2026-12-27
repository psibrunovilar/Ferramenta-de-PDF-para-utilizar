#!/usr/bin/env node
/**
 * Build do site. Gera `dist/`, a pasta que vai para a hospedagem:
 *
 *   dist/index.html, css/, icone.svg   copiados de publico/
 *   dist/js/app.js                     página (ESM, com pedaços sob demanda)
 *   dist/js/pdf.worker.js              worker de PDF (IIFE, clássico)
 *   dist/sw.js                         uso sem internet, com a lista dos arquivos
 *   dist/vendor/**                     pdf.js, Tesseract e ícones
 *
 * POR QUE A COPIA DOS ASSETS E PASSO DO BUILD, e nao copia manual: e a unica
 * forma de garantir que o worker e a biblioteca estejam SEMPRE na mesma versao.
 *
 * Os cmaps do pdf.js (1,6 MB) NAO sao copiados de proposito. Ver `pdfjs.ts`.
 * Do Tesseract vai UMA variante de core (SIMD), nao as tres: as outras custam
 * 7,8 MB e o `ocrDisponivel()` ja recusa navegador sem SIMD com mensagem.
 */

import { build } from "esbuild";
import { blindarPastas } from "./sem-cdn.mjs";
import { cp, mkdir, rm, readFile, stat, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = dirname(fileURLToPath(import.meta.url));
const PUBLICO = join(AQUI, "publico");
const DIST = join(AQUI, "dist");
const VENDOR = join(DIST, "vendor");
const SAIDA_JS = join(DIST, "js");

const ALVOS = ["chrome109", "firefox115"];

/**
 * O QUE NAO ENTRA DE `pdfjs-dist/wasm`, e por que.
 *
 * `quickjs-eval` e o interpretador de JavaScript que o pdf.js usa para executar
 * script EMBUTIDO NO PDF -- exatamente o que `enableScripting: false` desliga em
 * `pdfjs.ts`. Deixar de empacota-lo economiza 475 KB e, o que importa mais,
 * torna a trava estrutural: sem o interpretador no pacote, reativar a opcao por
 * engano no futuro nao basta para executar codigo vindo de um documento.
 *
 * Os `*_nowasm_fallback.js` FICAM: sao os decodificadores JBIG2 e OpenJPEG em
 * JavaScript puro, o recuo para quando o WASM nao esta disponivel. Sao 596 KB
 * que salvam a leitura de digitalizacao justamente no ambiente mais restrito.
 */
const EXCLUIR_DO_WASM = ["quickjs-eval.js", "quickjs-eval.wasm"];

/** Assets copiados de node_modules (e de assets/, para o que nao vem do npm). */
const ASSETS = [
  // pdf.js
  { de: "node_modules/pdfjs-dist/build/pdf.worker.min.mjs", para: "pdfjs/pdf.worker.min.mjs" },
  { de: "node_modules/pdfjs-dist/wasm", para: "pdfjs/wasm", excluir: EXCLUIR_DO_WASM },
  { de: "node_modules/pdfjs-dist/standard_fonts", para: "pdfjs/standard_fonts" },
  { de: "node_modules/pdfjs-dist/iccs", para: "pdfjs/iccs" },
  // Tesseract
  { de: "node_modules/tesseract.js/dist/worker.min.js", para: "tesseract/worker.min.js" },
  {
    de: "node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js",
    para: "tesseract/core/tesseract-core-simd-lstm.wasm.js",
  },
  // Ícones (Font Awesome Free 5: os nomes mudaram na versão 6)
  { de: "node_modules/@fortawesome/fontawesome-free/css/fontawesome.min.css", para: "fontawesome/css/fontawesome.min.css" },
  { de: "node_modules/@fortawesome/fontawesome-free/css/solid.min.css", para: "fontawesome/css/solid.min.css" },
  { de: "node_modules/@fortawesome/fontawesome-free/webfonts/fa-solid-900.woff2", para: "fontawesome/webfonts/fa-solid-900.woff2" },
  { de: "node_modules/@fortawesome/fontawesome-free/webfonts/fa-solid-900.woff", para: "fontawesome/webfonts/fa-solid-900.woff" },
  { de: "node_modules/@fortawesome/fontawesome-free/LICENSE.txt", para: "fontawesome/LICENSE.txt" },
  // Nao vem do npm: o modelo de portugues do tessdata_fast.
  { de: "assets/tesseract/por.traineddata.gz", para: "tesseract/lang/por.traineddata.gz" },
];

async function tamanhoDe(caminho) {
  const s = await stat(caminho);
  if (s.isFile()) return s.size;
  let total = 0;
  for (const item of await readdir(caminho, { withFileTypes: true })) {
    total += await tamanhoDe(join(caminho, item.name));
  }
  return total;
}

function humano(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function copiarAssets() {
  await mkdir(VENDOR, { recursive: true });
  let total = 0;
  for (const { de, para, excluir = [] } of ASSETS) {
    const origem = resolve(AQUI, de);
    if (!existsSync(origem)) {
      throw new Error(
        `asset ausente: ${de}\n` +
          `  Rode "npm install" neste diretorio. Se o arquivo vem de assets/, ` +
          `ele precisa estar versionado no repositorio.`,
      );
    }
    const destino = join(VENDOR, para);
    await mkdir(dirname(destino), { recursive: true });
    await cp(origem, destino, {
      recursive: true,
      filter: (src) => !excluir.some((nome) => src.endsWith(`/${nome}`)),
    });
    const t = await tamanhoDe(destino);
    total += t;
    console.log(`  ${para.padEnd(52)} ${humano(t).padStart(8)}`);
  }
  console.log(`  ${"".padEnd(52)} ${"".padStart(8, "-")}`);
  console.log(`  ${"total de assets".padEnd(52)} ${humano(total).padStart(8)}`);
  return total;
}

async function empacotar() {
  await mkdir(SAIDA_JS, { recursive: true });

  const comum = {
    bundle: true,
    minify: true,
    target: ALVOS,
    charset: "utf8",
    logLevel: "warning",
    banner: {
      js: "/* GERADO por build.mjs. NAO EDITE. AGPL-3.0: https://github.com/psibrunovilar/ferramenta-de-pdf-para-utilizar */",
    },
  };

  // 1) Pagina: ESM com splitting, para Tarjar e OCR entrarem sob demanda.
  await build({
    ...comum,
    entryPoints: [resolve(AQUI, "src/ui/main.ts")],
    outdir: SAIDA_JS,
    entryNames: "app",
    format: "esm",
    splitting: true,
  });

  // 2) Worker de PDF: IIFE classico. Ver o comentario em clienteWorker.ts.
  await build({
    ...comum,
    entryPoints: [resolve(AQUI, "src/lib/ferramentas/pdf.worker.ts")],
    outfile: join(SAIDA_JS, "pdf.worker.js"),
    format: "iife",
    splitting: false,
  });

}

/**
 * Service worker, com a lista de TODOS os arquivos do site e o hash de cada um.
 * Tem de ser o último passo: qualquer mudança depois dele invalidaria a lista.
 */
async function prepararSemInternet() {
  const lista = {};
  const itens = await readdir(DIST, { recursive: true, withFileTypes: true });
  for (const item of itens.filter((i) => i.isFile())) {
    const caminho = join(item.parentPath, item.name);
    const hash = createHash("sha256").update(await readFile(caminho)).digest("hex").slice(0, 16);
    lista[relative(DIST, caminho).replaceAll("\\", "/")] = hash;
  }
  await build({
    entryPoints: [resolve(AQUI, "src/sw.ts")],
    outfile: join(DIST, "sw.js"),
    bundle: true,
    minify: true,
    format: "iife",
    target: ALVOS,
    charset: "utf8",
    define: { LISTA_DE_ARQUIVOS: JSON.stringify(Object.fromEntries(Object.entries(lista).sort())) },
  });
  return Object.keys(lista).length;
}

async function main() {
  console.log("\nFerramentas de PDF -- build\n");
  // Recomeça do zero: os nomes dos pedaços carregam um hash do conteúdo, e sem
  // isto a pasta publicada acumularia os de builds anteriores.
  await rm(DIST, { recursive: true, force: true });
  await cp(PUBLICO, DIST, { recursive: true });
  await cp(join(AQUI, "LICENSE"), join(DIST, "LICENSE.txt"));
  await cp(join(AQUI, "CREDITOS.md"), join(DIST, "CREDITOS.md"));
  console.log("assets:");
  await copiarAssets();
  console.log("\nbundles:");
  await empacotar();
  // Nenhuma URL de CDN com codigo dentro do site: se um caminho deixar de ser
  // passado, o OCR falha de forma visivel em vez de buscar codigo de terceiro.
  const trocas = await blindarPastas([SAIDA_JS, join(VENDOR, "tesseract")]);
  console.log(`  portao: ${trocas} URL(s) de CDN neutralizada(s), nenhuma sobrou`);
  for (const f of await readdir(SAIDA_JS)) {
    console.log(`  js/${f.padEnd(49)} ${humano(await tamanhoDe(join(SAIDA_JS, f))).padStart(8)}`);
  }
  console.log(`\n  sem internet: ${await prepararSemInternet()} arquivos na lista`);
  console.log(`  site completo: ${humano(await tamanhoDe(DIST))}`);
  console.log("\nok\n");
}

main().catch((e) => {
  console.error("\nFALHOU:", e.message, "\n");
  process.exit(1);
});
