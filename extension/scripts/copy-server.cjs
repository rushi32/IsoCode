/**
 * Copies bundled server JavaScript from the repo `server/` directory into
 * `extension/server/` so the VS Code extension can spawn it at runtime.
 */
const fs = require('fs');
const path = require('path');

const extRoot = path.join(__dirname, '..');
const srcDir = path.join(extRoot, '..', 'server');
const dstDir = path.join(extRoot, 'server');

if (!fs.existsSync(srcDir)) {
    console.warn(`[copy-server] Source missing: ${srcDir} (skip)`);
    process.exit(0);
}

fs.mkdirSync(dstDir, { recursive: true });
const files = fs.readdirSync(srcDir).filter((f) => f.endsWith('.js'));
for (const f of files) {
    fs.copyFileSync(path.join(srcDir, f), path.join(dstDir, f));
}

function copyDirRecursive(src, dst) {
    if (!fs.existsSync(src)) return 0;
    fs.mkdirSync(dst, { recursive: true });
    let n = 0;
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
        const s = path.join(src, entry.name);
        const d = path.join(dst, entry.name);
        if (entry.isDirectory()) {
            n += copyDirRecursive(s, d);
        } else {
            fs.copyFileSync(s, d);
            n++;
        }
    }
    return n;
}

const vendorCopied = copyDirRecursive(path.join(srcDir, 'vendor'), path.join(dstDir, 'vendor'));
console.log(`[copy-server] Copied ${files.length} file(s) to ${dstDir}` + (vendorCopied ? ` (+ ${vendorCopied} vendor file(s))` : ''));
