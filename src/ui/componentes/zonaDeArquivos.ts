/**
 * Area de selecao de arquivos.
 *
 * ACESSIBILIDADE: o alvo clicavel e um `<label>` ligado a um `<input
 * type="file">` visualmente oculto, e nao uma `<div>` com onclick. Isso entrega
 * de graca o foco por teclado, o acionamento por Enter e Espaco e o nome
 * acessivel do campo, sem simular nada com `role` e `tabindex`. Arrastar e
 * soltar e um atalho por cima disso, nunca o unico caminho.
 *
 * Escrito sem dependencia nova de proposito: a página precisa ser leve.
 */

import { el, icone, repor } from "@/ui/dom";

export interface OpcoesZona {
  /** Extensoes aceitas, no formato do atributo accept. */
  aceita?: string;
  multiplo?: boolean;
  titulo: string;
  apoio: string;
  rotuloBotao: string;
  ajuda: string;
  aoEscolher: (arquivos: File[]) => void;
}

export interface Zona {
  raiz: HTMLElement;
  sincronizar(props: {
    desabilitado?: boolean;
    /**
     * Já há documento em trabalho.
     *
     * A zona encolhe para uma faixa: com o documento aberto, ela deixou de ser
     * o assunto da tela e a altura que ocupava faz falta para o que importa --
     * ver a página. Continua acessível, porque trocar de arquivo é justamente o
     * que se faz depois de olhar o resultado.
     */
    recolhida?: boolean;
  }): void;
}

let contador = 0;

export function criarZonaDeArquivos(opcoes: OpcoesZona): Zona {
  const {
    aceita = "application/pdf,.pdf",
    multiplo = true,
    titulo,
    apoio,
    rotuloBotao,
    ajuda,
    aoEscolher,
  } = opcoes;

  const idInput = `zona-arquivos-${++contador}`;
  const idAjuda = `${idInput}-ajuda`;

  const input = el("input", {
    type: "file",
    id: idInput,
    class: "sr-only",
    accept: aceita,
    multiple: multiplo,
    "aria-describedby": idAjuda,
    onchange: (ev: Event) => {
      const alvo = ev.target as HTMLInputElement;
      const arquivos = Array.from(alvo.files ?? []);
      if (arquivos.length) aoEscolher(arquivos);
      // Zera para que escolher O MESMO arquivo de novo dispare `change`.
      alvo.value = "";
    },
  });

  const label = el(
    "label",
    { class: "fpdf-zona__alvo", for: idInput },
    el("span", { class: "fpdf-zona__icone" }, icone("fas fa-file-upload")),
    el("span", { class: "fpdf-zona__titulo" }, titulo),
    el("span", { class: "fpdf-zona__apoio" }, apoio),
    el("span", { class: "fpdf-botao fpdf-botao--primario fpdf-zona__botao" }, rotuloBotao),
  );

  const raiz = el(
    "div",
    { class: "fpdf-zona" },
    input,
    label,
    el("p", { class: "fpdf-zona__ajuda", id: idAjuda }, ajuda),
  );

  // Contador de entrada e saida: `dragleave` dispara ao passar sobre qualquer
  // filho, e um booleano simples faria a moldura piscar durante o arrasto.
  let profundidade = 0;
  const marcar = (ativo: boolean) => raiz.classList.toggle("fpdf-zona--arrastando", ativo);

  raiz.addEventListener("dragenter", (ev) => {
    ev.preventDefault();
    profundidade += 1;
    marcar(true);
  });
  raiz.addEventListener("dragover", (ev) => ev.preventDefault());
  raiz.addEventListener("dragleave", () => {
    profundidade = Math.max(0, profundidade - 1);
    if (profundidade === 0) marcar(false);
  });
  raiz.addEventListener("drop", (ev) => {
    ev.preventDefault();
    profundidade = 0;
    marcar(false);
    if (raiz.classList.contains("fpdf-zona--desabilitada")) return;
    const arquivos = Array.from(ev.dataTransfer?.files ?? []);
    if (arquivos.length) aoEscolher(arquivos);
  });

  return {
    raiz,
    sincronizar({ desabilitado = false, recolhida = false }) {
      input.disabled = desabilitado;
      raiz.classList.toggle("fpdf-zona--desabilitada", desabilitado);
      raiz.classList.toggle("fpdf-zona--recolhida", recolhida);
    },
  };
}

/** Regiao que anuncia mudancas a leitor de tela. */
export function criarRegiaoAnuncio(): { raiz: HTMLElement; anunciar(t: string): void } {
  const raiz = el("div", {
    class: "sr-only",
    role: "status",
    "aria-live": "polite",
    "aria-atomic": "true",
  });
  let ultimo = "";
  return {
    raiz,
    anunciar(texto: string) {
      if (texto === ultimo) return;
      ultimo = texto;
      repor(raiz, texto);
    },
  };
}
