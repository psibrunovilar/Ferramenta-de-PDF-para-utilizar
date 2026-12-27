/**
 * Ponto de entrada da página Ferramentas de PDF.
 *
 * Roteia por FRAGMENTO (`#/juntar`), nao por caminho: e uma página so, e o
 * fragmento nunca vai para servidor nenhum. Uma ferramenta por vez fica montada
 * -- todas coexistindo segurariam facilmente centenas de megabytes de
 * documentos ja fechados.
 */

import { CATALOGO, porSlug, type ItemCatalogo } from "@/ui/catalogo";
import { el, icone, repor } from "@/ui/dom";
import { recursoDoSite } from "@/plataforma/recursos";
import { lerRota, montarHash } from "@/ui/rota";
import { criarSemInternet } from "@/ui/semInternet";
import type { FerramentaMontada } from "@/ui/moldura";

const TITULO_BASE = "Ferramentas de PDF";

/** Onde está o código deste site: a AGPL exige oferecê-lo a quem o usa. */
const CODIGO_FONTE = "https://github.com/psibrunovilar/ferramenta-de-pdf-para-utilizar";
const CODIGO_ORIGEM = "https://github.com/SEI-Pro/sei-pro";

const semInternet = criarSemInternet();

const conteudo = el("main", { class: "fpdf-conteudo", id: "conteudo" });

/**
 * Titulo: logo, "Ferramentas de PDF" e, dentro de uma ferramenta, "| Juntar PDF".
 * Fica numa linha propria; o botao de voltar vai na barra logo abaixo.
 */
const tituloFerramenta = el("span", { class: "fpdf-titulo__ferramenta", hidden: true });
const tituloSep = el("span", { class: "fpdf-titulo__sep", "aria-hidden": "true", hidden: true }, "|");
const tituloBarra = el(
  "h1",
  {},
  el("span", { class: "fpdf-titulo__base" }, TITULO_BASE),
  " ",
  tituloSep,
  " ",
  tituloFerramenta,
);

const voltar = el(
  "button",
  {
    type: "button",
    class: "fpdf-botao fpdf-botao--secundario fpdf-cabecalho__voltar",
    onclick: () => irPara(""),
  },
  icone("fas fa-arrow-left"),
  " Todas as ferramentas",
);

const cabecalho = el(
  "header",
  { class: "fpdf-cabecalho" },
  el(
    "div",
    { class: "fpdf-largura fpdf-cabecalho__in" },
    el("img", { class: "fpdf-cabecalho__logo", src: recursoDoSite("icone.svg"), alt: "", width: 32, height: 32 }),
    tituloBarra,
  ),
);

/** Barra de acoes. So existe dentro de uma ferramenta. */
const barra = el(
  "nav",
  { class: "fpdf-barra", "aria-label": "Ações da página", hidden: true },
  el("div", { class: "fpdf-largura fpdf-barra__in" }, voltar),
);

/**
 * Autoria, licença e código-fonte. NÃO REMOVER: a AGPL-3.0 exige que quem usa o
 * site pela rede tenha acesso ao código da versão em uso (seção 13).
 */
const rodape = el(
  "footer",
  { class: "fpdf-rodape" },
  el(
    "div",
    { class: "fpdf-largura" },
    "Software livre, licença AGPL-3.0. ",
    el("a", { href: CODIGO_FONTE, target: "_blank", rel: "noopener noreferrer" }, "Código-fonte deste site"),
    ". Criado a partir do projeto ",
    el("a", { href: CODIGO_ORIGEM, target: "_blank", rel: "noopener noreferrer" }, "SEI Pro"),
    ", sem vínculo oficial com ele.",
    semInternet.situacao,
  ),
);

/** Nome da ferramenta no titulo; sem nome, volta a ser so "Ferramentas de PDF". */
function definirTitulo(nome?: string) {
  tituloFerramenta.hidden = !nome;
  tituloSep.hidden = !nome;
  repor(tituloFerramenta, nome ?? "");
}

let montada: FerramentaMontada | null = null;

/**
 * O selo de privacidade.
 *
 * A afirmação é verificável: a política de segurança do `index.html` só permite
 * conexão com o próprio site, que é estático e não tem para onde receber
 * arquivo. O uso sem internet é informado no rodapé, e só depois de pronto.
 */
function selo(): HTMLElement {
  return el(
    "div",
    { class: "fpdf-privacidade" },
    icone("fas fa-shield-alt"),
    el(
      "div",
      {},
      el(
        "p",
        {},
        el("strong", {}, "Tudo acontece no seu computador. "),
        "Nenhum arquivo é enviado para servidor nenhum — nem nosso, nem de terceiros. O processamento roda inteiro no seu navegador: a internet só é usada para baixar o próprio site.",
      ),
      el(
        "p",
        {},
        "Nenhum documento é guardado: ao fechar esta aba, eles saem da memória. O navegador guarda só os arquivos do próprio site, para abrir sem internet. Este site não registra o que você abriu, não usa cookies e não envia estatísticas de uso.",
      ),
    ),
  );
}

function montarHub() {
  repor(
    conteudo,
    selo(),
    el(
      "div",
      { class: "fpdf-hub" },
      el(
        "div",
        { class: "fpdf-hub__grade" },
        ...CATALOGO.map((f) =>
          el(
            "button",
            {
              type: "button",
              class: "fpdf-cartao",
              onclick: () => irPara(f.slug),
            },
            el("span", { class: "fpdf-cartao__icone" }, icone(f.icone)),
            el("span", { class: "fpdf-cartao__nome" }, f.nome),
            el("span", { class: "fpdf-cartao__resumo" }, f.resumo),
          ),
        ),
      ),
    ),
  );
}

async function montarFerramenta(item: ItemCatalogo) {
  repor(
    conteudo,
    el("p", { class: "fpdf-resumo" }, "Carregando ", item.nome, "..."),
  );
  const modulo = await item.carregar();
  montada = modulo.montar();
  // Ferramentas que trabalham sobre a página do documento usam a largura da
  // janela; as demais ficam na largura de leitura. Ver `amplo` no catálogo.
  conteudo.classList.toggle("fpdf-conteudo--amplo", Boolean(item.amplo));
  document.body.classList.toggle("fpdf-body--amplo", Boolean(item.amplo));
  repor(conteudo, selo(), montada.raiz);
}

function irPara(slug: string) {
  window.location.hash = montarHash(slug);
}

async function rotear() {
  // Trocar de ferramenta com processamento em curso cancela o que estava
  // rodando: o `destruir` de cada uma interrompe e revoga os object URLs.
  montada?.destruir();
  montada = null;

  const slug = lerRota();
  const item = slug ? porSlug(slug) : undefined;

  if (!item) {
    conteudo.classList.remove("fpdf-conteudo--amplo");
    document.body.classList.remove("fpdf-body--amplo");
    document.title = TITULO_BASE;
    definirTitulo();
    barra.hidden = true;
    montarHub();
    if (slug) window.location.hash = montarHash("");
    return;
  }

  document.title = `${item.nome} | ${TITULO_BASE}`;
  definirTitulo(item.nome);
  barra.hidden = false;
  await montarFerramenta(item);
}

function iniciar() {
  document.body.classList.add("fpdf", "fpdf-body");
  document.body.append(cabecalho, barra, semInternet.aviso, conteudo, rodape);

  window.addEventListener("hashchange", () => void rotear());
  window.addEventListener("beforeunload", () => montada?.destruir());

  void rotear();
  void semInternet.iniciar();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", iniciar);
} else {
  iniciar();
}
