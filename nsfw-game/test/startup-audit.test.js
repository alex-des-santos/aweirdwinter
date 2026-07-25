'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'script/startup_audit.js'), 'utf8');

function createAudit() {
  const hooks = {};
  const classes = new Set(['startup-audit-pending']);
  const body = { innerHTML: '', appendChild() {} };
  const document = {
    baseURI: 'http://localhost/game/index.html',
    currentScript: { src: 'http://localhost/game/script/startup_audit.js' },
    body,
    documentElement: {
      classList: {
        add: value => classes.add(value),
        remove: value => classes.delete(value)
      }
    },
    addEventListener: (name, callback) => { hooks[name] = callback; },
    getElementById: () => null,
    createElement: () => ({ setAttribute() {}, textContent: '' }),
    querySelectorAll: () => []
  };
  const context = {
    console: { error() {} }, document, performance: { getEntriesByType: () => [] },
    URL, MutationObserver: function () { this.observe = function () {}; },
    setTimeout: callback => callback()
  };
  context.window = context;
  context.addEventListener = (name, callback) => { hooks[name] = callback; };
  context.window.setTimeout = context.setTimeout;
  vm.runInNewContext(source, context);
  return { audit: context.StartupAudit, hooks, classes };
}

function testPathPolicy() {
  const { audit } = createAudit();
  assert.strictEqual(audit.inspect('img/portrait.png', 'image'), true);
  assert.strictEqual(audit.inspect('./css/main.css', 'stylesheet'), true);
  assert.strictEqual(audit.inspect('../lib/jquery.js', 'script'), false);
  assert.strictEqual(audit.inspect('https://example.com/a.js', 'script'), false);
  assert.strictEqual(audit.getReport().outsideRoot.length, 2);
}

function testApprovalAndRevocation() {
  const { audit, hooks, classes } = createAudit();
  let completion;
  audit.onComplete(report => { completion = report; });
  hooks.load();
  assert.strictEqual(completion.approved, true);
  assert.strictEqual(classes.has('startup-audit-approved'), true);

  audit.reportMissing('img/missing.png', 'image');
  assert.strictEqual(audit.getReport().approved, false);
  assert.strictEqual(audit.getReport().missing[0].path,
    'http://localhost/game/img/missing.png');
  assert.strictEqual(classes.has('startup-audit-blocked'), true);
}

function testGeneratedPathsStayUnderRoot() {
  const { audit } = createAudit();
  for (let i = 0; i < 100; i++) {
    assert.strictEqual(audit.inspect(`img/scene-${i}.png`, 'image'), true);
    assert.strictEqual(audit.inspect(`../escape-${i}.js`, 'script'), false);
  }
}

function testDeclaredRuntimeAssetsExistAndKeepOrder() {
  const rawHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const html = rawHtml.replace(/<!--[\s\S]*?-->/g, '');
  const refs = [...html.matchAll(/<(?:script|link|img)\b[^>]*(?:src|href)="([^"]+)"/g)]
    .map(match => match[1]);
  refs.forEach(ref => {
    assert.ok(!ref.startsWith('../') && !/^https?:/i.test(ref), `unsafe ref: ${ref}`);
    assert.ok(fs.existsSync(path.join(root, ref)), `missing ref: ${ref}`);
  });
  const scripts = refs.filter(ref => ref.endsWith('.js'));
  assert.deepStrictEqual(scripts.slice(0, 4), [
    'script/startup_audit.js',
    'script/g1_bootstrap.js',
    'vendor/jquery.min.js',
    'vendor/jquery.color-2.1.2.min.js'
  ]);

  for (const file of ['script/events/den.js', 'script/events/parlour.js']) {
    const rawContent = fs.readFileSync(path.join(root, file), 'utf8');
    const content = rawContent.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const match of content.matchAll(/\bimage:\s*['"]([^'"]+)['"]/g)) {
      assert.ok(fs.existsSync(path.join(root, match[1])), `missing dynamic ref: ${match[1]}`);
    }
  }
  assert.ok(fs.existsSync(path.join(root, 'css/dark.css')));
}

testPathPolicy();
testApprovalAndRevocation();
testGeneratedPathsStayUnderRoot();
testDeclaredRuntimeAssetsExistAndKeepOrder();
console.log('startup audit: 4 tests passed');
