/**
 * As ferramentas, de ponta a ponta, num navegador de verdade.
 *
 * Os outros verificadores exercitam o núcleo em Node. Este sobe o `dist/` numa
 * SUBPASTA (como no GitHub Pages), usa cada ferramenta como um usuário usaria e
 * confere o CONTEÚDO do arquivo baixado, não só que algo foi baixado. Também
 * falha se a página tentar falar com qualquer endereço que não seja o do site.
 *
 * Exige o Playwright instalado (não é dependência do projeto) e o build feito.
 */

import { createRequire } from "node:module";
import { createServer } from "node:http";
import { mkdir, readFile } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PDFDocument } from "@cantoo/pdf-lib";
import { unzipSync } from "fflate";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");

const DIST = resolve(fileURLToPath(new URL("../dist", import.meta.url)));
/** Com PASTA_TELAS definida, grava uma imagem de cada ferramenta. */
const TELAS = process.env.PASTA_TELAS;
const TIPOS = {
  ".html": "text/html; charset=utf-8", ".webmanifest": "application/manifest+json", ".png": "image/png", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".woff2": "font/woff2",
};
const CPF = "529.982.247-25";

const naoEncontrados = [];
const atender = (trocas = {}) => async (req, res) => {
  const caminho = new URL(req.url, "http://x").pathname.replace(/^\/pdf\//, "/");
  const arquivo = normalize(join(DIST, caminho === "/" ? "index.html" : caminho));
  try {
    if (!arquivo.startsWith(DIST)) throw new Error("fora do site");
    const corpo = trocas[caminho] ?? (await readFile(arquivo));
    res.writeHead(200, { "content-type": TIPOS[extname(arquivo)] ?? "application/octet-stream" });
    res.end(corpo);
  } catch {
    naoEncontrados.push(req.url);
    res.writeHead(404).end();
  }
};
const servidor = createServer(atender());
await new Promise((r) => servidor.listen(0, "127.0.0.1", r));
const SITE = `http://127.0.0.1:${servidor.address().port}/pdf/`;

let falhas = 0;
const linhas = [];
function checar(nome, condicao, detalhe = "") {
  if (!condicao) falhas += 1;
  linhas.push(`  ${condicao ? "ok   " : "FALHA"} ${nome}${condicao || !detalhe ? "" : ` -- ${detalhe}`}`);
}

async function lerPdf(bytes) {
  const tarefa = getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  const doc = await tarefa.promise;
  const textos = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const conteudo = await (await doc.getPage(n)).getTextContent();
    textos.push(conteudo.items.map((i) => i.str).join(" "));
  }
  await tarefa.destroy();
  return textos;
}

const navegador = await chromium.launch();

// ---- documentos de teste ----
const oficina = await navegador.newPage({ viewport: { width: 1240, height: 1754 } });
const pagina = (n, texto) =>
  `<section style="break-after:page;font:22px Arial"><h1>Documento ${n}</h1><p>${texto}</p></section>`;
await oficina.setContent([1, 2, 3, 4].map((n) => pagina(n, n === 1 ? `Servidor de teste, CPF ${CPF}.` : "Texto comum.")).join(""));
const quatroPaginas = await oficina.pdf({ format: "A4" });
await oficina.setContent(pagina("extra", "Anexo."));
const umaPagina = await oficina.pdf({ format: "A4" });
await oficina.setContent(
  '<body style="margin:100px;background:#fff;font:34px Arial;line-height:1.7"><h1>Declaração de residência</h1><p>Declaro para os devidos fins que a informação prestada neste documento é verdadeira.</p></body>',
);
const foto = await oficina.screenshot({ type: "jpeg", quality: 100 });
const relatorio = `<style>body{font:15px Arial}td,th{border:1px solid #000;padding:5px}table{border-collapse:collapse}</style>
  <h1>Relatório de teste</h1><p>O resultado foi <b>positivo</b>. Contato: ana_lima@exemplo.org, CPF ${CPF}, Fulana de Tal.</p>
  <h2>Providências</h2><ul><li>Revisar a informação</li><li>Publicar o relatório</li></ul>
  <table><tr><th>Mês</th><th>Valor</th></tr><tr><td>Janeiro</td><td>1.250,00</td></tr><tr><td>Fevereiro com uma<br>descrição maior</td><td>980,50</td></tr></table>`;
await oficina.setContent(relatorio);
const relatorioPdf = await oficina.pdf({ format: "A4", margin: { top: "2cm", left: "2cm", right: "2cm", bottom: "2cm" } });
await oficina.setContent(`<div style="zoom:2;margin:60px">${relatorio}</div>`);
const fotoRelatorio = await oficina.screenshot({ type: "jpeg", quality: 90 });
await oficina.close();
const docCarimbado = await PDFDocument.create();
const paginaCarimbada = docCarimbado.addPage([595, 842]);
paginaCarimbada.drawImage(await docCarimbado.embedJpg(fotoRelatorio), { x: 0, y: 0, width: 595, height: 842 });
paginaCarimbada.drawText("Folha 12 - assinado eletronicamente", { x: 40, y: 20, size: 8 });
const carimbado = Buffer.from(await docCarimbado.save());
const docDigitalizado = await PDFDocument.create();
const imagem = await docDigitalizado.embedJpg(foto);
docDigitalizado.addPage([595, 842]).drawImage(imagem, { x: 0, y: 0, width: 595, height: 842 });
const digitalizado = Buffer.from(await docDigitalizado.save());

const pdf = (name, buffer) => ({ name, mimeType: "application/pdf", buffer: Buffer.from(buffer) });

/** Abre a ferramenta numa aba limpa, entrega os arquivos e roda `usar`. */
async function ferramenta(slug, arquivos, usar) {
  const contexto = await navegador.newContext({ acceptDownloads: true, serviceWorkers: "block", viewport: { width: 1280, height: 900 } });
  const aba = await contexto.newPage();
  aba.setDefaultTimeout(40_000);
  const problemas = [];
  aba.on("pageerror", (e) => problemas.push(e.message));
  aba.on("console", (m) => m.type() === "error" && problemas.push(m.text()));
  // No contexto, e não na aba: assim os pedidos dos workers também são vistos.
  contexto.on("request", (r) => {
    if (/^https?:/.test(r.url()) && !r.url().startsWith(SITE)) problemas.push(`pedido externo: ${r.url()}`);
    if (r.method() !== "GET") problemas.push(`envio de dados: ${r.method()} ${r.url()}`);
  });
  try {
    await aba.goto(`${SITE}#/${slug}`);
    if (arquivos.length) await aba.locator("input[type=file]").setInputFiles(arquivos);
    await usar(aba);
    if (TELAS) await aba.screenshot({ path: join(TELAS, `${slug || "inicio"}.png`) });
  } catch (e) {
    checar(`${slug}: concluiu`, false, e.message.split("\n").slice(0, 3).join(" "));
    if (TELAS) await aba.screenshot({ path: join(TELAS, `${slug || "inicio"}-falha.png`) });
  }
  checar(`${slug || "início"}: sem erro no console, pedido externo ou envio de dados`, problemas.length === 0, problemas.join(" | "));
  await contexto.close();
}

async function acionarEBaixar(aba, rotulo) {
  if (rotulo) await aba.getByRole("button", { name: rotulo }).click();
  const [baixado] = await Promise.all([
    aba.waitForEvent("download"),
    aba.getByRole("button", { name: "Baixar", exact: false }).click(),
  ]);
  return readFile(await baixado.path());
}

if (TELAS) await mkdir(TELAS, { recursive: true });

await Promise.all([
  ferramenta("", [], async (aba) => {
    await aba.locator(".fpdf-cartao").first().waitFor();
    checar("início: dez ferramentas", (await aba.locator(".fpdf-cartao").count()) === 10);
    checar("início: rodapé oferece o código-fonte", (await aba.locator("footer a[href*='github.com']").count()) === 2);
    // Prova de que a política de segurança barra o envio, e não só a promete.
    const barrado = await aba.evaluate(() => fetch("https://example.com/").then(() => false, () => true));
    const politica = await aba.evaluate(
      () => new Promise((r) => {
        document.addEventListener("securitypolicyviolation", (e) => r(e.effectiveDirective), { once: true });
        fetch("https://example.org/").catch(() => {});
        setTimeout(() => r("nenhuma"), 3000);
      }),
    );
    checar("início: a política de segurança barra conexão externa", barrado && politica === "connect-src", politica);
  }).then(() => {
    // As duas tentativas acima são propositais e aparecem no console.
    const i = linhas.findIndex((l) => l.includes("FALHA início: sem erro"));
    if (i !== -1 && !linhas[i].includes("envio de dados: ")) { linhas.splice(i, 1); falhas -= 1; }
  }),

  ferramenta("juntar", [pdf("a.pdf", quatroPaginas), pdf("b.pdf", umaPagina)], async (aba) => {
    const textos = await lerPdf(await acionarEBaixar(aba, "Juntar documentos"));
    checar("juntar: 5 páginas, na ordem", textos.length === 5 && textos[4].includes("extra"), textos.join("/"));
  }),

  ferramenta("tarjar", [pdf("a.pdf", quatroPaginas)], async (aba) => {
    await aba.getByRole("button", { name: /Aplicar 1 tarja/ }).click();
    const dialogo = aba.locator("dialog[open]");
    await dialogo.waitFor();
    await dialogo.locator("button.fpdf-botao--primario").click();
    const bytes = await acionarEBaixar(aba);
    const textos = await lerPdf(bytes);
    checar("tarjar: o CPF deixou de existir no arquivo", !textos.join(" ").replace(/\D/g, "").includes("52998224725"), textos[0]);
    // O trecho encostado na tarja deixa de ser selecionável de propósito.
    checar("tarjar: o resto do texto foi preservado", textos.length === 4 && textos[0].includes("Documento 1") && textos[3].includes("Texto comum"), textos.join("/"));
    checar("tarjar: a marca do SEI Pro não vai no arquivo", !Buffer.from(bytes).toString("latin1").includes("SEI Pro"));
  }),

  ferramenta("comprimir", [pdf("d.pdf", digitalizado)], async (aba) => {
    await aba.locator("#comprimir-nivel").selectOption("agressivo");
    const saida = await acionarEBaixar(aba, "Comprimir documento");
    checar("comprimir: ficou menor e abre", saida.length < digitalizado.length && (await lerPdf(saida)).length === 1, `${digitalizado.length} -> ${saida.length}`);
  }),

  ferramenta("dividir", [pdf("a.pdf", quatroPaginas)], async (aba) => {
    await aba.locator("#dividir-intervalos").fill("1-3, 4");
    const partes = Object.values(unzipSync(new Uint8Array(await acionarEBaixar(aba, "Dividir documento"))));
    const paginas = await Promise.all(partes.map(async (p) => (await lerPdf(p)).length));
    checar("dividir: ZIP com partes de 3 e 1 página", paginas.join() === "3,1", paginas.join());
  }),

  ferramenta("organizar", [pdf("a.pdf", quatroPaginas)], async (aba) => {
    await aba.getByRole("button", { name: "Remover, página 2" }).click();
    await aba.getByRole("button", { name: "Mover para a esquerda, página 4" }).click();
    const textos = await lerPdf(await acionarEBaixar(aba, /Aplicar alterações/));
    const ordem = textos.map((t) => t.match(/Documento (\d)/)?.[1]).join();
    checar("organizar: página removida e reordenada", ordem === "1,4,3", ordem);
  }),

  // Aba à parte: o console acusa erro de propósito quando o arquivo não abre.
  ferramenta("organizar", [pdf("quebrado.pdf", Buffer.from("isto não é um PDF"))], async (aba) => {
    await aba.locator(".fpdf-erro:visible").waitFor();
    checar("organizar: explica quando o arquivo não abre", true);
  }),

  ferramenta("imagem-para-pdf", [{ name: "foto.jpg", mimeType: "image/jpeg", buffer: foto }], async (aba) => {
    const textos = await lerPdf(await acionarEBaixar(aba, "Gerar PDF"));
    checar("imagem para PDF: 1 página", textos.length === 1);
  }),

  ferramenta("numerar", [pdf("a.pdf", quatroPaginas)], async (aba) => {
    const textos = await lerPdf(await acionarEBaixar(aba, "Numerar documento"));
    checar("numerar: cada página recebeu o seu número", textos.every((t, i) => new RegExp(`\\b${i + 1}\\b[^\\d]*(?:4)?\\s*$`).test(t)), textos.join("/"));
  }),

  ferramenta("ocr", [pdf("d.pdf", digitalizado)], async (aba) => {
    const [texto] = await lerPdf(await acionarEBaixar(aba, "Tornar pesquisável"));
    checar("ocr: reconheceu o texto, com acentos", /Declaração/.test(texto) && /informação/.test(texto) && /verdadeira/.test(texto), texto);
  }),

  ferramenta("markdown", [pdf("rel.pdf", relatorioPdf)], async (aba) => {
    await aba.getByRole("button", { name: "Converter para Markdown" }).click();
    const campo = aba.locator(".fpdf-md__texto");
    await campo.waitFor();
    const md = await campo.inputValue();
    checar("markdown: títulos, negrito e lista", /^# Relatório de teste$/m.test(md) && /^## Providências$/m.test(md) && md.includes("**positivo**") && /^- Revisar a informação$/m.test(md), md);
    checar("markdown: tabela", md.includes("| Mês | Valor |") && md.includes("| Janeiro | 1.250,00 |") && md.includes("| Fevereiro com uma descrição maior | 980,50 |"), md);
    await aba.getByRole("button", { name: "Visualizar" }).click();
    await aba.locator(".fpdf-md__previa table").waitFor();
    checar("markdown: a prévia monta a tabela", (await aba.locator(".fpdf-md__previa tbody tr").count()) === 2);
    await aba.getByRole("button", { name: "Editar" }).click();
    await aba.getByLabel(/1 CPF/).waitFor();
    await aba.locator("#md-termos").fill("fulana de tal");
    await aba.getByRole("button", { name: "Ocultar" }).click();
    await aba.getByText("3 ocorrências ocultadas.").first().waitFor();
    const [baixado] = await Promise.all([aba.waitForEvent("download"), aba.getByRole("button", { name: "Baixar .md" }).click()]);
    const arquivo = await readFile(await baixado.path(), "utf8");
    checar("markdown: baixa .md sem os dados ocultados",
      baixado.suggestedFilename() === "rel.md" && arquivo.includes("[CPF omitido]") && !/529|ana_lima|Fulana/.test(arquivo) && arquivo.includes("1.250,00"), arquivo);
    await aba.getByRole("button", { name: "Desfazer" }).click();
    await aba.getByLabel(/1 CPF/).waitFor();
    checar("markdown: a ocultação pode ser desfeita", (await campo.inputValue()) === md);
  }),

  ferramenta("markdown", [pdf("carimbado.pdf", carimbado)], async (aba) => {
    await aba.locator("#md-ocr").uncheck();
    await aba.getByRole("button", { name: "Converter para Markdown" }).click();
    await aba.getByText("está incompleto").waitFor();
    checar("markdown: avisa que faltou o conteúdo da imagem", true);
    await aba.locator("#md-ocr").check();
    await aba.getByRole("button", { name: "Converter novamente" }).click();
    await aba.getByText("Texto lido por OCR na página 1").waitFor();
    const md = await aba.locator(".fpdf-md__texto").inputValue();
    checar("markdown: lê a digitalização com carimbo em texto", /^#+ Relatório de teste$/m.test(md) && md.includes("Publicar o relatório") && md.includes("Folha 12"), md);
    checar("markdown: remonta a tabela da imagem", md.includes("| Janeiro | 1.250,00 |") && md.includes("| Fevereiro com uma descrição maior | 980,50 |"), md);
  }),

  ferramenta("conferir-pdfa", [pdf("a.pdf", quatroPaginas)], async (aba) => {
    await aba.locator(".fpdf-pdfa__item").first().waitFor();
    const texto = await aba.locator(".fpdf-pdfa").innerText();
    checar("conferir PDF/A: explica o que falta", /não se declara PDF\/A/.test(texto), texto.slice(0, 120));
  }),
]);

// ---- uso sem internet: o servidor é DESLIGADO de verdade ----
{
  const trocas = {};
  const outro = createServer(atender(trocas));
  await new Promise((r) => outro.listen(0, "127.0.0.1", r));
  const porta = outro.address().port;
  const contexto = await navegador.newContext();
  const aba = await contexto.newPage();
  aba.setDefaultTimeout(40_000);
  const desligar = () => new Promise((r) => { outro.close(r); outro.closeAllConnections(); });
  try {
    await aba.goto(`http://127.0.0.1:${porta}/pdf/`);
    await aba.getByText("Pronto para uso sem internet").waitFor();
    await desligar();
    await aba.reload();
    await aba.goto(`http://127.0.0.1:${porta}/pdf/#/markdown`);
    await aba.locator("input[type=file]").setInputFiles([pdf("d.pdf", digitalizado)]);
    await aba.getByRole("button", { name: "Converter para Markdown" }).click();
    await aba.locator(".fpdf-md:visible").waitFor();
    const md = await aba.locator(".fpdf-md__texto").inputValue();
    checar("sem internet: abre e faz até OCR com o servidor desligado", md.includes("informação"), md);

    // Versão nova: um arquivo muda, e com ele o hash na lista.
    const { createHash } = await import("node:crypto");
    const h = (b) => createHash("sha256").update(b).digest("hex").slice(0, 16);
    const velho = await readFile(join(DIST, "index.html"));
    const novo = Buffer.from(velho.toString().replace("<body>", '<body data-versao="nova">'));
    trocas["/index.html"] = trocas["/"] = novo;
    trocas["/sw.js"] = Buffer.from((await readFile(join(DIST, "sw.js"), "utf8")).replace(h(velho), h(novo)));
    await new Promise((r) => outro.listen(porta, "127.0.0.1", r));
    await aba.reload();
    await aba.getByRole("button", { name: "Atualizar" }).waitFor();
    checar("versão nova: espera a decisão do usuário", (await aba.locator("body[data-versao]").count()) === 0);
    await aba.getByRole("button", { name: "Atualizar" }).click();
    await aba.locator("body[data-versao=nova]").waitFor();
    checar("versão nova: entra ao clicar em Atualizar", true);
  } catch (e) {
    checar("sem internet: concluiu", false, e.message.split("\n").slice(0, 3).join(" "));
  }
  await contexto.close();
  await desligar();
}

checar("nenhum arquivo do site faltou", naoEncontrados.length === 0, [...new Set(naoEncontrados)].join(", "));

await navegador.close();
servidor.close();
console.log(`\n== navegador ==\n${linhas.sort().join("\n")}\n\n${linhas.length - falhas} conferem, ${falhas} falham\n`);
process.exit(falhas ? 1 : 0);
