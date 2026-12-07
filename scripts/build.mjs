import { readFile, writeFile } from "node:fs/promises";
import { zipSync } from "fflate";

const root = new URL("../", import.meta.url);
const files = [
  "manifest.json",
  "background.js",
  "content.js",
  "browse.html",
  "icons/16.png",
  "icons/48.png",
  "icons/128.png",
  "LICENSE",
];
const entries = await Promise.all(files.map(async (file) => [file, await readFile(new URL(file, root))]));
const archive = "ps-order-history-plus-firefox.zip";
await writeFile(new URL(archive, root), zipSync(Object.fromEntries(entries)));
console.log(`Built ${archive}`);
