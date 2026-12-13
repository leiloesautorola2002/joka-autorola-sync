const { chromium } = require('playwright');

const SB_HOST = ["lwhsnaujqgjrknhyssyf", "supabase", "co"].join(".");
const SB_URL = "https://" + SB_HOST;
const SB_KEY = "sb_publishable_57BDd94eXdBrEEV2KLMD-g_f6LlbY67";

const BASE_URL_CARROS = "https://autorola.pt";
const MAX_PAGINAS = 60;
const LOTE_UPLOAD_CARROS = 100;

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
      const cookiesLimpos = rawCookies.map(c => {
        const cookie = { ...c };
        if (!["Strict", "Lax", "None"].includes(cookie.sameSite)) {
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
      console.log("Aviso ao ler cookies:", e.message);
    }
  }

  await page.goto(BASE_URL_CARROS, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
  await page.waitForSelector('a[href*="/enrollment/"]', { timeout: 15000 }).catch(() => {});

  const urlAtual = page.url();
  const tituloAtual = await page.title();
  console.log(`Pagina carregada -> URL: ${urlAtual} | Titulo: ${tituloAtual}`);

  let logado = await page.evaluate(() =>
    document.querySelectorAll('a[href*="/enrollment/"]').length > 0 ||
    document.body.innerText.includes("Buy now") ||
    document.body.innerText.includes("Veículos em leilão") ||
    document.body.innerText.includes("Terminar sessão") ||
    document.body.innerText.includes("Logout")
  );

  if (logado) {
    console.log("Sessao ativa na Autorola!");
    return;
  }

  // Se os cookies expiraram ou pediram login, tenta encontrar a página de login
  console.log("Cookies nao iniciaram sessao automaticamente. A procurar formulario de login...");
  if (!process.env.AUTOROLA_EMAIL || !process.env.AUTOROLA_PASS) {
    throw new Error("Sessao inativa! Exporta novamente o AUTOROLA_COOKIES_JSON com a sessao iniciada.");
  }

  try {
    const btnCookie = page.locator('button:has-text("Aceitar"), button:has-text("Accept"), button:has-text("Permitir")').first();
    if (await btnCookie.isVisible({ timeout: 2500 })) await btnCookie.click();
  } catch (e) {}

  // Procura botão ou link de Login no cabeçalho (desktop ou menu mobile)
  const btnLogin = page.locator('a:has-text("Login"), button:has-text("Login"), a:has-text("Entrar"), [href*="login"]').first();
  if (await btnLogin.isVisible({ timeout: 4000 }).catch(() => false)) {
    await btnLogin.click();
    await page.waitForTimeout(3000);
  }

  const inputUser = page.locator('input[type="text"]:visible, input[type="email"]:visible, input[name*="user"]:visible, input[name*="login"]:visible').first();
  const inputPass = page.locator('input[type="password"]:visible').first();

  if (!(await inputUser.isVisible({ timeout: 8000 }).catch(() => false))) {
    const textoVisivel = await page.evaluate(() => document.body.innerText.slice(0, 400).replace(/\n+/g, " | "));
    throw new Error(`Formulario de login nao encontrado. Texto na pagina: ${textoVisivel}`);
  }

  await inputUser.fill(process.env.AUTOROLA_EMAIL.trim());
  await inputPass.fill(process.env.AUTOROLA_PASS.trim());
  await inputPass.press('Enter');

  await page.waitForTimeout(7000);
  await page.goto(BASE_URL_CARROS, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('a[href*="/enrollment/"]', { timeout: 15000 }).catch(() => {});

  logado = await page.evaluate(() =>
    document.querySelectorAll('a[href*="/enrollment/"]').length > 0 ||
    document.body.innerText.includes("Buy now")
  );
  if (!logado) throw new Error("Nao foi possivel entrar na Autorola. Exporta novos cookies no AUTOROLA_COOKIES_JSON.");
  console.log("Login automatico efetuado!");
}

async function extrairCarrosDaPaginaAtual(page) {
  await page.waitForSelector('a[href*="/enrollment/"]', { timeout: 12000 }).catch(() => {});

  await page.evaluate(async () => {
    const altura = document.body.scrollHeight || 4500;
    for (let y = 0; y <= altura; y += 800) {
      window.scrollTo(0, y);
      await new Promise(r => setTimeout(r, 100));
    }
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(700);

  return await page.evaluate(() => {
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
            .map(el => (el.getAttribute('href') || "").match(/\/enrollment\/(\d{5,12})/)?.[1])
            .filter(Boolean)
        );
        if (refsNoPai.size > 1) break;
        melhorCard = pai;
        card = pai;
      }

      const texto = (melhorCard.innerText || "").trim();
      if (!texto || texto.length < 15) continue;
      vistos.add(ref);

      const img = melhorCard.querySelector('img[src*="http"], img[data-src*="http"]');
      const foto = img ? (img.currentSrc || img.src || img.getAttribute('data-src') || "") : "";
      const urlCompleta = href.startsWith("http")
        ? href
        : "https://autorola.pt" + (href.startsWith("/") ? href : "/" + href);

      itens.push(
        `Referência: ${ref}\n` +
        `URL: ${urlCompleta}\n` +
        `Foto: ${foto}\n` +
        `${texto}\n` +
        `---FIM_CARRO---`
      );
    }
    return itens;
  });
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
  });
  const page = await context.newPage();

  try {
    await garantirSessao(context, page);

    let todosCarros = [];
    const refsGlobais = new Set();

    for (let p = 1; p <= MAX_PAGINAS; p++) {
      console.log(`A extrair pagina ${p} (${page.url()})...`);
      const carrosPagina = await extrairCarrosDaPaginaAtual(page);

      let novosNestaPagina = 0;
      for (const item of carrosPagina) {
        const ref = item.match(/Referência:\s*(\d+)/)?.[1];
        if (ref && !refsGlobais.has(ref)) {
          refsGlobais.add(ref);
          todosCarros.push(item);
          novosNestaPagina++;
        }
      }

      console.log(`Pagina ${p}: ${novosNestaPagina} carros novos encontrados (Total: ${todosCarros.length}).`);
      if (novosNestaPagina === 0) break;

      const btnSeguinte = page.locator(
        'a[rel="next"]:visible, button[aria-label*="Next"]:visible, button[aria-label*="Seguinte"]:visible, a:has-text("Seguinte"):visible, a:has-text("Next"):visible, li.next a:visible, [class*="pagination"] a:has-text("›"):visible, [class*="pagination"] button:has-text("›"):visible, [class*="pagination"] a:has-text(">"):visible, [class*="pagination"] button:has-text(">"):visible'
      ).first();

      if (await btnSeguinte.isVisible({ timeout: 2500 }).catch(() => false)) {
        const desativado = await btnSeguinte.getAttribute('disabled');
        const ariaDisabled = await btnSeguinte.getAttribute('aria-disabled');
        const classe = (await btnSeguinte.getAttribute('class')) || "";
        if (desativado !== null || ariaDisabled === "true" || classe.includes("disabled")) {
          console.log("Chegou a ultima pagina.");
          break;
        }
        await btnSeguinte.click();
        await page.waitForTimeout(4000);
      } else {
        const proximaUrl = `${BASE_URL_CARROS}?page=${p + 1}`;
        await page.goto(proximaUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForTimeout(4000);
      }
    }

    if (todosCarros.length > 0) {
      await limparLotesAntigos();
      let loteNum = 1;
      for (let i = 0; i < todosCarros.length; i += LOTE_UPLOAD_CARROS) {
        const bloco = todosCarros.slice(i, i + LOTE_UPLOAD_CARROS).join("\n");
        await enviarRegistoSupabase(`autorola_lote_${loteNum}`, bloco);
        loteNum++;
      }
      console.log(`Concluido! Total enviados para o Supabase: ${todosCarros.length} carros.`);
    } else {
      console.log("Nenhum carro extraido. Verifica se os cookies ainda estao validos.");
    }
  } finally {
    await browser.close();
  }
})();
