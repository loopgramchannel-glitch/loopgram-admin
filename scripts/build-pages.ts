// Builds the visitor site and packages it for Cloudflare Pages.
//   bun run build:pages        build, then write dist/pages
//   bun scripts/build-pages.ts --skip-build   repackage an existing build
// Cloudflare Pages settings: build command "bun run build:pages", output folder "dist/pages".
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { assemblePages } from "./pages-output";

const root = resolve(import.meta.dirname, "..");

if (!process.argv.includes("--skip-build")) {
  // VITE_STATIC_SITE switches the owner pages (Studio, sign-in, settings) off in this build.
  const build = spawnSync("bun", ["run", "build"], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, VITE_STATIC_SITE: "1" },
  });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

const summary = assemblePages(resolve(root, "dist/client"), resolve(root, "dist/pages"));
console.log(
  `Static site ready in dist/pages: ${summary.files} files, ${summary.pages.length} prebuilt pages, ` +
    `no server code.`,
);
