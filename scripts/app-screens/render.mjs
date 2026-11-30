// Renders scripts/app-screens/screens.html into the website's app pictures: public/marketing/app/2026-11/{dark,light}/<screen>.jpg (862 x 1874).
// Uses Playwright driving the installed Microsoft Edge (no browser download) and Python with Pillow for the PNG to JPG step.
// Run from the repo root: node scripts/app-screens/render.mjs [screen] [theme]
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { chromium } from "playwright";

const SCREENS = ["home", "schedule", "train", "nutrition", "recovery", "community", "cycle"];
const THEMES = ["dark", "light"];
const OUT = path.resolve("public/marketing/app/2026-11");
const HTML = pathToFileURL(path.resolve("scripts/app-screens/screens.html")).href;

const onlyScreen = process.argv[2];
const onlyTheme = process.argv[3];
const work = path.join(tmpdir(), "sc-app-screens");
mkdirSync(work, { recursive: true });

const browser = await chromium.launch({ channel: "msedge" });
const page = await browser.newPage({ viewport: { width: 431, height: 937 }, deviceScaleFactor: 2 });

for (const theme of THEMES) {
  if (onlyTheme && onlyTheme !== theme) continue;
  mkdirSync(path.join(OUT, theme), { recursive: true });
  for (const screen of SCREENS) {
    if (onlyScreen && onlyScreen !== screen) continue;
    await page.goto(`${HTML}?screen=${screen}&theme=${theme}`);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    const png = path.join(work, `${theme}-${screen}.png`);
    writeFileSync(png, await page.screenshot());
    const jpg = path.join(OUT, theme, `${screen}.jpg`);
    execFileSync("python", ["-c", "import sys;from PIL import Image;im=Image.open(sys.argv[1]).convert('RGB');im=im.crop((0,0,862,1874));im.save(sys.argv[2],'JPEG',quality=90,optimize=True)", png, jpg]);
    console.log("wrote", path.relative(".", jpg));
  }
}

await browser.close();
rmSync(work, { recursive: true, force: true });
