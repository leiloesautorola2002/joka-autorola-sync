const { chromium } = require('playwright');

const SB_HOST = ["yokafrnlbdjcafsueicj", "supabase", "co"].join(".");
const SB_URL = "https:" + "//" + SB_HOST;
const SB_KEY = "sb_publishable_loygTD2h5HnfGfPzT34_Iw_r4nYOqmn";

const AUTOROLA_HOST = ["www", "autorola", "pt"].join(".");
const BASE_URL_CARROS = "https:" + "//" + AUTOROLA_HOST + "/vehicles";
const MAX_PAGINAS = 150;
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

  await page.goto(BASE_URL_CARROS, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(4000);

  let temBotaoLogin = await page.locator('a:has-text("Log in"), button:has-text("Log in"), a:has-text("Login"), button:has-text("Login")').first().isVisible({ timeout: 2000 }).catch(() => false);
  let temCarros = await page.evaluate(() => document.querySelectorAll('a[href*="/enrollment/"]').length > 0);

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
  if (await btnLogin.isVisible({ timeout: 4000 }).catch(() => false)) {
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
  await page.waitForSelector('a[href*="/enrollment/"]', { timeout: 15000 }).catch(() => {});

  temCarros = await page.evaluate(() => document.querySelectorAll('a[href*="/enrollment/"]').length > 0);
  if (!temCarros) {
    throw new Error("Login executado, mas nao encontrou carros em /vehicles.");
  }
  console.log("Login automatico efetuado com sucesso!");
}

async function extrairCarrosDaPaginaAtual(page) {
  await page.waitForSelector('a[href*="/enrollment/"]', { timeout: 12000 }).catch(() => {});

  await page.evaluate(async () => {
    const altura = document.body.scrollHeight || 5000;
    for (let y = 0; y <= altura; y += 800) {
      window.scrollTo(0, y);
      await new Promise(r => setTimeout(r, 90));
    }
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(600);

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

      const imgs = Array.from(melhorCard.querySelectorAll('img[src*="http"], img[data-src*="http"]'))
        .map(img => img.currentSrc || img.src || img.getAttribute('data-src') || "")
        .filter(u => u && !u.includes("svg") && !u.includes("flag"));
      const foto = imgs[0] || "";

      const urlCompleta = href.startsWith("http")
        ? href
        : window.location.origin + (href.startsWith("/") ? href : "/" + href);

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

      const proximaPaginaNum = String(p + 1);
      // Tenta clicar no número da página seguinte, seta "›", "Next" ou botão de paginação
      const btnProxima = page.locator(
        `a:text-is("${proximaPaginaNum}"):visible, button:text-is("${proximaPaginaNum}"):visible, a[rel="next"]:visible, button[aria-label*="Next"]:visible, button[aria-label*="Seguinte"]:visible, a:has-text("Seguinte"):visible, a:has-text("Next"):visible, [class*="pagination"] a:has-text("›"):visible, [class*="pagination"] button:has-text("›"):visible, [class*="pagination"] li:last-child a:visible, [class*="pagination"] li:last-child button:visible`
      ).first();

      if (await btnProxima.isVisible({ timeout: 2500 }).catch(() => false)) {
        const desativado = await btnProxima.getAttribute('disabled');
        const ariaDisabled = await btnProxima.getAttribute('aria-disabled');
        const classe = (await btnProxima.getAttribute('class')) || "";
        if (desativado !== null || ariaDisabled === "true" || classe.includes("disabled")) {
          console.log("Chegou a ultima pagina.");
          break;
        }
        await btnProxima.scrollIntoViewIfNeeded().catch(() => {});
        await btnProxima.click();
        await page.waitForTimeout(4000);
      } else {
        const sep = BASE_URL_CARROS.includes("?") ? "&" : "?";
        const proximaUrl = `${BASE_URL_CARROS}${sep}page=${p + 1}`;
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
      console.log("Nenhum carro extraido.");
    }
  } finally {
    await browser.close();
  }
})();
