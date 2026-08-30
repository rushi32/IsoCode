const COMPLEX_KEYWORDS = /\b(refactor|multi[-\s]?file|architecture|migrate|all files|proof|test suite)\b/i;

function isComplexTask(message) {
    const msg = String(message || '').trim();
    if (!msg) return false;
    if (msg.length > 220) return true;
    if (/\n\s*\d+\.\s/.test(msg)) return true;
    if (COMPLEX_KEYWORDS.test(msg)) return true;
    return false;
}

function pickModelForTask({ message, selectedModel, modelSimple, modelComplex, fallback = '' }) {
    const selected = selectedModel != null ? String(selectedModel).trim() : '';
    if (selected) return selected;

    const routed = isComplexTask(message)
        ? (modelComplex != null ? String(modelComplex).trim() : '')
        : (modelSimple != null ? String(modelSimple).trim() : '');
    if (routed) return routed;

    const fb = fallback != null ? String(fallback).trim() : '';
    return fb;
}

module.exports = {
    COMPLEX_KEYWORDS,
    isComplexTask,
    pickModelForTask,
};
