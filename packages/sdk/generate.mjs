import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const packageDir = import.meta.dirname;
const root = resolve(packageDir, "../..");
const source = readFileSync(join(root, "src/vault.rs"), "utf8");
const version = source.match(/const INTERFACE_VERSION: &str = "([^"]+)"/)?.[1];
const manifest = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8"));
if (!version || manifest.version !== version) {
  throw new Error(`SDK version ${manifest.version} must match vault interface version ${version}`);
}

const wasm = resolve(process.argv[2] ?? join(root, "target/wasm32v1-none/release/stellar_defi_vault.wasm"));
const temp = mkdtempSync(join(tmpdir(), "stellar-vault-bindings-"));
const bindings = join(temp, "vault");
try {
  execFileSync("stellar", ["contract", "bindings", "typescript", "--wasm", wasm, "--output-dir", bindings], { stdio: "inherit" });
  const generated = readFileSync(join(bindings, "src/index.ts"), "utf8");
  writeFileSync(join(packageDir, "src/generated.ts"), generated);
  writeFileSync(join(packageDir, "src/version.ts"), `export const INTERFACE_VERSION = ${JSON.stringify(version)};\n`);
  copyFileSync(join(root, "scripts/time.ts"), join(packageDir, "src/time.ts"));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
