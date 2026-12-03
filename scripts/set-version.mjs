// Sets the app version in every place it lives, so a release can't ship mismatched numbers.
//   bun scripts/set-version.mjs 1.2.3 [rootDir]
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [version, rootArg] = process.argv.slice(2);
if (!version || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
    console.error("Usage: bun scripts/set-version.mjs <major.minor.patch> [rootDir]");
    process.exit(2);
}
const root = resolve(rootArg ?? join(dirname(fileURLToPath(import.meta.url)), ".."));

function edit(file, fn) {
    const path = join(root, file);
    const before = readFileSync(path, "utf8");
    const after = fn(before);
    if (after === before) {
        console.log(`  ${file}: already ${version}`);
    } else {
        writeFileSync(path, after);
        console.log(`  ${file}: updated`);
    }
}
function mustReplace(text, re, replacement, what) {
    if (!re.test(text)) throw new Error(`Could not find ${what}`);
    return text.replace(re, replacement);
}

edit("package.json", (t) => mustReplace(t, /("version"\s*:\s*)"[^"]*"/, `$1"${version}"`, "version in package.json"));
edit("src-tauri/tauri.conf.json", (t) => mustReplace(t, /("version"\s*:\s*)"[^"]*"/, `$1"${version}"`, "version in tauri.conf.json"));
// Only the [package] version: the first `version = ` line in Cargo.toml.
edit("src-tauri/Cargo.toml", (t) => mustReplace(t, /^version\s*=\s*"[^"]*"/m, `version = "${version}"`, "version in Cargo.toml"));
// Keep the lockfile entry for this crate in step so `cargo --locked` builds don't fail.
edit("src-tauri/Cargo.lock", (t) =>
    mustReplace(t, /(name = "annotate"\nversion = )"[^"]*"/, `$1"${version}"`, "annotate entry in Cargo.lock")
);
console.log(`Version set to ${version}`);
