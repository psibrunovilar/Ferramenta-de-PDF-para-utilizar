# Ferramentas de PDF

**Site: https://psibrunovilar.github.io/Ferramenta-de-PDF-para-utilizar/**

Site com dez ferramentas de PDF que funcionam em qualquer computador, sem
instalação. **O documento é processado no navegador e não é enviado a servidor
nenhum.**

| Ferramenta | O que faz |
|---|---|
| Tarjar | Suprime CPF, e-mail e outros dados, retirando o texto do arquivo |
| Juntar | Une vários PDFs na ordem escolhida |
| Comprimir | Reduz o tamanho do arquivo |
| Dividir | Separa por intervalos, quantidade de páginas ou tamanho |
| Organizar | Reordena, gira e remove páginas |
| Imagem para PDF | Converte JPG e PNG em um PDF |
| Numerar páginas | Insere numeração na posição escolhida |
| OCR | Torna pesquisável um PDF digitalizado, em português |
| PDF para Markdown | Converte em texto estruturado, com títulos, listas e tabelas, para conferir e editar ao lado do original |
| Conferir PDF/A | Aponta por que um PDF não é aceito como PDF/A |

A tarja automática é um apoio: confira sempre o documento antes de divulgá-lo.
A conversão para Markdown também deve ser conferida, sobretudo em tabelas
complexas e em documentos digitalizados. Figuras não são convertidas.

Depois da primeira visita, o site abre também sem internet: o navegador guarda
os arquivos do site (cerca de 10 MB), nunca os documentos.

## Situação

- [x] Fase 1: as nove ferramentas como site
- [x] Fase 2: PDF para Markdown
- [x] Fase 3: publicação e uso sem conexão

## Desenvolvimento

Requer Node.js 22 ou mais recente.

```bash
npm install
npm run build
npm run verificar
```

O build grava em `dist/` o site pronto para qualquer hospedagem de arquivos
estáticos. `npm run verificar:navegador` testa as dez ferramentas em um
Chromium de verdade e exige o Playwright instalado.

- `publico/`: página, estilos e logo
- `src/lib/`: núcleo que processa os PDFs
- `src/ui/`: interface
- `tests/`: verificações

Cada mudança na `main` é testada e publicada no GitHub Pages por
`.github/workflows/publicar.yml`.

## Licença

[AGPL-3.0](LICENSE). Derivado do [SEI Pro](https://github.com/SEI-Pro/sei-pro);
ver [CREDITOS.md](CREDITOS.md). Quem publicar uma versão modificada deve
oferecer o código-fonte dela aos usuários.
