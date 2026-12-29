// Makes the pictures and films of the README: `just readme-media [name...]`.
// Needs Google Chrome (or CHROME=/path/to/a/chromium) and ffmpeg.
/* global console */
import { join } from "node:path";
import process from "node:process";
import { createServer } from "vite";

import { startBackend } from "./backend.mjs";
import { FILMS, PICTURES } from "./scenes.mjs";
import { open } from "./window.mjs";

const root = join(import.meta.dirname, "../..");
const media = join(root, "docs/media");
const names = process.argv.slice(2);
const known = [...Object.keys(PICTURES), ...Object.keys(FILMS)];
const strange = names.filter((name) => !known.includes(name));
if (strange.length) {
  console.error(
    `Unknown: ${strange.join(", ")}. There are: ${known.join(", ")}`,
  );
  process.exit(1);
}
const wanted = ([name]) => !names.length || names.includes(name);

const backend = await startBackend(root);
const vite = await createServer({
  root,
  logLevel: "error",
  // Beside `just dev`, on any port that is free, and not reloading under a film.
  server: { port: 1470, strictPort: false, watch: null, hmr: false },
});
await vite.listen();
const url = vite.resolvedUrls.local[0];

let failed = false;
async function make(file, windows, run) {
  const opened = [];
  try {
    for (const options of windows) {
      opened.push(await open({ url, backend, ...options }));
    }
    await run(...opened);
    console.log(file);
  } catch (error) {
    failed = true;
    console.error(`${file}: ${error.message}`);
  }
  for (const window of opened) await window.close();
}

for (const [name, { run, ...options }] of Object.entries(PICTURES).filter(
  wanted,
)) {
  const file = join(media, `${name}.png`);
  await make(file, [{ ...options, pointer: false }], async (page) => {
    const clip = await run?.(page);
    await page.hold(500);
    await page.picture(file, clip);
  });
}
for (const [name, { run, windows, ...options }] of Object.entries(FILMS).filter(
  wanted,
)) {
  const file = join(media, `${name}.gif`);
  const sizes = { scale: 1.5, ...options };
  await make(
    file,
    (windows ?? [{}]).map((window) => ({ ...sizes, ...window })),
    async (page, ...others) => {
      await options.before?.(page, ...others);
      page.record(...others);
      await run(page, ...others);
      page.save(file);
    },
  );
}
await vite.close();
process.exit(failed ? 1 : 0);
