/**
 * PDF para Markdown: converte, mostra ao lado do original e deixa corrigir.
 *
 * NAO USA A MOLDURA: o resultado e um texto editavel na propria tela, e nao um
 * arquivo pronto. A conversao e inferencia, entao conferir com o original faz
 * parte do trabalho -- por isso os dois lados.
 */

import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import type { Leitura } from "@/lib/ferramentas/markdown/converter";
import type { TipoDado } from "@/lib/ferramentas/tarjar/deteccao";
import { mensagemDeErro } from "@/lib/ferramentas/erros";
import { MAX_PAGINAS_OCR } from "@/lib/ferramentas/tesseract";
import { el, icone, repor } from "@/ui/dom";
import { criarFerramenta } from "@/ui/ferramenta";
import { criarListaArquivos } from "@/ui/componentes/listaArquivos";
import { criarProgresso } from "@/ui/componentes/progresso";
import { criarRegiaoAnuncio, criarZonaDeArquivos } from "@/ui/componentes/zonaDeArquivos";
import type { FerramentaMontada } from "@/ui/moldura";

/** "2, 5 a 7 e 9". */
export function listarPaginas(paginas: number[]): string {
  const faixas: string[] = [];
  for (let i = 0; i < paginas.length; i += 1) {
    const de = paginas[i];
    while (paginas[i + 1] === paginas[i] + 1) i += 1;
    const ate = paginas[i];
    faixas.push(ate === de ? `${de}` : ate === de + 1 ? `${de}, ${ate}` : `${de} a ${ate}`);
  }
  const partes = faixas.join(", ").split(", ");
  const ultima = partes.pop();
  return partes.length ? `${partes.join(", ")} e ${ultima}` : (ultima ?? "");
}

const naPagina = (p: number[]) => (p.length === 1 ? `na página ${p[0]}` : `nas páginas ${listarPaginas(p)}`);

export function montar(): FerramentaMontada {
  const f = criarFerramenta();
  const anuncio = criarRegiaoAnuncio();

  let processando = false;
  let cancelado = false;
  let destruido = false;
  let leitura: Leitura | null = null;
  let tarefa: PDFDocumentLoadingTask | null = null;
  let documento: PDFDocumentProxy | null = null;
  let desenho: RenderTask | null = null;
  let paginaAtual = 1;
  /** Texto saído da conversão: serve para saber se o usuário já o alterou. */
  let gerado = "";
  /** Texto de antes da última ocultação, para poder desfazer. */
  let antesDeOcultar: string | null = null;
  let visualizando = false;
  let nomeBase = "documento";

  const erro = el("p", { class: "fpdf-erro", role: "alert", hidden: true });
  const avisos = el("div", { class: "fpdf-relatorio", hidden: true });
  const progresso = criarProgresso(() => {
    cancelado = true;
    anuncio.anunciar("Cancelando...");
  });

  const zona = criarZonaDeArquivos({
    titulo: "Solte o PDF aqui",
    apoio: "ou escolha o arquivo do seu computador",
    rotuloBotao: "Escolher PDF",
    ajuda: "Um documento por vez. A conversão acontece nesta máquina e o documento não é enviado para fora.",
    multiplo: false,
    aoEscolher: async (arquivos) => {
      if (!podeDescartar()) return;
      await fecharDocumento();
      f.limparTudo();
      await f.adicionar(arquivos.slice(0, 1));
    },
  });

  const lista = criarListaArquivos({
    aoMover: () => {},
    aoRemover: async (id) => {
      if (!podeDescartar()) return;
      await fecharDocumento();
      f.remover(id);
    },
    aoSenha: (id, senha) => void f.tentarSenha(id, senha),
  });

  const caixa = (id: string, rotulo: string, marcada: boolean, aoMudar?: () => void) => {
    const campo = el("input", { type: "checkbox", id, checked: marcada, onchange: aoMudar });
    return { campo, raiz: el("div", { class: "fpdf-opcoes__linha" }, el("div", { class: "fpdf-opcoes__caixa" }, campo, el("label", { for: id }, rotulo))) };
  };
  const ocr = caixa("md-ocr", "Usar OCR nas páginas digitalizadas ou com texto ilegível", true, () => sincronizar());
  const repetidos = caixa("md-repetidos", "Retirar cabeçalhos, rodapés e números de página repetidos", true, () => refazer(repetidos.campo));
  const marcas = caixa("md-paginas", "Indicar no texto onde começa cada página do PDF", false, () => refazer(marcas.campo));

  const botao = el("button", {
    type: "button", class: "fpdf-botao fpdf-botao--primario fpdf-botao--grande", disabled: true, onclick: () => void converter(),
  });

  // ---- lado do original ----
  const tela = el("canvas", { role: "img" });
  const numero = el("span", { class: "fpdf-md__pagina-num" });
  const anterior = el("button", { type: "button", class: "fpdf-botao fpdf-botao--secundario", "aria-label": "Página anterior", onclick: () => void mostrarPagina(paginaAtual - 1) }, icone("fas fa-chevron-left"));
  const seguinte = el("button", { type: "button", class: "fpdf-botao fpdf-botao--secundario", "aria-label": "Próxima página", onclick: () => void mostrarPagina(paginaAtual + 1) }, icone("fas fa-chevron-right"));
  const original = el("div", { class: "fpdf-md__original", tabindex: "0", role: "region", "aria-label": "Página do PDF" }, tela);

  // ---- lado do texto ----
  let espera = 0;
  const texto = el("textarea", {
    class: "fpdf-md__texto", spellcheck: "false", "aria-label": "Texto em Markdown",
    oninput: () => {
      window.clearTimeout(espera);
      espera = window.setTimeout(() => void atualizarDados(), 400);
    },
  });
  const previa = el("div", { class: "fpdf-md__previa", hidden: true, tabindex: "0", role: "region", "aria-label": "Texto formatado" });
  const alternar = el("button", { type: "button", class: "fpdf-botao fpdf-botao--secundario", onclick: () => void mostrarPrevia(!visualizando) });
  const copiar = el("button", { type: "button", class: "fpdf-botao fpdf-botao--secundario", onclick: () => void copiarTexto() });
  const baixar = el("button", { type: "button", class: "fpdf-botao fpdf-botao--primario", onclick: () => void baixarTexto() }, icone("fas fa-download"), " Baixar .md");

  // ---- dados pessoais ----
  const resumoDados = el("p", {});
  const tipos = el("div", { class: "fpdf-md__tipos" });
  const termos = el("input", { type: "text", class: "fpdf-campo", id: "md-termos", autocomplete: "off" });
  const ocultar = el("button", { type: "button", class: "fpdf-botao fpdf-botao--secundario", onclick: () => void ocultarSelecionados() }, icone("fas fa-user-shield"), " Ocultar");
  const desfazer = el("button", { type: "button", class: "fpdf-botao fpdf-botao--texto", hidden: true, onclick: () => void desfazerOcultacao() }, "Desfazer");
  /** Escolhas do usuário por tipo; o que ele não tocou segue o padrão. */
  const escolhas = new Map<TipoDado, boolean>();

  const area = el(
    "div",
    { class: "fpdf-md", hidden: true },
    el(
      "div",
      { class: "fpdf-md__lados" },
      el("div", { class: "fpdf-md__lado" }, el("div", { class: "fpdf-md__barra" }, el("h3", {}, "Original"), anterior, numero, seguinte), original),
      el("div", { class: "fpdf-md__lado" }, el("div", { class: "fpdf-md__barra" }, el("h3", {}, "Markdown"), alternar, copiar, baixar), texto, previa),
    ),
    el(
      "section",
      { class: "fpdf-md__dados" },
      el("h3", {}, "Dados pessoais no texto"),
      resumoDados,
      tipos,
      el(
        "div",
        { class: "fpdf-md__termos" },
        el("div", {}, el("label", { for: "md-termos" }, "Ocultar também (nomes ou expressões, separados por ponto e vírgula)"), termos),
        ocultar,
        desfazer,
      ),
    ),
  );

  const raiz = el(
    "section",
    { class: "fpdf-ferramenta" },
    el(
      "header",
      { class: "fpdf-ferramenta__cabecalho" },
      el("h2", {}, "PDF para Markdown"),
      el("p", { class: "fpdf-ferramenta__descricao" }, "Transforme o PDF em texto estruturado, com títulos, listas e tabelas. Confira com o original e corrija aqui mesmo. Figuras não são convertidas."),
    ),
    anuncio.raiz,
    zona.raiz,
    lista.raiz,
    el("div", { class: "fpdf-opcoes" }, ocr.raiz, repetidos.raiz, marcas.raiz),
    el("div", { class: "fpdf-ferramenta__acoes" }, botao),
    progresso.raiz,
    erro,
    avisos,
    area,
  );

  const alterado = () => leitura !== null && texto.value !== gerado;

  function podeDescartar(): boolean {
    return !alterado() || window.confirm("As alterações que você fez no texto serão perdidas. Continuar?");
  }

  async function fecharDocumento() {
    leitura = null;
    gerado = "";
    texto.value = "";
    antesDeOcultar = null;
    escolhas.clear();
    termos.value = "";
    area.hidden = true;
    avisos.hidden = true;
    erro.hidden = true;
    desenho?.cancel();
    documento = null;
    const antiga = tarefa;
    tarefa = null;
    await antiga?.destroy();
  }

  async function converter() {
    const item = f.estado.itens[0];
    if (!item || item.erro || processando || !podeDescartar()) return;

    processando = true;
    cancelado = false;
    await fecharDocumento();
    f.estado.progresso = { feito: 0, total: item.diagnostico?.paginas ?? 0 };
    sincronizar();

    try {
      const [{ carregarPdfJs, opcoesDocumento }, { lerDocumento }, { semExtensaoPdf, higienizarNome }] = await Promise.all([
        import("@/lib/ferramentas/pdfjs"),
        import("@/lib/ferramentas/markdown/converter"),
        import("@/lib/ferramentas/nomearArquivos"),
      ]);
      const pdfjs = await carregarPdfJs();
      tarefa = pdfjs.getDocument(opcoesDocumento(new Uint8Array(item.bytes), item.senha));
      documento = await tarefa.promise;
      const lida = await lerDocumento(pdfjs, documento, {
        usarOcr: ocr.campo.checked,
        cancelado: () => cancelado,
        aoProgredir: (feito, total) => {
          f.estado.progresso = { feito, total };
          sincronizar();
        },
      });
      if (destruido) return;
      leitura = lida;
      nomeBase = higienizarNome(semExtensaoPdf(item.nome));
      await escrever();
      area.hidden = false;
      await mostrarPrevia(false);
      await mostrarPagina(1);
      anuncio.anunciar("Conversão concluída. O texto está pronto para conferência.");
    } catch (e) {
      if (destruido) return;
      const { comoErroFerramenta } = await import("@/lib/ferramentas/erros");
      const { OperacaoCancelada } = await import("@/lib/ferramentas/juntar");
      await fecharDocumento();
      if (e instanceof OperacaoCancelada) anuncio.anunciar("Conversão cancelada.");
      else {
        repor(erro, mensagemDeErro(comoErroFerramenta(e, "FALHA_INESPERADA", { nome: item.nome }).codigo, { nome: item.nome }));
        erro.hidden = false;
      }
    } finally {
      processando = false;
      if (!destruido) sincronizar();
    }
  }

  /** Reescreve o texto a partir do que já foi lido, sem repetir o OCR. */
  async function escrever() {
    if (!leitura) return;
    const { paraMarkdown } = await import("@/lib/ferramentas/markdown/converter");
    const { markdown, removidos } = paraMarkdown(leitura, {
      removerRepetidos: repetidos.campo.checked,
      marcarPaginas: marcas.campo.checked,
    });
    // A área de texto normaliza as quebras de linha: compara-se com o que ela guardou.
    texto.value = markdown;
    gerado = texto.value;
    antesDeOcultar = null;
    mostrarAvisos(leitura, removidos);
    await atualizarDados();
    if (visualizando) await mostrarPrevia(true);
  }

  function refazer(campo: HTMLInputElement) {
    if (!leitura) return;
    if (podeDescartar()) void escrever();
    else campo.checked = !campo.checked;
  }

  function mostrarAvisos(l: Leitura, removidos: string[]) {
    const linhas: string[] = [];
    if (l.naoLidas.length) {
      linhas.push(
        ocr.campo.checked
          ? `Atenção: o texto ${naPagina(l.naoLidas)} está incompleto. O OCR não está disponível neste navegador ou passou do limite de ${MAX_PAGINAS_OCR} páginas.`
          : `Atenção: o texto ${naPagina(l.naoLidas)} está incompleto, porque o conteúdo está em imagem ou ilegível. Marque a opção de OCR e converta novamente.`,
      );
    }
    if (l.reconhecidas.length) {
      linhas.push(
        `Texto lido por OCR ${naPagina(l.reconhecidas)}. Confira nomes, números e valores com o original.` +
          (l.duvidosas ? ` ${l.duvidosas === 1 ? "Uma palavra foi lida" : `${l.duvidosas} palavras foram lidas`} com pouca certeza.` : ""),
      );
    }
    const vazias = l.semTexto.filter((p) => !l.naoLidas.includes(p));
    if (vazias.length) linhas.push(`Nenhum texto encontrado ${naPagina(vazias)}.`);
    if (removidos.length) {
      const nomes = removidos.map((r) => (r === "números de página" ? r : `"${r.length > 70 ? `${r.slice(0, 70)}…` : r}"`));
      linhas.push(`Repetições retiradas: ${nomes.join("; ")}.`);
    }
    avisos.hidden = linhas.length === 0;
    repor(avisos, ...linhas.map((t) => el("p", {}, t)));
  }

  async function mostrarPagina(n: number) {
    if (!documento || n < 1 || n > documento.numPages) return;
    const doc = documento;
    paginaAtual = n;
    repor(numero, `${n} de ${doc.numPages}`);
    anterior.disabled = n === 1;
    seguinte.disabled = n === doc.numPages;
    tela.setAttribute("aria-label", `Página ${n} do PDF`);
    desenho?.cancel();
    try {
      const pagina = await doc.getPage(n);
      if (paginaAtual !== n) return;
      const largura = Math.max(320, original.clientWidth) * Math.min(2, window.devicePixelRatio || 1);
      const viewport = pagina.getViewport({ scale: largura / pagina.getViewport({ scale: 1 }).width });
      tela.width = Math.floor(viewport.width);
      tela.height = Math.floor(viewport.height);
      desenho = pagina.render({ canvas: tela, viewport });
      await desenho.promise;
      original.scrollTop = 0;
    } catch (e) {
      // Trocar de página cancela o desenho em curso: é o esperado.
      if ((e as Error)?.name !== "RenderingCancelledException" && documento === doc) throw e;
    }
  }

  async function mostrarPrevia(ligar: boolean) {
    if (ligar) {
      const { previaMarkdown } = await import("@/ui/componentes/previaMarkdown");
      repor(previa, ...previaMarkdown(texto.value));
    }
    visualizando = ligar;
    previa.hidden = !ligar;
    texto.hidden = ligar;
    repor(alternar, icone(ligar ? "fas fa-edit" : "fas fa-eye"), ligar ? " Editar" : " Visualizar");
  }

  const termosPedidos = () => termos.value.split(";").map((t) => t.trim()).filter((t) => t.length > 1);

  async function atualizarDados() {
    const { agruparDados, encontrarDados } = await import("@/lib/ferramentas/markdown/ocultar");
    const grupos = agruparDados(encontrarDados(texto.value));
    repor(
      resumoDados,
      grupos.length
        ? "Estes dados foram encontrados. Marque o que deve ser ocultado antes de compartilhar. A busca é automática e pode falhar: nomes, por exemplo, não são detectados."
        : "Nenhum dado foi encontrado pela busca automática, que pode falhar. Nomes, por exemplo, não são detectados. Confira antes de compartilhar.",
    );
    repor(
      tipos,
      ...grupos.map((g) => {
        const id = `md-dado-${g.tipo}`;
        return el(
          "div",
          { class: "fpdf-opcoes__caixa" },
          el("input", {
            type: "checkbox", id, checked: escolhas.get(g.tipo) ?? g.padrao,
            onchange: (ev: Event) => escolhas.set(g.tipo, (ev.target as HTMLInputElement).checked),
            dataset: { tipo: g.tipo },
          }),
          el("label", { for: id }, `${g.quantidade} ${g.rotulo}`),
        );
      }),
    );
    if (leitura?.reconhecidas.length) resumoDados.append(" No texto lido por OCR a busca falha mais, porque uma letra trocada já esconde o dado.");
    desfazer.hidden = antesDeOcultar === null;
  }

  async function ocultarSelecionados() {
    // O que foi digitado há menos de um instante ainda não entrou na lista.
    window.clearTimeout(espera);
    await atualizarDados();
    const marcados = [...tipos.querySelectorAll<HTMLInputElement>("input:checked")].map((i) => i.dataset.tipo as TipoDado);
    const { ocultarDados } = await import("@/lib/ferramentas/markdown/ocultar");
    const r = ocultarDados(texto.value, marcados, termosPedidos());
    if (r.quantidade === 0) {
      anuncio.anunciar("Nada foi ocultado: nenhum dado marcado e nenhuma expressão encontrada.");
      repor(resumoDados, "Nada foi ocultado. Marque um tipo de dado ou confira se a expressão está escrita como no texto.");
      return;
    }
    antesDeOcultar = texto.value;
    texto.value = r.texto;
    await atualizarDados();
    if (visualizando) await mostrarPrevia(true);
    const aviso = r.quantidade === 1 ? "1 ocorrência ocultada." : `${r.quantidade} ocorrências ocultadas.`;
    anuncio.anunciar(aviso);
    resumoDados.prepend(el("strong", {}, `${aviso} `));
  }

  async function desfazerOcultacao() {
    if (antesDeOcultar === null) return;
    texto.value = antesDeOcultar;
    antesDeOcultar = null;
    await atualizarDados();
    if (visualizando) await mostrarPrevia(true);
    anuncio.anunciar("Ocultação desfeita.");
  }

  let avisoCopia = 0;
  function rotuloCopiar(copiado: boolean) {
    repor(copiar, icone(copiado ? "fas fa-check" : "fas fa-copy"), copiado ? " Copiado" : " Copiar");
  }

  async function copiarTexto() {
    try {
      await navigator.clipboard.writeText(texto.value);
      rotuloCopiar(true);
      anuncio.anunciar("Texto copiado.");
      window.clearTimeout(avisoCopia);
      avisoCopia = window.setTimeout(() => rotuloCopiar(false), 2000);
    } catch {
      // Sem permissão de área de transferência: deixa selecionado para Ctrl+C.
      await mostrarPrevia(false);
      texto.focus();
      texto.select();
      anuncio.anunciar("O navegador não permitiu copiar. O texto está selecionado: use Ctrl+C.");
    }
  }

  async function baixarTexto() {
    const { baixarBlob } = await import("@/lib/ferramentas/baixar");
    baixarBlob(new Blob([texto.value], { type: "text/markdown;charset=utf-8" }), `${nomeBase}.md`);
  }

  function sincronizar() {
    const e = f.estado;
    zona.sincronizar({ desabilitado: processando, recolhida: e.itens.length > 0 });
    lista.sincronizar(e.itens, processando);
    progresso.sincronizar({ processando, ...e.progresso });
    botao.disabled = processando || e.itens.length !== 1 || Boolean(e.itens[0]?.erro);
    repor(
      botao,
      icone(processando ? "fas fa-spinner fa-spin" : "fas fa-file-code"),
      processando ? " Convertendo..." : leitura ? " Converter novamente" : " Converter para Markdown",
    );
    for (const c of [ocr, repetidos, marcas]) c.campo.disabled = processando;
    if (e.anuncio) anuncio.anunciar(e.anuncio);
  }

  rotuloCopiar(false);
  void mostrarPrevia(false);
  const cancelarAssinatura = f.assinar(sincronizar);

  return {
    raiz,
    destruir() {
      destruido = true;
      cancelado = true;
      window.clearTimeout(espera);
      cancelarAssinatura();
      progresso.destruir();
      void fecharDocumento();
      void f.destruir();
    },
  };
}
