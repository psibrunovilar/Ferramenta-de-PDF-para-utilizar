/**
 * Markdown formatado para leitura.
 *
 * O `marked` é usado só para INTERPRETAR o texto. A tela é montada com `el()`,
 * nunca com HTML: o conteúdo vem de um PDF de terceiro, e assim nada dele pode
 * virar marcação executável. HTML escrito no texto aparece como texto.
 */

import { lexer, type Token, type Tokens } from "marked";
import { el } from "@/ui/dom";

export function previaMarkdown(markdown: string): Node[] {
  return lexer(markdown, { gfm: true }).flatMap(bloco);
}

function bloco(t: Token): Node[] {
  switch (t.type) {
    case "heading": {
      // A página já tem h1 e h2: a prévia começa no h3 para não confundir a
      // navegação por títulos de quem usa leitor de tela.
      const nivel = Math.min(6, (t as Tokens.Heading).depth + 2) as 3 | 4 | 5 | 6;
      return [el(`h${nivel}`, {}, ...linha(t.tokens))];
    }
    case "paragraph":
      return [el("p", {}, ...linha(t.tokens))];
    case "text":
      return t.tokens ? linha(t.tokens) : [document.createTextNode((t as Tokens.Text).text)];
    case "list": {
      const l = t as Tokens.List;
      const itens = l.items.map((i) => el("li", {}, ...i.tokens.flatMap(bloco)));
      return [l.ordered ? el("ol", { start: Number(l.start) || 1 }, ...itens) : el("ul", {}, ...itens)];
    }
    case "table": {
      const tab = t as Tokens.Table;
      const celula = (tag: "th" | "td") => (c: Tokens.TableCell) =>
        el(tag, { estilo: { textAlign: c.align ?? "" } }, ...linha(c.tokens));
      return [
        el("table", {},
          el("thead", {}, el("tr", {}, ...tab.header.map(celula("th")))),
          el("tbody", {}, ...tab.rows.map((r) => el("tr", {}, ...r.map(celula("td")))))),
      ];
    }
    case "blockquote":
      return [el("blockquote", {}, ...(t.tokens ?? []).flatMap(bloco))];
    case "code":
      return [el("pre", {}, el("code", {}, (t as Tokens.Code).text))];
    case "hr":
      return [el("hr")];
    case "html":
      return /^\s*<!--/.test(t.raw) ? [] : [el("p", {}, t.raw.trim())];
    case "space":
    case "def":
      return [];
    default:
      return [document.createTextNode(t.raw)];
  }
}

function linha(tokens: Token[] = []): Node[] {
  return tokens.map((t): Node => {
    switch (t.type) {
      case "strong":
        return el("strong", {}, ...linha(t.tokens));
      case "em":
        return el("em", {}, ...linha(t.tokens));
      case "del":
        return el("del", {}, ...linha(t.tokens));
      case "codespan":
        return el("code", {}, (t as Tokens.Codespan).text);
      case "br":
        return el("br");
      case "link": {
        const { href, tokens: filhos } = t as Tokens.Link;
        if (!/^(?:https?|mailto):/i.test(href)) return el("span", {}, ...linha(filhos));
        return el("a", { href, target: "_blank", rel: "noopener noreferrer" }, ...linha(filhos));
      }
      case "escape":
        return document.createTextNode((t as Tokens.Escape).text);
      case "text":
        return t.tokens ? el("span", {}, ...linha(t.tokens)) : document.createTextNode((t as Tokens.Text).text);
      default:
        // Imagem e HTML embutido entram como texto: nada é carregado de fora.
        return document.createTextNode(t.raw);
    }
  });
}
