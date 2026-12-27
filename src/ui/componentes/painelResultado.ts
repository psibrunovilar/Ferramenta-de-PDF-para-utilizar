/** Painel do resultado: baixar os arquivos gerados ou começar de novo. */

import { formatarBytes } from "@/lib/ferramentas/formatarBytes";
import { el, icone, repor } from "@/ui/dom";
import type { SaidaWorker } from "@/lib/ferramentas/protocoloWorker";

export interface AcoesResultado {
  aoBaixar(): void;
  aoRecomecar(): void;
}

export interface PainelResultado {
  raiz: HTMLElement;
  sincronizar(props: {
    saidas: SaidaWorker[] | null;
    bytes: number;
  }): void;
}

export function criarPainelResultado(acoes: AcoesResultado): PainelResultado {
  const titulo = el("h3", { class: "fpdf-resultado__titulo" });
  const detalhe = el("p", { class: "fpdf-resultado__detalhe" });
  const listaSaidas = el("ul", { class: "fpdf-resultado__saidas" });

  const baixar = el(
    "button",
    { type: "button", class: "fpdf-botao fpdf-botao--primario", onclick: acoes.aoBaixar },
    icone("fas fa-download"),
    " Baixar",
  );

  const raiz = el(
    "div",
    { class: "fpdf-resultado", hidden: true },
    el("div", { class: "fpdf-resultado__marca" }, icone("fas fa-check-circle")),
    titulo,
    detalhe,
    listaSaidas,
    el(
      "div",
      { class: "fpdf-resultado__acoes" },
      baixar,
      el(
        "button",
        { type: "button", class: "fpdf-botao fpdf-botao--texto", onclick: acoes.aoRecomecar },
        "Começar de novo",
      ),
    ),
  );

  return {
    raiz,
    sincronizar({ saidas, bytes }) {
      if (!saidas || saidas.length === 0) {
        raiz.hidden = true;
        return;
      }
      raiz.hidden = false;

      repor(titulo, saidas.length === 1 ? "Documento pronto" : `${saidas.length} arquivos gerados`);
      repor(
        detalhe,
        saidas.length === 1
          ? formatarBytes(bytes)
          : `${formatarBytes(bytes)} no total. O download vem em um arquivo ZIP.`,
      );

      // So lista os nomes quando ha mais de um: com um arquivo so, o nome ja
      // esta no titulo e a lista viraria ruido.
      listaSaidas.hidden = saidas.length < 2;
      if (saidas.length >= 2) {
        repor(
          listaSaidas,
          ...saidas.map((s) =>
            el(
              "li",
              {},
              el("span", { class: "fpdf-resultado__nome" }, s.nome),
              el("span", { class: "fpdf-resultado__tamanho" }, formatarBytes(s.bytes.byteLength)),
            ),
          ),
        );
      }
    },
  };
}
