/**
 * Proves the review screen's editing tools do what the screen says they do.
 *
 *   node scripts/check-review-tools.mjs
 *
 * A regenerated question that is the old one reworded, a category rewrite
 * that loses a pinned question, a draft that cannot be read back, a request
 * that forgets to tell the model what to avoid — none of those look broken
 * on a host's screen until the night. So they are checked here, against the
 * app's own services, with no React, no browser and no API key in the way.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync } from "node:fs";
import { spawn } from "node:child_process";
import { build } from "vite";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const outDir = join(root, "node_modules", ".cache", "omnitrivia-review-probe");
mkdirSync(outDir, { recursive: true });

await build({
  logLevel: "error",
  configFile: false,
  // The services read `import.meta.env` for the Firebase configuration. None
  // of it is used here, and leaving it undefined is exactly the "no backend"
  // build, which is the one to test the engine on.
  define: {
    "import.meta.env.VITE_FIREBASE_API_KEY": "undefined",
    "import.meta.env.VITE_FIREBASE_AUTH_DOMAIN": "undefined",
    "import.meta.env.VITE_FIREBASE_DATABASE_URL": "undefined",
    "import.meta.env.VITE_FIREBASE_PROJECT_ID": "undefined",
    "import.meta.env.VITE_FIREBASE_APP_ID": "undefined",
    "import.meta.env.VITE_FIREBASE_EMULATOR_HOST": "undefined",
  },
  build: {
    outDir,
    emptyOutDir: true,
    ssr: "scripts/probe/review-entry.ts",
    target: "node22",
    rollupOptions: { output: { entryFileNames: "review-entry.mjs" } },
  },
});

const child = spawn(process.execPath, [join(outDir, "review-entry.mjs")], {
  stdio: "inherit",
  env: { ...process.env, PROBE_REPO_ROOT: root },
});

child.on("exit", (code) => process.exit(code ?? 1));
