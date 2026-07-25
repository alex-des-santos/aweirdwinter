'use strict';

const fs = require('node:fs');
const path = require('node:path');
const G3 = require('./g3_contract.js');

function topLevelPythonFunctions(source) {
  const matches = [...source.matchAll(/^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/gmu)];
  return matches.map((match, index) => ({
    name: match[1],
    start: match.index,
    end: index + 1 < matches.length ? matches[index + 1].index : source.length,
    source: source.slice(match.index, index + 1 < matches.length ? matches[index + 1].index : source.length)
  }));
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function lineAt(source, index) {
  return source.slice(0, index).split(/\r?\n/u).length;
}

function executableRegions(source) {
  const functions = topLevelPythonFunctions(source);
  const regions = functions.map(item => ({
    functionName: item.name,
    start: item.start,
    source: item.source
  }));
  if (!functions.length || functions[0].start > 0) {
    regions.unshift({
      functionName: null,
      start: 0,
      source: source.slice(0, functions.length ? functions[0].start : source.length)
    });
  }
  return regions;
}

const ASSIGNMENT_OPERATORS = new Set([
  '=', '+=', '-=', '*=', '/=', '%=', '**=', '<<=', '>>=', '>>>=',
  '&=', '|=', '^=', '&&=', '||=', '??='
]);
const UPDATE_OPERATORS = new Set(['++', '--']);
const MUTATING_METHODS = new Set([
  'push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill',
  'copyWithin', 'set', 'add', 'delete', 'clear'
]);
const STATIC_MUTATORS = Object.freeze({
  Object: new Set([
    'assign', 'defineProperty', 'defineProperties', 'setPrototypeOf',
    'preventExtensions', 'seal', 'freeze'
  ]),
  Reflect: new Set(['set', 'deleteProperty', 'defineProperty', 'setPrototypeOf'])
});
const MULTI_CHARACTER_TOKENS = [
  '>>>=', '===', '!==', '**=', '<<=', '>>=', '&&=', '||=', '??=', '>>>',
  '=>', '==', '!=', '<=', '>=', '++', '--', '+=', '-=', '*=', '/=', '%=',
  '&=', '|=', '^=', '?.', '**', '<<', '>>', '&&', '||', '??', '...'
];

function decodedString(raw) {
  const body = raw.slice(1, -1);
  return body.replace(/\\([\\'"bnrtvf0])/gu, (_match, escaped) => ({
    b: '\b', n: '\n', r: '\r', t: '\t', v: '\v', f: '\f', 0: '\0'
  })[escaped] || escaped);
}

function tokenizeCode(source, baseOffset = 0, pythonMode = true) {
  const tokens = [];
  const push = (type, value, start, end) => tokens.push({
    type, value, start: baseOffset + start, end: baseOffset + end,
    raw: source.slice(start, end)
  });
  let index = 0;
  while (index < source.length) {
    const character = source[index];
    if (pythonMode && (source.startsWith('"""', index) || source.startsWith("'''", index))) {
      const delimiter = source.slice(index, index + 3);
      const close = source.indexOf(delimiter, index + 3);
      const contentEnd = close < 0 ? source.length : close;
      tokens.push(...tokenizeCode(
        source.slice(index + 3, contentEnd), baseOffset + index + 3, false));
      index = close < 0 ? source.length : close + 3;
      continue;
    }
    if (character === '\r' || character === '\n') {
      const end = character === '\r' && source[index + 1] === '\n' ? index + 2 : index + 1;
      push('newline', '\n', index, end);
      index = end;
      continue;
    }
    if (/\s/u.test(character)) { index += 1; continue; }
    if (pythonMode && character === '#') {
      while (index < source.length && !/[\r\n]/u.test(source[index])) index += 1;
      continue;
    }
    if (character === '/' && source[index + 1] === '/') {
      while (index < source.length && !/[\r\n]/u.test(source[index])) index += 1;
      continue;
    }
    if (character === '/' && source[index + 1] === '*') {
      const close = source.indexOf('*/', index + 2);
      index = close < 0 ? source.length : close + 2;
      continue;
    }
    if (character === '`') {
      let end = index + 1;
      while (end < source.length) {
        if (source[end] === '\\') { end += 2; continue; }
        if (source[end] === '`') break;
        end += 1;
      }
      const contentEnd = Math.min(end, source.length);
      tokens.push(...tokenizeCode(
        source.slice(index + 1, contentEnd), baseOffset + index + 1, false));
      index = end < source.length ? end + 1 : source.length;
      continue;
    }
    if (character === '"' || character === "'") {
      let end = index + 1;
      while (end < source.length) {
        if (source[end] === '\\') { end += 2; continue; }
        if (source[end] === character) { end += 1; break; }
        end += 1;
      }
      const raw = source.slice(index, Math.min(end, source.length));
      push('string', raw.length >= 2 ? decodedString(raw) : '', index, Math.min(end, source.length));
      index = Math.min(end, source.length);
      continue;
    }
    if (/[A-Za-z_$]/u.test(character)) {
      let end = index + 1;
      while (end < source.length && /[A-Za-z0-9_$]/u.test(source[end])) end += 1;
      push('identifier', source.slice(index, end), index, end);
      index = end;
      continue;
    }
    if (/\d/u.test(character)) {
      let end = index + 1;
      while (end < source.length && /[A-Za-z0-9_.]/u.test(source[end])) end += 1;
      push('number', source.slice(index, end), index, end);
      index = end;
      continue;
    }
    const operator = MULTI_CHARACTER_TOKENS.find(value => source.startsWith(value, index));
    if (operator) {
      push('punctuator', operator, index, index + operator.length);
      index += operator.length;
      continue;
    }
    push('punctuator', character, index, index + 1);
    index += 1;
  }
  return tokens;
}

function tokenPairs(tokens) {
  const pairs = new Map();
  const stacks = { '(': [], '[': [], '{': [] };
  const closing = { ')': '(', ']': '[', '}': '{' };
  for (let index = 0; index < tokens.length; index++) {
    const value = tokens[index].value;
    if (Object.prototype.hasOwnProperty.call(stacks, value)) stacks[value].push(index);
    else if (Object.prototype.hasOwnProperty.call(closing, value)) {
      const open = stacks[closing[value]].pop();
      if (open !== undefined) { pairs.set(open, index); pairs.set(index, open); }
    }
  }
  return pairs;
}

function nextCodeToken(tokens, index, limit = tokens.length) {
  while (index < limit && tokens[index].type === 'newline') index += 1;
  return index;
}

function previousCodeToken(tokens, index) {
  index -= 1;
  while (index >= 0 && tokens[index].type === 'newline') index -= 1;
  return index;
}

function emptyValueInfo() {
  return { objects: new Map(), methods: new Set(), specials: new Set(), lastMember: null };
}

function cloneValueInfo(info) {
  return {
    objects: new Map(info.objects), methods: new Set(info.methods),
    specials: new Set(info.specials), lastMember: info.lastMember
  };
}

function addObject(info, kind, depth = 0) {
  const previous = info.objects.get(kind);
  if (previous === undefined || depth > previous) info.objects.set(kind, depth);
}

function initialAliases() {
  return {
    objects: new Map([
      ['$SM', new Set(['stateManager'])],
      ['Engine', new Set(['engine'])],
      ['localStorage', new Set(['localStorage'])],
      ['State', new Set(['state'])],
      ['World', new Set(['worldNamespace'])]
    ]),
    methods: new Map()
  };
}

function infoForIdentifier(name, aliases) {
  const info = emptyValueInfo();
  for (const kind of aliases.objects.get(name) || []) addObject(info, kind);
  for (const api of aliases.methods.get(name) || []) info.methods.add(api);
  return info;
}

function applyMember(info, member) {
  const next = emptyValueInfo();
  next.lastMember = member;
  for (const [kind, depth] of info.objects) {
    if (kind === 'stateManager') {
      if (member === 'set' || member === 'setM') next.methods.add(`$SM.${member}`);
      else if (member === 'get') next.specials.add('stateManager.get');
      else addObject(next, kind, depth + 1);
    } else if (kind === 'engine') {
      if (member === 'saveGame') next.methods.add('Engine.saveGame');
      else addObject(next, kind, depth + 1);
    } else if (kind === 'localStorage') {
      if (['setItem', 'removeItem', 'clear'].includes(member)) {
        next.methods.add('localStorage.write');
      } else addObject(next, kind, depth + 1);
    } else if (kind === 'worldNamespace') {
      if (member === 'worldState') next.specials.add('World.worldState');
    } else if (kind === 'state' || kind === 'world') {
      addObject(next, kind, depth + 1);
      if (MUTATING_METHODS.has(member)) {
        next.methods.add(kind === 'state' ? 'State.write' : 'World.worldState.write');
      }
    }
  }
  for (const api of info.methods) next.methods.add(api);
  return next;
}

function argumentRanges(tokens, open, close, pairs) {
  const ranges = [];
  let start = nextCodeToken(tokens, open + 1, close);
  let cursor = start;
  while (cursor < close) {
    const pair = pairs.get(cursor);
    if (pair !== undefined && pair > cursor && pair < close) {
      cursor = pair + 1;
      continue;
    }
    if (tokens[cursor].value === ',') {
      if (start < cursor) ranges.push([start, cursor]);
      start = nextCodeToken(tokens, cursor + 1, close);
    }
    cursor += 1;
  }
  if (start < close) ranges.push([start, close]);
  return ranges;
}

function groupedExpressionStart(tokens, open, close, pairs) {
  let start = nextCodeToken(tokens, open + 1, close);
  let cursor = start;
  while (cursor < close) {
    const pair = pairs.get(cursor);
    if (pair !== undefined && pair > cursor && pair < close) {
      cursor = pair + 1;
      continue;
    }
    if (tokens[cursor].value === ',') start = nextCodeToken(tokens, cursor + 1, close);
    cursor += 1;
  }
  return start;
}

function callResult(info, ranges, tokens) {
  const next = emptyValueInfo();
  if (info.specials.has('World.worldState')) addObject(next, 'world');
  if (info.specials.has('stateManager.get')) {
    const first = ranges[0] && nextCodeToken(tokens, ranges[0][0], ranges[0][1]);
    const key = first !== undefined && ranges[0] && first < ranges[0][1] &&
      tokens[first].type === 'string' ? tokens[first].value : null;
    addObject(next, key === 'world' ? 'world' : 'state');
  }
  if (info.methods.size && info.lastMember === 'bind') {
    for (const api of info.methods) next.methods.add(api);
  }
  return next;
}

function readValue(tokens, start, pairs, aliases, limit = tokens.length) {
  let cursor = nextCodeToken(tokens, start, limit);
  const calls = [];
  if (cursor >= limit) return { info: emptyValueInfo(), next: cursor, calls };
  let info;
  if (tokens[cursor].value === '(' && pairs.get(cursor) < limit) {
    const close = pairs.get(cursor);
    const inner = readValue(
      tokens, groupedExpressionStart(tokens, cursor, close, pairs), pairs, aliases, close);
    info = cloneValueInfo(inner.info);
    calls.push(...inner.calls);
    cursor = close + 1;
  } else if (tokens[cursor].type === 'identifier') {
    info = infoForIdentifier(tokens[cursor].value, aliases);
    cursor += 1;
  } else {
    return { info: emptyValueInfo(), next: cursor + 1, calls };
  }

  while (cursor < limit) {
    cursor = nextCodeToken(tokens, cursor, limit);
    if (cursor >= limit) break;
    if (tokens[cursor].value === '.' || tokens[cursor].value === '?.') {
      const memberIndex = nextCodeToken(tokens, cursor + 1, limit);
      if (memberIndex >= limit || tokens[memberIndex].type !== 'identifier') break;
      info = applyMember(info, tokens[memberIndex].value);
      cursor = memberIndex + 1;
      continue;
    }
    if (tokens[cursor].value === '[') {
      const close = pairs.get(cursor);
      if (close === undefined || close >= limit) break;
      const content = [];
      for (let index = cursor + 1; index < close; index++) {
        if (tokens[index].type !== 'newline') content.push(tokens[index]);
      }
      const member = content.length === 1 &&
        ['identifier', 'string', 'number'].includes(content[0].type) ? content[0].value : '*';
      info = applyMember(info, member);
      cursor = close + 1;
      continue;
    }
    if (tokens[cursor].value === '(') {
      const close = pairs.get(cursor);
      if (close === undefined || close >= limit) break;
      const ranges = argumentRanges(tokens, cursor, close, pairs);
      calls.push({ token: tokens[cursor], close: tokens[close], info: cloneValueInfo(info), ranges });
      info = callResult(info, ranges, tokens);
      cursor = close + 1;
      continue;
    }
    break;
  }
  return { info, next: cursor, calls };
}

function addAliasSet(map, name, values) {
  if (!name || !values || values.size === 0) return false;
  const target = map.get(name) || new Set();
  const before = target.size;
  for (const value of values) target.add(value);
  map.set(name, target);
  return target.size !== before;
}

function destructuredBindings(tokens, open, close, pairs) {
  const bindings = [];
  for (const [start, end] of argumentRanges(tokens, open, close, pairs)) {
    const identifiers = [];
    let colon = -1;
    for (let index = start; index < end; index++) {
      const pair = pairs.get(index);
      if (pair !== undefined && pair > index && pair < end) {
        for (let nested = index + 1; nested < pair; nested++) {
          if (tokens[nested].type === 'identifier') identifiers.push(tokens[nested].value);
        }
        index = pair;
        continue;
      }
      if (tokens[index].value === ':' && colon < 0) colon = identifiers.length;
      if (tokens[index].type === 'identifier') identifiers.push(tokens[index].value);
    }
    if (!identifiers.length) continue;
    bindings.push({
      property: identifiers[0],
      local: colon >= 0 && identifiers.length > 1 ? identifiers.at(-1) : identifiers[0]
    });
  }
  return bindings;
}

function discoverAliases(tokens, pairs) {
  const aliases = initialAliases();
  let changed = true;
  let iterations = 0;
  while (changed && iterations <= tokens.length) {
    changed = false;
    iterations += 1;
    for (let index = 0; index < tokens.length; index++) {
      if (tokens[index].value !== '=') continue;
      const right = readValue(tokens, index + 1, pairs, aliases);
      const leftIndex = previousCodeToken(tokens, index);
      if (leftIndex < 0) continue;
      if (tokens[leftIndex].type === 'identifier') {
        const beforeLeft = previousCodeToken(tokens, leftIndex);
        if (beforeLeft >= 0 && ['.', '?.'].includes(tokens[beforeLeft].value)) continue;
        const name = tokens[leftIndex].value;
        changed = addAliasSet(aliases.objects, name,
          new Set(right.info.objects.keys())) || changed;
        changed = addAliasSet(aliases.methods, name, right.info.methods) || changed;
        continue;
      }
      if (tokens[leftIndex].value !== '}' || pairs.get(leftIndex) === undefined) continue;
      const open = pairs.get(leftIndex);
      const bindings = destructuredBindings(tokens, open, leftIndex, pairs);
      for (const binding of bindings) {
        for (const kind of right.info.objects.keys()) {
          const methods = new Set();
          if (kind === 'stateManager' && ['set', 'setM'].includes(binding.property)) {
            methods.add(`$SM.${binding.property}`);
          } else if (kind === 'engine' && binding.property === 'saveGame') {
            methods.add('Engine.saveGame');
          } else if (kind === 'localStorage' &&
              ['setItem', 'removeItem', 'clear'].includes(binding.property)) {
            methods.add('localStorage.write');
          } else {
            changed = addAliasSet(
              aliases.objects, binding.local, new Set([kind])) || changed;
          }
          changed = addAliasSet(aliases.methods, binding.local, methods) || changed;
        }
        changed = addAliasSet(aliases.methods, binding.local, right.info.methods) || changed;
      }
    }
  }
  return aliases;
}

function sourceMutationSites(source, mutationApis) {
  const requested = new Set((mutationApis || []).map(api => String(api).replace(/\($/u, '')));
  const sites = [];
  const seen = new Set();
  const record = (region, api, start, end) => {
    if (!requested.has(api)) return;
    const key = `${api}:${start}`;
    if (seen.has(key)) return;
    seen.add(key);
    sites.push({
      api,
      functionName: region.functionName,
      line: lineAt(source, start),
      expression: source.slice(start, Math.max(start + 1, end))
        .replace(/\s+/gu, ' ').trim().slice(0, 160)
    });
  };
  const recordObjectKinds = (region, info, start, end) => {
    if (info.objects.has('state')) record(region, 'State.write', start, end);
    if (info.objects.has('world')) record(region, 'World.worldState.write', start, end);
    if (info.objects.has('localStorage')) record(region, 'localStorage.write', start, end);
  };

  for (const region of executableRegions(source)) {
    const tokens = tokenizeCode(region.source, region.start, true);
    const pairs = tokenPairs(tokens);
    const aliases = discoverAliases(tokens, pairs);
    const inspectChain = (startIndex, result) => {
      const start = tokens[startIndex].start;
      for (const call of result.calls) {
        for (const api of call.info.methods) record(region, api, start, call.close.end);
        const member = call.info.lastMember;
        if (call.info.objects.has('stateManager') && member !== 'get') {
          record(region, '$SM.set', start, call.close.end);
          record(region, '$SM.setM', start, call.close.end);
        }
        if (call.info.objects.has('engine')) {
          record(region, 'Engine.saveGame', start, call.close.end);
        }
        if (call.info.objects.has('localStorage')) {
          record(region, 'localStorage.write', start, call.close.end);
        }
        if (member === '*' || MUTATING_METHODS.has(member)) {
          if (call.info.objects.has('state')) record(region, 'State.write', start, call.close.end);
          if (call.info.objects.has('world')) {
            record(region, 'World.worldState.write', start, call.close.end);
          }
        }
      }

      for (const api of result.info.methods) {
        const last = Math.max(startIndex, previousCodeToken(tokens, result.next));
        record(region, api, start, tokens[last].end);
      }
      const after = nextCodeToken(tokens, result.next);
      const before = previousCodeToken(tokens, startIndex);
      const assignment = after < tokens.length && ASSIGNMENT_OPERATORS.has(tokens[after].value);
      const update = after < tokens.length && UPDATE_OPERATORS.has(tokens[after].value);
      const prefixWrite = before >= 0 &&
        (tokens[before].value === 'delete' || UPDATE_OPERATORS.has(tokens[before].value));
      if (assignment || update || prefixWrite) {
        const directStateAssignment = tokens[startIndex].value === 'State' &&
          result.info.objects.get('state') === 0;
        const hasProperty = [...result.info.objects.values()].some(depth => depth > 0);
        if (hasProperty || directStateAssignment) {
          const last = Math.max(startIndex, previousCodeToken(tokens, result.next));
          const end = after < tokens.length ? tokens[after].end : tokens[last].end;
          recordObjectKinds(region, result.info, start, end);
        }
      }
    };

    for (let index = 0; index < tokens.length; index++) {
      const token = tokens[index];
      if (token.type === 'identifier') {
        const previous = previousCodeToken(tokens, index);
        if (previous >= 0 && ['.', '?.'].includes(tokens[previous].value)) continue;
        const result = readValue(tokens, index, pairs, aliases);
        inspectChain(index, result);

        const staticMethods = STATIC_MUTATORS[token.value];
        if (staticMethods) {
          let memberIndex = nextCodeToken(tokens, index + 1);
          let member = null;
          if (tokens[memberIndex] && ['.', '?.'].includes(tokens[memberIndex].value)) {
            memberIndex = nextCodeToken(tokens, memberIndex + 1);
            member = tokens[memberIndex] && tokens[memberIndex].value;
            memberIndex = nextCodeToken(tokens, memberIndex + 1);
          } else if (tokens[memberIndex] && tokens[memberIndex].value === '[') {
            const close = pairs.get(memberIndex);
            const content = close !== undefined
              ? tokens.slice(memberIndex + 1, close).filter(item => item.type !== 'newline') : [];
            member = content.length === 1 ? content[0].value : '*';
            memberIndex = close === undefined ? tokens.length : nextCodeToken(tokens, close + 1);
          }
          if (staticMethods.has(member) && tokens[memberIndex] && tokens[memberIndex].value === '(') {
            const close = pairs.get(memberIndex);
            if (close !== undefined) {
              const ranges = argumentRanges(tokens, memberIndex, close, pairs);
              if (ranges.length) {
                const target = readValue(tokens, ranges[0][0], pairs, aliases, ranges[0][1]);
                recordObjectKinds(region, target.info, token.start, tokens[close].end);
              }
            }
          }
        }
      } else if (token.value === '(') {
        const close = pairs.get(index);
        const after = close === undefined ? tokens.length : nextCodeToken(tokens, close + 1);
        if (close !== undefined && tokens[after] &&
            ['(', '.', '?.', '['].includes(tokens[after].value)) {
          inspectChain(index, readValue(tokens, index, pairs, aliases));
        }
      }
    }
  }
  return sites.sort((left, right) => left.line - right.line || left.api.localeCompare(right.api));
}

function sourceMutationFunctions(source, mutationApis) {
  return [...new Set(sourceMutationSites(source, mutationApis)
    .map(site => site.functionName).filter(Boolean))].sort();
}

function declaredMutationAllowlist(source) {
  const match = source.match(/["']directDomainMutationAllowlist["']\s*:\s*(\[[^\]]*\])/mu);
  if (!match) return null;
  try {
    const value = JSON.parse(match[1]);
    return Array.isArray(value) && value.every(item => typeof item === 'string') ? value : null;
  } catch (_) { return null; }
}

function fixtureCheck(id, defects, evidence) {
  return {
    id,
    status: defects.length === 0 ? 'PASS' : 'FAIL',
    defects: defects.map(item => ({ ...item })),
    evidence
  };
}

function runFixtureAudit(options = {}) {
  const root = path.resolve(options.root || G3.GAME_ROOT);
  const runRoot = path.resolve(options.runRoot || '');
  const runId = path.basename(runRoot);
  const layout = G3.assertSafeRunRoot(root, runRoot, runId);
  const contract = G3.loadContract(root);
  const expected = {
    policyPath: contract.policyPath,
    inventoryPath: contract.inventoryPath,
    harnessPath: path.join(root, G3.HARNESS_FILE),
    browserReportPath: layout.browserReportPath,
    outputPath: layout.fixtureAuditPath
  };
  for (const [name, expectedPath] of Object.entries(expected)) {
    const supplied = path.resolve(options[name] || expectedPath);
    if (supplied !== path.resolve(expectedPath)) {
      throw new Error(`G3 fixture audit ${name} must use the canonical run-scoped path`);
    }
    G3.assertNoLinks(root, supplied, { label: `G3 fixture audit ${name}` });
  }
  if (fs.existsSync(expected.outputPath)) throw new Error('refusing to overwrite G3 fixture audit');
  if (!fs.existsSync(expected.harnessPath) || !fs.statSync(expected.harnessPath).isFile()) {
    throw new Error('Task 9 browser harness is missing');
  }
  if (!fs.existsSync(expected.browserReportPath) || !fs.statSync(expected.browserReportPath).isFile()) {
    throw new Error('private Task 9 browser report is missing');
  }

  const source = fs.readFileSync(expected.harnessPath, 'utf8');
  const mutationSites = sourceMutationSites(
    source, contract.policy.browser.sourceMutationApis);
  const mutationFunctions = [...new Set(mutationSites.map(site => site.functionName).filter(Boolean))].sort();
  const sourceDefects = [];
  if (!G3.sameUniqueSet(mutationFunctions, contract.policy.browser.mutationAllowlist) ||
      mutationSites.some(site => !site.functionName ||
        !contract.policy.browser.mutationAllowlist.includes(site.functionName))) {
    sourceDefects.push(G3.defect(
      'g3-fixture-source-mutation-boundary',
      'Direct browser-domain mutation occurs outside the frozen helper allowlist.'
    ));
  }

  const declarationDefects = [];
  const declaredAllowlist = declaredMutationAllowlist(source);
  for (const helper of contract.policy.browser.mutationAllowlist) {
    if (!new RegExp(`^def\\s+${escapeRegExp(helper)}\\s*\\(`, 'mu').test(source)) {
      declarationDefects.push(G3.defect(
        'g3-fixture-helper-missing', `Allowlisted fixture helper is missing: ${helper}`));
    }
  }
  if (!G3.sameUniqueSet(declaredAllowlist, contract.policy.browser.mutationAllowlist) ||
      !/["']directDomainMutationAfterFixture["']\s*:\s*["']forbidden outside the declared allowlist["']/mu
        .test(source)) {
    declarationDefects.push(G3.defect(
      'g3-fixture-policy-declaration',
      'Harness does not declare the exact frozen mutation policy.'
    ));
  }

  let report;
  const inventoryDefects = [];
  const validationDefects = [];
  try {
    report = G3.readJson(expected.browserReportPath, 'private Task 9 browser report');
    for (const item of G3.validateFixtureDeclarations(report, contract)) {
      if (item.id === 'g3-fixture-validation-invalid') validationDefects.push(item);
      else inventoryDefects.push(item);
    }
  } catch (error) {
    inventoryDefects.push(G3.defect('g3-fixture-browser-report-json', error.message));
  }

  const runtimeFixtures = report && report.evidence && Array.isArray(report.evidence.fixtures)
    ? report.evidence.fixtures : [];
  const runtimeMutationHelpers = [...new Set(runtimeFixtures
    .map(item => item && item.helper).filter(helper => typeof helper === 'string'))].sort();
  const mutationBindings = Object.fromEntries(contract.policy.browser.mutationAllowlist.map(helper => [
    helper,
    {
      sourceSites: mutationSites.filter(site => site.functionName === helper).length,
      runtimeFixtures: runtimeFixtures.filter(item => item && item.helper === helper).length
    }
  ]));
  if (!G3.sameUniqueSet(runtimeMutationHelpers, declaredAllowlist || []) ||
      !G3.sameUniqueSet(runtimeMutationHelpers, mutationFunctions) ||
      Object.values(mutationBindings).some(binding =>
        binding.sourceSites < 1 || binding.runtimeFixtures < 1)) {
    inventoryDefects.push(G3.defect(
      'g3-fixture-static-runtime-binding',
      'The declared static mutation allowlist is not fully bound to runtime fixture evidence.'
    ));
  }

  const checks = [
    fixtureCheck('source-mutation-boundaries', sourceDefects, {
      mutationApis: contract.policy.browser.sourceMutationApis,
      mutationFunctions,
      mutationSites
    }),
    fixtureCheck('declared-mutation-allowlist', declarationDefects, {
      allowlist: contract.policy.browser.mutationAllowlist,
      declaredAllowlist,
      runtimeMutationHelpers,
      mutationBindings
    }),
    fixtureCheck('runtime-fixture-inventory', inventoryDefects, {
      expectedFixtures: contract.inventory.browser.fixtures.length,
      observedFixtures: runtimeFixtures.length,
      runtimeMutationHelpers,
      mutationBindings
    }),
    fixtureCheck('runtime-fixture-validation', validationDefects, {
      allFixturesValidated: validationDefects.length === 0
    })
  ];
  const defects = checks.flatMap(check => check.defects);
  const passed = checks.filter(check => check.status === 'PASS').length;
  const fixtureLabels = report && report.evidence && Array.isArray(report.evidence.fixtures)
    ? report.evidence.fixtures.map(item => item.label) : [];
  const audit = {
    schema: contract.policy.schemas.fixtureAudit,
    status: defects.length === 0 && passed === checks.length ? 'PASS' : 'FAIL',
    runId,
    executedAt: (options.now || (() => new Date().toISOString()))(),
    policySha256: contract.policySha256,
    inventorySha256: contract.inventorySha256,
    harness: G3.relativeToRoot(expected.harnessPath, root),
    harnessSha256: G3.sha256File(expected.harnessPath),
    browserReport: G3.relativeToRoot(expected.browserReportPath, root),
    browserReportSha256: G3.sha256File(expected.browserReportPath),
    declaredMutationAllowlist: declaredAllowlist,
    runtimeMutationHelpers,
    mutationBindings,
    mutationFunctions,
    fixtureLabels,
    checks,
    counts: { checks: checks.length, passed, failed: checks.length - passed },
    defects
  };
  G3.writeJsonAtomic(expected.outputPath, audit, { exclusive: true });
  return audit;
}

function parseArguments(args) {
  const allowed = new Set([
    '--run-root', '--policy', '--inventory', '--harness', '--browser-report', '--output'
  ]);
  const values = {};
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index];
    const value = args[index + 1];
    if (!allowed.has(name) || !value || values[name]) {
      throw new Error('invalid G3 fixture audit arguments');
    }
    values[name] = value;
  }
  if (args.length !== allowed.size * 2 || [...allowed].some(name => !values[name])) {
    throw new Error('G3 fixture audit requires every canonical path argument exactly once');
  }
  return {
    runRoot: values['--run-root'],
    policyPath: values['--policy'],
    inventoryPath: values['--inventory'],
    harnessPath: values['--harness'],
    browserReportPath: values['--browser-report'],
    outputPath: values['--output']
  };
}

function main(args = process.argv.slice(2)) {
  const audit = runFixtureAudit(parseArguments(args));
  console.log(JSON.stringify({ status: audit.status, counts: audit.counts }, null, 2));
  return audit.status === 'PASS' ? 0 : 1;
}

if (require.main === module) {
  try { process.exitCode = main(); }
  catch (error) { console.error(`FAIL: ${error.stack || error.message}`); process.exitCode = 1; }
}

module.exports = {
  declaredMutationAllowlist,
  main,
  parseArguments,
  runFixtureAudit,
  sourceMutationFunctions,
  sourceMutationSites,
  topLevelPythonFunctions
};
