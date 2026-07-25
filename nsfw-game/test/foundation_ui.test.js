'use strict';

module.exports = function foundationUiTests(deps) {
  const { ok, section, ctx, root, fs, path, $SM, Den, Parlour } = deps;

  section('Foundation 2.5 — Parlour gate and scoped UI contracts');

  ctx.State = {};
  $SM.init();
  $SM.set('features.location.parlour', false);
  $SM.set('game.buildings["parlour"]', 0);

  const originalInit = Parlour.init;
  const originalInitialized = Parlour._initialized;
  let initCalls = 0;
  Parlour._initialized = false;
  Parlour.init = function () {
    initCalls++;
    Parlour._initialized = true;
    return true;
  };

  ok('Parlour gate is closed before its building exists',
    Den.isParlourUnlockReady() === false && Parlour.isUnlocked() === false);
  ok('unlockParlour rejects the pre-building timer path without side effects',
    Den.unlockParlour() === false &&
      $SM.get('features.location.parlour') !== true && initCalls === 0);

  Den.needsWineWarning();
  ok('the pre-build wine hint does not unlock Parlour',
    $SM.get('features.location.parlour') !== true && initCalls === 0);

  $SM.set('game.buildings["parlour"]', 1);
  ok('building Parlour opens the documented unlock gate',
    Den.unlockParlour() === true &&
      $SM.get('features.location.parlour') === true && Parlour.isUnlocked() === true);
  ok('repeated unlock does not initialize Parlour twice',
    Den.unlockParlour() === true && initCalls === 1);

  Parlour.init = originalInit;
  Parlour._initialized = originalInitialized;

  const denSource = fs.readFileSync(path.join(root, 'script', 'den.js'), 'utf8');
  const parlourSource = fs.readFileSync(path.join(root, 'script', 'parlour.js'), 'utf8');
  const indexSource = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const responsiveSource = fs.readFileSync(path.join(root, 'css', 'responsive.css'), 'utf8');
  const storeOwnerCount = (denSource + parlourSource)
    .split("attr('id', 'storesContainer')").length - 1;

  ok('Den and Parlour declare exactly one shared storesContainer owner', storeOwnerCount === 1,
    `got ${storeOwnerCount}`);
  ok('Den primary selectors are scoped to its panel',
    denSource.includes("$('#lightButton.button', Den.panel)") &&
      denSource.includes("$('#buildBtns', Den.panel)"));
  ok('Parlour primary selectors are scoped to its panel',
    parlourSource.includes("$('#parlourLightButton.button', Parlour.panel)") &&
      parlourSource.includes("$('#parlourBuildBtns', Parlour.panel)"));
  ok('Parlour defines one conditional empty-state node',
    parlourSource.includes("attr('id', 'parlourEmptyState')") &&
      parlourSource.includes('updateEmptyState'));
  ok('viewport metadata is present',
    /<meta\s+name="viewport"\s+content="[^"]*width=device-width/.test(indexSource));
  ok('responsive rules cover mobile controls and proportional scene images',
    responsiveSource.includes('@media (max-width: 600px)') &&
      responsiveSource.includes('min-height: 44px') &&
      responsiveSource.includes('background-size: contain'));
};
