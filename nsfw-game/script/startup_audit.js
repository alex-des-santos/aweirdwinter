/* StartupAudit keeps every runtime request inside the game root. */
(function (window, document) {
  'use strict';

  var script = document.currentScript;
  var scriptUrl = new URL(script && script.src ? script.src : document.baseURI);
  var scriptSuffix = 'script/startup_audit.js';
  var root = scriptUrl.href.slice(-scriptSuffix.length) === scriptSuffix ?
    new URL(scriptUrl.href.slice(0, -scriptSuffix.length)) : new URL(document.baseURI);
  var listeners = [];
  var seen = {};
  var report = {
    root: root.href,
    approved: false,
    completed: false,
    requests: [],
    missing: [],
    outsideRoot: []
  };

  function addUnique(bucket, value) {
    var key = bucket + '|' + value.path + '|' + value.kind;
    if (!seen[key]) {
      seen[key] = true;
      report[bucket].push(value);
    }
  }

  function pathInsideRoot(url) {
    var rootPath = root.pathname.slice(-1) === '/' ? root.pathname : root.pathname + '/';
    return url.protocol === root.protocol &&
      url.host === root.host &&
      url.pathname.indexOf(rootPath) === 0;
  }

  function showFailure() {
    report.approved = false;
    document.documentElement.classList.remove('startup-audit-approved');
    document.documentElement.classList.add('startup-audit-blocked');
    var render = function () {
      if (!document.body || document.getElementById('startupAuditFailure')) return;
      var failure = document.createElement('main');
      failure.id = 'startupAuditFailure';
      failure.setAttribute('role', 'alert');
      failure.textContent = 'The Red Den could not start. Missing or unsafe asset paths: ' +
        report.outsideRoot.concat(report.missing).map(function (entry) {
          return entry.path;
        }).join(', ');
      document.body.innerHTML = '';
      document.body.appendChild(failure);
      document.documentElement.classList.remove('startup-audit-pending');
    };
    if (document.body) render();
    else document.addEventListener('DOMContentLoaded', render);
  }

  function inspect(path, kind) {
    if (!path) return true;
    var resolved;
    try {
      resolved = new URL(path, root.href);
    } catch (error) {
      addUnique('outsideRoot', { path: String(path), kind: kind || 'asset' });
      console.error('[StartupAudit] invalid asset path:', path);
      showFailure();
      return false;
    }
    if (!pathInsideRoot(resolved)) {
      addUnique('outsideRoot', { path: resolved.href, kind: kind || 'asset' });
      console.error('[StartupAudit] asset outside game root:', resolved.href);
      showFailure();
      return false;
    }
    addUnique('requests', { path: resolved.href, kind: kind || 'asset' });
    return true;
  }

  function reportMissing(path, kind) {
    var resolved;
    try {
      resolved = new URL(path, root.href).href;
    } catch (error) {
      resolved = String(path);
    }
    addUnique('missing', { path: resolved, kind: kind || 'asset' });
    console.error('[StartupAudit] missing asset:', resolved);
    showFailure();
  }

  function resourcePath(node) {
    return node && (node.currentSrc || node.src || node.href);
  }

  function inspectNode(node) {
    var path = resourcePath(node);
    if (path) inspect(path, (node.tagName || 'asset').toLowerCase());
    if (node.querySelectorAll) {
      var descendants = node.querySelectorAll('[src], link[href]');
      for (var i = 0; i < descendants.length; i++) inspectNode(descendants[i]);
    }
  }

  function finish() {
    inspectNode(document);
    if (window.performance && performance.getEntriesByType) {
      var resources = performance.getEntriesByType('resource');
      for (var i = 0; i < resources.length; i++) inspect(resources[i].name, 'resource');
    }
    report.completed = true;
    report.approved = report.outsideRoot.length === 0 && report.missing.length === 0;
    if (report.approved) {
      document.documentElement.classList.remove('startup-audit-pending');
      document.documentElement.classList.add('startup-audit-approved');
    } else {
      showFailure();
    }
    while (listeners.length) listeners.shift()(snapshot());
  }

  function snapshot() {
    return {
      root: report.root,
      approved: report.approved,
      completed: report.completed,
      requests: report.requests.slice(),
      missing: report.missing.slice(),
      outsideRoot: report.outsideRoot.slice()
    };
  }

  window.StartupAudit = {
    inspect: inspect,
    reportMissing: reportMissing,
    getReport: snapshot,
    onComplete: function (callback) {
      if (report.completed) callback(snapshot());
      else listeners.push(callback);
    }
  };

  window.addEventListener('error', function (event) {
    var path = resourcePath(event.target);
    if (path && inspect(path, 'resource')) reportMissing(path, 'resource');
  }, true);

  if (window.MutationObserver) {
    new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i++) {
        for (var j = 0; j < mutations[i].addedNodes.length; j++) {
          inspectNode(mutations[i].addedNodes[j]);
        }
      }
    }).observe(document.documentElement, { childList: true, subtree: true });
  }

  window.addEventListener('load', function () { window.setTimeout(finish, 0); });
})(window, document);
