/**
 * Parse source files into logical chunks (functions, classes, modules) for embedding.
 */
const path = require('path');

const MAX_CHUNK_CHARS = 6000;
const MIN_CHUNK_CHARS = 40;

/**
 * @param {string} content
 * @param {string} relPath
 * @param {string} ext
 * @returns {{ symbol: string, kind: string, startLine: number, endLine: number, text: string }[]}
 */
function parseFileToChunks(content, relPath, ext) {
    const e = (ext || path.extname(relPath)).toLowerCase();
    if (['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx'].includes(e)) {
        return parseJavaScriptLike(content, relPath);
    }
    if (e === '.py') {
        return parsePythonBlocks(content, relPath);
    }
    if (['.rs', '.go'].includes(e)) {
        return parseBraceBlocks(content, relPath, e);
    }
    return chunkByFixedWindows(content, relPath, 'text');
}

function chunkByFixedWindows(content, relPath, kind) {
    const lines = content.split('\n');
    const chunks = [];
    const size = 2000;
    const step = 1600;
    let offset = 0;
    let idx = 0;
    while (offset < content.length) {
        const slice = content.slice(offset, offset + size);
        if (slice.trim().length >= MIN_CHUNK_CHARS) {
            const startLine = content.slice(0, offset).split('\n').length;
            const endLine = startLine + slice.split('\n').length - 1;
            chunks.push({
                symbol: `${path.basename(relPath)}#${idx}`,
                kind,
                startLine,
                endLine,
                text: slice
            });
            idx++;
        }
        offset += step;
    }
    if (chunks.length === 0 && content.trim().length >= MIN_CHUNK_CHARS) {
        chunks.push({
            symbol: path.basename(relPath),
            kind,
            startLine: 1,
            endLine: lines.length,
            text: content.slice(0, MAX_CHUNK_CHARS)
        });
    }
    return mergeTiny(chunks);
}

function mergeTiny(chunks) {
    const out = [];
    for (const c of chunks) {
        if (out.length && c.text.length < 120 && out[out.length - 1].text.length + c.text.length <= MAX_CHUNK_CHARS) {
            const prev = out[out.length - 1];
            prev.text += '\n\n' + c.text;
            prev.endLine = Math.max(prev.endLine, c.endLine);
            prev.symbol = prev.symbol + '+' + c.symbol;
        } else {
            out.push({ ...c });
        }
    }
    return out;
}

function parseJavaScriptLike(content, relPath) {
    let parser;
    let traverse;
    try {
        parser = require('@babel/parser');
        traverse = require('@babel/traverse').default;
    } catch {
        return chunkByFixedWindows(content, relPath, 'js-fallback');
    }

    let ast;
    try {
        ast = parser.parse(content, {
            sourceType: 'unambiguous',
            allowReturnOutsideFunction: true,
            errorRecovery: true,
            plugins: [
                'typescript',
                'jsx',
                ['decorators', { decoratorsBeforeExport: true }],
                'classProperties',
                'classPrivateProperties',
                'classPrivateMethods',
                'importMeta',
                'topLevelAwait',
                'optionalChaining',
                'nullishCoalescingOperator',
                'objectRestSpread',
                'numericSeparator',
                'optionalCatchBinding',
                'dynamicImport'
            ]
        });
    } catch {
        return chunkByFixedWindows(content, relPath, 'js-parse-fallback');
    }

    const chunks = [];

    const pushNode = (node, kind, name) => {
        if (!node || node.start == null || node.end == null) return;
        let slice = content.slice(node.start, node.end);
        if (slice.length > MAX_CHUNK_CHARS) {
            slice = slice.slice(0, MAX_CHUNK_CHARS) + '\n...[truncated]';
        }
        if (slice.trim().length < MIN_CHUNK_CHARS) return;
        const startLine = node.loc ? node.loc.start.line : 1;
        const endLine = node.loc ? node.loc.end.line : startLine;
        chunks.push({
            symbol: name || kind,
            kind,
            startLine,
            endLine,
            text: slice
        });
    };

    traverse(ast, {
        FunctionDeclaration(path) {
            const n = path.node;
            const name = n.id?.name || 'function';
            pushNode(n, 'function', name);
        },
        ClassDeclaration(path) {
            const n = path.node;
            const name = n.id?.name || 'class';
            pushNode(n, 'class', name);
        },
        TSInterfaceDeclaration(path) {
            const n = path.node;
            pushNode(n, 'interface', n.id?.name || 'interface');
        },
        TSEnumDeclaration(path) {
            const n = path.node;
            pushNode(n, 'enum', n.id?.name || 'enum');
        }
    });

    if (chunks.length === 0) {
        return chunkByFixedWindows(content, relPath, 'js-empty');
    }
    return mergeTiny(chunks);
}

function parsePythonBlocks(content, relPath) {
    const lines = content.split('\n');
    const chunks = [];
    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        const m = /^(async\s+)?def\s+(\w+)\s*\(|^class\s+(\w+)/.exec(line);
        if (m) {
            const sym = m[2] || m[3] || 'block';
            const startLine = i + 1;
            const baseIndent = line.match(/^(\s*)/)[1].length;
            let j = i + 1;
            while (j < lines.length) {
                const L = lines[j];
                if (L.trim() === '') {
                    j++;
                    continue;
                }
                const ind = L.match(/^(\s*)/)[1].length;
                if (ind <= baseIndent && /^(async\s+)?def\s+|^class\s+/.test(L)) break;
                j++;
            }
            const blockLines = lines.slice(i, j);
            let text = blockLines.join('\n');
            if (text.length > MAX_CHUNK_CHARS) text = text.slice(0, MAX_CHUNK_CHARS) + '\n...[truncated]';
            if (text.trim().length >= MIN_CHUNK_CHARS) {
                chunks.push({
                    symbol: sym,
                    kind: m[0].includes('class') ? 'class' : 'function',
                    startLine,
                    endLine: j,
                    text
                });
            }
            i = j;
            continue;
        }
        i++;
    }
    if (chunks.length === 0) {
        return chunkByFixedWindows(content, relPath, 'py-fallback');
    }
    return mergeTiny(chunks);
}

function parseBraceBlocks(content, relPath, ext) {
    return chunkByFixedWindows(content, relPath, ext === '.rs' ? 'rust' : 'go');
}

module.exports = {
    parseFileToChunks,
    MAX_CHUNK_CHARS,
};
