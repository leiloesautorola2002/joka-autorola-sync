const { chromium } = require('playwright');

const SB_HOST = ["lwhsnaujqgjrknhyssyf", "supabase", "co"].join(".");
const SB_URL = "https://" + SB_HOST;
const SB_KEY = "sb_publishable_57BDd94eXdBrEEV2KLMD-g_f6LlbY67";

const MAX_PAGINAS = 30;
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
      const cookies = JSON.parse(process.env.AUTOROLA_COOKIES_JSON);
      await context.addCookies(cookies);
      console.log("Cookies Autorola carregados!");
    } catch (e) {
      console.log("Aviso cookies:", e.message);
    }
  }

  const urlLista = "https://autorola.pt";
  await page.goto(urlLista, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(4000);

  let logado = await page.evaluate(() =>
    document.body.innerText.includes("Veículos em leilão") ||
    document.body.innerText.includes("Buy now") ||
    document.body.innerText.includes("Leilão 24/7")
  );

  if (logado) {
    console.log("Sessao ativa na Autorola!");
    return;
  }

  console.log("A tentar login automatico na Autorola...");
  if (!process.env.AUTOROLA_EMAIL || !process.env.AUTOROLA_PASS) {
    throw new Error("Configura AUTOROLA_EMAIL, AUTOROLA_PASS ou AUTOROLA_COOKIES_JSON nos Secrets!");
  }

  const btnLogin = page.locator('a:has-text("Login"), button:has-text("Login"), a:has-text("Entrar")').first();
  if (await btnLogin.isVisible({ timeout: 3000 }).catch(() => false)) {
    await btnLogin.click();
    await page.waitForTimeout(2000);
  }

  const inputUser = page.locator('input[type="text"], input[type="email"], input[name*="user"], input[name*="login"]').first();
  const inputPass = page.locator('input[type="password"]').first();

  await inputUser.waitFor({ timeout: 15000 });
  await inputUser.fill(process.env.AUTOROLA_EMAIL.trim());
  await inputPass.fill(process.env.AUTOROLA_PASS.trim());
  await inputPass.press('Enter');

  await page.waitForTimeout(7000);
  await page.goto(urlLista, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(3000);

  logado = await page.evaluate(() =>
    document.body.innerText.includes("Veículos em leilão") ||
    document.body.innerText.includes("Buy now")
  );
  if (!logado) throw new Error("Nao foi possivel entrar na Autorola. Use AUTOROLA_COOKIES_JSON.");
  console.log("Login automatico efetuado!");
}

async function extrairPagina(page, pageNum) {
  const url = `https://autorola.pt{pageNum}`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(3500);

  // Scroll para carregar imagens
  await page.evaluate(async () => {
    for (let y = 0; y <= document.body.scrollHeight; y += 800) {
      window.scrollTo(0, y);
      await new Promise(r => setTimeout(r, 100));
    }
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(500);

  return await page.evaluate(() => {
    const itens = [];
    const vistos = new Set();
    const links = Array.from(document.querySelectorAll('a[href*="/vehicle/"], a[href*="/car/"], a[href*="id="]'));

    for (const a of links) {
      const href = a.getAttribute('href') || "";
      const mId = href.match(/(\d{6,10})/);
      if (!mId) continue;
      const ref = mId[1];
      if (vistos.has(ref)) continue;

      let card = a;
      for (let i = 0; i < 7 && card.parentElement && card.parentElement !== document.body; i++) {
        const pai = card.parentElement;
        const txt = pai.innerText || "";
        if (txt.includes("km") && (txt.includes("EUR") || txt.includes("€"))) {
          card = pai;
          break;
        }
        card = pai;
      }

      const texto = (card.innerText || "").trim();
      if (!texto || !texto.includes("km")) continue;
      vistos.add(ref);

      const img = card.querySelector('img[src*="http"]');
      const foto = img ? (img.currentSrc || img.src || "") : "";
      const urlCompleta = href.startsWith("http") ? href : "https://autorola.pt" + href;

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

    for (let p = 1; p <= MAX_PAGINAS; p++) {
      console.log(`A extrair pagina ${p} da Autorola...`);
      const carrosPagina = await extrairPagina(page, p);
      if (carrosPagina.length === 0) break;
      todosCarros.push(...carrosPagina);
      console.log(`Encontrados ${carrosPagina.length} carros na pagina ${p}.`);
    }

    if (todosCarros.length > 0) {
      await limparLotesAntigos();
      let loteNum = 1;
      for (let i = 0; i < todosCarros.length; i += LOTE_UPLOAD_CARROS) {
        const bloco = todosCarros.slice(i, i + LOTE_UPLOAD_CARROS).join("\n");
        await enviarRegistoSupabase(`autorola_lote_${loteNum}`, bloco);
        loteNum++;
      }
      console.log(`Concluido! Total enviados: ${todosCarros.length} carros.`);
    } else {
      console.log("Nenhum carro extraido.");
    }
  } finally {
    await browser.close();
  }
})();
