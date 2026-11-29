// Builds dist/infergate-media-<version>.mcpb — a one-click extension for Claude Desktop.
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const stage = path.join(root, "dist", "mcpb");
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });

fs.cpSync(path.join(root, "server"), path.join(stage, "server"), { recursive: true });
for (const f of ["README.md", "LICENSE", "package-lock.json", "icon.png"]) fs.copyFileSync(path.join(root, f), path.join(stage, f));

const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
manifest.version = pkg.version; // keep versions in sync
fs.writeFileSync(path.join(stage, "manifest.json"), JSON.stringify(manifest, null, 2));

// Same package.json as the repo, so `npm ci` installs exactly the versions CI tested.
fs.copyFileSync(path.join(root, "package.json"), path.join(stage, "package.json"));

const run = (cmd) => execSync(cmd, { cwd: stage, stdio: "inherit" });
run("npm ci --omit=dev --ignore-scripts --no-audit --no-fund");
const out = path.join(root, "dist", `infergate-media-${pkg.version}.mcpb`);
run(`npx -y @anthropic-ai/mcpb@2.1.2 pack . "${out}"`);
console.log(`Built ${out}`);
