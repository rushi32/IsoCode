"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __commonJS = (cb, mod) => function __require() {
  return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// node_modules/ignore/index.js
var require_ignore = __commonJS({
  "node_modules/ignore/index.js"(exports2, module2) {
    function makeArray(subject) {
      return Array.isArray(subject) ? subject : [subject];
    }
    var UNDEFINED = void 0;
    var EMPTY = "";
    var SPACE = " ";
    var ESCAPE = "\\";
    var REGEX_TEST_BLANK_LINE = /^\s+$/;
    var REGEX_INVALID_TRAILING_BACKSLASH = /(?:[^\\]|^)\\$/;
    var REGEX_REPLACE_LEADING_EXCAPED_EXCLAMATION = /^\\!/;
    var REGEX_REPLACE_LEADING_EXCAPED_HASH = /^\\#/;
    var REGEX_SPLITALL_CRLF = /\r?\n/g;
    var REGEX_TEST_INVALID_PATH = /^\.{0,2}\/|^\.{1,2}$/;
    var REGEX_TEST_TRAILING_SLASH = /\/$/;
    var SLASH = "/";
    var TMP_KEY_IGNORE = "node-ignore";
    if (typeof Symbol !== "undefined") {
      TMP_KEY_IGNORE = Symbol.for("node-ignore");
    }
    var KEY_IGNORE = TMP_KEY_IGNORE;
    var define = (object, key, value) => {
      Object.defineProperty(object, key, { value });
      return value;
    };
    var REGEX_REGEXP_RANGE = /([0-z])-([0-z])/g;
    var RETURN_FALSE = () => false;
    var sanitizeRange = (range) => range.replace(
      REGEX_REGEXP_RANGE,
      (match, from, to) => from.charCodeAt(0) <= to.charCodeAt(0) ? match : EMPTY
    );
    var negateRange = (range) => range.startsWith("!") || range.startsWith("\\^") ? `^${range.slice(range[0] === "!" ? 1 : 2)}` : range;
    var cleanRangeBackSlash = (slashes) => {
      const { length } = slashes;
      return slashes.slice(0, length - length % 2);
    };
    var REPLACERS = [
      [
        // Remove BOM
        // TODO:
        // Other similar zero-width characters?
        /^\uFEFF/,
        () => EMPTY
      ],
      // > Trailing spaces are ignored unless they are quoted with backslash ("\")
      [
        // (a\ ) -> (a )
        // (a  ) -> (a)
        // (a ) -> (a)
        // (a \ ) -> (a  )
        /((?:\\\\)*?)(\\?\s+)$/,
        (_, m1, m2) => m1 + (m2.indexOf("\\") === 0 ? SPACE : EMPTY)
      ],
      // Replace (\ ) with ' '
      // (\ ) -> ' '
      // (\\ ) -> '\\ '
      // (\\\ ) -> '\\ '
      [
        /(\\+?)\s/g,
        (_, m1) => {
          const { length } = m1;
          return m1.slice(0, length - length % 2) + SPACE;
        }
      ],
      // Escape metacharacters
      // which is written down by users but means special for regular expressions.
      // > There are 12 characters with special meanings:
      // > - the backslash \,
      // > - the caret ^,
      // > - the dollar sign $,
      // > - the period or dot .,
      // > - the vertical bar or pipe symbol |,
      // > - the question mark ?,
      // > - the asterisk or star *,
      // > - the plus sign +,
      // > - the opening parenthesis (,
      // > - the closing parenthesis ),
      // > - and the opening square bracket [,
      // > - the opening curly brace {,
      // > These special characters are often called "metacharacters".
      [
        /[\\$.|*+(){^]/g,
        (match) => `\\${match}`
      ],
      [
        // > a question mark (?) matches a single character
        /(?!\\)\?/g,
        () => "[^/]"
      ],
      // leading slash
      [
        // > A leading slash matches the beginning of the pathname.
        // > For example, "/*.c" matches "cat-file.c" but not "mozilla-sha1/sha1.c".
        // A leading slash matches the beginning of the pathname
        /^\//,
        () => "^"
      ],
      // replace special metacharacter slash after the leading slash
      [
        /\//g,
        () => "\\/"
      ],
      [
        // > A leading "**" followed by a slash means match in all directories.
        // > For example, "**/foo" matches file or directory "foo" anywhere,
        // > the same as pattern "foo".
        // > "**/foo/bar" matches file or directory "bar" anywhere that is directly
        // >   under directory "foo".
        // Notice that the '*'s have been replaced as '\\*'
        /^\^*(?:\\\*\\\*\\\/)+/,
        // '**/foo' <-> 'foo'
        () => "^(?:.*\\/)?"
      ],
      // starting
      [
        // there will be no leading '/'
        //   (which has been replaced by section "leading slash")
        // If starts with '**', adding a '^' to the regular expression also works
        /^(?=[^^])/,
        function startingReplacer() {
          return !/\/(?!$)/.test(this) ? "(?:^|\\/)" : "^";
        }
      ],
      // two globstars
      [
        // Use lookahead assertions so that we could match more than one `'/**'`
        /\\\/\\\*\\\*(?=\\\/|$)/g,
        // Zero, one or several directories
        // should not use '*', or it will be replaced by the next replacer
        // Check if it is not the last `'/**'`
        (_, index, str) => index + 6 < str.length ? "(?:\\/[^\\/]+)*" : "\\/.+"
      ],
      // normal intermediate wildcards
      [
        // Never replace escaped '*'
        // ignore rule '\*' will match the path '*'
        // 'abc.*/' -> go
        // 'abc.*'  -> skip this rule,
        //    coz trailing single wildcard will be handed by [trailing wildcard]
        /(^|[^\\]+)(\\\*)+(?=.+)/g,
        // '*.js' matches '.js'
        // '*.js' doesn't match 'abc'
        (_, p1, p2) => {
          const unescaped = p2.replace(/\\\*/g, "[^\\/]*");
          return p1 + unescaped;
        }
      ],
      [
        // unescape, revert step 3 except for back slash
        // For example, if a user escape a '\\*',
        // after step 3, the result will be '\\\\\\*'
        /\\\\\\(?=[$.|*+(){^])/g,
        () => ESCAPE
      ],
      [
        // '\\\\' -> '\\'
        /\\\\/g,
        () => ESCAPE
      ],
      [
        // > The range notation, e.g. [a-zA-Z],
        // > can be used to match one of the characters in a range.
        // `\` is escaped by step 3
        /(\\)?\[([^\]/]*?)(\\*)($|\])/g,
        (match, leadEscape, range, endEscape, close) => leadEscape === ESCAPE ? `\\[${range}${cleanRangeBackSlash(endEscape)}${close}` : close === "]" ? endEscape.length % 2 === 0 ? `[${negateRange(sanitizeRange(range))}${endEscape}]` : "[]" : "[]"
      ],
      // ending
      [
        // 'js' will not match 'js.'
        // 'ab' will not match 'abc'
        /(?:[^*])$/,
        // WTF!
        // https://git-scm.com/docs/gitignore
        // changes in [2.22.1](https://git-scm.com/docs/gitignore/2.22.1)
        // which re-fixes #24, #38
        // > If there is a separator at the end of the pattern then the pattern
        // > will only match directories, otherwise the pattern can match both
        // > files and directories.
        // 'js*' will not match 'a.js'
        // 'js/' will not match 'a.js'
        // 'js' will match 'a.js' and 'a.js/'
        (match) => /\/$/.test(match) ? `${match}$` : `${match}(?=$|\\/$)`
      ]
    ];
    var REGEX_REPLACE_TRAILING_WILDCARD = /(^|\\\/)?\\\*$/;
    var MODE_IGNORE = "regex";
    var MODE_CHECK_IGNORE = "checkRegex";
    var UNDERSCORE = "_";
    var TRAILING_WILD_CARD_REPLACERS = {
      [MODE_IGNORE](_, p1) {
        const prefix = p1 ? `${p1}[^/]+` : "[^/]*";
        return `${prefix}(?=$|\\/$)`;
      },
      [MODE_CHECK_IGNORE](_, p1) {
        const prefix = p1 ? `${p1}[^/]*` : "[^/]*";
        return `${prefix}(?=$|\\/$)`;
      }
    };
    var makeRegexPrefix = (pattern) => REPLACERS.reduce(
      (prev, [matcher, replacer]) => prev.replace(matcher, replacer.bind(pattern)),
      pattern
    );
    var isString = (subject) => typeof subject === "string";
    var checkPattern = (pattern) => pattern && isString(pattern) && !REGEX_TEST_BLANK_LINE.test(pattern) && !REGEX_INVALID_TRAILING_BACKSLASH.test(pattern) && pattern.indexOf("#") !== 0;
    var splitPattern = (pattern) => pattern.split(REGEX_SPLITALL_CRLF).filter(Boolean);
    var IgnoreRule = class {
      constructor(pattern, mark, body, ignoreCase, negative, prefix) {
        this.pattern = pattern;
        this.mark = mark;
        this.negative = negative;
        define(this, "body", body);
        define(this, "ignoreCase", ignoreCase);
        define(this, "regexPrefix", prefix);
      }
      get regex() {
        const key = UNDERSCORE + MODE_IGNORE;
        if (this[key]) {
          return this[key];
        }
        return this._make(MODE_IGNORE, key);
      }
      get checkRegex() {
        const key = UNDERSCORE + MODE_CHECK_IGNORE;
        if (this[key]) {
          return this[key];
        }
        return this._make(MODE_CHECK_IGNORE, key);
      }
      _make(mode, key) {
        const str = this.regexPrefix.replace(
          REGEX_REPLACE_TRAILING_WILDCARD,
          // It does not need to bind pattern
          TRAILING_WILD_CARD_REPLACERS[mode]
        );
        const regex = this.ignoreCase ? new RegExp(str, "i") : new RegExp(str);
        return define(this, key, regex);
      }
    };
    var createRule = ({
      pattern,
      mark
    }, ignoreCase) => {
      let negative = false;
      let body = pattern;
      if (body.indexOf("!") === 0) {
        negative = true;
        body = body.substr(1);
      }
      body = body.replace(REGEX_REPLACE_LEADING_EXCAPED_EXCLAMATION, "!").replace(REGEX_REPLACE_LEADING_EXCAPED_HASH, "#");
      const regexPrefix = makeRegexPrefix(body);
      return new IgnoreRule(
        pattern,
        mark,
        body,
        ignoreCase,
        negative,
        regexPrefix
      );
    };
    var RuleManager = class {
      constructor(ignoreCase) {
        this._ignoreCase = ignoreCase;
        this._rules = [];
      }
      _add(pattern) {
        if (pattern && pattern[KEY_IGNORE]) {
          this._rules = this._rules.concat(pattern._rules._rules);
          this._added = true;
          return;
        }
        if (isString(pattern)) {
          pattern = {
            pattern
          };
        }
        if (checkPattern(pattern.pattern)) {
          const rule = createRule(pattern, this._ignoreCase);
          this._added = true;
          this._rules.push(rule);
        }
      }
      // @param {Array<string> | string | Ignore} pattern
      add(pattern) {
        this._added = false;
        makeArray(
          isString(pattern) ? splitPattern(pattern) : pattern
        ).forEach(this._add, this);
        return this._added;
      }
      // Test one single path without recursively checking parent directories
      //
      // - checkUnignored `boolean` whether should check if the path is unignored,
      //   setting `checkUnignored` to `false` could reduce additional
      //   path matching.
      // - check `string` either `MODE_IGNORE` or `MODE_CHECK_IGNORE`
      // @returns {TestResult} true if a file is ignored
      test(path12, checkUnignored, mode) {
        let ignored = false;
        let unignored = false;
        let matchedRule;
        this._rules.forEach((rule) => {
          const { negative } = rule;
          if (unignored === negative && ignored !== unignored || negative && !ignored && !unignored && !checkUnignored) {
            return;
          }
          const matched = rule[mode].test(path12);
          if (!matched) {
            return;
          }
          ignored = !negative;
          unignored = negative;
          matchedRule = negative ? UNDEFINED : rule;
        });
        const ret = {
          ignored,
          unignored
        };
        if (matchedRule) {
          ret.rule = matchedRule;
        }
        return ret;
      }
    };
    var throwError = (message, Ctor) => {
      throw new Ctor(message);
    };
    var checkPath = (path12, originalPath, doThrow) => {
      if (!isString(path12)) {
        return doThrow(
          `path must be a string, but got \`${originalPath}\``,
          TypeError
        );
      }
      if (!path12) {
        return doThrow(`path must not be empty`, TypeError);
      }
      if (checkPath.isNotRelative(path12)) {
        const r = "`path.relative()`d";
        return doThrow(
          `path should be a ${r} string, but got "${originalPath}"`,
          RangeError
        );
      }
      return true;
    };
    var isNotRelative = (path12) => REGEX_TEST_INVALID_PATH.test(path12);
    checkPath.isNotRelative = isNotRelative;
    checkPath.convert = (p) => p;
    var Ignore = class {
      constructor({
        ignorecase = true,
        ignoreCase = ignorecase,
        allowRelativePaths = false
      } = {}) {
        define(this, KEY_IGNORE, true);
        this._rules = new RuleManager(ignoreCase);
        this._strictPathCheck = !allowRelativePaths;
        this._initCache();
      }
      _initCache() {
        this._ignoreCache = /* @__PURE__ */ Object.create(null);
        this._testCache = /* @__PURE__ */ Object.create(null);
      }
      add(pattern) {
        if (this._rules.add(pattern)) {
          this._initCache();
        }
        return this;
      }
      // legacy
      addPattern(pattern) {
        return this.add(pattern);
      }
      // @returns {TestResult}
      _test(originalPath, cache, checkUnignored, slices) {
        const path12 = originalPath && checkPath.convert(originalPath);
        checkPath(
          path12,
          originalPath,
          this._strictPathCheck ? throwError : RETURN_FALSE
        );
        return this._t(path12, cache, checkUnignored, slices);
      }
      checkIgnore(path12) {
        if (!REGEX_TEST_TRAILING_SLASH.test(path12)) {
          return this.test(path12);
        }
        const slices = path12.split(SLASH).filter(Boolean);
        slices.pop();
        if (slices.length) {
          const parent = this._t(
            slices.join(SLASH) + SLASH,
            this._testCache,
            true,
            slices
          );
          if (parent.ignored) {
            return parent;
          }
        }
        return this._rules.test(path12, false, MODE_CHECK_IGNORE);
      }
      _t(path12, cache, checkUnignored, slices) {
        if (path12 in cache) {
          return cache[path12];
        }
        if (!slices) {
          slices = path12.split(SLASH).filter(Boolean);
        }
        slices.pop();
        if (!slices.length) {
          return cache[path12] = this._rules.test(path12, checkUnignored, MODE_IGNORE);
        }
        const parent = this._t(
          slices.join(SLASH) + SLASH,
          cache,
          checkUnignored,
          slices
        );
        return cache[path12] = parent.ignored ? parent : this._rules.test(path12, checkUnignored, MODE_IGNORE);
      }
      ignores(path12) {
        return this._test(path12, this._ignoreCache, false).ignored;
      }
      createFilter() {
        return (path12) => !this.ignores(path12);
      }
      filter(paths) {
        return makeArray(paths).filter(this.createFilter());
      }
      // @returns {TestResult}
      test(path12) {
        return this._test(path12, this._testCache, true);
      }
    };
    var factory = (options) => new Ignore(options);
    var isPathValid = (path12) => checkPath(path12 && checkPath.convert(path12), path12, RETURN_FALSE);
    var setupWindows = () => {
      const makePosix = (str) => /^\\\\\?\\/.test(str) || /["<>|\u0000-\u001F]+/u.test(str) ? str : str.replace(/\\/g, "/");
      checkPath.convert = makePosix;
      const REGEX_TEST_WINDOWS_PATH_ABSOLUTE = /^[a-z]:\//i;
      checkPath.isNotRelative = (path12) => REGEX_TEST_WINDOWS_PATH_ABSOLUTE.test(path12) || isNotRelative(path12);
    };
    if (
      // Detect `process` so that it can run in browsers.
      typeof process !== "undefined" && process.platform === "win32"
    ) {
      setupWindows();
    }
    module2.exports = factory;
    factory.default = factory;
    module2.exports.isPathValid = isPathValid;
    define(module2.exports, Symbol.for("setupWindows"), setupWindows);
  }
});

// src/kernel/index.ts
var index_exports = {};
__export(index_exports, {
  ContextEngine: () => ContextEngine,
  FakeProvider: () => FakeProvider,
  HEAT_HEARTH_FLOOR: () => HEAT_HEARTH_FLOOR,
  HttpModelProvider: () => HttpModelProvider,
  InsufficientContextError: () => InsufficientContextError,
  PermissionGate: () => PermissionGate,
  TOOL_SCHEMAS: () => TOOL_SCHEMAS,
  analyzeTask: () => analyzeTask,
  applySplice: () => applySplice,
  assayHeat: () => assayHeat,
  assertAgentContextWindow: () => assertAgentContextWindow,
  buildChargeCode: () => buildChargeCode,
  buildChargeMemory: () => buildChargeMemory,
  buildGrain: () => buildGrain,
  buildRepoMap: () => buildRepoMap,
  classifyError: () => classifyError,
  detectProofCommand: () => detectProofCommand,
  estimateTokens: () => estimateTokens,
  fetchOllamaStock: () => fetchOllamaStock,
  formatStockLine: () => formatStockLine,
  keyedDieSchemas: () => keyedDieSchemas,
  kindFromTask: () => kindFromTask,
  listExtDies: () => listExtDies,
  listHeatIds: () => listHeatIds,
  loadExtDiesConfig: () => loadExtDiesConfig,
  loadHeat: () => loadHeat,
  nextRecovery: () => nextRecovery,
  packBudget: () => packBudget,
  pickStock: () => pickStock,
  proofChildEnv: () => proofChildEnv,
  readShopCard: () => readShopCard,
  runAgent: () => runAgent,
  runExtDie: () => runExtDie,
  runProof: () => runProof,
  runTool: () => runTool,
  searchHallmarks: () => searchHallmarks,
  searchWorkspace: () => searchWorkspace,
  sparkRank: () => sparkRank,
  taskSearchQueries: () => taskSearchQueries,
  toProviderTools: () => toProviderTools,
  writeHallmark: () => writeHallmark,
  writeHeatLog: () => writeHeatLog
});
module.exports = __toCommonJS(index_exports);

// src/kernel/context/budget.ts
var CHARS_PER_TOKEN = 3.5;
var BASE_WINDOW = 16384;
var BASE = {
  system: 2048,
  task: 2048,
  code: 6144,
  decisions: 2048,
  tools: 2048,
  memory: 1024,
  buffer: 1024
};
function estimateTokens(text) {
  if (!text) return 0;
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}
function packBudget(window) {
  const scale = window / BASE_WINDOW;
  const allocations = {};
  let used = 0;
  const slots = Object.keys(BASE);
  for (const slot of slots) {
    const raw = Math.max(64, Math.floor(BASE[slot] * scale));
    allocations[slot] = raw;
    used += raw;
  }
  if (used > window) {
    const overflow = used - window;
    allocations.code = Math.max(64, allocations.code - overflow);
  }
  if (window >= 32768) {
    const floors = {
      system: Math.max(1536, Math.floor(BASE.system)),
      task: Math.max(1536, Math.floor(BASE.task)),
      decisions: Math.max(768, Math.floor(BASE.decisions * 0.5)),
      tools: Math.max(1024, Math.floor(BASE.tools * 0.75)),
      memory: Math.max(512, Math.floor(BASE.memory * 0.75)),
      buffer: Math.max(1024, Math.floor(BASE.buffer))
    };
    let reserved = 0;
    for (const slot of Object.keys(floors)) {
      allocations[slot] = floors[slot];
      reserved += floors[slot];
    }
    allocations.code = Math.max(allocations.code, window - reserved);
  }
  return { window, allocations };
}

// src/kernel/charge/engine.ts
function asText(value) {
  return Array.isArray(value) ? value.join("\n") : value;
}
function packSection(text, maxTokens) {
  const truncated = truncateToTokens(text, maxTokens);
  return { text: truncated, tokens: estimateTokens(truncated) };
}
function truncateToTokens(text, maxTokens) {
  if (estimateTokens(text) <= maxTokens) return text;
  const maxChars = Math.max(32, Math.floor(maxTokens * 3.5));
  if (text.length <= maxChars) return text;
  const head = Math.floor(maxChars * 0.7);
  const tail = Math.floor(maxChars * 0.2);
  const omitted = text.length - head - tail;
  return `${text.slice(0, head)}

... [${omitted} characters omitted] ...

${text.slice(-tail)}`;
}
var ContextEngine = class {
  constructor(window) {
    this.window = window;
  }
  pack(sources) {
    const budget = packBudget(this.window);
    const sections = {
      system: packSection(sources.system, budget.allocations.system),
      task: packSection(sources.task, budget.allocations.task),
      code: packSection(sources.code, budget.allocations.code),
      decisions: packSection(asText(sources.decisions), budget.allocations.decisions),
      tools: packSection(asText(sources.tools), budget.allocations.tools),
      memory: packSection(sources.memory, budget.allocations.memory)
    };
    let prompt = [
      "# System",
      sections.system.text,
      "# Task",
      sections.task.text,
      "# Workspace grain",
      sections.code.text,
      "# Previous decisions",
      sections.decisions.text,
      "# Die results",
      sections.tools.text,
      "# Memory",
      sections.memory.text
    ].join("\n\n");
    if (estimateTokens(prompt) > this.window) {
      prompt = truncateToTokens(prompt, this.window);
    }
    const totalTokens = estimateTokens(prompt);
    return {
      prompt,
      totalTokens,
      sections,
      allocations: budget.allocations,
      leftover: Math.max(0, this.window - totalTokens)
    };
  }
};

// src/kernel/heat.ts
var import_node_crypto2 = require("node:crypto");

// src/kernel/context/transcript.ts
function estimateMessagesTokens(messages) {
  let total = 0;
  for (const message of messages) {
    total += estimateTokens(message.content);
    if (message.name) total += estimateTokens(message.name);
    if (message.toolCallId) total += estimateTokens(message.toolCallId);
    total += 4;
  }
  return total;
}
function trimTranscript(messages, budgetTokens, keepRecent = 8) {
  if (messages.length === 0) return messages;
  if (estimateMessagesTokens(messages) <= budgetTokens) return [...messages];
  const head = [];
  let index = 0;
  if (messages[0]?.role === "system") {
    head.push(messages[0]);
    index = 1;
  }
  if (messages[index]?.role === "user") {
    head.push(messages[index]);
    index += 1;
  }
  const rest = messages.slice(index);
  const recentCount = Math.min(keepRecent, rest.length);
  const recent = rest.slice(rest.length - recentCount);
  let middle = rest.slice(0, Math.max(0, rest.length - recentCount));
  let candidate = [...head, ...middle, ...recent];
  while (middle.length > 0 && estimateMessagesTokens(candidate) > budgetTokens) {
    middle = middle.slice(1);
    candidate = [...head, ...middle, ...recent];
  }
  if (estimateMessagesTokens(candidate) > budgetTokens && recent.length > 2) {
    const shrunkRecent = recent.slice(-Math.max(2, Math.floor(recent.length / 2)));
    candidate = [...head, ...shrunkRecent];
  }
  if (candidate.length < messages.length) {
    const notice = {
      role: "user",
      content: "[Anvil trimmed older transcript turns to stay under hearth budget.]"
    };
    return [...head, notice, ...candidate.slice(head.length)];
  }
  return candidate;
}

// src/kernel/types.ts
function assertNever(value, label) {
  throw new Error(`unhandled ${label}: ${JSON.stringify(value)}`);
}

// src/kernel/parse.ts
function parseAgentAction(text) {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error("Unexpected token: empty model output");
  }
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = fenced ? fenced[1].trim() : trimmed;
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end < 0) {
    throw new Error("Unexpected token: no JSON object in model output");
  }
  const parsed = JSON.parse(raw.slice(start, end + 1));
  const type = parsed.type;
  switch (type) {
    case "work_order": {
      const body = parsed;
      return {
        type: "work_order",
        goal: String(body.goal ?? ""),
        steps: Array.isArray(body.steps) ? body.steps.map(String) : []
      };
    }
    case "die": {
      const body = parsed;
      return {
        type: "die",
        tool: String(body.tool ?? ""),
        args: body.args && typeof body.args === "object" ? body.args : {}
      };
    }
    case "ask": {
      const body = parsed;
      return { type: "ask", question: String(body.question ?? "") };
    }
    case "heat_end": {
      const body = parsed;
      return { type: "heat_end", content: String(body.content ?? "") };
    }
    default:
      throw new Error(`Unexpected token: unknown action type ${String(type)}`);
  }
}

// src/kernel/permissions.ts
var PermissionGate = class {
  constructor(policy, ask) {
    this.policy = policy;
    this.ask = ask;
  }
  interventionCount = 0;
  async authorize(kind, detail = {}) {
    const setting = this.policy[kind];
    switch (setting) {
      case "allow":
        return "allow";
      case "deny":
        throw new Error(`Permission denied: ${kind}`);
      case "ask": {
        if (!this.ask) {
          throw new Error(`Permission ask required for ${kind} but no handler is configured`);
        }
        this.interventionCount += 1;
        const decision = await this.ask({ kind, detail });
        if (decision !== "allow") {
          throw new Error(`Permission denied: ${kind}`);
        }
        return "allow";
      }
      default:
        return assertNever(setting, "permission");
    }
  }
};

// src/kernel/work-order.ts
var COMPLEX_RE = /\b(authentication|authorize|jwt|oauth|refactor|multi[-\s]?file|architecture|migrate|roadmap|sprint)\b/i;
function analyzeTask(task) {
  const trimmed = task.trim();
  if (!trimmed) {
    return { needsPlan: false, complexity: "simple", reason: "empty" };
  }
  if (/\n\s*\d+\.\s/.test(trimmed)) {
    return { needsPlan: true, complexity: "complex", reason: "checklist" };
  }
  if (trimmed.length > 220 || /\n/.test(trimmed)) {
    return { needsPlan: true, complexity: "complex", reason: "long-or-multiline" };
  }
  if (COMPLEX_RE.test(trimmed)) {
    return { needsPlan: true, complexity: "complex", reason: "feature-keywords" };
  }
  return { needsPlan: false, complexity: "simple", reason: "single-step" };
}

// src/kernel/provider/guard.ts
var InsufficientContextError = class extends Error {
  info;
  constructor(info, minimum = 16384) {
    super(
      `Model ${info.name} reports context_window=${info.contextWindow}, which is below the ${minimum} token floor for agent mode. Ollama often defaults to 2k\u20134k; create a Modelfile with PARAMETER num_ctx ${minimum} (or 32768) and retry.`
    );
    this.name = "InsufficientContextError";
    this.info = info;
  }
};
function assertAgentContextWindow(info, minimum = 16384) {
  if (info.contextWindow < minimum) {
    throw new InsufficientContextError(info, minimum);
  }
}

// src/kernel/recover.ts
function classifyError(error) {
  const err = error;
  const message = String(err?.message ?? error);
  const code = String(err?.code ?? "");
  const lower = message.toLowerCase();
  if (code === "EACCES" || lower.includes("permission denied")) {
    return { class: "permission_denied", message };
  }
  if (code === "ETIMEDOUT" || lower.includes("timeout")) {
    return { class: "timeout", message };
  }
  if (lower.includes("json") || lower.includes("unexpected token")) {
    return { class: "invalid_json", message };
  }
  if (/\bfail\b/.test(lower) && /test/.test(lower)) {
    return { class: "test_failure", message };
  }
  if (lower.includes("syntax") || lower.includes("compile") || lower.includes("tsc")) {
    return { class: "compile_failure", message };
  }
  return { class: "unknown", message };
}
function nextRecovery(classified, attempts) {
  switch (classified.class) {
    case "invalid_json":
    case "model_failure":
    case "timeout":
    case "tool_failure":
      return attempts < 3 ? { action: "retry", reason: classified.class } : { action: "abort", reason: "retries exhausted" };
    case "test_failure":
    case "compile_failure":
      return attempts < 3 ? { action: "repair", reason: classified.class } : { action: "abort", reason: "could not repair" };
    case "permission_denied":
      return attempts >= 3 ? { action: "ask_user", reason: "permission denied" } : { action: "retry", reason: "permission denied" };
    case "unknown":
      return attempts >= 5 ? { action: "abort", reason: "unknown failure" } : { action: "retry", reason: "unknown failure" };
    default: {
      const _never = classified.class;
      return { action: "abort", reason: `unhandled ${_never}` };
    }
  }
}

// src/kernel/charge/pin.ts
var import_promises5 = require("node:fs/promises");
var import_node_path5 = __toESM(require("node:path"));

// src/kernel/context/hearth.ts
function hearthLimits(window) {
  const w = Math.max(16384, window);
  const budget = packBudget(w);
  const charBudget = Math.floor(w * CHARS_PER_TOKEN);
  return {
    window: w,
    codeTokens: budget.allocations.code,
    transcriptTokens: Math.max(8192, Math.floor(w * 0.88)),
    keepRecentMessages: Math.min(48, Math.max(12, Math.floor(w / 2048))),
    observationChars: Math.min(12e4, Math.max(12e3, Math.floor(charBudget * 0.12))),
    eventChars: Math.min(6e4, Math.max(8e3, Math.floor(charBudget * 0.06))),
    toolLogChars: Math.min(4e4, Math.max(4e3, Math.floor(charBudget * 0.04))),
    readFileChars: Math.min(2e5, Math.max(4e4, Math.floor(charBudget * 0.2))),
    repoTreeTokens: Math.max(2048, Math.floor(budget.allocations.code * 0.3)),
    searchMaxHits: Math.min(200, Math.max(60, Math.floor(w / 512))),
    pinFileCount: Math.min(48, Math.max(16, Math.floor(w / 1536))),
    pinFileChars: Math.min(8e4, Math.max(24e3, Math.floor(charBudget * 0.08))),
    shellMaxBuffer: Math.min(8 * 1024 * 1024, Math.max(1024 * 1024, Math.floor(w * 64)))
  };
}

// src/kernel/grain.ts
var import_promises2 = require("node:fs/promises");
var import_node_path2 = __toESM(require("node:path"));

// src/kernel/gitignore.ts
var import_promises = require("node:fs/promises");
var import_node_path = __toESM(require("node:path"));
var import_ignore = __toESM(require_ignore());
var ALWAYS_SKIP = ["node_modules", ".git", "out", "dist", ".anvil", "coverage"];
async function loadWorkspaceIgnore(workspace) {
  const ig = (0, import_ignore.default)();
  ig.add(ALWAYS_SKIP.map((name) => `${name}/`));
  ig.add(ALWAYS_SKIP);
  try {
    const text = await (0, import_promises.readFile)(import_node_path.default.join(workspace, ".gitignore"), "utf8");
    ig.add(text);
  } catch {
  }
  return (rel) => {
    const posix = rel.replaceAll("\\", "/").replace(/^\.\//, "");
    if (!posix || posix === ".") return false;
    return ig.ignores(posix);
  };
}

// src/kernel/grain.ts
var GRAIN_READ_CAP = 80;
var IMPORT_EXTENSIONS = [".js", ".ts", ".tsx", ".jsx", "/index.js", "/index.ts"];
var SYMBOL_RE = /^(?:export\s+)?(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z0-9_]+)/gm;
var IMPORT_RE = /(?:from\s+['"](\.\.?\/[^'"]+)['"]|require\s*\(\s*['"](\.\.?\/[^'"]+)['"]\s*\))/g;
async function walk(root, dir, files, ignored) {
  const entries = await (0, import_promises2.readdir)(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const full = import_node_path2.default.join(dir, entry.name);
    const rel = import_node_path2.default.relative(root, full).replaceAll("\\", "/");
    if (ignored(rel) || entry.isDirectory() && ignored(`${rel}/`)) continue;
    if (entry.isDirectory()) {
      await walk(root, full, files, ignored);
      continue;
    }
    files.push(rel);
  }
}
function extractSymbols(source) {
  const names = [];
  for (const match of source.matchAll(SYMBOL_RE)) {
    names.push(match[1]);
  }
  return names.slice(0, 12);
}
function resolveImport(fromFile, spec, knownFiles) {
  const base = import_node_path2.default.posix.dirname(fromFile);
  let resolved = import_node_path2.default.posix.normalize(import_node_path2.default.posix.join(base, spec)).replaceAll("\\", "/");
  if (resolved.startsWith("./")) resolved = resolved.slice(2);
  if (knownFiles.has(resolved)) return resolved;
  for (const ext of IMPORT_EXTENSIONS) {
    const candidate = `${resolved}${ext}`;
    if (knownFiles.has(candidate)) return candidate;
  }
  return resolved;
}
function extractImports(fromFile, source, knownFiles) {
  const imports = [];
  for (const match of source.matchAll(IMPORT_RE)) {
    const spec = match[1] ?? match[2];
    if (!spec) continue;
    imports.push(resolveImport(fromFile, spec, knownFiles));
  }
  return imports;
}
function taskMentionsFile(task, rel) {
  const lower = task.toLowerCase();
  const base = import_node_path2.default.posix.basename(rel).toLowerCase();
  const stem = base.replace(/\.[^.]+$/, "");
  if (stem.length >= 2 && lower.includes(stem)) return true;
  const parts = rel.toLowerCase().split("/");
  return parts.some((part) => {
    const name = part.replace(/\.[^.]+$/, "");
    return name.length >= 3 && lower.includes(name);
  });
}
async function buildGrain(workspace, task, tokenBudget) {
  const files = [];
  try {
    const ignored = await loadWorkspaceIgnore(workspace);
    await walk(workspace, workspace, files, ignored);
  } catch {
    return { text: "(unable to read workspace)", tokens: 8, files: [] };
  }
  const knownFiles = new Set(files);
  const symbolsByFile = /* @__PURE__ */ new Map();
  const importsByFile = /* @__PURE__ */ new Map();
  const importedByCount = /* @__PURE__ */ new Map();
  const readCandidates = [...files].sort((a, b) => {
    const aTask = taskMentionsFile(task, a) ? 1 : 0;
    const bTask = taskMentionsFile(task, b) ? 1 : 0;
    if (aTask !== bTask) return bTask - aTask;
    return a.localeCompare(b);
  });
  for (const rel of readCandidates.slice(0, GRAIN_READ_CAP)) {
    const isCode = /\.(js|ts|tsx|jsx|mjs|cjs|py|go|rs|java)$/i.test(rel);
    const isJs = /\.(js|ts|tsx|jsx|mjs|cjs)$/i.test(rel);
    if (!isCode) continue;
    try {
      const info = await (0, import_promises2.stat)(import_node_path2.default.join(workspace, rel));
      if (info.size >= 8e4) continue;
      const source = await (0, import_promises2.readFile)(import_node_path2.default.join(workspace, rel), "utf8");
      symbolsByFile.set(rel, extractSymbols(source));
      if (isJs) {
        const imports = extractImports(rel, source, knownFiles);
        importsByFile.set(rel, imports);
        for (const target of imports) {
          importedByCount.set(target, (importedByCount.get(target) ?? 0) + 1);
        }
      }
    } catch {
    }
  }
  const ranked = [...files].sort((a, b) => {
    const aTask = taskMentionsFile(task, a) ? 1 : 0;
    const bTask = taskMentionsFile(task, b) ? 1 : 0;
    if (aTask !== bTask) return bTask - aTask;
    const aImp = importedByCount.get(a) ?? 0;
    const bImp = importedByCount.get(b) ?? 0;
    if (aImp !== bImp) return bImp - aImp;
    return a.localeCompare(b);
  });
  const lines = ["Grain:"];
  for (const rel of ranked.slice(0, 80)) {
    let line = `- ${rel}`;
    const symbols = symbolsByFile.get(rel);
    if (symbols?.length) line += ` :: ${symbols.join(", ")}`;
    const imports = importsByFile.get(rel);
    if (imports?.length) {
      const short = imports.map((imp) => import_node_path2.default.posix.basename(imp)).join(", ");
      line += ` | imports \u2192 ${short}`;
    }
    lines.push(line);
    if (estimateTokens(lines.join("\n")) > tokenBudget) {
      lines.pop();
      lines.push("- ... grain truncated to token budget");
      break;
    }
  }
  const text = lines.join("\n");
  return { text, tokens: estimateTokens(text), files: ranked };
}
async function buildRepoMap(workspace, tokenBudget) {
  return buildGrain(workspace, "", tokenBudget);
}

// src/kernel/dies/search.ts
var import_node_child_process2 = require("node:child_process");
var import_promises3 = require("node:fs/promises");
var import_node_path3 = __toESM(require("node:path"));
var import_node_util2 = require("node:util");

// src/kernel/dies/shop-bins.ts
var import_node_child_process = require("node:child_process");
var import_node_util = require("node:util");
var execFileAsync = (0, import_node_util.promisify)(import_node_child_process.execFile);
var BIN_CACHE = /* @__PURE__ */ new Map();
async function looksLikeBin(command) {
  try {
    await execFileAsync(command, ["--version"], {
      timeout: 5e3,
      windowsHide: true
    });
    return true;
  } catch {
    return false;
  }
}
async function resolveShopBin(name, fallbacks = []) {
  const key = `${name}:${fallbacks.join(",")}`;
  if (BIN_CACHE.has(key)) return BIN_CACHE.get(key) ?? null;
  const candidates = [name, ...fallbacks];
  if (process.platform === "win32" && !name.endsWith(".exe")) {
    candidates.splice(1, 0, `${name}.exe`);
  }
  for (const candidate of candidates) {
    if (await looksLikeBin(candidate)) {
      BIN_CACHE.set(key, candidate);
      return candidate;
    }
  }
  BIN_CACHE.set(key, null);
  return null;
}
async function resolveRipgrep() {
  const fromEnv = process.env.ANVIL_RG?.trim();
  if (fromEnv && await looksLikeBin(fromEnv)) return fromEnv;
  return resolveShopBin("rg");
}
async function resolveAstGrep() {
  const fromEnv = process.env.ANVIL_SG?.trim();
  if (fromEnv && await looksLikeBin(fromEnv)) return fromEnv;
  return resolveShopBin("sg", ["ast-grep"]);
}

// src/kernel/dies/search.ts
var execFileAsync2 = (0, import_node_util2.promisify)(import_node_child_process2.execFile);
async function scanSearch(workspace, query, maxHits) {
  const ignored = await loadWorkspaceIgnore(workspace);
  const map = await buildRepoMap(workspace, Math.max(4e3, maxHits * 80));
  const hits = [];
  const needle = query.toLowerCase();
  for (const rel of map.files.slice(0, Math.max(200, maxHits * 5))) {
    if (ignored(rel)) continue;
    if (!/\.(js|ts|tsx|jsx|mjs|cjs|py|go|rs|java|md|json)$/i.test(rel)) continue;
    try {
      const source = await (0, import_promises3.readFile)(import_node_path3.default.join(workspace, rel), "utf8");
      const lines = source.split("\n");
      lines.forEach((line, index) => {
        if (line.toLowerCase().includes(needle) && hits.length < maxHits) {
          hits.push(`${rel}:${index + 1}:${line.trim()}`);
        }
      });
    } catch {
    }
  }
  return hits.join("\n") || "(no matches)";
}
async function searchWorkspace(workspace, query, options = {}) {
  const maxHits = options.maxHits ?? 60;
  const rg = await resolveRipgrep();
  if (rg) {
    try {
      const { stdout } = await execFileAsync2(
        rg,
        [
          "-n",
          "--hidden",
          "--glob",
          "!.git",
          "--max-count",
          String(maxHits),
          "--max-columns",
          "240",
          "--",
          query,
          "."
        ],
        {
          cwd: workspace,
          timeout: 2e4,
          windowsHide: true,
          maxBuffer: 2 * 1024 * 1024
        }
      );
      const text2 = stdout.trim() || "(no matches)";
      return { engine: "rg", text: `# search via rg
${text2}` };
    } catch (error) {
      const execErr = error;
      if (execErr.code === 1) {
        return { engine: "rg", text: "# search via rg\n(no matches)" };
      }
    }
  }
  const text = await scanSearch(workspace, query, maxHits);
  return { engine: "scan", text: `# search via scan
${text}` };
}

// src/kernel/spark.ts
var import_promises4 = require("node:fs/promises");
var import_node_path4 = __toESM(require("node:path"));
function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}
async function embed(text, options) {
  try {
    const response = await options.fetchImpl(`${options.baseUrl.replace(/\/$/, "")}/api/embeddings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: options.model, prompt: text.slice(0, 8e3) }),
      signal: AbortSignal.timeout(2e3)
    });
    if (!response.ok) return null;
    const body = await response.json();
    return Array.isArray(body.embedding) ? body.embedding : null;
  } catch {
    return null;
  }
}
async function sparkRank(workspace, task, options = {}) {
  const baseUrl = options.baseUrl ?? process.env.ANVIL_API_BASE ?? "http://localhost:11434";
  const model = options.model ?? process.env.ANVIL_EMBED_MODEL ?? "nomic-embed-text";
  const fetchImpl = options.fetchImpl ?? fetch;
  const topK = options.topK ?? 12;
  const grain = await buildGrain(workspace, task, 4e3);
  const query = await embed(task, { baseUrl, model, fetchImpl });
  if (!query) return [];
  const hits = [];
  for (const rel of grain.files.slice(0, 40)) {
    if (!/\.(js|ts|tsx|jsx|mjs|cjs|py|go|rs|java|md)$/i.test(rel)) continue;
    try {
      const source = await (0, import_promises4.readFile)(import_node_path4.default.join(workspace, rel), "utf8");
      const vector = await embed(`${rel}
${source.slice(0, 4e3)}`, { baseUrl, model, fetchImpl });
      if (!vector) continue;
      hits.push({ path: rel, score: cosine(query, vector) });
    } catch {
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, topK);
}

// src/kernel/charge/pin.ts
var CODE_EXT = /\.(js|ts|tsx|jsx|mjs|cjs|py|go|rs|java|md)$/i;
function taskSearchQueries(task) {
  const words = task.match(/[A-Za-z_][A-Za-z0-9_]{2,}/g) ?? [];
  const skip = /* @__PURE__ */ new Set([
    "the",
    "and",
    "for",
    "with",
    "that",
    "this",
    "from",
    "into",
    "return",
    "function",
    "class",
    "const",
    "file",
    "files",
    "code",
    "test",
    "tests",
    "make",
    "fix",
    "add",
    "via",
    "across",
    "both",
    "source",
    "pass",
    "passes"
  ]);
  const out = [];
  for (const word of words) {
    const lower = word.toLowerCase();
    if (skip.has(lower)) continue;
    if (!out.some((entry) => entry.toLowerCase() === lower)) out.push(word);
    if (out.length >= 6) break;
  }
  return out;
}
function pathsFromSearchText(text) {
  const paths = [];
  for (const line of text.split("\n")) {
    const match = line.match(/^([^:\s][^:\n]*?\.[A-Za-z0-9]+):\d+/);
    if (!match?.[1]) continue;
    const rel = match[1].replaceAll("\\", "/").replace(/^\.\//, "");
    if (!paths.includes(rel)) paths.push(rel);
  }
  return paths;
}
async function buildChargeCode(workspace, task, tokenBudget, window = 32768) {
  const limits = hearthLimits(window);
  const listingBudget = Math.min(tokenBudget, Math.max(1200, Math.floor(tokenBudget * 0.2)));
  const grain = await buildGrain(workspace, task, listingBudget);
  const prefer = [];
  const sparkEnabled = process.env.ANVIL_SPARK === "1" || Boolean(process.env.ANVIL_EMBED_MODEL);
  if (sparkEnabled) {
    try {
      const sparked = await sparkRank(workspace, task, { topK: Math.min(16, limits.pinFileCount) });
      for (const hit of sparked) {
        if (!prefer.includes(hit.path)) prefer.push(hit.path);
      }
    } catch {
    }
  }
  for (const query of taskSearchQueries(task)) {
    try {
      const hit = await searchWorkspace(workspace, query, { maxHits: limits.searchMaxHits });
      for (const rel of pathsFromSearchText(hit.text)) {
        if (!prefer.includes(rel)) prefer.push(rel);
      }
    } catch {
    }
  }
  const ranked = [
    ...prefer.filter((rel) => grain.files.includes(rel) || CODE_EXT.test(rel)),
    ...grain.files.filter((rel) => !prefer.includes(rel))
  ];
  const leftover = Math.max(0, tokenBudget - grain.tokens);
  if (leftover < 400) {
    return { ...grain, files: ranked.length ? ranked : grain.files };
  }
  const bodyLines = ["", "Pinned file bodies (rg/scan ranked when available):"];
  let used = estimateTokens(bodyLines.join("\n"));
  const maxFiles = limits.pinFileCount;
  const maxChars = limits.pinFileChars;
  for (const rel of ranked.slice(0, maxFiles)) {
    if (!CODE_EXT.test(rel)) continue;
    try {
      const full = import_node_path5.default.join(workspace, rel);
      const info = await (0, import_promises5.stat)(full);
      if (info.size >= 2e6) continue;
      const source = await (0, import_promises5.readFile)(full, "utf8");
      const room = leftover - used;
      if (room < 200) break;
      const charCap = Math.min(maxChars, Math.floor(room * 3.5) - 48);
      if (charCap < 200) break;
      const block = `### ${rel}
\`\`\`
${source.slice(0, charCap)}
\`\`\``;
      const blockTokens = estimateTokens(block);
      bodyLines.push(block);
      used += blockTokens;
    } catch {
    }
  }
  if (bodyLines.length <= 2) {
    return { ...grain, files: ranked.length ? ranked : grain.files };
  }
  const text = `${grain.text}
${bodyLines.join("\n")}`;
  return {
    text,
    tokens: estimateTokens(text),
    files: ranked.length ? ranked : grain.files
  };
}

// src/kernel/heat-record.ts
var import_promises6 = require("node:fs/promises");
var import_node_path6 = __toESM(require("node:path"));
function recordPath(workspace, id) {
  return import_node_path6.default.join(workspace, ".anvil", "heats", `${id}.jsonl`);
}
async function appendHeatEvent(workspace, id, event) {
  const file = recordPath(workspace, id);
  await (0, import_promises6.mkdir)(import_node_path6.default.dirname(file), { recursive: true });
  const line = { kind: "event", event };
  await (0, import_promises6.appendFile)(file, `${JSON.stringify(line)}
`, "utf8");
}
async function appendHeatMeta(workspace, id, task) {
  const file = recordPath(workspace, id);
  await (0, import_promises6.mkdir)(import_node_path6.default.dirname(file), { recursive: true });
  const line = { kind: "meta", task, heatId: id };
  await (0, import_promises6.appendFile)(file, `${JSON.stringify(line)}
`, "utf8");
}
async function appendHeatTranscript(workspace, id, messages) {
  const file = recordPath(workspace, id);
  await (0, import_promises6.mkdir)(import_node_path6.default.dirname(file), { recursive: true });
  const line = { kind: "transcript", messages };
  await (0, import_promises6.appendFile)(file, `${JSON.stringify(line)}
`, "utf8");
}
function statusFromEvents(events) {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i];
    if (event.type === "metrics" && typeof event.data.status === "string") {
      return event.data.status;
    }
  }
  return "failed";
}
function taskFromEvents(events, metaTask) {
  if (metaTask) return metaTask;
  for (const event of events) {
    if (event.type === "work_order" && typeof event.data.goal === "string") {
      return event.data.goal;
    }
  }
  return "";
}
function parseLine(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = JSON.parse(trimmed);
  if (parsed.kind === "event" && parsed.event && typeof parsed.event === "object") {
    return { kind: "event", event: parsed.event };
  }
  if (parsed.kind === "meta" && typeof parsed.task === "string" && typeof parsed.heatId === "string") {
    return { kind: "meta", task: parsed.task, heatId: parsed.heatId };
  }
  if (parsed.kind === "transcript" && Array.isArray(parsed.messages)) {
    return { kind: "transcript", messages: parsed.messages };
  }
  if (typeof parsed.type === "string" && typeof parsed.timestamp === "string") {
    return { kind: "legacy-event", event: parsed };
  }
  return null;
}
async function loadHeat(workspace, id) {
  const raw = await (0, import_promises6.readFile)(recordPath(workspace, id), "utf8");
  const events = [];
  let metaTask = "";
  let messages = [];
  for (const line of raw.split("\n")) {
    const parsed = parseLine(line);
    if (!parsed) continue;
    if (parsed.kind === "event" || parsed.kind === "legacy-event") {
      events.push(parsed.event);
      continue;
    }
    if (parsed.kind === "meta") {
      metaTask = parsed.task;
      continue;
    }
    messages = parsed.messages;
  }
  return {
    id,
    workspace,
    task: taskFromEvents(events, metaTask),
    status: statusFromEvents(events),
    events,
    messages
  };
}
async function listHeatIds(workspace) {
  const dir = import_node_path6.default.join(workspace, ".anvil", "heats");
  try {
    const entries = await (0, import_promises6.readdir)(dir);
    return entries.filter((name) => name.endsWith(".jsonl")).map((name) => name.replace(/\.jsonl$/, ""));
  } catch {
    return [];
  }
}

// src/kernel/assay.ts
var ASSAY_SYSTEM = `You are Assaying a coding Heat before it ends.
Reply with ONE JSON object only, no markdown:
{"findings":[{"severity":"block"|"note","detail":"..."}]}
List requirement misses, security issues, and untested paths.
Use "block" only when the Heat must not finish yet; otherwise "note".`;
var UNPARSEABLE_BLOCK = {
  severity: "block",
  detail: "Assay returned unparseable output"
};
function parseFindings(text) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return [UNPARSEABLE_BLOCK];
  try {
    const body = JSON.parse(text.slice(start, end + 1));
    if (!Array.isArray(body.findings)) return [UNPARSEABLE_BLOCK];
    const out = [];
    for (const item of body.findings) {
      if (!item || typeof item !== "object") continue;
      const severity = item.severity;
      const detail = item.detail;
      if ((severity === "block" || severity === "note") && typeof detail === "string" && detail.trim()) {
        out.push({ severity, detail: detail.trim() });
      }
    }
    return out;
  } catch {
    return [UNPARSEABLE_BLOCK];
  }
}
async function assayHeat(args) {
  const completion = await args.provider.complete([
    { role: "system", content: ASSAY_SYSTEM },
    {
      role: "user",
      content: [
        `Task:
${args.task}`,
        `Diff summary:
${args.diffSummary || "(none)"}`,
        `Proof: passed=${args.proof.passed}
${args.proof.output.slice(0, 4e3)}`,
        "List requirement misses, security issues, and untested paths."
      ].join("\n\n")
    }
  ]);
  const findings = parseFindings(completion.text);
  return {
    ok: !findings.some((f) => f.severity === "block"),
    findings
  };
}

// src/kernel/hallmarks.ts
var import_node_crypto = require("node:crypto");
var import_promises7 = require("node:fs/promises");
var import_node_path7 = __toESM(require("node:path"));
var MAX_HALLMARKS = 200;
var MAX_HALLMARK_CHARS = 8e3;
function hallmarksPath(workspace) {
  return import_node_path7.default.join(workspace, ".anvil", "hallmarks.json");
}
function shopCardPath(workspace) {
  return import_node_path7.default.join(workspace, ".anvil", "shop-card.md");
}
function heatLogDir(workspace) {
  return import_node_path7.default.join(workspace, ".anvil", "heat-log");
}
function heatLogPath(workspace, id) {
  return import_node_path7.default.join(heatLogDir(workspace), `${id}.md`);
}
async function loadHallmarks(workspace) {
  try {
    const raw = await (0, import_promises7.readFile)(hallmarksPath(workspace), "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
async function saveHallmarks(workspace, marks) {
  const file = hallmarksPath(workspace);
  await (0, import_promises7.mkdir)(import_node_path7.default.dirname(file), { recursive: true });
  await (0, import_promises7.writeFile)(file, `${JSON.stringify(marks, null, 2)}
`, "utf8");
}
async function readShopCard(workspace) {
  try {
    return await (0, import_promises7.readFile)(shopCardPath(workspace), "utf8");
  } catch {
    return "";
  }
}
async function writeHallmark(workspace, text) {
  if (text.length > MAX_HALLMARK_CHARS) {
    throw new Error(`Hallmark text exceeds ${MAX_HALLMARK_CHARS} chars (8k limit)`);
  }
  const marks = await loadHallmarks(workspace);
  const mark = {
    id: (0, import_node_crypto.randomUUID)(),
    scope: "hallmark",
    text,
    createdAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  marks.push(mark);
  const trimmed = marks.length > MAX_HALLMARKS ? marks.slice(marks.length - MAX_HALLMARKS) : marks;
  await saveHallmarks(workspace, trimmed);
  return mark;
}
function tokenize(query) {
  return query.toLowerCase().split(/[^a-z0-9_]+/i).filter((token) => token.length >= 2);
}
function scoreText(text, tokens) {
  if (tokens.length === 0) return 0;
  const lower = text.toLowerCase();
  let score = 0;
  for (const token of tokens) {
    if (lower.includes(token)) score += 1;
  }
  return score;
}
async function searchHallmarks(workspace, query) {
  const marks = await loadHallmarks(workspace);
  const tokens = tokenize(query);
  if (tokens.length === 0) return [];
  return marks.map((mark) => ({ mark, score: scoreText(mark.text, tokens) })).filter((row) => row.score > 0).sort((a, b) => b.score - a.score).map((row) => row.mark);
}
function singleLine(value) {
  return String(value).replace(/\s+/g, " ").trim();
}
async function writeHeatLog(workspace, id, summary) {
  const lines = [
    `task: ${singleLine(summary.task)}`,
    `status: ${singleLine(summary.status)}`,
    `summary: ${singleLine(summary.summary)}`,
    `steps: ${singleLine(summary.steps)}`,
    `decisions: ${singleLine(summary.decisions)}`,
    `verification: ${singleLine(summary.verification)}`
  ];
  const body = `${lines.join("\n")}
`;
  const file = heatLogPath(workspace, id);
  await (0, import_promises7.mkdir)(import_node_path7.default.dirname(file), { recursive: true });
  await (0, import_promises7.writeFile)(file, body, "utf8");
  return body;
}
async function listHeatLogs(workspace) {
  const dir = heatLogDir(workspace);
  let names;
  try {
    names = await (0, import_promises7.readdir)(dir);
  } catch {
    return [];
  }
  const rows = [];
  for (const name of names) {
    if (!name.endsWith(".md")) continue;
    const file = import_node_path7.default.join(dir, name);
    try {
      const [text, info] = await Promise.all([(0, import_promises7.readFile)(file, "utf8"), (0, import_promises7.stat)(file)]);
      rows.push({ id: name.replace(/\.md$/, ""), text, mtimeMs: info.mtimeMs });
    } catch {
    }
  }
  return rows.sort((a, b) => b.mtimeMs - a.mtimeMs);
}
async function buildChargeMemory(workspace, task) {
  const parts = [];
  const shop = await readShopCard(workspace);
  if (shop.trim()) {
    parts.push(`## Shop card
${shop.trim()}`);
  }
  const tokens = tokenize(task);
  const logs = await listHeatLogs(workspace);
  const scoredLogs = logs.map((log) => ({ ...log, score: scoreText(log.text, tokens) })).filter((log) => log.score > 0 || logs.length <= 3).sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.mtimeMs - a.mtimeMs;
  }).slice(0, 3);
  if (scoredLogs.length > 0) {
    const bodies = scoredLogs.map((log) => log.text.trim()).join("\n---\n");
    parts.push(`## Heat logs
${bodies}`);
  }
  const marks = await searchHallmarks(workspace, task);
  if (marks.length > 0) {
    const list = marks.map((m) => `- ${m.text}`).join("\n");
    parts.push(`## Hallmarks
${list}`);
  }
  return parts.join("\n\n");
}

// src/kernel/dies/runtime.ts
var import_node_child_process6 = require("node:child_process");
var import_promises10 = require("node:fs/promises");
var import_node_path11 = __toESM(require("node:path"));
var import_node_util5 = require("node:util");

// src/kernel/dies/splice.ts
function applySplice(original, stale, fresh) {
  if (!stale) {
    throw new Error("stale block is empty");
  }
  const matches = original.split(stale).length - 1;
  if (matches === 0) {
    throw new Error("stale block not found in file");
  }
  if (matches > 1) {
    throw new Error("stale block is not unique in file");
  }
  return original.replace(stale, fresh);
}
function parseSplice(patch) {
  const match = patch.match(/<<< stale\n([\s\S]*?)\n===\n([\s\S]*?)\n>>> fresh/);
  if (!match) {
    throw new Error("Splice must use <<< stale / === / >>> fresh");
  }
  return { stale: match[1], fresh: match[2] };
}

// src/kernel/tools/paths.ts
var import_node_path8 = __toESM(require("node:path"));
var DENY = [/\.env($|\.)/i, /id_rsa/i, /\.pem$/i, /credentials/i];
function resolveInWorkspace(workspace, relPath) {
  const root = import_node_path8.default.resolve(workspace);
  const resolved = import_node_path8.default.resolve(root, relPath);
  const relative = import_node_path8.default.relative(root, resolved);
  if (relative.startsWith("..") || import_node_path8.default.isAbsolute(relative)) {
    throw new Error(`Path escapes workspace: ${relPath}`);
  }
  if (DENY.some((re) => re.test(relative))) {
    throw new Error(`Path is denied by policy: ${relPath}`);
  }
  return resolved;
}

// src/kernel/proof.ts
var import_node_child_process3 = require("node:child_process");
var import_node_module = require("node:module");
var import_promises8 = require("node:fs/promises");
var import_node_path9 = __toESM(require("node:path"));
var import_node_util3 = require("node:util");
var execFileAsync3 = (0, import_node_util3.promisify)(import_node_child_process3.execFile);
function resolveHostTypescriptPkg() {
  const anchors = [];
  if (typeof __filename === "string" && __filename.length > 0) {
    anchors.push(__filename);
  }
  anchors.push(import_node_path9.default.join(process.cwd(), "package.json"));
  for (const anchor of anchors) {
    try {
      return (0, import_node_module.createRequire)(anchor).resolve("typescript/package.json");
    } catch {
      continue;
    }
  }
  throw new Error("typescript package not found");
}
async function fileExists(workspace, rel) {
  try {
    await (0, import_promises8.access)(import_node_path9.default.join(workspace, rel));
    return true;
  } catch {
    return false;
  }
}
async function detectProofCommand(workspace) {
  if (await fileExists(workspace, "go.mod")) {
    return "go test ./...";
  }
  if (await fileExists(workspace, "pyproject.toml")) {
    return "pytest";
  }
  if (await fileExists(workspace, "package.json")) {
    return "node --test";
  }
  if (await fileExists(workspace, "tsconfig.json")) {
    return "tsc --noEmit";
  }
  return null;
}
function proofChildEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith("NODE_TEST")) {
      delete env[key];
    }
  }
  return env;
}
function execErrorOutput(error) {
  const execErr = error;
  return `${execErr.stdout ?? ""}
${execErr.stderr ?? execErr.message ?? error}`.trim();
}
async function execProof(command, args, workspace, timeout) {
  const isWin = process.platform === "win32";
  const needsShell = isWin && (command.endsWith(".cmd") || command === "npx");
  const { stdout, stderr } = await execFileAsync3(command, args, {
    cwd: workspace,
    timeout,
    windowsHide: true,
    shell: needsShell,
    env: proofChildEnv()
  });
  return { stdout, stderr };
}
async function runNodeTests(workspace) {
  const command = "node --test";
  const candidates = ["src/index.test.js", "src/index.test.ts", "test.js"];
  for (const rel of candidates) {
    try {
      await (0, import_promises8.readFile)(import_node_path9.default.join(workspace, rel));
    } catch {
      continue;
    }
    try {
      const { stdout, stderr } = await execProof(process.execPath, ["--test", rel], workspace, 3e4);
      return { ok: true, output: `${stdout}
${stderr}`.trim(), command: `${command} ${rel}` };
    } catch (error) {
      return { ok: false, output: execErrorOutput(error), command: `${command} ${rel}` };
    }
  }
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const npmCommand = "npm test --silent";
  try {
    const { stdout, stderr } = await execProof(npm, ["test", "--silent"], workspace, 6e4);
    return { ok: true, output: `${stdout}
${stderr}`.trim(), command: npmCommand };
  } catch (error) {
    return { ok: false, output: execErrorOutput(error), command: npmCommand };
  }
}
async function resolveTscInvocation(workspace) {
  const localBin = import_node_path9.default.join(
    workspace,
    "node_modules",
    ".bin",
    process.platform === "win32" ? "tsc.cmd" : "tsc"
  );
  try {
    await (0, import_promises8.access)(localBin);
    return { command: localBin, args: ["--noEmit"] };
  } catch {
  }
  try {
    const typescriptPkg = resolveHostTypescriptPkg();
    const tscJs = import_node_path9.default.join(import_node_path9.default.dirname(typescriptPkg), "bin", "tsc");
    await (0, import_promises8.access)(tscJs);
    return { command: process.execPath, args: [tscJs, "--noEmit"] };
  } catch {
    return null;
  }
}
async function runTscProof(workspace) {
  const command = "tsc --noEmit";
  const invocation = await resolveTscInvocation(workspace);
  if (!invocation) {
    return {
      ok: false,
      output: "typescript is not installed locally; cannot run tsc --noEmit without network",
      command
    };
  }
  try {
    const { stdout, stderr } = await execProof(invocation.command, invocation.args, workspace, 12e4);
    return { ok: true, output: `${stdout}
${stderr}`.trim(), command };
  } catch (error) {
    return { ok: false, output: execErrorOutput(error), command };
  }
}
async function runProof(workspace) {
  const detected = await detectProofCommand(workspace);
  if (!detected) {
    return {
      ok: false,
      output: "No proof markers found (package.json, tsconfig.json, pyproject.toml, go.mod)",
      command: "none"
    };
  }
  if (detected === "node --test") {
    return runNodeTests(workspace);
  }
  if (detected === "tsc --noEmit") {
    return runTscProof(workspace);
  }
  if (detected === "pytest") {
    try {
      const { stdout, stderr } = await execProof("pytest", [], workspace, 6e4);
      return { ok: true, output: `${stdout}
${stderr}`.trim(), command: detected };
    } catch (error) {
      return { ok: false, output: execErrorOutput(error), command: detected };
    }
  }
  if (detected === "go test ./...") {
    try {
      const { stdout, stderr } = await execProof("go", ["test", "./..."], workspace, 6e4);
      return { ok: true, output: `${stdout}
${stderr}`.trim(), command: detected };
    } catch (error) {
      return { ok: false, output: execErrorOutput(error), command: detected };
    }
  }
  return { ok: false, output: `Unsupported proof command: ${detected}`, command: detected };
}

// src/kernel/dies/shape.ts
var import_node_child_process4 = require("node:child_process");
var import_node_util4 = require("node:util");
var execFileAsync4 = (0, import_node_util4.promisify)(import_node_child_process4.execFile);
async function shapeSearch(workspace, pattern, lang) {
  const sg = await resolveAstGrep();
  if (!sg) {
    return {
      ok: true,
      output: "shape_search needs ast-grep (https://ast-grep.github.io). Install `sg` and retry, or use search_files."
    };
  }
  const args = ["run", "--pattern", pattern, "."];
  if (lang) args.splice(1, 0, "--lang", lang);
  try {
    const { stdout, stderr } = await execFileAsync4(sg, args, {
      cwd: workspace,
      timeout: 2e4,
      windowsHide: true,
      maxBuffer: 512 * 1024
    });
    const text = `${stdout}
${stderr}`.trim() || "(no matches)";
    return { ok: true, output: `# shape via ast-grep
${text}` };
  } catch (error) {
    const execErr = error;
    return {
      ok: false,
      output: `${execErr.stdout ?? ""}
${execErr.stderr ?? execErr.message ?? error}`.trim()
    };
  }
}

// src/kernel/dies/ext-dies.ts
var import_node_child_process5 = require("node:child_process");
var import_promises9 = require("node:fs/promises");
var import_node_path10 = __toESM(require("node:path"));
async function loadExtDiesConfig(workspace) {
  try {
    const raw = await (0, import_promises9.readFile)(import_node_path10.default.join(workspace, ".anvil", "ext-dies.json"), "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.servers)) return { servers: [] };
    return {
      servers: parsed.servers.filter(
        (server) => server && typeof server.id === "string" && typeof server.command === "string"
      )
    };
  } catch {
    return { servers: [] };
  }
}
function encodeMessage(payload) {
  const json = Buffer.from(JSON.stringify(payload), "utf8");
  return Buffer.concat([Buffer.from(`Content-Length: ${json.length}\r
\r
`, "utf8"), json]);
}
var McpSession = class {
  child;
  buf = Buffer.alloc(0);
  nextId = 1;
  pending = /* @__PURE__ */ new Map();
  constructor(server, cwd) {
    this.child = (0, import_node_child_process5.spawn)(server.command, server.args ?? [], {
      cwd,
      env: { ...process.env, ...server.env },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true
    });
    this.child.stdout.on("data", (chunk) => this.onData(chunk));
    this.child.stderr.on("data", () => {
    });
    this.child.on("error", (error) => {
      for (const wait of this.pending.values()) wait.reject(error);
      this.pending.clear();
    });
    this.child.on("exit", () => {
      for (const wait of this.pending.values()) wait.reject(new Error("ext die server exited"));
      this.pending.clear();
    });
  }
  onData(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    while (true) {
      const headerEnd = this.buf.indexOf("\r\n\r\n");
      if (headerEnd !== -1) {
        const header = this.buf.subarray(0, headerEnd).toString("utf8");
        const match = header.match(/Content-Length:\s*(\d+)/i);
        if (!match) {
          this.buf = this.buf.subarray(headerEnd + 4);
          continue;
        }
        const length = Number(match[1]);
        const start = headerEnd + 4;
        if (this.buf.length < start + length) return;
        const body = this.buf.subarray(start, start + length).toString("utf8");
        this.buf = this.buf.subarray(start + length);
        this.dispatch(body);
        continue;
      }
      const nl = this.buf.indexOf("\n");
      if (nl === -1) return;
      const line = this.buf.subarray(0, nl).toString("utf8").trim();
      this.buf = this.buf.subarray(nl + 1);
      if (line.startsWith("{")) this.dispatch(line);
    }
  }
  dispatch(body) {
    let msg;
    try {
      msg = JSON.parse(body);
    } catch {
      return;
    }
    if (typeof msg.id === "number" && this.pending.has(msg.id)) {
      const wait = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      wait?.resolve(msg);
    }
  }
  request(method, params) {
    const id = this.nextId;
    this.nextId += 1;
    const payload = { jsonrpc: "2.0", id, method, params };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`ext die timeout: ${method}`));
      }, 2e4);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        }
      });
      this.child.stdin.write(encodeMessage(payload));
    });
  }
  notify(method, params) {
    this.child.stdin.write(encodeMessage({ jsonrpc: "2.0", method, params }));
  }
  close() {
    try {
      this.child.kill();
    } catch {
    }
  }
};
async function withServer(workspace, server, fn) {
  const session = new McpSession(server, workspace);
  try {
    const init = await session.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "anvil", version: "0.1.0" }
    });
    if (init.error) throw new Error(init.error.message ?? "initialize failed");
    session.notify("notifications/initialized");
    return await fn(session);
  } finally {
    session.close();
  }
}
function formatTools(serverId, result) {
  const tools = result?.tools ?? [];
  if (tools.length === 0) return `${serverId}: (no tools)`;
  return tools.map((tool) => `- ${serverId}/${tool.name ?? "?"}: ${tool.description ?? ""}`.trim()).join("\n");
}
async function listExtDies(workspace) {
  const config = await loadExtDiesConfig(workspace);
  if (config.servers.length === 0) {
    return "No external dies. Add .anvil/ext-dies.json with MCP stdio servers (https://modelcontextprotocol.io).";
  }
  const blocks = [];
  for (const server of config.servers) {
    try {
      const listed = await withServer(workspace, server, (session) => session.request("tools/list"));
      if (listed.error) {
        blocks.push(`${server.id}: ${listed.error.message ?? "tools/list failed"}`);
      } else {
        blocks.push(formatTools(server.id, listed.result));
      }
    } catch (error) {
      blocks.push(`${server.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return blocks.join("\n");
}
async function runExtDie(workspace, serverId, name, argsJson) {
  const config = await loadExtDiesConfig(workspace);
  const server = config.servers.find((entry) => entry.id === serverId);
  if (!server) {
    return { ok: false, output: `Unknown ext die server: ${serverId}` };
  }
  let args = {};
  if (argsJson && argsJson.trim()) {
    try {
      const parsed = JSON.parse(argsJson);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        args = parsed;
      }
    } catch {
      return { ok: false, output: "args_json must be a JSON object" };
    }
  }
  try {
    const response = await withServer(
      workspace,
      server,
      (session) => session.request("tools/call", { name, arguments: args })
    );
    if (response.error) {
      return { ok: false, output: response.error.message ?? "tools/call failed" };
    }
    return { ok: true, output: JSON.stringify(response.result ?? {}, null, 2).slice(0, 12e3) };
  } catch (error) {
    return { ok: false, output: error instanceof Error ? error.message : String(error) };
  }
}

// src/kernel/dies/runtime.ts
var execFileAsync5 = (0, import_node_util5.promisify)(import_node_child_process6.execFile);
function limitsOf(ctx) {
  return ctx.hearth ?? hearthLimits(32768);
}
function textArg(args, key) {
  const value = args[key];
  if (typeof value !== "string" || !value) {
    throw new Error(`Missing string argument: ${key}`);
  }
  return value;
}
var TOOL_SCHEMAS = [
  { name: "repo_tree", description: "List repository files and key symbols", args: {} },
  { name: "read_file", description: "Read a file", args: { path: "string" } },
  { name: "write_file", description: "Write a whole file", args: { path: "string", content: "string" } },
  {
    name: "splice",
    description: "Apply a unique stale/fresh splice using banners:\n<<< stale\n(old code)\n===\n(new code)\n>>> fresh",
    args: { path: "string", patch: "string" }
  },
  {
    name: "search_files",
    description: "Search file contents (ripgrep when installed, else a gitignore-aware scan)",
    args: { query: "string" }
  },
  {
    name: "shape_search",
    description: "Structural search with ast-grep (`sg`). Pattern is an ast-grep rule snippet.",
    args: { pattern: "string" }
  },
  {
    name: "list_ext_dies",
    description: "List MCP external dies from .anvil/ext-dies.json",
    args: {}
  },
  {
    name: "run_ext_die",
    description: "Call one MCP external die. args_json is a JSON object string.",
    args: { server: "string", name: "string", args_json: "string" }
  },
  { name: "run_shell", description: "Run a command in the workspace", args: { command: "string" } },
  { name: "run_tests", description: "Run the workspace test suite", args: {} },
  { name: "git_status", description: "Show git status", args: {} },
  { name: "git_diff", description: "Show git diff", args: {} },
  { name: "git_log", description: "Show recent git commits", args: {} },
  { name: "git_stamp", description: "Create a git commit with a message", args: { message: "string" } },
  {
    name: "stamp_hallmark",
    description: "Stamp a selective durable hallmark note for later Charge memory",
    args: { text: "string" }
  },
  {
    name: "heat_end",
    description: "Finish the Heat with a short summary when ready to verify",
    args: { content: "string" }
  },
  {
    name: "strike",
    description: "Run a nested Striker Heat for one focused sub-goal (reads/writes/proof in a short child Heat)",
    args: { goal: "string" }
  }
];
function kindForTool(name) {
  switch (name) {
    case "read_file":
    case "repo_tree":
    case "search_files":
    case "shape_search":
    case "list_ext_dies":
    case "git_status":
    case "git_diff":
    case "git_log":
      return "read";
    case "write_file":
    case "splice":
    case "stamp_hallmark":
      return "write";
    case "strike":
      return "shell";
    case "run_shell":
    case "run_tests":
    case "run_ext_die":
      return "shell";
    case "git_stamp":
      return "git";
    default:
      return "shell";
  }
}
async function runTool(name, args, ctx) {
  await ctx.gate.authorize(kindForTool(name), { tool: name, ...args });
  try {
    switch (name) {
      case "repo_tree": {
        const map = await buildRepoMap(ctx.workspace, limitsOf(ctx).repoTreeTokens);
        return { ok: true, output: map.text };
      }
      case "read_file": {
        const filePath = resolveInWorkspace(ctx.workspace, textArg(args, "path"));
        const content = await (0, import_promises10.readFile)(filePath, "utf8");
        return { ok: true, output: content.slice(0, limitsOf(ctx).readFileChars) };
      }
      case "write_file": {
        const filePath = resolveInWorkspace(ctx.workspace, textArg(args, "path"));
        await (0, import_promises10.mkdir)(import_node_path11.default.dirname(filePath), { recursive: true });
        await (0, import_promises10.writeFile)(filePath, textArg(args, "content"), "utf8");
        return { ok: true, output: `wrote ${args.path}` };
      }
      case "splice": {
        const filePath = resolveInWorkspace(ctx.workspace, textArg(args, "path"));
        const current = await (0, import_promises10.readFile)(filePath, "utf8");
        const parsed = parseSplice(textArg(args, "patch"));
        const next = applySplice(current, parsed.stale, parsed.fresh);
        await (0, import_promises10.writeFile)(filePath, next, "utf8");
        return { ok: true, output: `spliced ${args.path}` };
      }
      case "search_files": {
        const hit = await searchWorkspace(ctx.workspace, textArg(args, "query"), {
          maxHits: limitsOf(ctx).searchMaxHits
        });
        return { ok: true, output: hit.text };
      }
      case "shape_search":
        return shapeSearch(ctx.workspace, textArg(args, "pattern"));
      case "list_ext_dies":
        return { ok: true, output: await listExtDies(ctx.workspace) };
      case "run_ext_die":
        return runExtDie(
          ctx.workspace,
          textArg(args, "server"),
          textArg(args, "name"),
          typeof args.args_json === "string" ? args.args_json : ""
        );
      case "run_shell": {
        const command = textArg(args, "command");
        const isWin = process.platform === "win32";
        const { stdout, stderr } = await execFileAsync5(
          isWin ? "cmd.exe" : "sh",
          isWin ? ["/c", command] : ["-c", command],
          {
            cwd: ctx.workspace,
            timeout: 6e4,
            windowsHide: true,
            maxBuffer: limitsOf(ctx).shellMaxBuffer,
            env: proofChildEnv()
          }
        );
        return { ok: true, output: `${stdout}
${stderr}`.trim() || "(no output)" };
      }
      case "run_tests": {
        const proof = await runProof(ctx.workspace);
        return { ok: proof.ok, output: proof.output };
      }
      case "git_status":
      case "git_diff":
      case "git_log":
        return runGit(name, ctx.workspace);
      case "git_stamp":
        return runGitStamp(ctx.workspace, textArg(args, "message"));
      case "stamp_hallmark": {
        const mark = await writeHallmark(ctx.workspace, textArg(args, "text"));
        return { ok: true, output: `stamped hallmark ${mark.id}` };
      }
      case "strike":
        return { ok: false, output: "strike is handled by Heat, not runTool" };
      case "heat_end":
        return { ok: false, output: "heat_end is handled by Heat, not runTool" };
      default:
        return { ok: false, output: `Unknown tool: ${name}` };
    }
  } catch (error) {
    return { ok: false, output: error instanceof Error ? error.message : String(error) };
  }
}
async function runGit(name, workspace) {
  const args = name === "git_status" ? ["status", "--short"] : name === "git_diff" ? ["diff"] : ["log", "-5", "--oneline"];
  try {
    const { stdout, stderr } = await execFileAsync5("git", args, {
      cwd: workspace,
      timeout: 15e3,
      windowsHide: true
    });
    return { ok: true, output: `${stdout}
${stderr}`.trim() || "(clean)" };
  } catch (error) {
    return { ok: false, output: error instanceof Error ? error.message : String(error) };
  }
}
async function runGitStamp(workspace, message) {
  try {
    await execFileAsync5("git", ["add", "-A"], {
      cwd: workspace,
      timeout: 15e3,
      windowsHide: true
    });
    const { stdout, stderr } = await execFileAsync5("git", ["commit", "-m", message], {
      cwd: workspace,
      timeout: 15e3,
      windowsHide: true
    });
    return { ok: true, output: `${stdout}
${stderr}`.trim() || "committed" };
  } catch (error) {
    return { ok: false, output: execErrorOutput2(error) };
  }
}
function execErrorOutput2(error) {
  const execErr = error;
  return `${execErr.stdout ?? ""}
${execErr.stderr ?? execErr.message ?? error}`.trim();
}

// src/kernel/keyed-dies.ts
function parametersFor(tool) {
  const properties = {};
  const required = [];
  for (const [key, typ] of Object.entries(tool.args)) {
    properties[key] = { type: typ };
    required.push(key);
  }
  return {
    type: "object",
    properties,
    ...required.length > 0 ? { required } : {}
  };
}
function keyedDieSchemas(tools = TOOL_SCHEMAS) {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: parametersFor(tool)
  }));
}
function toProviderTools(schemas) {
  return schemas.map((schema) => ({
    type: "function",
    function: {
      name: schema.name,
      description: schema.description,
      parameters: schema.parameters
    }
  }));
}
function parseArgs(raw) {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return raw;
  }
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      return {};
    }
  }
  return {};
}
var KNOWN_DIE_NAMES = new Set(TOOL_SCHEMAS.map((tool) => tool.name));
function dieCallFromObject(body, index) {
  const type = body.type;
  if (type === "die") {
    const name2 = String(body.tool ?? "");
    if (!KNOWN_DIE_NAMES.has(name2)) return null;
    return {
      id: `content_die_${index}`,
      name: name2,
      args: parseArgs(body.args)
    };
  }
  if (type === "heat_end") {
    return {
      id: `content_end_${index}`,
      name: "heat_end",
      args: { content: String(body.content ?? "") }
    };
  }
  const name = typeof body.name === "string" ? body.name : "";
  if (!name || !KNOWN_DIE_NAMES.has(name)) return null;
  const args = body.arguments !== void 0 ? body.arguments : body.args;
  return {
    id: `content_${index}`,
    name,
    args: parseArgs(args)
  };
}
function extractJsonObjects(text) {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const objects = [];
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/g) ?? [];
  const candidates = fenced.length > 0 ? fenced.map((block) => block.replace(/```(?:json)?\s*|```/g, "").trim()) : [trimmed];
  for (const candidate of candidates) {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start < 0 || end <= start) continue;
    try {
      const parsed = JSON.parse(candidate.slice(start, end + 1));
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item === "object" && !Array.isArray(item)) {
            objects.push(item);
          }
        }
      } else if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        objects.push(parsed);
      }
    } catch {
    }
  }
  return objects;
}
function dieCallsFromContent(content) {
  const out = [];
  for (const body of extractJsonObjects(content)) {
    const call = dieCallFromObject(body, out.length);
    if (call) out.push(call);
  }
  return out;
}
function dieCallsFromProviderMessage(message) {
  const calls = message.tool_calls ?? [];
  const fromNative = calls.map((call, index) => {
    const name = call.function?.name;
    if (!name) return null;
    return {
      id: call.id ?? `die_${index}`,
      name,
      args: parseArgs(call.function?.arguments)
    };
  }).filter((call) => call !== null);
  if (fromNative.length > 0) return fromNative;
  return dieCallsFromContent(message.content ?? "");
}

// src/kernel/stock.ts
var HEAT_HEARTH_FLOOR = 16384;
var CODE_RE = /\b(fix|implement|add|refactor|bug|function|test|code|write|patch|splice|file|handler|module|class|typescript|javascript|python|rust)\b/i;
var LOOK_RE = /\b(screenshot|image|picture|photo|visual|vision|ui mockup|mockup|look at|what you see|llava)\b/i;
var REASON_RE = /\b(explain|analyze|why|compare|reason|evaluate|discuss|tradeoff|pros and cons)\b/i;
var GLANCE_RE = /^(classify:|yes or no\?|one word:|tag:)/i;
var CODE_STOCK_RE = /coder|code|deepseek/i;
var LOOK_STOCK_RE = /vl|vision|llava/i;
function parseHearth(show) {
  const info = show.model_info ?? {};
  for (const [key, value] of Object.entries(info)) {
    if (/context_length|num_ctx/i.test(key) && typeof value === "number") {
      return value;
    }
  }
  const paramMatch = String(show.parameters ?? "").match(/num_ctx\s+(\d+)/i);
  if (paramMatch) return Number(paramMatch[1]);
  return 4096;
}
function capabilitiesFrom(show, modelName) {
  const caps = [];
  const advertised = show.capabilities ?? [];
  const blob = `${modelName} ${advertised.join(" ")}`.toLowerCase();
  if (/code|coder|deepseek|qwen/.test(blob)) caps.push("coding");
  if (/vision|llava|vl/.test(blob)) caps.push("vision");
  if (advertised.some((cap) => /tool/i.test(cap))) caps.push("tool_use");
  if (caps.length === 0) caps.push("reasoning");
  return caps;
}
function eligibleForHeat(models) {
  return models.filter((entry) => entry.contextWindow >= HEAT_HEARTH_FLOOR);
}
function matchesStock(name, pattern) {
  return pattern.test(name);
}
function kindFromTask(task) {
  const trimmed = task.trim();
  if (!trimmed) return "glance";
  if (GLANCE_RE.test(trimmed)) return "glance";
  if (LOOK_RE.test(trimmed)) return "look";
  if (CODE_RE.test(trimmed)) return "code";
  if (REASON_RE.test(trimmed)) return "reason";
  if (trimmed.length <= 48 && !/\n/.test(trimmed)) return "glance";
  return "code";
}
function preferLargestHearth(candidates) {
  if (candidates.length === 0) return void 0;
  return [...candidates].sort((a, b) => b.contextWindow - a.contextWindow || a.name.localeCompare(b.name))[0];
}
function pickStock(task, available, current) {
  const pool = eligibleForHeat(available);
  const kind = kindFromTask(task);
  if (kind === "code") {
    const matches = pool.filter((entry) => matchesStock(entry.name, CODE_STOCK_RE));
    const match = preferLargestHearth(matches);
    if (match) return match;
  }
  if (kind === "look") {
    const matches = pool.filter((entry) => matchesStock(entry.name, LOOK_STOCK_RE));
    const match = preferLargestHearth(matches);
    if (match) return match;
  }
  if (kind === "reason" || kind === "glance") {
    if (current.contextWindow >= HEAT_HEARTH_FLOOR) return current;
  }
  if (current.contextWindow >= HEAT_HEARTH_FLOOR) return current;
  const best = preferLargestHearth(pool);
  if (best) return best;
  throw new Error(
    `No model with hearth >= ${HEAT_HEARTH_FLOOR} available for Heat`
  );
}
async function fetchOllamaStock(baseUrl, fetchImpl = fetch) {
  const root = baseUrl.replace(/\/$/, "").replace(/\/v1$/i, "");
  const tagsResponse = await fetchImpl(`${root}/api/tags`);
  if (!tagsResponse.ok) {
    throw new Error(`Cannot list models at ${root}: ${tagsResponse.status}`);
  }
  const tagsBody = await tagsResponse.json();
  const names = (tagsBody.models ?? []).map((entry) => entry.name).filter((name) => Boolean(name));
  const stock = [];
  for (const name of names) {
    let contextWindow = 4096;
    let capabilities = ["reasoning"];
    const showResponse = await fetchImpl(`${root}/api/show`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name })
    });
    if (showResponse.ok) {
      const show = await showResponse.json();
      contextWindow = parseHearth(show);
      capabilities = capabilitiesFrom(show, name);
    }
    stock.push({
      name,
      provider: "ollama",
      contextWindow,
      capabilities,
      cost: 0,
      latency: "medium"
    });
  }
  return stock;
}
function formatStockLine(entry) {
  const ok = entry.contextWindow >= HEAT_HEARTH_FLOOR ? "ok" : "low";
  return `${entry.name}	hearth=${entry.contextWindow}	${ok}`;
}

// src/kernel/heat.ts
var READ_ONLY_DIES = /* @__PURE__ */ new Set([
  "repo_tree",
  "read_file",
  "search_files",
  "shape_search",
  "list_ext_dies",
  "git_status",
  "git_diff",
  "git_log"
]);
var RECHARGE_EVERY = 4;
var HEAT_SYSTEM_PROMPT = `You are Anvil, a local coding agent. Compensate for model limits with dies, work orders, and proof.
Reply with ONE JSON object only, no markdown:
{"type":"work_order","goal":"...","steps":["..."]}
{"type":"die","tool":"<name>","args":{}}
{"type":"ask","question":"..."}
{"type":"heat_end","content":"..."}
Dies: ${TOOL_SCHEMAS.map((tool) => tool.name).join(", ")}
Rules:
- Prefer splice over rewriting whole files when changing existing code.
- When splicing, use these exact banners:
<<< stale
(old code)
===
(new code)
>>> fresh
- Do not dump the whole repo into one write.
- After code changes, stop with type=heat_end only when the change is ready to verify.
- Simple tasks: act immediately. Complex tasks: emit a work_order first.
- Use pinned file bodies in Charge when present; re-read only when stale.
- For a focused sub-goal inside a complex Heat, you may call die tool=strike with {goal}.`;
async function emit(events, onEvent, type, data, persist) {
  const event = { type, timestamp: (/* @__PURE__ */ new Date()).toISOString(), data };
  events.push(event);
  onEvent?.(event);
  try {
    await appendHeatEvent(persist.workspace, persist.id, event);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const persistError = {
      type: "error",
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      data: { class: "persist", message: `heat record write failed: ${message}`, nonFatal: true }
    };
    events.push(persistError);
    onEvent?.(persistError);
  }
}
async function runAgent(request) {
  if (request.availableStock?.length) {
    const picked = pickStock(request.task, request.availableStock, request.provider.info);
    if (picked.name !== request.provider.info.name) {
      throw new Error(
        `Stock picker chose ${picked.name} (hearth=${picked.contextWindow}) but provider is ${request.provider.info.name}. Reconnect to the picked stock.`
      );
    }
  }
  assertAgentContextWindow(request.provider.info, request.minContextWindow ?? 16384);
  const events = [];
  let heatId = request.resumeFrom ?? (0, import_node_crypto2.randomUUID)();
  let resumeMessages;
  let task = request.task;
  if (request.resumeFrom) {
    const prior = await loadHeat(request.workspace, request.resumeFrom);
    heatId = prior.id;
    if (prior.task) task = prior.task;
    if (prior.messages.length > 0) resumeMessages = prior.messages;
    events.push(...prior.events);
  }
  const persist = { workspace: request.workspace, id: heatId };
  try {
    await appendHeatMeta(request.workspace, heatId, task);
  } catch {
  }
  const usage = { inputTokens: 0, outputTokens: 0 };
  const gate = new PermissionGate(request.permissions, async (ask) => {
    await emit(events, request.onEvent, "ask", { kind: ask.kind, detail: ask.detail }, persist);
    if (!request.onAsk) return "deny";
    return request.onAsk(`${ask.kind}: ${JSON.stringify(ask.detail)}`);
  });
  const analysis = analyzeTask(task);
  const hearth = hearthLimits(request.provider.info.contextWindow);
  const engine = new ContextEngine(request.provider.info.contextWindow);
  const codeBudget = hearth.codeTokens;
  let grain = await buildChargeCode(
    request.workspace,
    task,
    codeBudget,
    request.provider.info.contextWindow
  );
  const decisions = [
    `complexity=${analysis.complexity}`,
    `codeBudget=${codeBudget}`,
    `hearth=${hearth.window}`,
    ...request.resumeFrom ? [`resumeFrom=${request.resumeFrom}`] : []
  ];
  const toolLog = [];
  let verification;
  let failedFinals = 0;
  let jsonRetries = 0;
  let assayed = false;
  let workOrderSteps = [];
  let workOrderIndex = 0;
  let spliceFailures = 0;
  let consecutiveStrikes = 0;
  const SPLICE_FALLBACK_HINT = "Splice failed twice. Use write_file with the full corrected file content instead of splice.";
  const STRIKE_LIMIT_HINT = "Too many nested strikes. Use repo_tree, read_file, then write_file or splice directly.";
  function maybeNudgeAfterSpliceFailure(tool, ok) {
    if (tool !== "splice" || ok) {
      if (tool === "splice" && ok) spliceFailures = 0;
      return;
    }
    spliceFailures += 1;
    if (spliceFailures >= 2) {
      spliceFailures = 0;
      messages.push({ role: "user", content: SPLICE_FALLBACK_HINT });
    }
  }
  const messages = [];
  const transcriptBudget = hearth.transcriptTokens;
  const packPrompt = async () => {
    const memory = await buildChargeMemory(request.workspace, task);
    const packed = engine.pack({
      system: HEAT_SYSTEM_PROMPT,
      task,
      code: grain.text,
      decisions,
      tools: toolLog.slice(-8),
      memory
    });
    await emit(events, request.onEvent, "charge", {
      totalTokens: packed.totalTokens,
      leftover: packed.leftover,
      allocations: packed.allocations,
      sections: packed.sections,
      heatId
    }, persist);
    return packed.prompt;
  };
  const refreshSystemCharge = async () => {
    grain = await buildChargeCode(
      request.workspace,
      task,
      codeBudget,
      request.provider.info.contextWindow
    );
    const prompt = await packPrompt();
    if (messages[0]?.role === "system") {
      messages[0] = { role: "system", content: prompt };
    } else {
      messages.unshift({ role: "system", content: prompt });
    }
  };
  const persistTranscript = async () => {
    try {
      await appendHeatTranscript(request.workspace, heatId, messages);
    } catch {
    }
  };
  if (resumeMessages?.length) {
    messages.push(...resumeMessages);
    await refreshSystemCharge();
    messages.push({
      role: "user",
      content: "Resume this Heat. Continue from the last observation with a die or heat_end."
    });
  } else {
    messages.push({ role: "system", content: await packPrompt() });
    messages.push({
      role: "user",
      content: analysis.needsPlan ? `${task}
This task needs a short work order before edits.` : task
    });
  }
  let steps = 0;
  let summary = "";
  let status = "failed";
  async function finalize() {
    await persistTranscript();
    await emit(events, request.onEvent, "metrics", {
      steps,
      humanInterventions: gate.interventionCount,
      tokens: usage,
      status,
      proof: verification?.passed === true,
      transcriptTokens: estimateMessagesTokens(messages),
      heatId
    }, persist);
    return {
      status,
      summary,
      humanInterventions: gate.interventionCount,
      steps,
      tokens: usage,
      verification,
      events,
      heatId
    };
  }
  async function executeDie(call, keyed) {
    if (call.name === "strike") {
      consecutiveStrikes += 1;
      const goal = typeof call.args.goal === "string" ? call.args.goal : "";
      await emit(events, request.onEvent, "die", { tool: "strike", args: call.args, id: call.id }, persist);
      const child = await runAgent({
        task: goal || "Complete the current work-order step",
        workspace: request.workspace,
        provider: request.provider,
        permissions: request.permissions,
        maxSteps: Math.min(12, request.maxSteps),
        verify: request.verify,
        assay: false
      });
      const output = `Striker ${child.status}: ${child.summary} (steps=${child.steps}, heat=${child.heatId})`;
      toolLog.push(`strike: ${output.slice(0, hearth.toolLogChars)}`);
      await emit(
        events,
        request.onEvent,
        "observation",
        { tool: "strike", ok: child.status === "completed", output: output.slice(0, hearth.eventChars), id: call.id },
        persist
      );
      if (keyed) {
        messages.push({
          role: "tool",
          name: "strike",
          toolCallId: call.id,
          content: output.slice(0, hearth.observationChars)
        });
      } else {
        messages.push({
          role: "user",
          content: `Observation (strike ${child.status === "completed" ? "ok" : "error"}):
${output.slice(0, hearth.observationChars)}`
        });
      }
      if (workOrderSteps.length > 0 && workOrderIndex < workOrderSteps.length) {
        workOrderIndex += 1;
        decisions.push(`work_order_step=${workOrderIndex}/${workOrderSteps.length}`);
        messages.push({
          role: "user",
          content: `Work order progress ${workOrderIndex}/${workOrderSteps.length}. Next: ${workOrderSteps[workOrderIndex] ?? "heat_end when done"}.`
        });
      }
      if (consecutiveStrikes >= 2) {
        messages.push({ role: "user", content: STRIKE_LIMIT_HINT });
        consecutiveStrikes = 0;
      }
      return;
    }
    consecutiveStrikes = 0;
    await emit(events, request.onEvent, "die", { tool: call.name, args: call.args, id: call.id }, persist);
    const result = await runTool(call.name, call.args, {
      workspace: request.workspace,
      gate,
      hearth
    });
    toolLog.push(`${call.name}: ${result.output.slice(0, hearth.toolLogChars)}`);
    await emit(
      events,
      request.onEvent,
      "observation",
      { tool: call.name, ok: result.ok, output: result.output.slice(0, hearth.eventChars), id: call.id },
      persist
    );
    if (call.name === "run_tests") {
      verification = { passed: result.ok, command: "run_tests", output: result.output };
      await emit(
        events,
        request.onEvent,
        "verify",
        { passed: result.ok, output: result.output.slice(0, hearth.eventChars) },
        persist
      );
    }
    if (keyed) {
      messages.push({
        role: "tool",
        name: call.name,
        toolCallId: call.id,
        content: result.output.slice(0, hearth.observationChars)
      });
    } else {
      messages.push({
        role: "user",
        content: `Observation (${call.name} ${result.ok ? "ok" : "error"}):
${result.output.slice(0, hearth.observationChars)}`
      });
    }
    maybeNudgeAfterSpliceFailure(call.name, result.ok);
  }
  async function executeDieBatch(calls, keyed) {
    if (calls.length <= 1) {
      if (calls[0]) await executeDie(calls[0], keyed);
      return;
    }
    const allReadOnly = calls.every((call) => READ_ONLY_DIES.has(call.name));
    if (!allReadOnly) {
      for (const call of calls) await executeDie(call, keyed);
      return;
    }
    const started = await Promise.all(
      calls.map(async (call) => {
        await emit(events, request.onEvent, "die", { tool: call.name, args: call.args, id: call.id }, persist);
        const result = await runTool(call.name, call.args, {
          workspace: request.workspace,
          gate,
          hearth
        });
        return { call, result };
      })
    );
    for (const { call, result } of started) {
      toolLog.push(`${call.name}: ${result.output.slice(0, hearth.toolLogChars)}`);
      await emit(
        events,
        request.onEvent,
        "observation",
        { tool: call.name, ok: result.ok, output: result.output.slice(0, hearth.eventChars), id: call.id },
        persist
      );
      if (keyed) {
        messages.push({
          role: "tool",
          name: call.name,
          toolCallId: call.id,
          content: result.output.slice(0, hearth.observationChars)
        });
      } else {
        messages.push({
          role: "user",
          content: `Observation (${call.name} ${result.ok ? "ok" : "error"}):
${result.output.slice(0, hearth.observationChars)}`
        });
      }
      maybeNudgeAfterSpliceFailure(call.name, result.ok);
    }
  }
  async function finishHeatEnd(content) {
    if (request.verify) {
      const report = await runProof(request.workspace);
      verification = { passed: report.ok, command: report.command, output: report.output };
      await emit(events, request.onEvent, "verify", { passed: report.ok, output: report.output.slice(0, hearth.eventChars) }, persist);
      if (!report.ok) {
        failedFinals += 1;
        const classified = classifyError(new Error(`FAIL tests ${report.output}`));
        const recovery = nextRecovery(classified, failedFinals - 1);
        if (recovery.action === "abort" || failedFinals >= 2) {
          status = "failed";
          summary = content;
          return await finalize();
        }
        messages.push({
          role: "user",
          content: `Verification failed. Repair the code. Tests:
${report.output.slice(0, hearth.observationChars)}`
        });
        return "continue";
      }
    }
    if (!assayed && request.assay !== false && analysis.complexity === "complex" && verification?.passed) {
      assayed = true;
      const assay = await assayHeat({
        provider: request.provider,
        task,
        diffSummary: toolLog.slice(-8).join("\n"),
        proof: verification
      });
      if (!assay.ok) {
        const notes = assay.findings.filter((f) => f.severity === "block").map((f) => f.detail).join("\n");
        const output = `Assay blocked finish. Repair:
${notes}`;
        decisions.push("assay: block \u2192 repair");
        await emit(
          events,
          request.onEvent,
          "observation",
          { tool: "assay", ok: false, output: output.slice(0, hearth.eventChars) },
          persist
        );
        messages.push({
          role: "user",
          content: `${output}
Continue with a die or heat_end when ready.`
        });
        return "continue";
      }
    }
    status = "completed";
    summary = content;
    try {
      await writeHeatLog(request.workspace, heatId, {
        task,
        status,
        summary,
        steps,
        decisions: decisions.slice(-3).join("; ") || "(none)",
        verification: verification ? verification.passed ? "passed" : "failed" : "n/a"
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await emit(
        events,
        request.onEvent,
        "error",
        { class: "persist", message: `heat log write failed: ${message}`, nonFatal: true },
        persist
      );
    }
    await emit(events, request.onEvent, "heat_end", { content }, persist);
    return await finalize();
  }
  while (steps < request.maxSteps) {
    if (request.signal?.aborted) {
      status = "cancelled";
      summary = "Stopped.";
      break;
    }
    steps += 1;
    if (steps > 1 && (steps - 1) % RECHARGE_EVERY === 0) {
      await refreshSystemCharge();
    }
    const trimmed = trimTranscript(messages, transcriptBudget, hearth.keepRecentMessages);
    messages.length = 0;
    messages.push(...trimmed);
    await persistTranscript();
    let completionText = "";
    try {
      const keyed = request.provider.info.capabilities.includes("tool_use");
      const dies = keyed ? keyedDieSchemas() : void 0;
      const completion = await request.provider.complete(messages, dies);
      usage.inputTokens += completion.usage.inputTokens;
      usage.outputTokens += completion.usage.outputTokens;
      completionText = completion.text;
      jsonRetries = 0;
      messages.push({ role: "assistant", content: completionText });
      if (completion.dieCalls && completion.dieCalls.length > 0) {
        let finished;
        const pendingReads = [];
        const flushReads = async () => {
          if (pendingReads.length === 0) return;
          await executeDieBatch(pendingReads.splice(0), keyed);
        };
        for (const call of completion.dieCalls) {
          if (call.name === "heat_end") {
            await flushReads();
            const content = typeof call.args.content === "string" ? call.args.content : "";
            const outcome = await finishHeatEnd(content);
            if (outcome !== "continue") {
              finished = outcome;
              break;
            }
            continue;
          }
          if (READ_ONLY_DIES.has(call.name)) {
            pendingReads.push(call);
            continue;
          }
          await flushReads();
          await executeDie(call, keyed);
          if (workOrderSteps.length > 0 && workOrderIndex < workOrderSteps.length) {
            workOrderIndex += 1;
            decisions.push(`work_order_step=${workOrderIndex}/${workOrderSteps.length}`);
          }
        }
        await flushReads();
        if (finished) return finished;
        continue;
      }
      const action = parseAgentAction(completionText);
      switch (action.type) {
        case "work_order": {
          decisions.push(`work_order: ${action.goal}`);
          workOrderSteps = action.steps;
          workOrderIndex = 0;
          await emit(events, request.onEvent, "work_order", { goal: action.goal, steps: action.steps }, persist);
          messages.push({
            role: "user",
            content: `Work order recorded (${action.steps.length} steps). Execute step 1 now via a die JSON object.`
          });
          break;
        }
        case "die": {
          await executeDie({ id: "prose", name: action.tool, args: action.args }, false);
          if (workOrderSteps.length > 0 && workOrderIndex < workOrderSteps.length) {
            workOrderIndex += 1;
            decisions.push(`work_order_step=${workOrderIndex}/${workOrderSteps.length}`);
          }
          break;
        }
        case "ask": {
          await emit(events, request.onEvent, "ask", { question: action.question }, persist);
          const answer = request.onAsk ? await request.onAsk(action.question) : "deny";
          gate.interventionCount += 1;
          if (answer !== "allow") {
            status = "needs_user";
            summary = action.question;
            return await finalize();
          }
          messages.push({ role: "user", content: "User approved. Continue." });
          break;
        }
        case "heat_end": {
          const outcome = await finishHeatEnd(action.content);
          if (outcome !== "continue") return outcome;
          break;
        }
        default:
          assertNever(action, "agent action");
      }
    } catch (error) {
      const classified = classifyError(error);
      if (classified.class === "invalid_json") {
        jsonRetries += 1;
        const recovery = nextRecovery(classified, jsonRetries - 1);
        if (recovery.action === "abort") {
          status = "failed";
          summary = classified.message;
          break;
        }
        messages.push({
          role: "user",
          content: `Your last output was not valid Anvil JSON (${classified.message}). Reply with one JSON object.`
        });
        continue;
      }
      status = "failed";
      summary = classified.message;
      await emit(events, request.onEvent, "error", { class: classified.class, message: classified.message }, persist);
      break;
    }
  }
  if (status === "failed" && !summary) {
    summary = "Max steps reached without a verified finish.";
  }
  return await finalize();
}

// src/kernel/provider/fake.ts
function isDieCallTurn(item) {
  return "dieCalls" in item;
}
var FakeProvider = class {
  constructor(script) {
    this.script = script;
  }
  info = {
    name: "fake",
    provider: "fake",
    contextWindow: 32768,
    capabilities: ["coding", "tool_use"],
    cost: 0,
    latency: "low"
  };
  async complete(_messages, _dies) {
    const next = this.script.shift();
    if (next && isDieCallTurn(next)) {
      return {
        text: next.text ?? "",
        dieCalls: next.dieCalls,
        usage: { inputTokens: 24, outputTokens: 24 }
      };
    }
    const action = next ?? { type: "heat_end", content: "done" };
    return {
      text: JSON.stringify(action),
      usage: { inputTokens: 24, outputTokens: 24 }
    };
  }
};

// src/kernel/provider/http.ts
function normalizeBase(url) {
  return url.replace(/\/$/, "").replace(/\/v1$/i, "");
}
function detectProvider(baseUrl, explicit) {
  if (explicit) return explicit;
  return /11434|ollama/i.test(baseUrl) ? "ollama" : "openai-compat";
}
function parseNumCtx(show) {
  const info = show.model_info ?? {};
  for (const [key, value] of Object.entries(info)) {
    if (/context_length|num_ctx/i.test(key) && typeof value === "number") {
      return value;
    }
  }
  const paramMatch = String(show.parameters ?? "").match(/num_ctx\s+(\d+)/i);
  if (paramMatch) return Number(paramMatch[1]);
  return 4096;
}
function capabilitiesFrom2(show, model) {
  const caps = [];
  const advertised = show.capabilities ?? [];
  const blob = `${model} ${advertised.join(" ")}`.toLowerCase();
  if (/code|coder|deepseek|qwen/.test(blob)) caps.push("coding");
  if (/vision|llava|vl/.test(blob)) caps.push("vision");
  if (advertised.some((cap) => /tool/i.test(cap))) caps.push("tool_use");
  if (caps.length === 0) caps.push("reasoning");
  return caps;
}
var HttpModelProvider = class _HttpModelProvider {
  info;
  baseUrl;
  kind;
  apiKey;
  fetchImpl;
  inference;
  constructor(info, options) {
    this.info = info;
    this.baseUrl = normalizeBase(options.baseUrl);
    this.kind = options.kind;
    this.apiKey = options.apiKey ?? "";
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.inference = options.inference ?? {};
  }
  static async connect(options) {
    const kind = detectProvider(options.baseUrl, options.provider);
    const baseUrl = normalizeBase(options.baseUrl);
    const fetchImpl = options.fetchImpl ?? fetch;
    let contextWindow = 16384;
    let capabilities = ["coding"];
    if (kind === "ollama") {
      const response = await fetchImpl(`${baseUrl}/api/show`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: options.model })
      });
      if (response.ok) {
        const show = await response.json();
        contextWindow = parseNumCtx(show);
        capabilities = capabilitiesFrom2(show, options.model);
      }
    }
    const info = {
      name: options.model,
      provider: kind,
      contextWindow,
      capabilities,
      cost: 0,
      latency: "medium"
    };
    assertAgentContextWindow(info, options.minContextWindow ?? 16384);
    return new _HttpModelProvider(info, { ...options, kind });
  }
  async complete(messages, dies) {
    const useTools = Boolean(dies?.length) && this.info.capabilities.includes("tool_use") && (this.kind === "ollama" || this.kind === "openai-compat");
    if (this.kind === "ollama") {
      return this.completeOllama(messages, useTools ? dies : void 0);
    }
    return this.completeOpenAI(messages, useTools ? dies : void 0);
  }
  async completeOllama(messages, dies) {
    const options = { num_ctx: this.info.contextWindow };
    if (typeof this.inference.temperature === "number") options.temperature = this.inference.temperature;
    if (typeof this.inference.numPredict === "number") options.num_predict = this.inference.numPredict;
    const payload = {
      model: this.info.name,
      messages: messages.map(toProviderMessage),
      stream: false,
      options
    };
    if (this.inference.keepAlive) payload.keep_alive = this.inference.keepAlive;
    if (dies?.length) {
      payload.tools = toProviderTools(dies);
    } else {
      payload.format = "json";
    }
    const response = await this.fetchImpl(`${this.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: timeoutSignal(this.inference.timeoutMs)
    });
    if (!response.ok) {
      throw new Error(`Ollama chat failed: ${response.status} ${await response.text()}`);
    }
    const body = await response.json();
    const dieCalls = dieCallsFromProviderMessage({
      content: body.message?.content,
      tool_calls: body.message?.tool_calls
    });
    return {
      text: body.message?.content ?? "",
      usage: {
        inputTokens: body.prompt_eval_count ?? 0,
        outputTokens: body.eval_count ?? 0
      },
      ...dieCalls.length > 0 ? { dieCalls } : {}
    };
  }
  async completeOpenAI(messages, dies) {
    const headers = { "Content-Type": "application/json" };
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;
    const payload = {
      model: this.info.name,
      messages: messages.map(toProviderMessage),
      temperature: this.inference.temperature ?? 0.2
    };
    if (typeof this.inference.numPredict === "number") payload.max_tokens = this.inference.numPredict;
    if (dies?.length) {
      payload.tools = toProviderTools(dies);
    } else {
      payload.response_format = { type: "json_object" };
    }
    const response = await this.fetchImpl(`${this.baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: timeoutSignal(this.inference.timeoutMs)
    });
    if (!response.ok) {
      throw new Error(`OpenAI-compat chat failed: ${response.status} ${await response.text()}`);
    }
    const body = await response.json();
    const message = body.choices?.[0]?.message ?? {};
    const dieCalls = dieCallsFromProviderMessage({
      content: message.content,
      tool_calls: message.tool_calls
    });
    return {
      text: message.content ?? "",
      usage: {
        inputTokens: body.usage?.prompt_tokens ?? 0,
        outputTokens: body.usage?.completion_tokens ?? 0
      },
      ...dieCalls.length > 0 ? { dieCalls } : {}
    };
  }
};
function toProviderMessage(message) {
  const out = { role: message.role, content: message.content };
  if (message.role === "tool") {
    if (message.toolCallId) out.tool_call_id = message.toolCallId;
    if (message.name) out.name = message.name;
  }
  return out;
}
function timeoutSignal(timeoutMs) {
  if (!timeoutMs || timeoutMs <= 0) return void 0;
  return AbortSignal.timeout(timeoutMs);
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  ContextEngine,
  FakeProvider,
  HEAT_HEARTH_FLOOR,
  HttpModelProvider,
  InsufficientContextError,
  PermissionGate,
  TOOL_SCHEMAS,
  analyzeTask,
  applySplice,
  assayHeat,
  assertAgentContextWindow,
  buildChargeCode,
  buildChargeMemory,
  buildGrain,
  buildRepoMap,
  classifyError,
  detectProofCommand,
  estimateTokens,
  fetchOllamaStock,
  formatStockLine,
  keyedDieSchemas,
  kindFromTask,
  listExtDies,
  listHeatIds,
  loadExtDiesConfig,
  loadHeat,
  nextRecovery,
  packBudget,
  pickStock,
  proofChildEnv,
  readShopCard,
  runAgent,
  runExtDie,
  runProof,
  runTool,
  searchHallmarks,
  searchWorkspace,
  sparkRank,
  taskSearchQueries,
  toProviderTools,
  writeHallmark,
  writeHeatLog
});
//# sourceMappingURL=kernel.js.map
