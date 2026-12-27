/**
 * Guardas de ambiente.
 *
 * Cada asserção aqui existe por causa de um modo de falha que NÃO aparece no
 * console: o OCR que busca o motor numa CDN, o asset que some do pacote, a
 * política de segurança afrouxada. Todos passam no
 * empacotamento e quebram só na máquina do usuário — e alguns quebram calados,
 * o que é pior.
 *
 * Roda em Node, sem navegador. Por isso `recursoDoSite` cai no recuo por
 * `import.meta.url` e devolve `file://...` — o que se confere aqui é a FORMA do
 * caminho e a existência do arquivo, não a URL final.
 */

import { readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { CAMINHOS_PDFJS } from "@/lib/ferramentas/pdfjs";
import { CAMINHOS_TESSERACT, suportaSimd } from "@/lib/ferramentas/tesseract";

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = resolve(AQUI, "..");
const DIST = join(RAIZ, "dist");

let passou = 0;
let falhou = 0;

function checar(nome: string, condicao: boolean, detalhe?: string) {
  if (condicao) {
    passou += 1;
    console.log(`  ok    ${nome}`);
  } else {
    falhou += 1;
    console.log(`  FALHA ${nome}${detalhe ? ` -- ${detalhe}` : ""}`);
  }
}

/** Converte a URL resolvida de volta no caminho relativo ao site. */
function caminhoNoSite(url: string): string {
  return url.slice(url.indexOf("vendor/"));
}

function main() {
  const todos = [
    ...Object.entries(CAMINHOS_PDFJS),
    ...Object.entries(CAMINHOS_TESSERACT),
  ];

  console.log("\n== nenhum asset vem da rede ==");
  // O pior defeito possível nesta ferramenta: pedir o motor de OCR a um
  // terceiro. Não vaza o documento, mas conta a um estranho que aquela pessoa
  // está fazendo OCR agora -- e contradiz o que a página afirma.
  for (const [nome, url] of todos) {
    checar(
      `${nome} nao aponta para http(s)`,
      !/^https?:/i.test(url),
      url.slice(0, 80),
    );
  }

  console.log("\n== a armadilha do corePath ==");
  // Verificado dentro do worker.min.js: se o corePath NAO termina em "js", o
  // worker o trata como diretorio, detecta a capacidade do navegador, monta o
  // nome do arquivo -- e, se ele faltar, cai no jsDelivr.
  checar(
    "corePath do Tesseract termina em .js (aponta o ARQUIVO)",
    CAMINHOS_TESSERACT.core.endsWith(".js"),
    CAMINHOS_TESSERACT.core.slice(-40),
  );
  checar(
    "e e a variante SIMD, que e a unica empacotada",
    CAMINHOS_TESSERACT.core.includes("simd-lstm"),
  );
  checar("a deteccao de SIMD funciona neste Node", suportaSimd());

  console.log("\n== todo asset declarado existe no pacote ==");
  const semVendor = !existsSync(join(DIST, "vendor"));
  if (semVendor) {
    console.log("  (pulado: rode 'npm run build' primeiro)");
  } else {
    for (const [nome, url] of todos) {
      const rel = caminhoNoSite(url);
      const alvo = join(DIST, rel);
      checar(`${nome} existe em dist/`, existsSync(alvo), rel);
    }
    checar(
      "o modelo de portugues foi empacotado",
      existsSync(join(DIST, "vendor/tesseract/lang/por.traineddata.gz")),
    );
    // Ver EXCLUIR_DO_WASM em build.mjs: sem o interpretador no pacote, nem uma
    // reativacao acidental de enableScripting executa codigo de um documento.
    checar(
      "o interpretador de JavaScript do pdf.js NAO foi empacotado",
      !existsSync(join(DIST, "vendor/pdfjs/wasm/quickjs-eval.wasm")),
    );
  }

  console.log("\n== a politica de seguranca da pagina ==");
  // E ela que sustenta a promessa do selo de privacidade: se `connect-src`
  // passar a aceitar outro endereco, a promessa deixa de ser verificavel.
  const html = readFileSync(join(RAIZ, "publico", "index.html"), "utf8");
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)?.[1] ?? "";
  const diretivas = new Map(
    csp.split(";").map((d) => {
      const [nome, ...valores] = d.trim().split(/\s+/);
      return [nome, valores.join(" ")] as const;
    }),
  );
  checar("tudo o que nao foi liberado e proibido", diretivas.get("default-src") === "'none'");
  checar("so ha conexao com o proprio site", diretivas.get("connect-src") === "'self'");
  checar("nenhum formulario envia dados", diretivas.get("form-action") === "'none'");
  checar("so roda codigo do proprio site", diretivas.get("script-src") === "'self' 'wasm-unsafe-eval'");
  checar("nenhum endereco externo na pagina", !/(?:src|href)="(?:https?:)?\/\//.test(html));

  console.log(`\n${passou} conferem, ${falhou} falham\n`);
  process.exit(falhou === 0 ? 0 : 1);
}

main();
