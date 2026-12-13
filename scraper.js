const { chromium } = require('playwright');

const SB_HOST = ["yokafrnlbdjcafsueicj", "supabase", "co"].join(".");
const SB_URL = "https:" + "//" + SB_HOST;
const SB_KEY = "sb_publishable_loygTD2h5HnfGfPzT34_Iw_r4nYOqmn";

const AUTOROLA_HOST = ["www", "autorola", "pt"].join(".");
const BASE_URL_CARROS = "https:" + "//" + AUTOROLA_HOST + "/vehicles";

const MAX_SCROLLS = 120;
const DETALHAR_TOP_CARROS = 400;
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

async function fazerScrollInfinito(page) {
  await page.waitForSelector('a[href*="/enrollment/"]', { timeout: 15000 }).catch(function() {});

  const mapaCarros = new Map();
  let tentativasSemNovos = 0;

  for (let s = 1; s <= MAX_SCROLLS; s++) {
    const atuais = await lerCartoesNoDOM(page);
    let novosNesteCiclo = 0;

    for (const c of atuais) {
      if (!mapaCarros.has(c.ref)) {
        mapaCarros.set(c.ref, c);
        novosNesteCiclo++;
      } else if (!mapaCarros.get(c.ref).foto && c.foto) {
        mapaCarros.get(c.ref).foto = c.foto;
      }
    }

    console.log("Scroll " + s + ": +" + novosNesteCiclo + " carros novos (Total acumulado: " + mapaCarros.size + ")");

    if (novosNesteCiclo === 0) {
      tentativasSemNovos++;
      if (tentativasSemNovos >= 4) {
        console.log("Fim do scroll infinito atingido!");
        break;
      }
    } else {
      tentativasSemNovos = 0;
    }

    const btnMostrarMais = page.locator('button:has-text("Mostrar mais"):visible, button:has-text("Load more"):visible, button:has-text("Carregar mais"):visible').first();
    if (await btnMostrarMais.isVisible({ timeout: 500 }).catch(function() { return false; })) {
      await btnMostrarMais.click().catch(function() {});
      await page.waitForTimeout(2000);
    }

    await page.evaluate(function() {
      window.scrollTo(0, document.body.scrollHeight);
    });
    await page.waitForTimeout(1800);
    await page.evaluate(function() {
      window.scrollBy(0, -250);
    });
    await page.waitForTimeout(400);
    await page.evaluate(function() {
      window.scrollTo(0, document.body.scrollHeight);
    });
    await page.waitForTimeout(1500);
  }

  return Array.from(mapaCarros.values());
}

async function enriquecerFichaCarro(context, carro) {
  const page = await context.newPage();
  try {
    await page.goto(carro.url, { waitUntil: 'domcontentloaded', timeout: 35000 });
    await page.waitForTimeout(1800);

    const detalhes = await page.evaluate(function() {
      const txt = (document.body.innerText || "").trim();

      const mCc = txt.match(/(\d[\d.\s]{2,4})\s*(?:cm3|cm³|cc|ccm)\b/i);
      const cc = mCc ? mCc[1].replace(/[^\d]/g, "") : "";

      const mCo2 = txt.match(/(\d{2,3})\s*g\/km/i);
      const co2 = mCo2 ? mCo2[1] : "";

      let caixa = "";
      if (/autom[aá]tic|automatic|dsg|s-tronic|tiptronic|cvt|multitronic/i.test(txt)) caixa = "Automática";
      else if (/manual|mec[aâ]nic/i.test(txt)) caixa = "Manual";

      const fotos = Array.from(document.querySelectorAll('img[src*="http"]'))
        .map(function(img) { return img.currentSrc || img.src || ""; })
        .filter(function(u) { return u && u.indexOf("svg") === -1 && u.indexOf("logo") === -1 && u.indexOf("flag") === -1 && u.indexOf("icon") === -1; })
        .slice(0, 12);

      const linhasRelevantes = txt.split("\n")
        .map(function(l) { return l.trim(); })
        .filter(function(l) { return l.length > 2 && l.length < 140; })
        .slice(0, 65)
        .join(" | ");

      return { cc: cc, co2: co2, caixa: caixa, fotos: fotos, linhasRelevantes: linhasRelevantes };
    });

    carro.cc = detalhes.cc;
    carro.co2 = detalhes.co2;
    carro.caixa = detalhes.caixa;
    if (!carro.foto && detalhes.fotos.length > 0) carro.foto = detalhes.fotos[0];
    carro.galeria = detalhes.fotos.join(", ");
    carro.detalhesFicha = detalhes.linhasRelevantes;
  } catch (e) {
  } finally {
    await page.close();
  }
}

(async function() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
  });
  const page = await context.newPage();

  try {
    await garantirSessao(context, page);
console.log("A iniciar scroll infinito para carregar todos os carros...");
const todosCarros = await fazerScrollInfinito(page);
console.log("Scroll concluido! Total de carros recolhidos: " + todosCarros.length);
const limiteDetalhes = Math.min(todosCarros.length, DETALHAR_TOP_CARROS);
console.log("A extrair dados tecnicos das fichas de " + limiteDetalhes + " carros...");
for (let i = 0; i < limiteDetalhes; i += 4) {
const grupo = todosCarros.slice(i, i + 4);
await Promise.all(grupo.map(function(c) { return enriquecerFichaCarro(context, c); }));
if ((i + 4) % 40 === 0 || i + 4 >= limiteDetalhes) {
console.log("Fichas detalhadas: " + Math.min(i + 4, limiteDetalhes) + " / " + limiteDetalhes);
}
}
if (todosCarros.length > 0) {
await limparLotesAntigos();
let loteNum = 1;
const blocosFormatados = todosCarros.map(function(c) {
return [
"Referência: " + c.ref,
"URL: " + c.url,
"Foto: " + c.foto,
c.galeria ? "Galeria: " + c.galeria : "",
c.cc ? "Cilindrada: " + c.cc + " cc" : "",
c.co2 ? "CO2: " + c.co2 + " g/km" : "",
c.caixa ? "Caixa: " + c.caixa : "",
c.textoLista,
c.detalhesFicha ? "Ficha Técnica: " + c.detalhesFicha : "",
"---FIM_CARRO---"
].filter(Boolean).join("\n");
});
for (let i = 0; i < blocosFormatados.length; i += LOTE_UPLOAD_CARROS) {
const bloco = blocosFormatados.slice(i, i + LOTE_UPLOAD_CARROS).join("\n");
await enviarRegistoSupabase("autorola_lote_" + loteNum, bloco);
loteNum++;
}
console.log("Concluido! Total enviados para o Supabase: " + todosCarros.length + " carros completos.");
} else {
console.log("Nenhum carro extraido.");
}
} finally {
await browser.close();
}
})();
