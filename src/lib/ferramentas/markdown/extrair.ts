/**
 * Lê uma página do PDF: texto posicionado, estilo, links e linhas desenhadas.
 *
 * Recebe o módulo do pdf.js por parâmetro para rodar igual no navegador e nos
 * testes em Node, que usam compilações diferentes da mesma biblioteca.
 */

import type { PDFPageProxy } from "pdfjs-dist";
import type { PaginaExtraida, Regua, Trecho } from "./tipos";

type PdfJs = Pick<typeof import("pdfjs-dist"), "OPS" | "Util">;
type Matriz = number[];

const LIGATURAS: Record<string, string> = {
  "\uFB00": "ff", "\uFB01": "fi", "\uFB02": "fl", "\uFB03": "ffi", "\uFB04": "ffl",
};

/** Troca ligaturas e espaços especiais e tira caracteres de controle. */
export function limparTexto(texto: string): string {
  return texto
    .replace(/[\uFB00-\uFB04]/g, (c) => LIGATURAS[c])
    .replace(/[\u00A0\u2000-\u200A\u202F\t]/g, " ")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/[\u200B-\u200F\u2028-\u202E\uFEFF]/g, "");
}

/**
 * A camada de texto está corrompida?
 *
 * Acontece quando a fonte foi embutida sem a tabela que liga desenho a letra: a
 * página parece perfeita e o texto copiado sai como `! % &`. O sinal é o excesso
 * de caracteres inválidos, ou de símbolos onde deveria haver letras e números.
 */
export function pareceIlegivel(texto: string): boolean {
  const visivel = texto.replace(/\s/g, "");
  if (visivel.length < 20) return false;
  // eslint-disable-next-line no-control-regex
  const invalidos = visivel.match(/[\u0000-\u0008\u000E-\u001F\u007F-\u009F\uE000-\uF8FF\uFFFD]/g)?.length ?? 0;
  if (invalidos > visivel.length * 0.15) return true;
  const uteis = visivel.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
  // Linhas de preenchimento (.... ____) são símbolos legítimos em formulário.
  const preenchimento = visivel.match(/[._\-–—…*|•]/g)?.length ?? 0;
  return uteis < (visivel.length - preenchimento) * 0.6;
}

interface FonteDoPdfJs {
  name?: string;
  bold?: boolean;
  black?: boolean;
  italic?: boolean;
}

function lerFonte(pagina: PDFPageProxy, id: string): FonteDoPdfJs {
  try {
    // `get` lança quando a fonte não foi carregada: sem estilo, mas com texto.
    return pagina.commonObjs.has(id) ? (pagina.commonObjs.get(id) as FonteDoPdfJs) : {};
  } catch {
    return {};
  }
}

export async function extrairPagina(pdfjs: PdfJs, pagina: PDFPageProxy): Promise<PaginaExtraida> {
  const viewport = pagina.getViewport({ scale: 1 });
  // A lista de operações vem ANTES do texto ser interpretado: é ela que faz o
  // pdf.js carregar as fontes, e o nome da fonte é o que diz se há negrito.
  const operacoes = await pagina.getOperatorList();
  // Com o conteúdo marcado, o pdf.js não cola o texto de células vizinhas em
  // documento com acessibilidade, que é o que o Word e o Chrome geram.
  const conteudo = await pagina.getTextContent({ includeMarkedContent: true });
  const links = await lerLinks(pagina, viewport.transform);

  interface Bruto extends Trecho { angulo: number; alturaY: number }
  const brutos: Bruto[] = [];
  let cru = "";

  for (const item of conteudo.items) {
    if (!("str" in item)) continue;
    cru += item.str;
    const texto = limparTexto(item.str);
    if (!texto.trim()) continue;

    const m = pdfjs.Util.transform(viewport.transform, item.transform) as Matriz;
    const tamanho = Math.hypot(m[2], m[3]) || item.height || 1;
    const angulo = (Math.round((Math.atan2(m[1], m[0]) * 180) / Math.PI / 90) * 90 + 360) % 360;
    const fonte = lerFonte(pagina, item.fontName);
    const nome = fonte.name ?? "";

    const negrito = Boolean(fonte.bold || fonte.black) || /bold|black|heavy|semibold|demi/i.test(nome);
    const italico = Boolean(fonte.italic) || /italic|oblique/i.test(nome);
    const rad = Math.atan2(m[1], m[0]);
    for (const p of emPalavras(texto, item.width)) {
      brutos.push({
        texto: p.texto,
        x: m[4] + Math.cos(rad) * p.inicio,
        y: m[5] + Math.sin(rad) * p.inicio,
        alturaY: m[5],
        largura: p.largura,
        tamanho, angulo, negrito, italico,
      });
    }
  }

  // Página inteira de lado (paisagem digitada em retrato): gira o sistema de
  // coordenadas para o texto dominante ficar na horizontal.
  const pesos = new Map<number, number>();
  for (const b of brutos) pesos.set(b.angulo, (pesos.get(b.angulo) ?? 0) + b.texto.length);
  const dominante = [...pesos.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;

  const { width, height } = viewport;
  const girar = (x: number, y: number): [number, number] => {
    if (dominante === 90) return [y, width - x];
    if (dominante === 180) return [width - x, height - y];
    if (dominante === 270) return [height - y, x];
    return [x, y];
  };

  const trechos: Trecho[] = [];
  const deLado: string[] = [];
  for (const b of brutos) {
    if (b.angulo !== dominante) {
      deLado.push(b.texto.trim());
      continue;
    }
    const link = links.find(
      (l) => b.alturaY >= l.y0 - 1 && b.alturaY <= l.y1 + 1 &&
        Math.min(b.x + b.largura, l.x1) - Math.max(b.x, l.x0) > b.largura * 0.6,
    )?.url;
    const [x, y] = girar(b.x, b.y);
    trechos.push({
      texto: b.texto, x, y, largura: b.largura, tamanho: b.tamanho,
      negrito: b.negrito, italico: b.italico, ...(link ? { link } : {}),
    });
  }

  const { reguas, marcas, areaDeImagem, desenhos } = lerDesenhos(pdfjs, operacoes, viewport.transform);
  if (dominante === 0) trechos.push(...marcadoresDesenhados(marcas, trechos));
  const horizontais: Regua[] = [];
  const verticais: Regua[] = [];
  for (const r of reguas) {
    const [ax, ay] = girar(r.x0, r.y0);
    const [bx, by] = girar(r.x1, r.y1);
    const g = { x0: Math.min(ax, bx), y0: Math.min(ay, by), x1: Math.max(ax, bx), y1: Math.max(ay, by) };
    if (g.x1 - g.x0 >= g.y1 - g.y0) horizontais.push(g);
    else verticais.push(g);
  }

  const deitada = dominante === 90 || dominante === 270;
  return {
    numero: pagina.pageNumber,
    largura: deitada ? height : width,
    altura: deitada ? width : height,
    trechos,
    horizontais,
    verticais,
    deLado: juntarDeLado(deLado),
    porOcr: false,
    imagem: Math.min(1, areaDeImagem / (width * height)),
    desenhos,
    ilegivel: pareceIlegivel(cru),
  };
}

/** Larguras relativas aproximadas, só para repartir a largura real do trecho. */
function peso(c: string): number {
  if (/[iljtfrI.,;:'|!()[\]\s-]/.test(c)) return 0.3;
  if (/[mwMW@%—]/.test(c)) return 0.85;
  if (/\p{Lu}/u.test(c)) return 0.68;
  return 0.5;
}

/**
 * Reparte um trecho em palavras.
 *
 * O pdf.js junta num item só tudo o que está próximo na linha, inclusive o
 * conteúdo de duas células vizinhas de uma tabela apertada. Só palavra a
 * palavra dá para saber de que lado da borda, ou do link, cada uma está. A
 * posição é estimada, com erro de poucos pontos; a do trecho inteiro é exata.
 */
export function emPalavras(texto: string, largura: number) {
  const letras = [...texto];
  const total = letras.reduce((s, c) => s + peso(c), 0) || 1;
  const saida: Array<{ texto: string; inicio: number; largura: number }> = [];
  let x = 0;
  for (const parte of texto.match(/^\s*\S+\s*|\S+\s*/g) ?? []) {
    const medir = (s: string) => ([...s].reduce((a, c) => a + peso(c), 0) / total) * largura;
    const antes = medir(parte.match(/^\s*/)![0]);
    // O espaço continua no texto, para a linha ser remontada sem adivinhação.
    saida.push({ texto: parte, inicio: x + antes, largura: medir(parte.trim()) });
    x += medir(parte);
  }
  return saida;
}

interface Marca { x0: number; x1: number; y: number; lado: number }

/**
 * Marcador de lista desenhado como figura, e não como letra: é o que o Chrome
 * faz com a bolinha. Só conta se for a primeira coisa da linha, logo antes do texto.
 */
function marcadoresDesenhados(marcas: Marca[], trechos: Trecho[]): Trecho[] {
  const saida: Trecho[] = [];
  if (marcas.length > 500) return saida;
  for (const m of marcas) {
    const naLinha = trechos.filter((t) => t.y - m.y > 0 && t.y - m.y < t.tamanho * 0.7 && m.lado < t.tamanho * 0.65);
    const depois = naLinha.filter((t) => t.x >= m.x1 - 0.5 && t.x - m.x1 < t.tamanho * 2.5);
    const antes = naLinha.some((t) => t.x < m.x0 && m.x0 - t.x - t.largura < t.tamanho * 4);
    if (depois.length === 0 || antes) continue;
    const { y, tamanho } = depois[0];
    if (saida.some((s) => Math.abs(s.x - m.x0) < 2 && Math.abs(s.y - y) < 2)) continue;
    saida.push({ texto: "• ", x: m.x0, y, largura: m.x1 - m.x0, tamanho, negrito: false, italico: false });
  }
  return saida;
}

/** Texto vertical às vezes vem letra a letra; junto, ao menos continua legível. */
function juntarDeLado(partes: string[]): string[] {
  if (partes.length === 0) return [];
  const soltas = partes.every((p) => p.length <= 2);
  return [partes.join(soltas ? "" : " ")];
}

async function lerLinks(pagina: PDFPageProxy, vt: Matriz) {
  const saida: Array<{ x0: number; y0: number; x1: number; y1: number; url: string }> = [];
  for (const a of await pagina.getAnnotations()) {
    // Só endereço da web: outros esquemas não fazem sentido num texto exportado.
    if (a.subtype !== "Link" || typeof a.url !== "string" || !/^https?:/i.test(a.url)) continue;
    const [ax, ay] = aplicar(vt, a.rect[0], a.rect[1]);
    const [bx, by] = aplicar(vt, a.rect[2], a.rect[3]);
    saida.push({ x0: Math.min(ax, bx), y0: Math.min(ay, by), x1: Math.max(ax, bx), y1: Math.max(ay, by), url: a.url });
  }
  return saida;
}

function aplicar(m: Matriz, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** Mais fino que isto, um retângulo preenchido é uma linha. */
const ESPESSURA_DE_LINHA = 2.5;
/** Mais curto que isto é detalhe de desenho, não borda de célula. */
const COMPRIMENTO_MINIMO = 6;

/**
 * Procura linhas retas e imagens na lista de operações.
 *
 * O caminho do pdf.js é uma sequência plana: 0 = mover, 1 = reta, 2 = curva
 * cúbica, 3 = curva quadrática, 4 = fechar. Editores desenham borda de tabela
 * tanto como reta traçada quanto como retângulo finíssimo preenchido, e por
 * isso as duas formas contam.
 */
function lerDesenhos(
  pdfjs: PdfJs,
  lista: { fnArray: number[]; argsArray: unknown[] },
  vt: Matriz,
): { reguas: Regua[]; marcas: Marca[]; areaDeImagem: number; desenhos: number } {
  const { OPS, Util } = pdfjs;
  const reguas: Regua[] = [];
  const marcas: Marca[] = [];
  let areaDeImagem = 0;
  let desenhos = 0;
  let ctm: Matriz = vt;
  const pilha: Matriz[] = [];

  const TRACA = new Set<number>([
    OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke,
  ]);
  const PREENCHE = new Set<number>([OPS.fill, OPS.eoFill]);
  const IMAGENS = new Set<number>([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject]);

  const reta = (a: [number, number], b: [number, number]) => {
    const dx = Math.abs(a[0] - b[0]);
    const dy = Math.abs(a[1] - b[1]);
    if (Math.max(dx, dy) < COMPRIMENTO_MINIMO || Math.min(dx, dy) > 1) return;
    reguas.push({ x0: Math.min(a[0], b[0]), y0: Math.min(a[1], b[1]), x1: Math.max(a[0], b[0]), y1: Math.max(a[1], b[1]) });
  };

  for (let i = 0; i < lista.fnArray.length; i += 1) {
    const op = lista.fnArray[i];
    const args = lista.argsArray[i] as unknown[];
    if (op === OPS.save) pilha.push(ctm);
    else if (op === OPS.restore) ctm = pilha.pop() ?? vt;
    else if (op === OPS.transform) ctm = Util.transform(ctm, args as Matriz);
    else if (op === OPS.paintFormXObjectBegin) {
      pilha.push(ctm);
      if (Array.isArray(args?.[0])) ctm = Util.transform(ctm, args[0] as Matriz);
    } else if (op === OPS.paintFormXObjectEnd) ctm = pilha.pop() ?? vt;
    else if (IMAGENS.has(op)) areaDeImagem += Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2]);
    else if (op === OPS.constructPath) {
      const pintura = args[0] as number;
      const traca = TRACA.has(pintura);
      if (!traca && !PREENCHE.has(pintura)) continue;
      if (!traca) desenhos += 1;
      const dados = (args[1] as ArrayLike<number>[] | null)?.[0];
      if (!dados) continue;

      let pontos: Array<[number, number]> = [];
      let temCurva = false;
      const fechar = (fechado: boolean) => {
        const xs = pontos.map((p) => p[0]);
        const ys = pontos.map((p) => p[1]);
        const cx: [number, number] = [Math.min(...xs), Math.max(...xs)];
        const cy: [number, number] = [Math.min(...ys), Math.max(...ys)];
        const w = cx[1] - cx[0];
        const h = cy[1] - cy[0];
        if (pontos.length >= 2 && w >= 1.5 && w <= 8 && Math.abs(w - h) < 1) {
          marcas.push({ x0: cx[0], x1: cx[1], y: (cy[0] + cy[1]) / 2, lado: w });
        } else if (pontos.length >= 2 && !temCurva) {
          if (h <= ESPESSURA_DE_LINHA && w > h) {
            const y = (cy[0] + cy[1]) / 2;
            reta([cx[0], y], [cx[1], y]);
          } else if (w <= ESPESSURA_DE_LINHA && h > w) {
            const x = (cx[0] + cx[1]) / 2;
            reta([x, cy[0]], [x, cy[1]]);
          } else if (traca) {
            for (let k = 1; k < pontos.length; k += 1) reta(pontos[k - 1], pontos[k]);
            if (fechado) reta(pontos[pontos.length - 1], pontos[0]);
          }
        }
        pontos = [];
        temCurva = false;
      };

      for (let k = 0; k < dados.length; ) {
        const cod = dados[k];
        k += 1;
        if (cod === 0) {
          fechar(false);
          pontos.push(aplicar(ctm, dados[k], dados[k + 1]));
          k += 2;
        } else if (cod === 1) {
          pontos.push(aplicar(ctm, dados[k], dados[k + 1]));
          k += 2;
        } else if (cod === 2 || cod === 3) {
          temCurva = true;
          k += cod === 2 ? 6 : 4;
          pontos.push(aplicar(ctm, dados[k - 2], dados[k - 1]));
        } else if (cod === 4) {
          fechar(true);
        } else break;
      }
      fechar(false);
    }
  }
  return { reguas, marcas, areaDeImagem, desenhos };
}
