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
console.log(`[copy-server] Copied ${files.length} file(s) to ${dstDir}`);
