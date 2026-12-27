/**
 * Lê o PDF inteiro para a conversão, recorrendo ao OCR onde não há texto.
 *
 * Separa a parte cara (ler e reconhecer) da barata (estruturar e escrever):
 * mudar uma opção na tela refaz só a segunda, sem repetir o OCR.
 */

import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import type { ProgressoCallback } from "@/types/ferramentas";
import { conferirCancelamento } from "../juntar";
import { criarReconhecedor, ocrDisponivel, type PalavraOcr } from "../ocr";
import type { LinhaDaImagem } from "../linhasDaImagem";
import { DPI_PADRAO, MAX_PAGINAS_OCR } from "../tesseract";
import { estruturar } from "./estruturar";
import { extrairPagina, limparTexto } from "./extrair";
import { gerarMarkdown } from "./gerar";
import type { PaginaExtraida, Trecho } from "./tipos";

export interface OpcoesLeitura {
  usarOcr: boolean;
  aoProgredir?: ProgressoCallback;
  cancelado?: () => boolean;
}

export interface Leitura {
  paginas: PaginaExtraida[];
  /** Páginas lidas por reconhecimento de imagem. */
  reconhecidas: number[];
  /** Páginas que ficaram sem texto, para avisar em vez de sumir com elas. */
  semTexto: number[];
  /** Páginas que precisavam de OCR e não o tiveram: o texto delas está incompleto. */
  naoLidas: number[];
  /** Palavras que o OCR leu com pouca certeza. */
  duvidosas: number;
}

/** Abaixo disto é mancha ou borda de digitalização, não palavra. */
const CONFIANCA_MINIMA = 30;
const CONFIANCA_LINHA = 50;
const CONFIANCA_BOA = 75;

/**
 * O texto do arquivo dá conta do que se vê na página?
 *
 * O terceiro caso é o traiçoeiro: folha digitalizada com carimbo, numeração ou
 * assinatura eletrônica em texto. Há texto, mas o documento está na imagem.
 */
export function precisaDeOcr(p: PaginaExtraida): boolean {
  const letras = p.trechos.reduce((s, t) => s + t.texto.trim().length, 0) + p.deLado.join("").length;
  if (p.ilegivel) return true;
  if (letras <= 2) return p.imagem > 0.01 || p.desenhos > 40;
  return p.imagem > 0.5 && letras < 400;
}

export async function lerDocumento(
  pdfjs: Pick<typeof import("pdfjs-dist"), "OPS" | "Util">,
  doc: PDFDocumentProxy,
  opcoes: OpcoesLeitura,
): Promise<Leitura> {
  const { usarOcr, aoProgredir, cancelado } = opcoes;
  const leitura: Leitura = { paginas: [], reconhecidas: [], semTexto: [], naoLidas: [], duvidosas: 0 };
  const podeOcr = usarOcr && ocrDisponivel();
  const reconhecedor = criarReconhecedor();

  try {
    for (let n = 1; n <= doc.numPages; n += 1) {
      conferirCancelamento(cancelado);
      aoProgredir?.(n - 1, doc.numPages);
      const pagina = await doc.getPage(n);
      let extraida = await extrairPagina(pdfjs, pagina);

      if (precisaDeOcr(extraida)) {
        if (podeOcr && leitura.reconhecidas.length < MAX_PAGINAS_OCR) {
          const lido = await reconhecedor.reconhecer(pagina, DPI_PADRAO, cancelado);
          const lida = daImagem(extraida, pagina, lido);
          leitura.duvidosas += lida.duvidosas;
          extraida = lida.pagina;
          leitura.reconhecidas.push(n);
        } else leitura.naoLidas.push(n);
      }
      if (extraida.trechos.length === 0) leitura.semTexto.push(n);
      leitura.paginas.push(extraida);
      pagina.cleanup();
    }
    aoProgredir?.(doc.numPages, doc.numPages);
  } finally {
    await reconhecedor.encerrar();
  }
  return leitura;
}

interface LidoDaImagem {
  palavras: PalavraOcr[];
  horizontais: LinhaDaImagem[];
  verticais: LinhaDaImagem[];
  largura: number;
}

/** O "@" costuma ser lido como "(D" ou "©", o que esconderia o e-mail da busca. */
const arroba = (t: string) => t.replace(/^([\w.+-]{2,})(?:\([DdQ]|[©®])([\w-]+(?:\.[\w-]+)+)/, "$1@$2");

/** Trocas que o OCR faz sempre nos sinais de norma, no começo da linha. */
function corrigirInicio(linha: PalavraOcr[]): void {
  linha.forEach((p, i) => {
    // "CAPÍTULO |" é "CAPÍTULO I".
    if (/^[|l1]{1,3}$/.test(p.texto) && /^(?:cap[íi]tulo|t[íi]tulo|(?:sub)?se[çc][ãa]o|anexo|livro)$/i.test(linha[i - 1]?.texto ?? "")) {
      p.texto = "I".repeat(p.texto.length);
    }
  });
  const [a, b] = linha;
  if (!a || !b) return;
  if (/^[8$S&5]$/.test(a.texto) && /^\d{1,2}[º°.]/.test(b.texto)) a.texto = "§";
  // "Il -" é "II -": o que vem antes do travessão de um inciso é algarismo romano.
  if (/^[-–—]$/.test(b.texto) && /^[Il1|]{1,3}$/.test(a.texto)) a.texto = "I".repeat(a.texto.length);
  // Bolinha de lista lida como letra: isolada, afastada, antes de maiúscula.
  const vao = b.x0 - a.x1;
  const altura = a.linha?.altura ?? b.y1 - b.y0;
  if (/^[eo0ºo°¢*+«».·•-]$/i.test(a.texto) && /^\p{Lu}/u.test(b.texto) && vao > altura * 0.4) a.texto = "•";
}

/** Palavras do OCR no mesmo formato do texto extraído. */
export function daImagem(base: PaginaExtraida, pagina: Pick<PDFPageProxy, "getViewport">, lido: LidoDaImagem) {
  const { width, height } = pagina.getViewport({ scale: 1 });
  const escala = width / lido.largura;
  let duvidosas = 0;
  const trechos: Trecho[] = [];

  const linhas = new Map<unknown, PalavraOcr[]>();
  for (const p of lido.palavras) {
    const chave = p.linha ?? p;
    linhas.set(chave, [...(linhas.get(chave) ?? []), { ...p, texto: arroba(limparTexto(p.texto).trim()) }]);
  }
  for (const linha of linhas.values()) {
    corrigirInicio(linha);
    // Linha em que nada foi lido com segurança é sujeira da digitalização.
    if (!linha.some((p) => /[\p{L}\p{N}]/u.test(p.texto) && p.confianca >= CONFIANCA_LINHA)) continue;
    for (const p of linha) {
      if (!p.texto || /^[|_[\]]+$/.test(p.texto)) continue;
      const sinal = /^(?:§|•|I{1,3})$/.test(p.texto);
      if (p.confianca < CONFIANCA_MINIMA && !sinal) {
        // Havia uma palavra ali: marcar é melhor do que sumir com ela sem avisar.
        if (!/[\p{L}\p{N}]{2}/u.test(p.texto)) continue;
        p.texto = "[ilegível]";
      }
      if (p.confianca < CONFIANCA_BOA && !sinal) duvidosas += 1;
      trechos.push({
        // O OCR já separou as palavras: o espaço não depende da distância.
        texto: `${p.texto} `,
        x: p.x0 * escala,
        y: (p.linha?.base ?? p.y1) * escala,
        largura: (p.x1 - p.x0) * escala,
        tamanho: Math.max(4, (p.linha?.altura ?? p.y1 - p.y0) * escala),
        negrito: false,
        italico: false,
      });
    }
  }
  const regua = (l: LinhaDaImagem) => ({ x0: l.x0 * escala, y0: l.y0 * escala, x1: l.x1 * escala, y1: l.y1 * escala });
  return {
    duvidosas,
    pagina: {
      ...base, largura: width, altura: height, trechos, deLado: [], porOcr: true, ilegivel: false,
      horizontais: lido.horizontais.map(regua), verticais: lido.verticais.map(regua),
    } satisfies PaginaExtraida,
  };
}

export interface OpcoesMarkdown {
  removerRepetidos: boolean;
  marcarPaginas: boolean;
}

export function paraMarkdown(leitura: Leitura, opcoes: OpcoesMarkdown): { markdown: string; removidos: string[] } {
  const { blocos, removidos } = estruturar(leitura.paginas, opcoes);
  return { markdown: gerarMarkdown(blocos, opcoes), removidos };
}
