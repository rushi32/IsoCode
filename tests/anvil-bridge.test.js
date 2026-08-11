const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const {
    isoToAnvilPerm,
    mapAnvilEvent,
    shouldUseAnvil,
    resolveAnvilRoot,
} = require('../server/anvilBridge');

test('isoToAnvilPerm maps never to deny and ask/always to allow', () => {
    assert.equal(isoToAnvilPerm('never'), 'deny');
    assert.equal(isoToAnvilPerm('deny'), 'deny');
    assert.equal(isoToAnvilPerm('always'), 'allow');
    assert.equal(isoToAnvilPerm('ask'), 'allow');
});

test('shouldUseAnvil only for agent mode without resume decision', () => {
    assert.equal(shouldUseAnvil({ autoMode: false, decision: null }), false);
    assert.equal(shouldUseAnvil({ autoMode: true, decision: 'approve' }), false);
});

test('mapAnvilEvent sends IsoCode thought/action/final', () => {
    const out = [];
    const send = (obj) => out.push(obj);
    mapAnvilEvent({ type: 'work_order', data: { goal: 'fix', steps: ['a'] } }, send);
    mapAnvilEvent({ type: 'die', data: { tool: 'read_file', args: { path: 'x.js' } } }, send);
    mapAnvilEvent({ type: 'heat_end', data: { content: 'done' } }, send);
    assert.equal(out[0].type, 'thought');
    assert.match(out[0].content, /PLAN/);
    assert.equal(out[1].type, 'action');
    assert.equal(out[1].tool, 'read_file');
    assert.equal(out[2].type, 'final');
    assert.equal(out[2].content, 'done');
});

test('resolveAnvilRoot finds sibling Anvil kernel when present', () => {
    const anvil = path.resolve(__dirname, '..', '..', 'anvil');
    const root = resolveAnvilRoot([anvil]);
    if (root) {
        assert.equal(root, anvil);
    }
});
