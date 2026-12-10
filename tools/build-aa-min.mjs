#!/usr/bin/env node
/**
 * EQRMSS AA minifier (Stage 5 boot, 2026-12-10)
 *
 * Reads the human-editable AA source files in
 *   module/data/aas/consolidated/*.json
 * and writes minified copies to
 *   module/data/aas/consolidated-min/*.json
 * which the AA loader fetches at runtime (falling back to the source
 * files if a minified copy is missing).
 *
 * The minified files are GENERATED - do not edit them by hand.
 * Re-run after any edit to consolidated/:
 *   node tools/build-aa-min.mjs
 *
 * Deterministic: files processed in sorted order, JSON.stringify with
 * no whitespace, trailing newline. Each output is verified to parse
 * back deep-equal to its source before the script reports success.
 */
import { readdir, readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = join(root, "module/data/aas/consolidated");
const outDir = join(root, "module/data/aas/consolidated-min");

const files = (await readdir(srcDir)).filter(f => f.endsWith(".json")).sort();
if (files.length === 0) {
    console.error(`No JSON files found in ${srcDir}`);
    process.exit(1);
}

await mkdir(outDir, { recursive: true });

let srcBytes = 0, outBytes = 0;
for (const file of files) {
    const srcText = await readFile(join(srcDir, file), "utf8");
    const data = JSON.parse(srcText);
    const minText = JSON.stringify(data) + "\n";
    // Verify round-trip identity before writing anything for this file.
    assert.deepStrictEqual(JSON.parse(minText), data, `${file}: minified output differs from source`);
    await writeFile(join(outDir, file), minText, "utf8");
    srcBytes += Buffer.byteLength(srcText);
    outBytes += Buffer.byteLength(minText);
    console.log(`${file}: ${Buffer.byteLength(srcText)} -> ${Buffer.byteLength(minText)} bytes`);
}

const manifest = {
    generated: true,
    generator: "tools/build-aa-min.mjs",
    source: "module/data/aas/consolidated/",
    note: "GENERATED minified copies - do not edit by hand. Edit consolidated/ and re-run: node tools/build-aa-min.mjs",
    files,
    sourceBytes: srcBytes,
    minifiedBytes: outBytes
};
await writeFile(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");

console.log(`Done: ${files.length} files, ${srcBytes} -> ${outBytes} bytes (${(100 * (1 - outBytes / srcBytes)).toFixed(1)}% smaller)`);
