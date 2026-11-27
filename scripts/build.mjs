import * as esbuild from "esbuild";
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const dist = join(root, "dist");
const watch = process.argv.includes("--watch");

function copyStatic() {
  mkdirSync(join(dist, "popup"), { recursive: true });
  copyFileSync(join(root, "manifest.json"), join(dist, "manifest.json"));
  copyFileSync(join(root, "src/popup/popup.html"), join(dist, "popup/popup.html"));
  copyFileSync(join(root, "src/popup/popup.css"), join(dist, "popup/popup.css"));
}

const entryPoints = {
  background: join(root, "src/background/index.ts"),
  content: join(root, "src/content/index.ts"),
  interceptor: join(root, "src/content/interceptor.ts"),
  "popup/popup": join(root, "src/popup/popup.ts"),
};

const buildOptions = {
  entryPoints,
  bundle: true,
  outdir: dist,
  format: "iife",
  target: ["firefox121"],
  sourcemap: true,
  logLevel: "info",
};

async function build() {
  rmSync(dist, { recursive: true, force: true });
  mkdirSync(dist, { recursive: true });
  copyStatic();

  if (watch) {
    const ctx = await esbuild.context({
      ...buildOptions,
      plugins: [
        {
          name: "copy-static",
          setup(build) {
            build.onEnd((result) => {
              if (result.errors.length === 0) {
                copyStatic();
              }
            });
          },
        },
      ],
    });
    await ctx.watch();
    console.log("Watching for changes…");
  } else {
    await esbuild.build(buildOptions);
    console.log("Build complete → dist/");
  }
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
