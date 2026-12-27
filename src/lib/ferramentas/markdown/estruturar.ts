/**
 * Descobre a estrutura do documento a partir da posição do texto.
 *
 * Um PDF não guarda "título" nem "tabela": guarda letras em coordenadas. Tudo
 * aqui é inferência, e a regra de desempate é uma só: na dúvida, vira
 * parágrafo. Um título que sai como texto comum incomoda; uma linha que some,
 * ou uma tabela inventada no meio de um parágrafo, estraga o documento.
 */

import { gradesDe, posicoes } from "../grades";
import type { Bloco, Corrida, PaginaExtraida, Regua, Trecho } from "./tipos";

export interface OpcoesEstrutura {
  /** Tira cabeçalhos, rodapés e números de página repetidos. */
  removerRepetidos: boolean;
}

export interface Estrutura {
  blocos: Bloco[];
  /** O que foi retirado por se repetir nas páginas, para mostrar ao usuário. */
  removidos: string[];
}

/** Trechos vizinhos da mesma linha, sem vão grande entre eles. */
interface Segmento {
  x0: number;
  x1: number;
  y: number;
  tamanho: number;
  corridas: Corrida[];
  texto: string;
  /** As mesmas corridas, com a posição de cada palavra. */
  palavras: Palavra[];
}

interface Palavra {
  x0: number;
  x1: number;
  corrida: Corrida;
}

/** Linha de texto já resolvida, na ordem de leitura. */
interface Linha extends Segmento {
  /** Limites da coluna em que a linha está. */
  esquerda: number;
  direita: number;
  porOcr: boolean;
  /** Tamanho em relação à letra do corpo: só ele é comparável entre páginas. */
  razao: number;
  /** Faz parte de um texto longo, todo do mesmo tamanho: não é título. */
  corrido: boolean;
}

interface TabelaAchada {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  linhas: Corrida[][][];
  colunas: number[];
}

type Elemento = { linha: Linha } | { tabela: TabelaAchada };

export function estruturar(paginas: PaginaExtraida[], opcoes: OpcoesEstrutura): Estrutura {
  // A altura estimada pelo OCR não é a do arquivo: cada origem tem a sua medida.
  const corpos = [false, true].map((ocr) => tamanhoDoCorpo(paginas.filter((p) => p.porOcr === ocr)));
  const { ignorar, removidos } = opcoes.removerRepetidos
    ? acharRepetidos(paginas)
    : { ignorar: new Set<Trecho>(), removidos: [] as string[] };

  const porPagina = paginas.map((p) => {
    const trechos = p.trechos.filter((t) => !ignorar.has(t));
    const { tabelas, restantes } = tabelasComBorda(p, trechos);
    const elementos = ordenar(segmentar(restantes, p.porOcr), tabelas, p);
    medir(elementos, corpos[p.porOcr ? 1 : 0]);
    return { pagina: p, elementos };
  });

  const vocabulario = montarVocabulario(paginas);
  const niveis = niveisDeTitulo(porPagina.flatMap((p) => p.elementos));

  const blocos: Bloco[] = [];
  for (const { pagina, elementos } of porPagina) {
    const daPagina = montarBlocos(elementos, pagina, niveis, vocabulario);
    for (const texto of pagina.deLado) {
      daPagina.push({ tipo: "paragrafo", corridas: [simples(texto)], pagina: pagina.numero });
    }
    emendar(blocos, daPagina, vocabulario);
  }
  return { blocos, removidos };
}

const simples = (texto: string): Corrida => ({ texto, negrito: false, italico: false });
export const textoDe = (corridas: Corrida[]): string => corridas.map((c) => c.texto).join("");
const mediana = (v: number[]): number => {
  const o = [...v].sort((a, b) => a - b);
  return o.length ? o[Math.floor(o.length / 2)] : 0;
};

/* ------------------------------------------------------------------ *
 * Medidas do documento
 * ------------------------------------------------------------------ */

/** O tamanho de letra mais usado, contando caracteres. */
function tamanhoDoCorpo(paginas: PaginaExtraida[]): number {
  const pesos = new Map<number, number>();
  for (const p of paginas) {
    for (const t of p.trechos) {
      const k = Math.round(t.tamanho * 2) / 2;
      pesos.set(k, (pesos.get(k) ?? 0) + t.texto.length);
    }
  }
  return [...pesos.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 11;
}

function medir(elementos: Elemento[], corpo: number): void {
  let serie: Linha[] = [];
  const encerrar = () => {
    if (serie.reduce((s, l) => s + l.texto.length, 0) > TITULO_MAXIMO) for (const l of serie) l.corrido = true;
    serie = [];
  };
  for (const e of elementos) {
    if (!("linha" in e)) {
      encerrar();
      continue;
    }
    const l = e.linha;
    l.razao = l.tamanho / corpo;
    const u = serie[serie.length - 1];
    const salto = u ? (l.y - u.y) / l.tamanho : 0;
    if (u && (Math.abs(l.tamanho - u.tamanho) > l.tamanho * (l.porOcr ? 0.15 : 0.05) || salto <= 0 || salto > 2.4)) encerrar();
    serie.push(l);
  }
  encerrar();
}

/** Palavras do documento, para decidir se um hífen no fim da linha é da palavra. */
function montarVocabulario(paginas: PaginaExtraida[]): Set<string> {
  const v = new Set<string>();
  for (const p of paginas) {
    for (const t of p.trechos) {
      for (const m of t.texto.toLowerCase().matchAll(/\p{L}+(?:-\p{L}+)*/gu)) v.add(m[0]);
    }
  }
  return v;
}

/* ------------------------------------------------------------------ *
 * Cabeçalhos, rodapés e números de página
 * ------------------------------------------------------------------ */

const NUMERO_DE_PAGINA =
  /^[-–—\s]*(?:(?:p[áa]g(?:ina|\.)?|fls?\.?|folha)\s*)?\d{1,4}(?:\s*(?:\/|de)\s*\d{1,4})?[-–—\s]*$/i;

/**
 * Linhas do topo e do pé que se repetem na maior parte das páginas.
 *
 * A primeira aparição de um cabeçalho com texto é MANTIDA: costuma ser o timbre
 * ou o nome da instituição, que faz parte do documento.
 */
function acharRepetidos(paginas: PaginaExtraida[]) {
  const ignorar = new Set<Trecho>();
  const removidos: string[] = [];
  if (paginas.length < 2) return { ignorar, removidos };

  interface Candidata { pagina: number; topo: boolean; y: number; texto: string; trechos: Trecho[] }
  const grupos = new Map<string, Candidata[]>();

  for (const p of paginas) {
    const linhas = agruparPorLinha(p.trechos);
    for (const [i, linha] of linhas.entries()) {
      const y = linha[0].y / p.altura;
      const topo = y < 0.15;
      if (!topo && y < 0.86) continue;
      // Só o que está na beirada: até quatro linhas em cada ponta.
      if (topo ? i > 3 : i < linhas.length - 4) continue;
      const texto = [...linha].sort((a, b) => a.x - b.x).map((t) => t.texto.trim()).join(" ");
      // Numeração muda de página para página; o resto precisa ser igual.
      const chave = `${topo ? "T" : "P"}${NUMERO_DE_PAGINA.test(texto) ? "#" : texto.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ")}`;
      const lista = grupos.get(chave) ?? [];
      lista.push({ pagina: p.numero, topo, y, texto, trechos: linha });
      grupos.set(chave, lista);
    }
  }

  const minimo = Math.max(2, Math.ceil(paginas.length * 0.5));
  for (const [chave, lista] of grupos) {
    if (new Set(lista.map((c) => c.pagina)).size < minimo) continue;
    // Mesma altura em todas: texto que só coincide não é cabeçalho.
    const alturas = lista.map((c) => c.y);
    if (Math.max(...alturas) - Math.min(...alturas) > 0.04) continue;
    const numeracao = chave.endsWith("#") && chave.length === 2;
    const manterPrimeira = lista[0].topo && !numeracao;
    for (const c of manterPrimeira ? lista.slice(1) : lista) for (const t of c.trechos) ignorar.add(t);
    removidos.push(numeracao ? "números de página" : lista[0].texto);
  }
  return { ignorar, removidos: [...new Set(removidos)] };
}

/* ------------------------------------------------------------------ *
 * De trechos a segmentos
 * ------------------------------------------------------------------ */

/** Agrupa por linha de base, de cima para baixo. */
function agruparPorLinha(trechos: Trecho[]): Trecho[][] {
  const linhas: Array<{ y: number; tamanho: number; itens: Trecho[] }> = [];
  // Letra grande primeiro: um sobrescrito se encaixa na linha dele, e não o contrário.
  for (const t of [...trechos].sort((a, b) => b.tamanho - a.tamanho || a.y - b.y)) {
    const casa = linhas.find((l) => {
      const dif = Math.abs(l.y - t.y);
      if (dif <= t.tamanho * 0.3) return true;
      // Sobrescrito e subscrito: curtos e colados em alguém da linha. Sem essa
      // exigência, a nota de rodapé de uma coluna gruda no texto da outra.
      return t.tamanho < l.tamanho * 0.8 && dif <= l.tamanho * 0.55 && t.texto.trim().length <= 4 &&
        l.itens.some((o) => t.x - o.x - o.largura < l.tamanho * 0.4 && o.x - t.x - t.largura < l.tamanho * 0.4);
    });
    if (casa) casa.itens.push(t);
    else linhas.push({ y: t.y, tamanho: t.tamanho, itens: [t] });
  }
  return linhas.sort((a, b) => a.y - b.y).map((l) => l.itens.sort((a, b) => (a === l.itens[0] ? -1 : 0) || a.x - b.x));
}

const SOBRESCRITO = "⁰¹²³⁴⁵⁶⁷⁸⁹";

function segmentar(trechos: Trecho[], porOcr: boolean): Segmento[] {
  // No reconhecimento cada palavra é um trecho, e o vão entre elas varia mais.
  const vaoMaximo = porOcr ? 2.2 : 1.5;
  const saida: Segmento[] = [];
  const pesos = new Map<Segmento, number[]>();

  for (const grupo of agruparPorLinha(trechos)) {
    const base = grupo[0];
    let atual: Segmento | null = null;
    for (const t of [...grupo].sort((a, b) => a.x - b.x)) {
      const chamadaDeNota =
        t.tamanho < base.tamanho * 0.8 && base.y - t.y > base.tamanho * 0.15 && /^\d{1,3}$/.test(t.texto.trim());
      const texto = chamadaDeNota ? t.texto.trim().replace(/\d/g, (d) => SOBRESCRITO[Number(d)]) : t.texto;
      const vao: number = atual ? t.x - atual.x1 : 0;
      if (!atual || vao > base.tamanho * vaoMaximo) {
        atual = { x0: t.x, x1: t.x + t.largura, y: base.y, tamanho: base.tamanho, corridas: [], texto: "", palavras: [] };
        saida.push(atual);
      } else if (vao > t.tamanho * 0.12 && !chamadaDeNota && !/\s$/.test(atual.texto) && !/^\s/.test(texto)) {
        acrescentar(atual, simples(" "));
      }
      const corrida: Corrida = { texto, negrito: t.negrito, italico: t.italico, ...(t.link ? { link: t.link } : {}) };
      acrescentar(atual, corrida);
      atual.palavras.push({ x0: t.x, x1: t.x + t.largura, corrida });
      atual.x1 = Math.max(atual.x1, t.x + t.largura);
      pesos.set(atual, [...(pesos.get(atual) ?? []), ...Array<number>(texto.trim().length).fill(t.tamanho)]);
    }
  }
  // Um símbolo maior no meio da linha não faz dela um título.
  for (const [s, tamanhos] of pesos) s.tamanho = mediana(tamanhos) || s.tamanho;
  return saida;
}

function acrescentar(s: { corridas: Corrida[]; texto: string }, c: Corrida) {
  s.texto += c.texto;
  juntarCorrida(s.corridas, c);
}

/** Acrescenta mesclando com a anterior quando o estilo é o mesmo. */
function juntarCorrida(corridas: Corrida[], c: Corrida) {
  const u = corridas[corridas.length - 1];
  if (!u) {
    corridas.push({ ...c });
    return;
  }
  const mesmo = u.negrito === c.negrito && u.italico === c.italico && u.link === c.link;
  // Espaço não tem estilo: gruda no que vier antes.
  if (mesmo || !c.texto.trim()) u.texto += c.texto;
  else corridas.push({ ...c });
}

/* ------------------------------------------------------------------ *
 * Tabelas com borda
 * ------------------------------------------------------------------ */

/** Folga para duas linhas se tocarem; o papel digitalizado nunca está reto. */
const folgaDe = (p: PaginaExtraida) => (p.porOcr ? 6 : 3);

function tabelasComBorda(p: PaginaExtraida, trechos: Trecho[]) {
  const tabelas: TabelaAchada[] = [];
  const usados = new Set<Trecho>();
  const TOQUE = folgaDe(p);
  if (p.horizontais.length + p.verticais.length > 6000) return { tabelas, restantes: trechos };

  for (const { hs, vs } of gradesDe(p.horizontais, p.verticais, TOQUE)) {
    const xs = posicoes(vs.map((v) => v.x0), TOQUE);
    const ys = posicoes(hs.map((h) => h.y0), TOQUE);
    if (xs.length < 3 || ys.length < 3) continue;

    const nl = ys.length - 1;
    const nc = xs.length - 1;
    const celulas: Trecho[][][] = Array.from({ length: nl }, () => Array.from({ length: nc }, () => []));
    const dentro: Trecho[] = [];

    /** Existe borda separando a célula (l, c) da vizinha da esquerda / de cima? */
    const bordaEsquerda = (l: number, c: number) => {
      const meio = (ys[l] + ys[l + 1]) / 2;
      return vs.some((v) => Math.abs(v.x0 - xs[c]) <= TOQUE && v.y0 <= meio && v.y1 >= meio);
    };
    const bordaAcima = (l: number, c: number) => {
      const meio = (xs[c] + xs[c + 1]) / 2;
      return hs.some((h) => Math.abs(h.y0 - ys[l]) <= TOQUE && h.x0 <= meio && h.x1 >= meio);
    };

    for (const t of trechos) {
      if (usados.has(t)) continue;
      const y = t.y - t.tamanho * 0.3;
      const x = t.x + Math.min(t.largura / 2, t.tamanho * 0.5);
      let l = ys.findIndex((_, i) => i < nl && y >= ys[i] && y < ys[i + 1]);
      let c = xs.findIndex((_, i) => i < nc && x >= xs[i] && x < xs[i + 1]);
      if (l < 0 || c < 0) continue;
      // Célula mesclada: o texto vai para o primeiro quadradinho dela.
      while (c > 0 && !bordaEsquerda(l, c)) c -= 1;
      while (l > 0 && !bordaAcima(l, c)) l -= 1;
      celulas[l][c].push(t);
      dentro.push(t);
    }

    const linhas = celulas.map((linha) => linha.map((cel) => corridasDaCelula(cel, p.porOcr)));
    const cheia = (cel: Corrida[]) => textoDe(cel).trim() !== "";
    const colunas = xs.slice(0, nc).map((_, c) => c).filter((c) => linhas.some((l) => cheia(l[c])));
    const uteis = linhas.filter((l) => l.some(cheia)).map((l) => colunas.map((c) => l[c]));
    if (uteis.length < 2 || colunas.length < 2) continue;

    for (const t of dentro) usados.add(t);
    tabelas.push({
      x0: xs[0], x1: xs[nc], y0: ys[0], y1: ys[nl], linhas: uteis, colunas: colunas.map((c) => xs[c]),
    });
  }
  return { tabelas, restantes: trechos.filter((t) => !usados.has(t)) };
}

function corridasDaCelula(trechos: Trecho[], porOcr: boolean): Corrida[] {
  const saida: Corrida[] = [];
  for (const s of segmentar(trechos, porOcr)) emendarCorridas(saida, s.corridas, null);
  return saida;
}

/* ------------------------------------------------------------------ *
 * Ordem de leitura: colunas e tabelas sem borda
 * ------------------------------------------------------------------ */

interface Caixa { x0: number; x1: number; y: number; segmento?: Segmento; tabela?: TabelaAchada }

function ordenar(segmentos: Segmento[], tabelas: TabelaAchada[], p: PaginaExtraida): Elemento[] {
  const caixas: Caixa[] = [
    ...segmentos.map((s) => ({ x0: s.x0, x1: s.x1, y: s.y, segmento: s })),
    ...tabelas.map((t) => ({ x0: t.x0, x1: t.x1, y: t.y0, tabela: t })),
  ];
  return ordenarRegiao(caixas, p, 0);
}

/** Linhas da região: caixas com a mesma linha de base, da esquerda para a direita. */
function emLinhas(caixas: Caixa[]): Caixa[][] {
  const linhas: Caixa[][] = [];
  for (const c of [...caixas].sort((a, b) => a.y - b.y || a.x0 - b.x0)) {
    const u = linhas[linhas.length - 1];
    if (u && c.segmento && u[0].segmento && Math.abs(u[0].y - c.y) < c.segmento.tamanho * 0.3) u.push(c);
    else linhas.push([c]);
  }
  for (const l of linhas) l.sort((a, b) => a.x0 - b.x0);
  return linhas;
}

function ordenarRegiao(caixas: Caixa[], p: PaginaExtraida, fundo: number): Elemento[] {
  if (caixas.length === 0) return [];
  const linhas = emLinhas(caixas);
  const corte = fundo < 3 ? acharVao(caixas, linhas, p) : null;
  if (!corte) return linearizar(linhas, p);

  // Tudo o que cruza o vão (um título de página inteira) separa as faixas.
  const saida: Elemento[] = [];
  let faixa: Caixa[] = [];
  const despejar = () => {
    const { antes, colunas, depois } = separarFaixas(faixa, corte);
    faixa = [];
    if (antes.length) saida.push(...ordenarRegiao(antes, p, fundo + 1));
    saida.push(...ordenarRegiao(colunas.filter((c) => c.x1 <= corte + 1), p, fundo + 1));
    saida.push(...ordenarRegiao(colunas.filter((c) => c.x1 > corte + 1), p, fundo + 1));
    if (depois.length) saida.push(...ordenarRegiao(depois, p, fundo + 1));
  };
  let avulsas: Caixa[][] = [];
  const despejarAvulsas = () => {
    saida.push(...linearizar(avulsas, p));
    avulsas = [];
  };
  for (const linha of linhas) {
    const cruza = linha.some((c) => c.x0 < corte - 1 && c.x1 > corte + 1);
    if (cruza) {
      despejar();
      avulsas.push(linha);
    } else {
      despejarAvulsas();
      faixa.push(...linha);
    }
  }
  despejar();
  despejarAvulsas();
  return saida;
}

/** Linha cheia o bastante para ser de texto corrido, e não de tabela. */
const temTextoCorrido = (lado: Caixa[]) =>
  mediana(lado.map((c) => (c.segmento ? c.segmento.texto.trim().split(/\s+/).length : 0))) >= 3;

/**
 * Uma tabela logo abaixo de um texto em colunas pode, por acaso, ter um vão no
 * mesmo lugar. Os espaços em branco de lado a lado dividem a faixa; as pontas
 * que têm os dois lados mas não são texto corrido saem das colunas.
 */
function separarFaixas(faixa: Caixa[], corte: number) {
  const linhas = emLinhas(faixa);
  const saltos = linhas.slice(1).map((l, i) => l[0].y - linhas[i][0].y);
  const limite = mediana(saltos.filter((s) => s > 4)) * 1.4;
  const partes: Caixa[][] = [];
  linhas.forEach((l, i) => {
    if (i === 0 || saltos[i - 1] > limite) partes.push([]);
    partes[partes.length - 1].push(...l);
  });
  const lado = (f: Caixa[], esq: boolean) => f.filter((c) => c.x1 <= corte + 1 === esq);
  const doisLados = (f: Caixa[]) => lado(f, true).length > 0 && lado(f, false).length > 0;
  const colunar = (f: Caixa[]) => doisLados(f) && temTextoCorrido(lado(f, true)) && temTextoCorrido(lado(f, false));

  let de = partes.findIndex(colunar);
  let ate = partes.length - 1 - [...partes].reverse().findIndex(colunar);
  if (de < 0) return { antes: [], colunas: faixa, depois: [] };
  // Ponta com um lado só é coluna mais comprida que a outra: fica.
  if (!partes.slice(0, de).some(doisLados)) de = 0;
  if (!partes.slice(ate + 1).some(doisLados)) ate = partes.length - 1;
  return { antes: partes.slice(0, de).flat(), colunas: partes.slice(de, ate + 1).flat(), depois: partes.slice(ate + 1).flat() };
}

/**
 * Procura o vão vertical entre duas colunas de TEXTO.
 *
 * Tabela sem borda também tem vão. O que diferencia é o preenchimento: em
 * coluna de texto as linhas ocupam quase toda a largura dos dois lados.
 */
function acharVao(caixas: Caixa[], linhas: Caixa[][], p: PaginaExtraida): number | null {
  const segs = caixas.filter((c) => c.segmento);
  if (segs.length < 12) return null;
  const x0 = Math.min(...segs.map((c) => c.x0));
  const x1 = Math.max(...segs.map((c) => c.x1));
  const candidatos = posicoes(segs.map((c) => c.x0)).filter((x) => x > x0 + (x1 - x0) * 0.2 && x < x0 + (x1 - x0) * 0.8);

  let melhor: { x: number; nota: number } | null = null;
  for (const x of candidatos) {
    const corte = x - 1.5;
    const livres = linhas.filter((l) => !l.some((c) => c.x0 < corte && c.x1 > corte));
    const esq = livres.flat().filter((c) => c.segmento && c.x1 <= corte);
    const dir = livres.flat().filter((c) => c.segmento && c.x0 >= corte);
    if (esq.length < 6 || dir.length < 6) continue;
    const fimEsq = Math.max(...esq.map((c) => c.x1));
    const iniDir = Math.min(...dir.map((c) => c.x0));
    const corrido = (lado: Caixa[], ini: number, fim: number) =>
      mediana(lado.map((c) => (c.x1 - c.x0) / (fim - ini))) >= 0.6 && temTextoCorrido(lado);
    const cheias = [corrido(esq, x0, fimEsq), corrido(dir, iniDir, x1)].filter(Boolean).length;
    // Com um lado de linhas curtas (código, lista, figura), só vale o vão bem no
    // meio da página: é a diagramação em duas colunas iguais.
    const larguraEsq = fimEsq - x0;
    const larguraDir = x1 - iniDir;
    const iguais = Math.abs(larguraEsq - larguraDir) < (x1 - x0) * 0.04 && livres.length >= 20 && larguraDir > p.largura * 0.3;
    const numerico = (lado: Caixa[]) => lado.filter((c) => VALOR.test(c.segmento!.texto.trim())).length > lado.length / 2;
    if (cheias < 2 && !(cheias === 1 && iguais && !numerico(esq) && !numerico(dir))) continue;
    const nota = Math.min(esq.length, dir.length);
    if (!melhor || nota > melhor.nota) melhor = { x: (fimEsq + iniDir) / 2, nota };
  }
  return melhor?.x ?? null;
}

function linearizar(linhas: Caixa[][], p: PaginaExtraida): Elemento[] {
  const saida: Elemento[] = [];
  const segs = linhas.flat().filter((c) => c.segmento);
  const esquerda = Math.min(...segs.map((c) => c.x0));
  const direita = Math.max(...segs.map((c) => c.x1));
  const comoLinha = (s: Segmento): Elemento => ({ linha: { ...s, esquerda, direita, porOcr: p.porOcr, razao: 1, corrido: false } });

  for (let i = 0; i < linhas.length; ) {
    const tabela = linhas[i][0].tabela;
    if (tabela) {
      saida.push({ tabela });
      i += 1;
      continue;
    }
    const achada = tabelaSemBorda(linhas, i);
    if (achada) {
      saida.push({ tabela: achada.tabela });
      i = achada.fim;
      continue;
    }
    // Vários segmentos na mesma linha sem formar tabela: lê da esquerda à direita.
    const [primeiro, ...outros] = linhas[i].map((c) => c.segmento!);
    const unido: Segmento = { ...primeiro, corridas: primeiro.corridas.map((c) => ({ ...c })), palavras: [...primeiro.palavras] };
    for (const s of outros) {
      acrescentar(unido, simples(" "));
      for (const c of s.corridas) acrescentar(unido, c);
      unido.x1 = Math.max(unido.x1, s.x1);
    }
    saida.push(comoLinha(unido));
    i += 1;
  }
  return saida;
}

const VALOR = /^(?:R\$|[-(]?\d[\d.,/]*\)?%?|[-–—])$/;

/**
 * Tabela sem borda: linhas seguidas cujas palavras deixam livres sempre as
 * mesmas faixas verticais. Como só importa onde NÃO há texto, funciona igual
 * para alinhamento à esquerda, à direita ou ao centro.
 */
function tabelaSemBorda(linhas: Caixa[][], inicio: number): { tabela: TabelaAchada; fim: number } | null {
  if (linhas[inicio].length < 2) return null;
  const tamanho = linhas[inicio][0].segmento!.tamanho;

  let corpo: Caixa[][] = [];
  let intervalos: Intervalo[] = [];
  for (let i = inicio; i < linhas.length; i += 1) {
    const linha = linhas[i];
    if (linha.some((c) => c.tabela)) break;
    const salto = i > inicio ? linha[0].y - linhas[i - 1][0].y : 0;
    if (salto > tamanho * 3) break;

    const tentativa = [...corpo, linha];
    const novos = colunasLivres(tentativa, tamanho * 0.4);
    if (novos.length < 2) break;
    // A linha nova não pode fundir colunas que outra linha já mostrou separadas.
    if (corpo.some((l) => colunasUsadas(l, novos).size < colunasUsadas(l, intervalos).size)) break;
    if (colunasUsadas(linha, novos).size < linha.length) break;
    const usadas = colunasUsadas(linha, novos);
    if (usadas.size === 1 && usadas.has(0)) {
      // Só a primeira coluna: ou é a continuação do texto da célula, colada na
      // linha de cima, ou já é o parágrafo depois da tabela.
      const saltos = corpo.slice(1).map((l, k) => l[0].y - corpo[k][0].y);
      if (corpo.length < 2 || salto > Math.max(...saltos) * 0.85) break;
    }
    corpo = tentativa;
    intervalos = novos;
  }

  const completas = corpo.filter((l) => colunasUsadas(l, intervalos).size >= 2);
  if (completas.length < (intervalos.length >= 3 ? 2 : 3)) return null;
  // Colunas quase sempre vazias denunciam texto solto, não tabela.
  const ocupadas = completas.reduce((s, l) => s + colunasUsadas(l, intervalos).size, 0);
  if (ocupadas / (completas.length * intervalos.length) < 0.6) return null;
  // Linha pontilhada de sumário não é tabela.
  if (completas.filter((l) => l.some((c) => /\.{4,}|_{4,}/.test(c.segmento!.texto))).length > completas.length / 2) return null;

  const saida: Corrida[][][] = [];
  for (const linha of corpo) {
    if (colunasUsadas(linha, intervalos).size > 1 || saida.length === 0) saida.push(intervalos.map(() => []));
    const destino = saida[saida.length - 1];
    const partes = intervalos.map((): Corrida[] => []);
    for (const p of palavrasDe(linha)) {
      const parte = partes[colunaDe(p, intervalos)];
      const antes = parte[parte.length - 1];
      if (antes && !/\s$/.test(antes.texto) && !/^\s/.test(p.corrida.texto) && p.vao > tamanho * 0.12) antes.texto += " ";
      juntarCorrida(parte, p.corrida);
    }
    partes.forEach((c, k) => emendarCorridas(destino[k], c, null));
  }
  return {
    fim: inicio + corpo.length,
    tabela: {
      x0: intervalos[0][0], x1: intervalos[intervalos.length - 1][1],
      y0: corpo[0][0].y - tamanho, y1: corpo[corpo.length - 1][0].y,
      linhas: saida, colunas: intervalos.map(([a]) => a),
    },
  };
}

type Intervalo = [number, number];

/** Palavras da linha, cada uma com o espaço que a separa da anterior. */
function palavrasDe(linha: Caixa[]): Array<Palavra & { vao: number }> {
  let fim = -Infinity;
  return linha.flatMap((c) => c.segmento!.palavras).map((p) => {
    const vao = p.x0 - fim;
    fim = p.x1;
    return { ...p, vao };
  });
}

const colunaDe = (p: Palavra, intervalos: Intervalo[]) =>
  Math.max(0, intervalos.findIndex(([a, b]) => p.x0 >= a - 0.5 && p.x1 <= b + 0.5));

const colunasUsadas = (linha: Caixa[], intervalos: Intervalo[]) =>
  new Set(palavrasDe(linha).map((p) => colunaDe(p, intervalos)));

/**
 * Faixas ocupadas por texto, separadas pelas que ficam livres em todas as linhas.
 *
 * Faixa livre pode ser coincidência entre palavras de um texto comum. Só vale a
 * que aparece como vão largo em metade das linhas, ou a que tem número ao lado.
 */
function colunasLivres(linhas: Caixa[][], minimo: number): Intervalo[] {
  const todas = linhas.map(palavrasDe);
  const saida: Intervalo[] = [];
  for (const p of todas.flat().sort((a, b) => a.x0 - b.x0)) {
    const u = saida[saida.length - 1];
    if (u && p.x0 <= u[1] + minimo) u[1] = Math.max(u[1], p.x1);
    else saida.push([p.x0, p.x1]);
  }
  for (let k = saida.length - 1; k > 0; k -= 1) {
    const meio = (saida[k - 1][1] + saida[k][0]) / 2;
    let dosDoisLados = 0;
    let largos = 0;
    let numericos = 0;
    linhas.forEach((linha, i) => {
      const esq = todas[i].filter((p) => p.x1 <= meio).pop();
      const dir = todas[i].find((p) => p.x0 >= meio);
      if (!esq || !dir) return;
      dosDoisLados += 1;
      if (!linha.some((c) => c.x0 < meio && c.x1 > meio)) largos += 1;
      if (VALOR.test(dir.corrida.texto.trim()) && VALOR.test(esq.corrida.texto.trim())) numericos += 1;
    });
    const vale = dosDoisLados === 0 || largos >= dosDoisLados * 0.5 || (linhas.length >= 3 && numericos >= dosDoisLados * 0.6);
    if (!vale) {
      saida[k - 1][1] = saida[k][1];
      saida.splice(k, 1);
    }
  }
  return saida;
}

/* ------------------------------------------------------------------ *
 * Títulos
 * ------------------------------------------------------------------ */

const TITULO_MAXIMO = 200;
const comLetra = (s: string) => /\p{L}/u.test(s);

/** Tamanhos de letra acima do corpo, do maior para o menor: viram níveis. */
function niveisDeTitulo(elementos: Elemento[]): number[] {
  const achados = new Set<number>();
  for (const e of elementos) {
    if (!("linha" in e)) continue;
    const l = e.linha;
    if (grande(l)) achados.add(l.razao);
  }
  const niveis: number[] = [];
  for (const t of [...achados].sort((a, b) => b - a)) {
    // Diferença menor que 6% é o mesmo nível: arredondamento do editor.
    if (niveis.length === 0 || t < niveis[niveis.length - 1] * 0.94) niveis.push(t);
  }
  return niveis;
}

function grande(l: Linha): boolean {
  return !l.corrido && l.razao >= (l.porOcr ? 1.3 : 1.14) && l.texto.length <= TITULO_MAXIMO && /\p{L}{2}/u.test(l.texto);
}

const nivelPorTamanho = (razao: number, niveis: number[]) =>
  Math.min(5, Math.max(0, niveis.findIndex((n) => razao >= n * 0.94)) + 1);

const todaEmNegrito = (corridas: Corrida[]) =>
  corridas.some((c) => c.texto.trim()) && corridas.every((c) => c.negrito || !comLetra(c.texto));

/** "CAPÍTULO I", "Seção II", "ANEXO ÚNICO", "2.1 Objetivos". */
const DIVISAO = /^(?:t[íi]tulo|cap[íi]tulo|se[çc][ãa]o|subse[çc][ãa]o|anexo|ap[êe]ndice|parte)\s+(?:[ivxlc]+|\d+|[úu]nic[oa]|[a-z])\b/i;
const NUMERADO = /^\d{1,2}(?:\.\d{1,2})*\.?\s+\p{Lu}/u;

/* ------------------------------------------------------------------ *
 * De linhas a blocos
 * ------------------------------------------------------------------ */

const SIMBOLO_DE_LISTA = /^([•●◦○▪▫■□‣⁃∙·➢➤✓✔\uF0B7\uF0A7\uF0D8\uF0FC\uF02D]|[-–—*])\s+(?=\S)/u;
const NUMERO_DE_LISTA = /^(\d{1,3})([.)])\s+(?=\S)/;
/** Começos que abrem parágrafo próprio em norma e em enumeração por letra. */
const ABRE_PARAGRAFO =
  /^(?:art(?:igo|\.)\s*\d|§+\s*\d|par[áa]grafo\s+[úu]nico|[ivxlcdm]{1,7}\s*[-–—)]\s|[a-z]\)\s)/i;
const FIM_DE_FRASE = /[.!?:;]["”’)]*\s*$/;
const PONTILHADO = /\s*(?:\.\s?){4,}\s*/;

interface Aberto {
  linhas: Linha[];
  item?: { marcador: string; x: number };
  /** Começa no alto da coluna seguinte: pode ser o resto do parágrafo anterior. */
  novaColuna?: boolean;
}

function montarBlocos(
  elementos: Elemento[],
  pagina: PaginaExtraida,
  niveis: number[],
  vocabulario: Set<string>,
): Bloco[] {
  const blocos: Bloco[] = [];
  const passo = passoEntreLinhas(elementos);
  const margensDeItem: number[] = [];
  let aberto: Aberto | null = null;

  const fechar = () => {
    if (!aberto) return;
    const corridas: Corrida[] = [];
    for (const l of aberto.linhas) emendarCorridas(corridas, l.corridas, vocabulario);
    const { item, novaColuna } = aberto;
    aberto = null;
    if (!textoDe(corridas).trim()) return;
    const ultimo = blocos[blocos.length - 1];
    if (novaColuna && ultimo && ehContinuacao(ultimo, corridas)) {
      emendarCorridas(ultimo.corridas, corridas, vocabulario);
      return;
    }
    if (item) {
      while (margensDeItem.length && item.x < margensDeItem[margensDeItem.length - 1] - 3) margensDeItem.pop();
      if (margensDeItem.length === 0 || item.x > margensDeItem[margensDeItem.length - 1] + 3) margensDeItem.push(item.x);
      blocos.push({ tipo: "item", nivel: margensDeItem.length - 1, marcador: item.marcador, corridas, pagina: pagina.numero });
    } else {
      margensDeItem.length = 0;
      blocos.push({ tipo: "paragrafo", corridas, pagina: pagina.numero });
    }
  };

  for (const [i, e] of elementos.entries()) {
    if ("tabela" in e) {
      fechar();
      margensDeItem.length = 0;
      blocos.push({ tipo: "tabela", linhas: e.tabela.linhas, colunas: e.tabela.colunas, pagina: pagina.numero });
      continue;
    }
    const linha = e.linha;
    const anterior = elementos[i - 1];
    const linhaAnterior = anterior && "linha" in anterior ? anterior.linha : null;
    const seguinte = elementos[i + 1];
    const proxima = seguinte && "linha" in seguinte ? seguinte.linha : null;

    // ---- título pelo tamanho da letra ----
    if (grande(linha)) {
      const nivel = nivelPorTamanho(linha.razao, niveis);
      const ultimo = blocos[blocos.length - 1];
      const continua =
        !aberto && ultimo?.tipo === "titulo" && ultimo.nivel === nivel && linhaAnterior &&
        Math.abs(linhaAnterior.tamanho - linha.tamanho) < 0.5 &&
        linha.y - linhaAnterior.y <= linha.tamanho * 1.6 &&
        textoDe(ultimo.corridas).length + linha.texto.length <= TITULO_MAXIMO;
      if (continua && ultimo.tipo === "titulo") emendarCorridas(ultimo.corridas, linha.corridas, vocabulario);
      else {
        fechar();
        margensDeItem.length = 0;
        blocos.push({ tipo: "titulo", nivel, corridas: linha.corridas.map((c) => ({ ...c })), pagina: pagina.numero });
      }
      continue;
    }

    // ---- item de lista ----
    const semEspaco = linha.texto.trimStart();
    const simbolo = semEspaco.match(SIMBOLO_DE_LISTA) ?? marcadorSolto(linha);
    const numero = semEspaco.match(NUMERO_DE_LISTA);

    // ---- título em negrito, do tamanho do corpo ----
    if (!simbolo && ehTituloEmNegrito(linha, linhaAnterior, proxima, passo)) {
      fechar();
      margensDeItem.length = 0;
      const nivel = Math.min(6, niveis.length + (/^\d+\.\d/.test(semEspaco) ? 2 : 1));
      blocos.push({ tipo: "titulo", nivel: Math.max(2, nivel), corridas: linha.corridas.map((c) => ({ ...c })), pagina: pagina.numero });
      continue;
    }

    if (simbolo || numero) {
      fechar();
      const prefixo = linha.texto.length - semEspaco.length + (simbolo ?? numero)![0].length;
      const semMarcador = { ...linha, corridas: cortarInicio(linha.corridas, prefixo) };
      aberto = { linhas: [semMarcador], item: { marcador: numero ? `${numero[1]}${numero[2]}` : "-", x: linha.x0 } };
      continue;
    }

    // ---- sumário: cada linha pontilhada é uma entrada ----
    if (PONTILHADO.test(linha.texto)) {
      fechar();
      const texto = linha.texto.replace(PONTILHADO, " … ").trim();
      aberto = { linhas: [{ ...linha, corridas: [simples(texto)] }], item: { marcador: "-", x: linha.x0 } };
      fechar();
      continue;
    }

    if (aberto && linhaAnterior && continuaParagrafo(aberto, linhaAnterior, linha, passo)) {
      (aberto as Aberto).linhas.push(linha);
    } else {
      fechar();
      aberto = { linhas: [linha], novaColuna: linhaAnterior !== null && linha.y < linhaAnterior.y &&
          Math.abs(linha.tamanho - linhaAnterior.tamanho) < linha.tamanho * 0.12 };
    }
  }
  fechar();
  return blocos;
}

/** O "o" que o Word usa como marcador de segundo nível, em fonte própria. */
function marcadorSolto(l: Linha): RegExpMatchArray | null {
  return l.corridas.length > 1 && l.corridas[0].texto.trim() === "o" && !l.corridas[0].link &&
    l.corridas[1].texto.length > 3 && /^\s*\p{Lu}/u.test(l.corridas[1].texto)
    ? l.corridas[0].texto.trimStart().match(/^o\s*/)
    : null;
}

/** Distância típica entre linhas do mesmo parágrafo, em múltiplos da letra. */
function passoEntreLinhas(elementos: Elemento[]): number {
  const passos: number[] = [];
  for (let i = 1; i < elementos.length; i += 1) {
    const a = elementos[i - 1];
    const b = elementos[i];
    if (!("linha" in a) || !("linha" in b)) continue;
    const r = (b.linha.y - a.linha.y) / b.linha.tamanho;
    if (r > 0.8 && r < 2.6) passos.push(r);
  }
  if (passos.length === 0) return 1.3;
  // O quartil de baixo, e não a mediana: em página cheia de títulos e listas, a
  // maioria dos passos já inclui o espaço entre parágrafos.
  return passos.sort((a, b) => a - b)[Math.floor(passos.length / 4)];
}

function continuaParagrafo(aberto: Aberto, anterior: Linha, linha: Linha, passo: number): boolean {
  const salto = (linha.y - anterior.y) / linha.tamanho;
  if (salto <= 0 || salto > passo * 1.3 + 0.05) return false;
  if (Math.abs(linha.tamanho - anterior.tamanho) > linha.tamanho * (linha.porOcr ? 0.5 : 0.12)) return false;
  if (ABRE_PARAGRAFO.test(linha.texto.trim())) return false;

  const util = linha.direita - linha.esquerda;
  const sobra = (l: Linha) => l.direita - l.x1;

  if (aberto.item) {
    // Texto que volta para a margem do marcador, depois de linha curta e
    // encerrada, já é o parágrafo seguinte.
    if (linha.x0 <= aberto.item.x + 1 && sobra(anterior) > util * 0.1 && FIM_DE_FRASE.test(anterior.texto)) return false;
    return true;
  }
  // Recuo de primeira linha.
  const primeira = aberto.linhas[0];
  const margem = aberto.linhas.length > 1 ? anterior.x0 : linha.esquerda;
  const centrada = Math.abs(linha.x0 - linha.esquerda - (linha.direita - linha.x1)) < linha.tamanho && linha.x0 - linha.esquerda > linha.tamanho;
  if (!centrada && linha.x0 - margem > linha.tamanho * 1.2 && linha.x0 > anterior.x0 + linha.tamanho) return false;
  // Linhas centralizadas curtas (assinatura, epígrafe) ficam cada uma na sua.
  if (centrada && sobra(anterior) > util * 0.15) return false;
  // A linha anterior acabou antes da margem: parágrafo encerrado. A palavra
  // seguinte teria cabido ali.
  const palavra = linha.texto.trim().split(/\s+/)[0] ?? "";
  const larguraPalavra = palavra.length * linha.tamanho * 0.55;
  if (sobra(anterior) > Math.max(util * 0.12, larguraPalavra * 1.6) &&
      (FIM_DE_FRASE.test(anterior.texto) || (/^\p{Lu}/u.test(palavra) && sobra(anterior) > util * 0.3))) return false;
  // Rótulo em negrito seguido de texto comum, na mesma margem, continua junto.
  return primeira !== undefined;
}

function ehTituloEmNegrito(l: Linha, anterior: Linha | null, proxima: Linha | null, passo: number): boolean {
  const texto = l.texto.trim();
  if (l.porOcr || !todaEmNegrito(l.corridas) || texto.length > 120 || !/\p{L}{2}/u.test(texto)) return false;
  if (/[.;,:]$/.test(texto)) return false;
  // Linha seguinte também em negrito e colada: é um parágrafo destacado.
  const colada = (a: Linha, b: Linha) => (b.y - a.y) / b.tamanho <= passo * 1.3 + 0.05;
  if (proxima && colada(l, proxima) && todaEmNegrito(proxima.corridas) && !DIVISAO.test(texto)) return false;
  if (anterior && colada(anterior, l) && todaEmNegrito(anterior.corridas) && !DIVISAO.test(anterior.texto.trim())) return false;
  if (DIVISAO.test(texto) || NUMERADO.test(texto)) return true;
  if (!proxima) return false;
  // Nome em negrito com o cargo logo abaixo é assinatura, não título: o que
  // vem depois de um título é texto corrido.
  const larga = proxima.x1 - proxima.x0 > (proxima.direita - proxima.esquerda) * 0.5;
  return larga || !colada(l, proxima);
}

function cortarInicio(corridas: Corrida[], n: number): Corrida[] {
  const saida: Corrida[] = [];
  for (const c of corridas) {
    if (n >= c.texto.length) {
      n -= c.texto.length;
      continue;
    }
    saida.push({ ...c, texto: c.texto.slice(n) });
    n = 0;
  }
  return saida;
}

/* ------------------------------------------------------------------ *
 * Emendas: linha com linha e página com página
 * ------------------------------------------------------------------ */

/** Acrescenta uma linha à anterior, resolvendo espaço e hífen de quebra. */
export function emendarCorridas(destino: Corrida[], novas: Corrida[], vocabulario: Set<string> | null): void {
  if (novas.length === 0) return;
  const u = destino[destino.length - 1];
  const inicio = novas[0].texto.trimStart();
  if (u && inicio) {
    u.texto = u.texto.trimEnd();
    if (u.texto.endsWith("\u00AD")) u.texto = u.texto.slice(0, -1);
    else if (/\p{Ll}-$/u.test(u.texto) && /^\p{Ll}/u.test(inicio)) {
      const antes = u.texto.match(/([\p{L}-]+)-$/u)?.[1] ?? "";
      const depois = inicio.match(/^[\p{L}-]+/u)?.[0] ?? "";
      if (!hifenEhDaPalavra(antes, depois, vocabulario)) u.texto = u.texto.slice(0, -1);
    } else if (!/[-/]$/.test(u.texto) || /\s-$/.test(u.texto)) u.texto += " ";
  }
  novas.forEach((c, i) => juntarCorrida(destino, i === 0 ? { ...c, texto: c.texto.trimStart() } : c));
}

/**
 * "encaminhou-|se" mantém o hífen; "informa-|ção" não.
 *
 * Primeiro vale o que o próprio documento escreve por extenso em outro lugar.
 */
export function hifenEhDaPalavra(antes: string, depois: string, vocabulario: Set<string> | null): boolean {
  const a = antes.toLowerCase();
  const d = depois.toLowerCase();
  if (vocabulario?.has(`${a}-${d}`)) return true;
  if (vocabulario?.has(a + d)) return false;
  if (d === "se") return a.length >= 4 && !/[áéíóúâêô]/.test(a.slice(0, -1)) && /(?:[aeuêá]|[aei]r|m)$/.test(a);
  if (/^lhes?$/.test(d)) return /(?:[oei]u|[aei]r|am|em)$/.test(a);
  return /^(?:ex|vice|pós|pré|pró|recém|não|sub|sem)$/.test(a);
}

type ComTexto = Exclude<Bloco, { tipo: "tabela" }>;

/** O parágrafo foi interrompido por uma quebra de coluna ou de página? */
function ehContinuacao(ultimo: Bloco, corridas: Corrida[]): ultimo is ComTexto {
  if (ultimo.tipo !== "paragrafo" && ultimo.tipo !== "item") return false;
  const texto = textoDe(corridas).trim();
  return !FIM_DE_FRASE.test(textoDe(ultimo.corridas)) && /^[\p{Ll}(]/u.test(texto) && !ABRE_PARAGRAFO.test(texto);
}

/** Junta os blocos da página aos anteriores, costurando o que ela partiu ao meio. */
function emendar(blocos: Bloco[], novos: Bloco[], vocabulario: Set<string>): void {
  const ultimo = blocos[blocos.length - 1];
  const primeiro = novos[0];
  if (ultimo && primeiro) {
    if (primeiro.tipo === "paragrafo" && ehContinuacao(ultimo, primeiro.corridas)) {
      emendarCorridas(ultimo.corridas, primeiro.corridas, vocabulario);
      novos = novos.slice(1);
    } else if (
      ultimo.tipo === "tabela" && primeiro.tipo === "tabela" &&
      ultimo.colunas.length === primeiro.colunas.length &&
      ultimo.colunas.every((x, i) => Math.abs(x - primeiro.colunas[i]) < 6)
    ) {
      const cabecalho = JSON.stringify(ultimo.linhas[0].map(textoDe));
      const repete = JSON.stringify(primeiro.linhas[0].map(textoDe)) === cabecalho;
      ultimo.linhas.push(...(repete ? primeiro.linhas.slice(1) : primeiro.linhas));
      novos = novos.slice(1);
    }
  }
  blocos.push(...novos);
}
