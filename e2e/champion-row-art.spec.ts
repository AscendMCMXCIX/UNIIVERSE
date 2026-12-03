import { expect, test, type Page } from "./test";
import { rosterEntry } from "./member-account";

/*
  The champion-row art (2 Dec 2026, the owner's request to bring the champion splash back to Champion Stats' entries):
  one shared recipe (src/components/champions/champion-row-art.tsx) behind every Champion Stats row and every Overview pool
  row: a decorative layer (aria-hidden, no pointer events) holding a lazy, static image, the champion's tile below md (about
  50 KB) and its splash from md (150–200 KB). Riot's images are answered here with a tiny picture, so the test reads which one
  the browser chose without the network.
*/

/** A 1 × 1 PNG, for every champion image from Data Dragon. */
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

async function answerArt(page: Page) {
  await page.route(/ddragon\.leagueoflegends\.com\/cdn\/img\/champion\//, (route) => route.fulfill({ status: 200, contentType: "image/png", body: PIXEL }));
}

/** Each layer as drawn: decorative, behind its row, its image lazy, its sources, and the picture the browser chose once loaded. */
const readLayers = (page: Page, rows: string, layer: string) =>
  page.locator(rows).evaluateAll(
    (els, layer) =>
      els.map((row) => {
        const art = row.querySelector<HTMLElement>(`:scope > [data-testid=${layer}]`);
        const img = art?.querySelector("img");
        const source = art?.querySelector("picture > source");
        const style = art ? getComputedStyle(art) : null;
        return {
          champion: (row as HTMLElement).dataset.champion,
          found: !!art,
          hidden: art?.getAttribute("aria-hidden"),
          behind: style ? style.position === "absolute" && style.zIndex === "-10" && style.pointerEvents === "none" : false,
          isolated: getComputedStyle(row).isolation === "isolate",
          lazy: img?.getAttribute("loading"),
          alt: img?.getAttribute("alt"),
          splash: img?.getAttribute("src") ?? "",
          tiles: source?.getAttribute("srcset") ?? "",
          media: source?.getAttribute("media"),
          chosen: img && img.complete && img.naturalWidth > 0 ? img.currentSrc : null,
          inView: row.getBoundingClientRect().top < innerHeight && row.getBoundingClientRect().bottom > 0,
        };
      }),
    layer,
  );

test("Champion Stats rows and the Overview's pool rows carry the champion's splash: decorative, lazy, the tile on phones and the splash from md", async ({ page }) => {
  const phone = test.info().project.name === "phone";
  await answerArt(page);
  await page.goto("/players");
  const href = await (await rosterEntry(page, "Demo Mid")).getAttribute("href");
  const check = async (rows: string, layer: string, where: string) => {
    await expect(page.locator(rows).first()).toBeVisible();
    // The rows in view load theirs (lazy: the browser fetches what is near the screen).
    await expect.poll(async () => (await readLayers(page, rows, layer)).filter((l) => l.inView).every((l) => l.chosen), { message: `${where}: the art in view loaded`, timeout: 15_000 }).toBe(true);
    const layers = await readLayers(page, rows, layer);
    expect(layers.length, `${where}: rows to check`).toBeGreaterThan(1);
    for (const l of layers) {
      const at = `${where}, ${l.champion}`;
      expect(l.found, `${at}: its art`).toBe(true);
      expect(l.hidden, `${at}: decoration, not read out`).toBe("true");
      expect(l.behind, `${at}: behind the row's content, letting clicks through`).toBe(true);
      expect(l.isolated, `${at}: the row isolates its layer`).toBe(true);
      expect(l.lazy, `${at}: lazy`).toBe("lazy");
      expect(l.alt, `${at}: an empty alt`).toBe("");
      expect(l.splash, `${at}: the splash from md`).toContain(`/champion/splash/${l.champion}_0.jpg`);
      expect(l.tiles, `${at}: the tile below md`).toContain(`/champion/tiles/${l.champion}_0.jpg`);
      expect(l.media).toBe("(max-width: 767px)");
      if (l.chosen) expect(l.chosen, `${at}: the picture fetched`).toContain(phone ? "/champion/tiles/" : "/champion/splash/");
    }
  };
  await page.goto(`${href}/champions`);
  await check("[data-testid=top-champion]", "champion-row-art", "Champion Stats");
  await page.goto(href!);
  await check("[data-testid=pool-item]", "pool-splash", "the Overview's pools");
});

test("Champion Stats: the games as a count alone (no share bar or key), the champion's name over its art, and no In pool chip drawn (read out, and shown in the preview)", async ({ page }) => {
  await answerArt(page);
  await page.goto("/players");
  const href = await (await rosterEntry(page, "Demo Mid")).getAttribute("href");
  await page.goto(`${href}/champions`);
  const rows = page.getByTestId("top-champion");
  await expect(rows.first()).toBeVisible();
  await expect(page.getByTestId("games-share-legend"), "no key for a bar").toHaveCount(0);
  await expect(page.getByTestId("champion-games-share"), "no share bar").toHaveCount(0);
  const facts = await rows.evaluateAll((els) =>
    els.map((r) => {
      const pool = r.querySelector<HTMLElement>("[data-testid=in-pool]");
      const name = r.querySelector<HTMLElement>("[data-testid=open-champion]")!;
      const art = r.querySelector<HTMLElement>("[data-testid=champion-row-art]")!.getBoundingClientRect();
      const n = name.getBoundingClientRect();
      return { champion: r.dataset.champion, pool: pool ? { text: pool.textContent, drawn: pool.getBoundingClientRect().width > 1 } : null, overArt: n.left >= art.left && n.left < art.right };
    }),
  );
  for (const f of facts) {
    expect(f.overArt, `${f.champion}: the name begins over its art`).toBe(true);
    if (f.pool) {
      expect(f.pool.drawn, `${f.champion}: "In pool" read out, not drawn`).toBe(false);
      expect(f.pool.text).toMatch(/^In pool \(their own pick as /);
    }
  }
  expect(facts.some((f) => f.pool), "the demo has pool champions").toBe(true);
});

test("the champion's splash behind the preview's identity beside the list and in a phone's sheet alike (3 Dec 2026), the player's accent ringing the portrait", async ({ page }) => {
  await answerArt(page);
  await page.goto("/players");
  const href = await (await rosterEntry(page, "Demo Mid")).getAttribute("href");
  await page.goto(`${href}/champions`);
  await page.getByTestId("top-champion").first().locator("[data-open-champion]").click();
  const header = page.getByTestId("champion-preview-header");
  await expect(header).toBeVisible();
  const facts = await header.evaluate((h) => {
    const art = h.querySelector<HTMLElement>(":scope > [data-art-layer=champion-preview-art]");
    const a = art?.getBoundingClientRect();
    const r = h.getBoundingClientRect();
    return {
      art: !!art,
      hidden: art?.getAttribute("aria-hidden") === "true",
      behind: art ? getComputedStyle(art).zIndex === "-10" && getComputedStyle(art).position === "absolute" : false,
      isolated: getComputedStyle(h).isolation === "isolate",
      covers: !!a && a.width >= r.width - 1 && a.height >= r.height - 1,
      accent: h.style.getPropertyValue("--preview-accent") !== "",
    };
  });
  expect(facts.art, "the art is drawn").toBe(true);
  expect(facts.hidden, "decorative").toBe(true);
  expect(facts.behind, "behind the identity").toBe(true);
  expect(facts.isolated, "inside its own stacking context").toBe(true);
  expect(facts.covers, "across the whole identity band").toBe(true);
  expect(facts.accent, "the player's accent is set for the portrait's ring").toBe(true);
});
