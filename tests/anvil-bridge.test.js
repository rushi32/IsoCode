const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const {
    isoToAnvilPerm,
    mapAnvilEvent,
    shouldUseAnvil,
    resolveAnvilRoot,
    resolveAnvilAskDecision,
    parseAnvilAskCategory,
} = require('../server/anvilBridge');

test('isoToAnvilPerm maps never/deny to deny, always/allow to allow, ask to ask', () => {
    assert.equal(isoToAnvilPerm('never'), 'deny');
    assert.equal(isoToAnvilPerm('deny'), 'deny');
    assert.equal(isoToAnvilPerm('always'), 'allow');
    assert.equal(isoToAnvilPerm('allow'), 'allow');
    assert.equal(isoToAnvilPerm('ask'), 'ask');
    assert.equal(isoToAnvilPerm(undefined), 'ask');
});

test('parseAnvilAskCategory extracts kind from Anvil ask prompt', () => {
    assert.equal(parseAnvilAskCategory('write: {"path":"a.js"}'), 'write');
    assert.equal(parseAnvilAskCategory('shell: {"cmd":"npm test"}'), 'shell');
});

test('resolveAnvilAskDecision allows Agent+ and denies write/shell ask in Agent mode', () => {
    const perms = { write_file: 'ask', run_shell: 'ask', git: 'ask' };
    assert.equal(resolveAnvilAskDecision('write', { agentPlus: true, perms }), 'allow');
    assert.equal(resolveAnvilAskDecision('write', { agentPlus: false, perms }), 'deny');
    assert.equal(resolveAnvilAskDecision('shell', { agentPlus: false, perms }), 'deny');
    assert.equal(resolveAnvilAskDecision('git', { agentPlus: false, perms }), 'deny');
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

test('mapAnvilEvent emits heat_summary on metrics with HIR and proof', () => {
    const out = [];
    mapAnvilEvent(
        { type: 'metrics', data: { status: 'completed', steps: 4, humanInterventions: 0, proof: true } },
        (obj) => out.push(obj),
    );
    assert.equal(out[0].type, 'heat_summary');
    assert.equal(out[0].HIR, 0);
    assert.equal(out[0].proof, true);
    assert.equal(out[0].steps, 4);
});

test('resolveAnvilRoot finds sibling Anvil kernel when present', () => {
    const anvil = path.resolve(__dirname, '..', '..', 'anvil');
    const root = resolveAnvilRoot([anvil]);
    if (root) {
        assert.equal(root, anvil);
    }
});

test('resolveAnvilRoot finds bundled vendor kernel when present', () => {
    const vendor = path.resolve(__dirname, '..', 'server', 'vendor', 'anvil');
    const root = resolveAnvilRoot([vendor]);
    if (root) {
        assert.equal(root, vendor);
    }
});
