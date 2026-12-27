/**
 * Uso sem internet: guarda no navegador os arquivos do PRÓPRIO SITE.
 *
 * Só entra no cache o que está na lista gerada pelo build. Documento do usuário
 * nunca passa por aqui: ele é aberto direto do disco pela página.
 *
 * Cada arquivo é guardado com o hash do conteúdo. Assim uma versão nova baixa só
 * o que mudou, e uma instalação interrompida continua de onde parou.
 */

declare const LISTA_DE_ARQUIVOS: Record<string, string>;

const sw = self as unknown as ServiceWorkerGlobalScope;
const CACHE = "ferramentas-pdf";
const RAIZ = sw.registration.scope;
const chave = (caminho: string) => `${RAIZ}${caminho}?h=${LISTA_DE_ARQUIVOS[caminho]}`;

async function hashDe(dados: ArrayBuffer): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", dados));
  return [...h].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
}

async function guardarTudo() {
  const cache = await caches.open(CACHE);
  const fila = Object.keys(LISTA_DE_ARQUIVOS);
  const trabalhar = async () => {
    for (let caminho = fila.shift(); caminho; caminho = fila.shift()) {
      if (await cache.match(chave(caminho))) continue;
      const r = await fetch(RAIZ + caminho, { cache: "no-cache" });
      const dados = await r.arrayBuffer();
      // Publicação em andamento pode servir arquivo de outra versão. Misturar
      // versões quebraria o site: desiste, e o navegador tenta na próxima visita.
      if (!r.ok || (await hashDe(dados)) !== LISTA_DE_ARQUIVOS[caminho]) throw new Error(`arquivo divergente: ${caminho}`);
      await cache.put(chave(caminho), new Response(dados, { headers: { "content-type": r.headers.get("content-type") ?? "" } }));
    }
  };
  await Promise.all(Array.from({ length: 6 }, trabalhar));
}

async function limparAntigos() {
  const cache = await caches.open(CACHE);
  const atuais = new Set(Object.keys(LISTA_DE_ARQUIVOS).map(chave));
  for (const r of await cache.keys()) if (!atuais.has(r.url)) await cache.delete(r);
}

sw.addEventListener("install", (e) => e.waitUntil(guardarTudo()));
sw.addEventListener("activate", (e) => e.waitUntil(limparAntigos().then(() => sw.clients.claim())));

// A versão nova espera: só assume quando o usuário pede ou fecha todas as abas.
sw.addEventListener("message", (e) => {
  if (e.data === "atualizar") void sw.skipWaiting();
});

sw.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || !url.href.startsWith(RAIZ)) return;
  const caminho = decodeURIComponent((url.origin + url.pathname).slice(RAIZ.length)) || "index.html";
  if (!Object.hasOwn(LISTA_DE_ARQUIVOS, caminho)) return;
  e.respondWith(caches.open(CACHE).then((c) => c.match(chave(caminho))).then((r) => r ?? fetch(e.request)));
});
