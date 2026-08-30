const test = require("node:test");
const assert = require("node:assert/strict");
const mod = require("./index.js");

test("getHealth", () => {
  assert.deepEqual(mod.getHealth(), { ok: true });
});
