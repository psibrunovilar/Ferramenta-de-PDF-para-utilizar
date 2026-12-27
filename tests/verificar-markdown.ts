/**
 * Conversão de PDF para Markdown.
 *
 * A regra que não pode quebrar: NENHUM TEXTO SOME. Errar um título incomoda;
 * perder uma linha de um documento, sem aviso, é outra coisa. Por isso os
 * exemplos são conferidos também letra a letra contra o que havia no PDF.
 */

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "@cantoo/pdf-lib";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { colunasDasTabelas, retirarLinhas } from "@/lib/ferramentas/linhasDaImagem";
import { daImagem, precisaDeOcr } from "@/lib/ferramentas/markdown/converter";
import { emPalavras, extrairPagina, pareceIlegivel } from "@/lib/ferramentas/markdown/extrair";
import { estruturar, hifenEhDaPalavra, textoDe } from "@/lib/ferramentas/markdown/estruturar";
import { escapar, gerarMarkdown } from "@/lib/ferramentas/markdown/gerar";
import { agruparDados, encontrarDados, ocultarDados } from "@/lib/ferramentas/markdown/ocultar";
import type { PaginaExtraida } from "@/lib/ferramentas/markdown/tipos";
import { listarPaginas } from "@/ui/apps/markdown";

let passou = 0;
let falhou = 0;
function checar(nome: string, condicao: boolean, detalhe?: string) {
  if (condicao) passou += 1;
  else falhou += 1;
  console.log(`  ${condicao ? "ok   " : "FALHA"} ${nome}${condicao || !detalhe ? "" : ` -- ${detalhe}`}`);
}

interface Ferramentas { comum: PDFFont; negrito: PDFFont }
async function criar(paginas: Array<(p: PDFPage, f: Ferramentas) => void>): Promise<PaginaExtraida[]> {
  const doc = await PDFDocument.create();
  const f = { comum: await doc.embedFont(StandardFonts.Helvetica), negrito: await doc.embedFont(StandardFonts.HelveticaBold) };
  for (const desenhar of paginas) desenhar(doc.addPage([595, 842]), f);
  const lido = await pdfjs.getDocument({ data: await doc.save(), verbosity: 0 }).promise;
  const saida: PaginaExtraida[] = [];
  for (let n = 1; n <= lido.numPages; n += 1) saida.push(await extrairPagina(pdfjs as never, await lido.getPage(n)));
  return saida;
}

const escreve = (p: PDFPage, f: PDFFont, texto: string, x: number, y: number, size = 11) =>
  p.drawText(texto, { x, y, size, font: f, color: rgb(0, 0, 0) });

/** Quebra o texto em linhas da largura dada e devolve a altura final. */
function paragrafo(p: PDFPage, f: PDFFont, texto: string, x: number, y: number, largura: number): number {
  let linha = "";
  for (const palavra of [...texto.split(" "), null]) {
    const tentativa = linha ? `${linha} ${palavra}` : `${palavra}`;
    if (palavra === null || f.widthOfTextAtSize(tentativa, 11) > largura) {
      escreve(p, f, linha, x, y);
      y -= 14;
      linha = palavra ?? "";
    } else linha = tentativa;
  }
  return y;
}

function converter(paginas: PaginaExtraida[], removerRepetidos = true, marcarPaginas = false) {
  const e = estruturar(paginas, { removerRepetidos });
  return { md: gerarMarkdown(e.blocos, { marcarPaginas }), removidos: e.removidos };
}

/** Letras e números do PDF que não chegaram aos blocos, ou que sobraram neles. */
function diferenca(paginas: PaginaExtraida[]): string {
  const contar = (s: string) => {
    const m = new Map<string, number>();
    for (const c of s.replace(/[^\p{L}\p{N}]/gu, "")) m.set(c, (m.get(c) ?? 0) + 1);
    return m;
  };
  const { blocos } = estruturar(paginas, { removerRepetidos: false });
  const a = contar(paginas.flatMap((p) => [...p.trechos.map((t) => t.texto), ...p.deLado]).join(""));
  const b = contar(blocos.map((x) => (x.tipo === "tabela" ? x.linhas.flat().map(textoDe).join("") : (x.tipo === "item" ? x.marcador : "") + textoDe(x.corridas))).join(""));
  return [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k)).join("");
}

const LONGO = "O servidor que cumprir os requisitos previstos nesta norma fará jus ao benefício, observado o disposto no regulamento e nas demais regras aplicáveis à matéria tratada.";

console.log("\n== estrutura ==");
{
  const ps = await criar([(p, f) => {
    escreve(p, f.negrito, "Relatório anual", 60, 780, 20);
    let y = paragrafo(p, f.comum, LONGO, 60, 740, 470);
    escreve(p, f.negrito, "CAPÍTULO I", 260, y - 12);
    y = paragrafo(p, f.comum, `Art. 1º ${LONGO}`, 60, y - 40, 470);
    y = paragrafo(p, f.comum, `Art. 2º ${LONGO}`, 60, y, 470);
    escreve(p, f.comum, "• primeiro item", 80, y - 10);
    escreve(p, f.comum, "• segundo item", 80, y - 24);
    escreve(p, f.comum, "- detalhe", 100, y - 38);
  }]);
  const { md } = converter(ps);
  checar("título pelo tamanho da letra", /^# Relatório anual$/m.test(md), md);
  checar("título em negrito do tamanho do corpo", /^## CAPÍTULO I$/m.test(md), md);
  checar("linhas do parágrafo são unidas", md.includes(`\n${LONGO}\n`), md);
  checar("artigos colados viram parágrafos separados", md.includes(`Art. 1º ${LONGO}\n\nArt. 2º ${LONGO}`), md);
  checar("lista com subnível", md.includes("- primeiro item\n- segundo item\n    - detalhe"), md);
  checar("nenhum caractere perdido", diferenca(ps) === "", diferenca(ps));
}

console.log("\n== tabelas ==");
{
  const linhas = [["Mês", "Receita", "Despesa"], ["Janeiro", "1.250,00", "980,50"], ["Fevereiro", "1.310,40", "1.002,10"], ["Março", "900,00", ""]];
  const tabela = (borda: boolean) => (p: PDFPage, f: Ferramentas) => {
    paragrafo(p, f.comum, LONGO, 60, 780, 470);
    linhas.forEach((l, i) => l.forEach((c, k) => c && escreve(p, f.comum, c, 64 + k * 150, 700 - i * 20)));
    if (borda) {
      for (let i = 0; i <= 4; i += 1) p.drawLine({ start: { x: 60, y: 714 - i * 20 }, end: { x: 510, y: 714 - i * 20 }, thickness: 0.5 });
      for (let k = 0; k <= 3; k += 1) p.drawLine({ start: { x: 60 + k * 150, y: 714 }, end: { x: 60 + k * 150, y: 634 }, thickness: 0.5 });
    }
    paragrafo(p, f.comum, LONGO, 60, 590, 470);
  };
  for (const borda of [true, false]) {
    const ps = await criar([tabela(borda)]);
    const { md } = converter(ps);
    const nome = borda ? "com borda" : "sem borda";
    checar(`${nome}: colunas e alinhamento`, md.includes("| Mês | Receita | Despesa |\n| --- | ---: | ---: |\n| Janeiro | 1.250,00 | 980,50 |"), md);
    checar(`${nome}: célula vazia fica no lugar`, /\| Março \| 900,00 \|\s+\|/.test(md), md);
    checar(`${nome}: o texto em volta não entra na tabela`, md.split(LONGO).length === 3, md);
    checar(`${nome}: nenhum caractere perdido`, diferenca(ps) === "", diferenca(ps));
  }
}

console.log("\n== colunas e páginas ==");
{
  const frase = (n: string) => Array.from({ length: 6 }, (_, i) => `${n}${i} ${LONGO}`);
  const ps = await criar([(p, f) => {
    let y = 780;
    for (const t of frase("E")) y = paragrafo(p, f.comum, t, 50, y, 235) - 8;
    y = 780;
    for (const t of frase("D")) y = paragrafo(p, f.comum, t, 310, y, 235) - 8;
  }]);
  const { md } = converter(ps);
  checar("lê a coluna esquerda inteira antes da direita", [...frase("E"), ...frase("D")].join("\n\n") === md.trim(), md);

  const corrido = LONGO.split(" ");
  const paginas = await criar([1, 2, 3].map((n) => (p: PDFPage, f: Ferramentas) => {
    escreve(p, f.comum, "INSTITUIÇÃO DE EXEMPLO", 220, 815, 9);
    escreve(p, f.comum, `Página ${n} de 3`, 270, 25, 9);
    paragrafo(p, f.comum, n === 1 ? corrido.slice(0, 14).join(" ") : n === 2 ? corrido.slice(14).join(" ") : `Outro assunto ${n}. ${LONGO}`, 60, 760, 470);
  }));
  const limpo = converter(paginas);
  checar("cabeçalho repetido aparece uma vez só", limpo.md.split("INSTITUIÇÃO DE EXEMPLO").length === 2, limpo.md);
  checar("numeração das páginas sai", !/Página \d/.test(limpo.md), limpo.md);
  checar("informa o que retirou", limpo.removidos.length === 2, limpo.removidos.join());
  checar("parágrafo partido pela página é emendado", limpo.md.includes(LONGO), limpo.md);
  const tudo = converter(paginas, false, true).md;
  checar("sem a opção, nada é retirado", tudo.split("INSTITUIÇÃO DE EXEMPLO").length === 4 && tudo.includes("Página 2 de 3"), tudo);
  checar("indica o começo de cada página", [1, 2, 3].every((n) => tudo.includes(`<!-- página ${n} -->`)), tudo);
}

console.log("\n== texto ==");
checar("hífen de quebra sai", !hifenEhDaPalavra("informa", "ção", null));
checar("hífen do pronome fica", hifenEhDaPalavra("encaminhou", "se", null) && hifenEhDaPalavra("entregar", "lhe", null));
checar("o vocabulário do documento decide", hifenEhDaPalavra("bem", "estar", new Set(["bem-estar"])));
checar("palavras somam o texto original", emPalavras(" Valor  total: 10 ", 90).map((p) => p.texto).join("") === " Valor  total: 10 ");
checar("escapa asterisco, mas não o e-mail", escapar("2*3 ana_lima@x.org") === "2\\*3 ana_lima@x.org", escapar("2*3 ana_lima@x.org"));
{
  const um = (texto: string) => gerarMarkdown([{ tipo: "paragrafo", pagina: 1, corridas: [{ texto, negrito: false, italico: false }] }], { marcarPaginas: false }).trim();
  checar("início de linha não vira título, lista ou numeração", um("# x") === "\\# x" && um("- x") === "\\- x" && um("2024. Fim") === "2024\\. Fim");
  checar("HTML do documento é neutralizado", um("<img src=x>") === "\\<img src=x>", um("<img src=x>"));
}
checar("lista de páginas", listarPaginas([2, 5, 6, 7, 9]) === "2, 5 a 7 e 9" && listarPaginas([1]) === "1", listarPaginas([2, 5, 6, 7, 9]));

console.log("\n== quando usar OCR ==");
{
  const base: PaginaExtraida = { numero: 1, largura: 595, altura: 842, trechos: [], horizontais: [], verticais: [], deLado: [], porOcr: false, imagem: 0, desenhos: 0, ilegivel: false };
  const com = (n: number) => [{ texto: "a".repeat(n), x: 0, y: 0, largura: 1, tamanho: 10, negrito: false, italico: false }];
  checar("página em branco não passa por OCR", !precisaDeOcr(base));
  checar("imagem sem texto passa", precisaDeOcr({ ...base, imagem: 1 }));
  checar("imagem com carimbo em texto passa", precisaDeOcr({ ...base, imagem: 0.95, trechos: com(60) }));
  checar("digitalização que já tem OCR não repete", !precisaDeOcr({ ...base, imagem: 1, trechos: com(1500) }));
  checar("texto comum com logotipo não passa", !precisaDeOcr({ ...base, imagem: 0.05, trechos: com(200) }));
  checar("camada corrompida é percebida", pareceIlegivel('! " % & \' ( ) + ! % & * " # $ ! % & + , ! "'));
  checar("planilha e formulário não são confundidos com ela", !pareceIlegivel("1.250,00 980,50 (12,5%) R$ 1.002,10 - 31/12/2024") && !pareceIlegivel("Nome: ______________ CPF: ___.___.___-__"));

  const linha = { base: 100, altura: 20 };
  const p = (texto: string, x0: number, x1: number, confianca = 95) => ({ texto, x0, x1, y0: 80, y1: 100, confianca, linha });
  const ler = (palavras: ReturnType<typeof p>[]) =>
    daImagem(base, { getViewport: () => ({ width: 595, height: 842 }) } as never, { palavras, horizontais: [], verticais: [], largura: 595 })
      .pagina.trechos.map((t) => t.texto.trim()).join(" ");
  checar("OCR: '8 1º' é '§ 1º'", ler([p("8", 10, 20), p("1º", 25, 40), p("O", 45, 55)]) === "§ 1º O");
  checar("OCR: 'Il -' é 'II -'", ler([p("Il", 10, 20), p("-", 25, 30), p("prazo", 35, 80)]) === "II - prazo");
  checar("OCR: 'e' afastado de maiúscula é marcador", ler([p("e", 10, 18), p("Redução", 36, 90)]) === "• Redução");
  checar("OCR: 'e' de texto corrido continua 'e'", ler([p("e", 10, 18), p("Maria", 23, 70)]) === "e Maria");
  checar("OCR: palavra ilegível é marcada, não some", ler([p("Valor", 10, 50), p("xq7", 55, 80, 5), p("pago", 85, 120)]) === "Valor [ilegível] pago");
  checar("OCR: arroba do e-mail", ler([p("ana(Dexemplo.org", 10, 120)]) === "ana@exemplo.org");
}

console.log("\n== linhas da imagem ==");
{
  const [L, A] = [900, 700];
  const px = new Uint8ClampedArray(L * A * 4).fill(255);
  const pintar = (x: number, y: number) => px.fill(0, (y * L + x) * 4, (y * L + x) * 4 + 3);
  const torta = (x: number) => Math.round(x * 0.007);
  for (const y of [100, 200, 300]) for (let x = 100; x <= 700; x += 1) for (let e = 0; e < 3; e += 1) pintar(x, y + torta(x) + e);
  for (const x of [100, 400, 699]) for (let y = 100; y <= 305; y += 1) for (let e = 0; e < 3; e += 1) pintar(x + e, y);
  for (let y = 150; y < 175; y += 1) for (let x = 200; x < 206; x += 1) pintar(x, y); // haste de letra
  for (let y = 500; y < 540; y += 1) for (let x = 100; x < 600; x += 1) pintar(x, y); // barra grossa
  const r = retirarLinhas(px, L, A, 200);
  checar("acha a grade mesmo torta", r.horizontais.length === 3 && r.verticais.length === 3, `${r.horizontais.length} x ${r.verticais.length}`);
  const claro = (x: number, y: number) => px[(y * L + x) * 4] === 255;
  checar("apaga as linhas", claro(250, 101 + torta(250)) && claro(401, 250));
  checar("preserva letra e barra", !claro(202, 160) && !claro(300, 520));
  checar("separa as colunas da tabela", colunasDasTabelas(r, 200).length === 2, String(colunasDasTabelas(r, 200).length));
}

console.log("\n== dados pessoais ==");
{
  const texto = "Ana Lima, CPF 529.982.247-25, ana_lima@exemplo.org.\n\nProcesso de ANA LIMA. Nascimento: 02/03/1980. Valor 1.250,00.";
  const grupos = agruparDados(encontrarDados(texto));
  checar("encontra e conta por tipo", grupos.map((g) => `${g.tipo}${g.quantidade}`).join() === "cpf1,email1,data-nascimento1", JSON.stringify(grupos));
  const r = ocultarDados(texto, ["cpf", "email"], ["ana lima"]);
  checar("oculta o marcado e os nomes, sem distinguir maiúsculas", r.quantidade === 4 && !/529|exemplo\.org|lima/i.test(r.texto), r.texto);
  checar("não toca no que não foi marcado", r.texto.includes("02/03/1980") && r.texto.includes("1.250,00"), r.texto);
}

console.log(`\n${passou} conferem, ${falhou} falham\n`);
process.exit(falhou ? 1 : 0);
