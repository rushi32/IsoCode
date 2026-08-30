const assert = require('node:assert/strict');
const { test } = require('node:test');
const { isComplexTask, pickModelForTask } = require('../server/model-router');

test('isComplexTask detects long messages', () => {
    assert.equal(isComplexTask('x'.repeat(221)), true);
    assert.equal(isComplexTask('short task'), false);
});

test('isComplexTask detects multiline numbered steps', () => {
    assert.equal(isComplexTask('Do this:\n1. first\n2. second'), true);
    assert.equal(isComplexTask('step 1 only'), false);
});

test('isComplexTask detects complexity keywords', () => {
    for (const kw of ['refactor', 'multi-file', 'architecture', 'migrate', 'all files', 'proof', 'test suite']) {
        assert.equal(isComplexTask(`please ${kw} the codebase`), true, kw);
    }
});

test('pickModelForTask prefers selectedModel', () => {
    assert.equal(
        pickModelForTask({
            message: 'refactor everything',
            selectedModel: 'custom-model',
            modelSimple: 'simple',
            modelComplex: 'complex',
            fallback: 'fb',
        }),
        'custom-model'
    );
});

test('pickModelForTask routes complex tasks to modelComplex', () => {
    assert.equal(
        pickModelForTask({
            message: 'refactor the auth module across all files',
            selectedModel: '',
            modelSimple: 'simple-model',
            modelComplex: 'complex-model',
            fallback: 'fallback-model',
        }),
        'complex-model'
    );
});

test('pickModelForTask routes simple tasks to modelSimple', () => {
    assert.equal(
        pickModelForTask({
            message: 'fix typo',
            selectedModel: null,
            modelSimple: 'simple-model',
            modelComplex: 'complex-model',
            fallback: 'fallback-model',
        }),
        'simple-model'
    );
});

test('pickModelForTask uses fallback when routing model unset', () => {
    assert.equal(
        pickModelForTask({
            message: 'hello',
            modelSimple: '',
            modelComplex: '',
            fallback: 'qwen2.5-coder:7b',
        }),
        'qwen2.5-coder:7b'
    );
});
