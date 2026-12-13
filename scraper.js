const { chromium } = require('playwright');

const SB_HOST = ["yokafrnlbdjcafsueicj", "supabase", "co"].join(".");
const SB_URL = "https:" + "//" + SB_HOST;
const SB_KEY = "sb_publishable_loygTD2h5HnfGfPzT34_Iw_r4nYOqmn";

const AUTOROLA_HOST = ["www", "autorola", "pt"].join(".");
const BASE_URL_CARROS = "https:" + "//" + AUTOROLA_HOST + "/vehicles";

const MAX_SCROLLS = 1000;
const LOTE_UPLOAD_CARROS = 200; // Envia logo para a app a cada 200 carros!
const TEMPO_MAXIMO_MS = 48 * 60 * 1000; // Para de forma segura aos 48 min antes do limite de 55 min do GitHub

async function limparLotesAntigos() {
  await fetch(SB_URL + "/rest/v1/carros_autorola?id=like.autorola_*", {
    method: "DELETE",
    headers: { "apikey": SB_KEY, "Authorization": "Bearer " + SB_KEY }
  });
}

async function enviarRegistoSupabase(idRegisto, textoBruto) {
  if (!textoBruto.trim()) return;
  const res = await fetch(SB_URL + "/rest/v1/carros_autorola", {
    method: "POST",
    headers: {
      "apikey": SB_KEY,
      "Authorization": "Bearer " + SB_KEY,
      "Content-Type": "application/json",
      "Prefer": "resolution=merge-duplicates"
    },
    body: JSON.stringify({
      id: idRegisto,
      texto_bruto: textoBruto,
      atualizado_em: new Date().toISOString()
    })
  });
  if (!res.ok) throw new Error(await res.text());
}

async function garantirSessao(context, page) {
  if (process.env.AUTOROLA_COOKIES_JSON) {
    try {
      const rawCookies = JSON.parse(process.env.AUTOROLA_COOKIES_JSON);
      const cookiesLimpos = rawCookies.map(function(c) {
        const cookie = Object.assign({}, c);
        if (["Strict", "Lax", "None"].indexOf(cookie.sameSite) === -1) {
          cookie.sameSite = "Lax";
        }
        if (typeof cookie.partitionKey !== "string") {
          delete cookie.partitionKey;
        }
        return cookie;
      });
      await context.addCookies(cookiesLimpos);
      console.log("Cookies Autorola carregados com sucesso!");
    } catch (e) {
      console.log("Aviso ao ler cookies: " + e.message);
    }
  }

  await page.goto(BASE_URL_CARROS, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(4000);

  let temBotaoLogin = await page.locator('a:has-text("Log in"), button:has-text("Log in"), a:has-text("Login"), button:has-text("Login")').first().isVisible({ timeout: 2000 }).catch(function() { return false; });
  let temCarros = await page.evaluate(function() { return document.querySelectorAll('a[href*="/enrollment/"]').length > 0; });

  if (temCarros && !temBotaoLogin) {
    console.log("Sessao ativa na Autorola!");
    return;
  }

  console.log("A efetuar login automatico na Autorola...");
  if (!process.env.AUTOROLA_EMAIL || !process.env.AUTOROLA_PASS) {
    throw new Error("Configura AUTOROLA_EMAIL e AUTOROLA_PASS nos Secrets!");
  }

  try {
    const btnCookie = page.locator('button:has-text("Aceitar"), button:has-text("Accept"), button:has-text("Allow all")').first();
    if (await btnCookie.isVisible({ timeout: 2500 })) await btnCookie.click();
  } catch (e) {}

  const btnLogin = page.locator('a:has-text("Log in"), button:has-text("Log in"), a:has-text("Login"), button:has-text("Login"), a:has-text("Entrar")').first();
  if (await btnLogin.isVisible({ timeout: 4000 }).catch(function() { return false; })) {
    await btnLogin.click();
    await page.waitForTimeout(3000);
  }

  const inputUser = page.locator('input[type="text"]:visible, input[type="email"]:visible, input[name*="user"]:visible, input[name*="login"]:visible').first();
  const inputPass = page.locator('input[type="password"]:visible').first();

  await inputUser.waitFor({ timeout: 15000 });
  await inputUser.fill(process.env.AUTOROLA_EMAIL.trim());
  await inputPass.fill(process.env.AUTOROLA_PASS.trim());
  await inputPass.press('Enter');

  await page.waitForTimeout(7000);
  await page.goto(BASE_URL_CARROS, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('a[href*="/enrollment/"]', { timeout: 15000 }).catch(function() {});

  temCarros = await page.evaluate(function() { return document.querySelectorAll('a[href*="/enrollment/"]').length > 0; });
  if (!temCarros) {
    throw new Error("Login executado, mas nao encontrou carros em /vehicles.");
  }
  console.log("Login automatico efetuado com sucesso!");
}

async function lerCartoesNoDOM(page) {
  return await page.evaluate(function() {
    const itens = [];
    const vistos = new Set();
    const links = Array.from(document.querySelectorAll('a[href*="/enrollment/"]'));

    for (const a of links) {
      const href = a.getAttribute('href') || "";
      const mId = href.match(/\/enrollment\/(\d{5,12})/);
      if (!mId) continue;
      const ref = mId[1];
      if (vistos.has(ref)) continue;

      let card = a;
      let melhorCard = a;
      for (let i = 0; i < 9 && card.parentElement && card.parentElement !== document.body; i++) {
        const pai = card.parentElement;
        const refsNoPai = new Set(
          Array.from(pai.querySelectorAll('a[href*="/enrollment/"]'))
            .map(function(el) {
              const m = (el.getAttribute('href') || "").match(/\/enrollment\/(\d{5,12})/);
              return m ? m[1] : null;
            })
            .filter(Boolean)
        );
        if (refsNoPai.size > 1) break;
        melhorCard = pai;
        card = pai;
      }

      const texto = (melhorCard.innerText || "").trim();
      if (!texto || texto.length < 15) continue;
      vistos.add(ref);

      const imgs = Array.from(melhorCard.querySelectorAll('img[src*="http"], img[data-src*="http"]'))
        .map(function(img) { return img.currentSrc || img.src || img.getAttribute('data-src') || ""; })
        .filter(function(u) { return u && u.indexOf("svg") === -1 && u.indexOf("flag") === -1; });

      const urlCompleta = href.indexOf("http") === 0
        ? href
        : window.location.origin + (href.indexOf("/") === 0 ? href : "/" + href);

      itens.push({
        ref: ref,
        url: urlCompleta,
        foto: imgs[0] || "",
        textoLista: texto
      });
    }
    return itens;
  });
}

function formatarBlocoCarro(c) {
  return [
    "Referência: " + c.ref,
    "URL: " + c.url,
    "Foto: " + c.foto,
    c.textoLista,
    "---FIM_CARRO---"
  ].filter(Boolean).join("\n");
}

(async function() {
  const inicioExecucao = Date.now();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
  });
  const page = await context.newPage();

  try {
    await garantirSessao(context, page);
    await page.waitForSelector('a[href*="/enrollment/"]', { timeout: 15000 }).catch(function() {});

    // Limpa os lotes antigos logo no início para começar a preencher de imediato
    await limparLotesAntigos();
    console.log("Lotes antigos limpos. A iniciar recolha e envio de 200 em 200 carros...");

    const refsVistas = new Set();
    let filaParaEnviar = [];
    let loteNum = 1;
    let totalEnviados = 0;
    let tentativasSemNovos = 0;

    for (let s = 1; s <= MAX_SCROLLS; s++) {
      if (Date.now() - inicioExecucao > TEMPO_MAXIMO_MS) {
        console.log("Tempo limite seguro atingido (48 min). A finalizar envios pendentes...");
        break;
      }

      const atuais = await lerCartoesNoDOM(page);
      let novosNesteCiclo = 0;

      for (const c of atuais) {
        if (!refsVistas.has(c.ref)) {
          refsVistas.add(c.ref);
          filaParaEnviar.push(formatarBlocoCarro(c));
          novosNesteCiclo++;
        }
      }

      // Sempre que acumular 200 carros, envia logo um lote para o Supabase
      while (filaParaEnviar.length >= LOTE_UPLOAD_CARROS) {
        const lote = filaParaEnviar.splice(0, LOTE_UPLOAD_CARROS);
        await enviarRegistoSupabase("autorola_lote_" + loteNum, lote.join("\n"));
        totalEnviados += lote.length;
        console.log(">>> Lote " + loteNum + " enviado para a app! (Total ja disponivel na app: " + totalEnviados + " carros)");
        loteNum++;
      }

      console.log("Scroll " + s + ": +" + novosNesteCiclo + " novos (Total lidos: " + refsVistas.size + " | Em fila: " + filaParaEnviar.length + ")");

      if (novosNesteCiclo === 0) {
        tentativasSemNovos++;
        if (tentativasSemNovos >= 5) {
          console.log("Fim da lista da Autorola atingido!");
          break;
        }
      } else {
        tentativasSemNovos = 0;
      }

      const btnMostrarMais = page.locator('button:has-text("Mostrar mais"):visible, button:has-text("Load more"):visible, button:has-text("Carregar mais"):visible').first();
      if (await btnMostrarMais.isVisible({ timeout: 500 }).catch(function() { return false; })) {
        await btnMostrarMais.click().catch(function() {});
        await page.waitForTimeout(1500);
      }

      await page.evaluate(function() {
        window.scrollTo(0, document.body.scrollHeight);
      });
      await page.waitForTimeout(1400);
      await page.evaluate(function() {
        window.scrollBy(0, -250);
      });
      await page.waitForTimeout(300);
      await page.evaluate(function() {
        window.scrollTo(0, document.body.scrollHeight);
      });
      await page.waitForTimeout(1200);
    }

    // Envia os carros restantes que sobraram na fila (< 200)
    if (filaParaEnviar.length > 0) {
      await enviarRegistoSupabase("autorola_lote_" + loteNum, filaParaEnviar.join("\n"));
      totalEnviados += filaParaEnviar.length;
      console.log(">>> Lote final " + loteNum + " enviado! Total final na app: " + totalEnviados + " carros.");
    }

    console.log("Concluido com sucesso! Total disponivel no Supabase: " + totalEnviados + " carros.");
  } finally {
    await browser.close();
  }
})();
