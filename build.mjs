// Bundles the standalone Reonic Live On-Site Portfolio Webapp into dist/index.html + static demo photos.
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";

const result = await build({
  entryPoints: ["src/app.jsx"],
  bundle: true,
  minify: true,
  write: false,
  format: "iife",
  target: "es2020",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  logLevel: "warning",
});

const js = result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
const css = fs.readFileSync("src/styles.css", "utf8");
const template = fs.readFileSync("src/template.html", "utf8");
const html = template
  .replace("/*STYLES*/", () => css)
  .replace("/*APP*/", () => js);

fs.mkdirSync("dist", { recursive: true });
fs.writeFileSync("dist/index.html", html);

if (fs.existsSync("public")) {
  fs.cpSync("public", "dist", { recursive: true });
}

console.log(
  "Built dist/index.html (" + (html.length / 1024).toFixed(0) + " KB) + static assets in dist/",
);
