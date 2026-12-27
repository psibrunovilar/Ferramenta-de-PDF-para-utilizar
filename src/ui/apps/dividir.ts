/**
 * Dividir PDF: por intervalos, por numero de paginas ou por tamanho.
 *
 * O corte por TAMANHO e o que resolve o problema real de quem protocola: o
 * arquivo nao cabe no limite do orgao.
 */

import { el } from "@/ui/dom";
import { montarMoldura, type FerramentaMontada } from "@/ui/moldura";
import { MODOS_DIVISAO, opcoesDaDivisao, type ModoDaTela } from "@/ui/apps/dividirOpcoes";

export function montar(): FerramentaMontada {
  return montarMoldura({
    operacao: "dividir",
    titulo: "Dividir PDF",
    descricao:
      "Separe páginas, intervalos, ou parta o arquivo em partes que caibam num limite de tamanho.",
    rotuloAcao: "Dividir documento",
    multiplo: false,
    nomeZip: "partes",
    zona: {
      titulo: "Solte o PDF aqui",
      apoio: "ou escolha o arquivo do seu computador",
      rotuloBotao: "Escolher PDF",
      ajuda: "Um documento por vez. O resultado com várias partes vem num arquivo ZIP.",
    },
    validar: (f) => (f.prontos.length !== 1 ? "Escolha um documento para dividir." : null),
    painelOpcoes: (_f, sincronizar) => {
      const seletor = el(
        "select",
        { class: "fpdf-campo", id: "dividir-modo", onchange: () => trocarModo() },
        ...MODOS_DIVISAO.map((m) => el("option", { value: m.valor }, m.rotulo)),
      ) as HTMLSelectElement;

      const intervalos = el("input", {
        type: "text",
        class: "fpdf-campo",
        id: "dividir-intervalos",
        placeholder: "1-3, 5, 8-10",
      });
      const porPaginas = el("input", {
        type: "number",
        class: "fpdf-campo",
        id: "dividir-paginas",
        min: "1",
        value: "10",
      });
      const porTamanho = el("input", {
        type: "number",
        class: "fpdf-campo",
        id: "dividir-tamanho",
        min: "1",
        value: "10",
      });

      const linhaIntervalos = linha("dividir-intervalos", "Intervalos", intervalos,
        "Separe por vírgula. Exemplo: 1-3, 5, 8-10.");
      const linhaPaginas = linha("dividir-paginas", "Páginas por parte", porPaginas);
      const procedencia = el(
        "p",
        { class: "fpdf-opcoes__ajuda" },
        "Confira o limite no lugar para onde vai enviar o arquivo (e-mail, portal, sistema) e deixe uma folga: uma assinatura digital feita depois aumenta o tamanho.",
      );
      const linhaTamanho = linha("dividir-tamanho", "Tamanho máximo por parte (MB)", porTamanho);
      linhaTamanho.append(procedencia);

      const raiz = el(
        "div",
        { class: "fpdf-opcoes" },
        linha("dividir-modo", "Como dividir", seletor),
        linhaIntervalos,
        linhaPaginas,
        linhaTamanho,
      );

      function trocarModo() {
        const modo = seletor.value as ModoDaTela;
        linhaIntervalos.hidden = modo !== "porIntervalos";
        linhaPaginas.hidden = modo !== "porQuantidade";
        linhaTamanho.hidden = modo !== "porTamanho";
        sincronizar();
      }

      trocarModo();

      return {
        raiz,
        valores: () =>
          opcoesDaDivisao(seletor.value as ModoDaTela, {
            intervalos: intervalos.value,
            paginasPorParte: porPaginas.value,
            tamanhoMb: porTamanho.value,
          }),
        sincronizar: (desabilitado) => {
          for (const campo of [seletor, intervalos, porPaginas, porTamanho]) {
            (campo as HTMLInputElement).disabled = desabilitado;
          }
        },
      };
    },
  });
}

function linha(idCampo: string, rotulo: string, campo: HTMLElement, ajuda?: string) {
  return el(
    "div",
    { class: "fpdf-opcoes__linha" },
    el("label", { for: idCampo }, rotulo),
    campo,
    ajuda ? el("p", { class: "fpdf-opcoes__ajuda" }, ajuda) : null,
  );
}
