/** Escreve os blocos em Markdown (CommonMark com tabelas do GitHub). */

import { textoDe } from "./estruturar";
import type { Bloco, Corrida } from "./tipos";

export interface OpcoesGeracao {
  /** Acrescenta um comentário com o número da página de origem. */
  marcarPaginas: boolean;
}

export function gerarMarkdown(blocos: Bloco[], opcoes: OpcoesGeracao): string {
  const partes: string[] = [];
  let anterior: Bloco | null = null;

  for (const b of blocos) {
    const virou = opcoes.marcarPaginas && b.pagina !== anterior?.pagina;
    if (virou) partes.push(`${partes.length ? "\n" : ""}<!-- página ${b.pagina} -->\n`);
    // Itens seguidos ficam colados; o resto é separado por linha em branco.
    // Lista numerada depois de lista com marcador, no mesmo nível, é outra lista.
    const mesmaLista = b.tipo === "item" && anterior?.tipo === "item" &&
      (b.nivel !== anterior.nivel || (b.marcador === "-") === (anterior.marcador === "-"));
    if (partes.length && !virou && !mesmaLista) partes.push("");

    if (b.tipo === "titulo") partes.push(`${"#".repeat(b.nivel)} ${emLinha(b.corridas, { titulo: true })}`);
    else if (b.tipo === "paragrafo") partes.push(protegerInicio(emLinha(b.corridas)));
    else if (b.tipo === "item") partes.push(`${"    ".repeat(b.nivel)}${b.marcador} ${emLinha(b.corridas)}`);
    else partes.push(...tabela(b.linhas));
    anterior = b;
  }
  return partes.length ? `${partes.join("\n").trim()}\n` : "";
}

function tabela(linhas: Corrida[][][]): string[] {
  const celula = (c: Corrida[], cabecalho: boolean) =>
    emLinha(c, { titulo: cabecalho }).replace(/\|/g, "\\|") || " ";
  const escrever = (l: Corrida[][], cabecalho = false) => `| ${l.map((c) => celula(c, cabecalho)).join(" | ")} |`;
  // Coluna só de números alinha à direita, como em qualquer demonstrativo.
  const alinhamento = linhas[0].map((_, i) => {
    const valores = linhas.slice(1).map((l) => textoDe(l[i] ?? []).trim()).filter(Boolean);
    return valores.length > 0 && valores.every((v) => /^(?:R\$\s*)?[-(]?[\d.,]+\)?\s*%?$/.test(v)) ? "---:" : "---";
  });
  return [escrever(linhas[0], true), `| ${alinhamento.join(" | ")} |`, ...linhas.slice(1).map((l) => escrever(l))];
}

/**
 * Protege o que o Markdown interpretaria.
 *
 * Só o necessário: escapar tudo deixaria o texto ilegível para quem edita, e
 * atrapalharia a busca por e-mails e números (`joao\_silva@...`).
 */
export function escapar(texto: string): string {
  return texto
    .replace(/\\/g, "\\\\")
    .replace(/([*`])/g, "\\$1")
    .replace(/~~/g, "\\~\\~")
    .replace(/(^|[^\p{L}\p{N}_])(_+)(?=[^\s_])/gu, (_, a, s) => a + s.replace(/_/g, "\\_"))
    .replace(/(\S)(_+)(?=[^\p{L}\p{N}_]|$)/gu, (_, a, s) => a + s.replace(/_/g, "\\_"))
    .replace(/<(?=[\p{L}/!?])/gu, "\\<")
    .replace(/\](?=[([])/g, "\\]")
    .replace(/&(?=#?\w+;)/g, "\\&");
}

/** O começo da linha também tem significado: `# `, `- `, `1. `, `> `. */
function protegerInicio(texto: string): string {
  return texto
    .replace(/^(#{1,6})(?=\s|$)/, "\\$1")
    .replace(/^([-+>])(?=\s|$)/, "\\$1")
    .replace(/^(\d{1,9})([.)])(?=\s|$)/, "$1\\$2")
    .replace(/^([-=]{2,})\s*$/, "\\$1");
}

function emLinha(corridas: Corrida[], { titulo = false } = {}): string {
  // Espaço nas pontas fica fora da marcação: `** texto**` não vira negrito.
  const partes: Array<{ texto: string; marca: string; link?: string }> = [];
  for (const c of corridas) {
    const marca = titulo ? "" : `${c.negrito ? "**" : ""}${c.italico ? "*" : ""}`;
    const [, antes, miolo, depois] = c.texto.match(/^(\s*)([\s\S]*?)(\s*)$/)!;
    if (antes) partes.push({ texto: " ", marca: "" });
    if (miolo) partes.push({ texto: miolo.replace(/\s+/g, " "), marca, link: c.link });
    if (depois && miolo) partes.push({ texto: " ", marca: "" });
  }

  let saida = "";
  for (const [i, p] of partes.entries()) {
    let texto = escapar(p.texto);
    if (p.link && p.link.replace(/\/$/, "") !== p.texto.replace(/\/$/, "")) {
      texto = `[${texto.replace(/([[\]])/g, "\\$1")}](${p.link.replace(/[()\s]/g, encodeURIComponent).replace(/\(/g, "%28").replace(/\)/g, "%29")})`;
    } else if (p.link) texto = p.texto;
    if (p.marca && marcacaoVale(texto, saida.slice(-1), partes[i + 1]?.texto[0] ?? "")) {
      texto = p.marca + texto + [...p.marca].reverse().join("");
    }
    saida += texto;
  }
  return saida.replace(/ {2,}/g, " ").trim();
}

/**
 * O Markdown só reconhece `**` colado em palavra se o lado de dentro não for
 * pontuação. Onde não valeria, sai sem estilo em vez de sair com asterisco.
 */
function marcacaoVale(texto: string, antes: string, depois: string): boolean {
  const pontuacao = (c: string) => /[^\p{L}\p{N}\s]/u.test(c);
  const palavra = (c: string) => /[\p{L}\p{N}]/u.test(c);
  if (palavra(antes) && pontuacao(texto[0])) return false;
  if (palavra(depois) && pontuacao(texto[texto.length - 1])) return false;
  // Marcas de estilos vizinhos se confundiriam: `**a***b*`.
  return antes !== "*";
}
