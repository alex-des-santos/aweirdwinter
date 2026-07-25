# Parent Dependency Inventory

Generated: `2026-07-25T14:07:29.994000+00:00`
Validation: **PASS**
Archive authorized: **no** (inventory-only task)

## Root classification

| Path | Classification | SHA-256 | Consumers | Evidence | Proposed destination |
| --- | --- | --- | --- | --- | --- |
| `.claude` | `workspace-required` | `84bcc6a5c2d728b1c20457b964628028298d08c832156dc313a9a3aad7b9029e` | - | Active workspace/agent configuration; infrastructure is protected. | `preserve-at-root` |
| `.git` | `workspace-required` | `bfb3968abba5fade0a820ac1cd70de9854938a147393cf72a54f0388ed157c84` | - | Version-control metadata explicitly protected by Requirement 14.2. | `preserve-at-root` |
| `.gitattributes` | `workspace-required` | `cb211dfe435e1837819d5f62ba0198f29dd1931e8f9a24893c309f8c9646ff4c` | - | Repository-wide version-control configuration. | `preserve-at-root` |
| `.gitignore` | `workspace-required` | `c4e14edcc13211b764d8ee576696379fc9a15779863eda5686b955714ad27c20` | - | Ignore configuration explicitly protected by Requirement 14.2. | `preserve-at-root` |
| `.jshintrc` | `workspace-required` | `5f362f2114ebc5cf7212b200a08abeab54edf6fc23d0c2838536294a0a46be87` | - | Repository JavaScript tooling configuration retained until local tooling is validated. | `preserve-at-root` |
| `.kiro` | `workspace-required` | `f4189ab244383a159bf526d7ee3fd95157a8d04086b1f9fe304de761ac21d3b5` | - | Specs and workspace metadata explicitly protected by Requirement 14.2. | `preserve-at-root` |
| `.vscode` | `workspace-required` | `0f5f585b806768b999c4771e6d1aa5c24a0f39498669e054eeb6dfd4da65240f` | - | Active editor workspace configuration; preserve at repository root. | `preserve-at-root` |
| `CLAUDE.md` | `workspace-required` | `22d22690f59a833f4bf44bb2ac864cc56ce8cfc8f20c4b37a9dedfe83c9773f5` | - | Active workspace guidance/configuration. | `preserve-at-root` |
| `LICENSE.md` | `workspace-required` | `6db24666cf2c9187fa25ecfbbe5a7ac112f64f39326e34e3a6fd2277ee42cb92` | - | Legal license evidence required while parent code and references remain. | `preserve-at-root` |
| `_legacy` | `workspace-required` | `2d6600e57de01c57bc7703501f6f90eadeab0428605859ab6dd05584a50d9679` | - | Archived root content is preserved by the separately recorded rollback plan. | `preserve-at-root` |
| `dev-server.js` | `development-reference` | `efd697e6fb016ac6ff22ef0d2a1abddeffc610158c6e0ace0fae4b316514b5d2` | - | README and browser smoke instructions currently require the parent-root server. | `replace with nsfw-game/tools/static_server.py before archival` |
| `doc` | `development-reference` | `1c5363a58e3865fadbf9b6e15f82f6fecc6a4a10f92232df5d22c4ecf7e47a1c` | - | nsfw-game context, history, and backlog consume doc/a-dark-room-report.md. | `copy maintained report to nsfw-game/reference/ before archival` |
| `lib` | `nsfw-runtime` | `60723b2d86a44c9ac737be706ad7c338e9b5c0695dc5dcf1dae7f2918af46a3d` | - | nsfw-game vendors the two licensed libraries still required at startup; the unlicensed Base64 helper was replaced by browser-native APIs. | `vendor the two consumed libraries beneath nsfw-game/vendor/` |
| `node_modules` | `development-reference` | `cf2561b12e39ce8f2eff5fcd83e7bc8e6f44efbc2d7c90663990bd19a1eec7e8` | - | Installed Express dependency backs the currently documented parent-root server. | `remove only after Python local server replacement is validated` |
| `nsfw-game` | `workspace-required` | `fb791ef29a7e60b0fb2bdce79ba30b96a1137b2338d53df9506c0c2dfe71ab44` | README.md, history.md, test/artifacts/task9-browser-report.json, test/run.js, tools/foundation_baseline.py, tools/standalone_gate.py | Target project explicitly protected by Requirement 14.2. | `preserve-at-root` |
| `package-lock.json` | `workspace-required` | `500965e22ef92019175a791540d40857425970f9876767f794e4709a4a22c900` | - | Single npm workspace lock selected by Foundation task 2.1 for exact Node tooling dependencies. | `preserve-at-root` |
| `package.json` | `workspace-required` | `b1c837cec72a72e840ac93eb4d301be8b4f00719b03cab4b74da6e36c23f9b44` | - | Defines the npm workspace, exact Node/npm versions, and reproducible Foundation commands. | `preserve-at-root` |

## Scan coverage

| Area | Maintained files scanned | Parent references |
| --- | ---: | ---: |
| `runtime` | 37 | 0 |
| `tests` | 53 | 7 |
| `server` | 1 | 0 |
| `packaging` | 1 | 0 |
| `configuration` | 4 | 0 |
| `maintained-documentation` | 6 | 2 |
| `tooling` | 13 | 2 |

## Scanned maintained files

| Consumer | Area | SHA-256 |
| --- | --- | --- |
| `README.md` | `maintained-documentation` | `c86bbe9526b35002136ebc3fd7ab88fe14a3fb510abda6c8504cb634099f79d9` |
| `context.md` | `maintained-documentation` | `e99dc4cdb78dcae3027c732bf88a81732dd31e0cd7fbcc8ffa203e3ac23d317d` |
| `css/dark.css` | `runtime` | `fd559636fc4e987100180e97d8ce01a1a7d65319bbafffa6f1f02c325891c35c` |
| `css/den.css` | `runtime` | `dd8b9f1260063a3c780569a88dc331437b4f4157335f6dc03596d8d2e9238ae3` |
| `css/district.css` | `runtime` | `fbabcee81e050b2195aa1eef85b78a7e0a9afcd4fa3e0febd912626ea52c1285` |
| `css/main.css` | `runtime` | `6ba3381dd805770caf649dfb33884f70385e3fbc7810ce5947b220a62cf4123a` |
| `css/parlour.css` | `runtime` | `6be79ad83233b339a68a01b956755ce056602c059a2f88b75d313ba6d63faea5` |
| `css/responsive.css` | `runtime` | `3505729769781da669876460e444f6df2a9d82ecf8e14af03fb4398b52169afc` |
| `css/world.css` | `runtime` | `437b14207130c697dc02da0a2d3c3115cb212cdf59bef529724c349f390f0393` |
| `history.md` | `maintained-documentation` | `c6198ec56506122154d083530ee148c3afb9853f548a4314ba238d95ff1548b4` |
| `index.html` | `runtime` | `e02b90e8a1c2744ad831c34d77a43f186398fae2c3c560a1f5bb49dd94eb7cce` |
| `package.json` | `configuration` | `f325ea5025eac94b8e02b02876656e89a4839c76c53b06a77f467954ecb845d5` |
| `requirements.lock` | `runtime` | `5c7e3b2ee75d75cefb1759e45775835039e8565fbc18bfe259876e8b56803768` |
| `script/Button.js` | `runtime` | `6c3a73266202880775490261fea4a6f58a5fe1057138034f42fe40780a719bcc` |
| `script/combat_service.js` | `runtime` | `b8034db7bda53dc436fe632f429de9d8dfa0b167c0df497641854e2f64b7df85` |
| `script/content_registry.js` | `runtime` | `c1632d622b21cfbd5f8750f9fbb85d15e9e8fef99384888099fcb9f6b4c3e29f` |
| `script/den.js` | `runtime` | `07ba85f9c688619bc1d757a21602f23e7db09fb204cc2750ce03a580f60da099` |
| `script/district.js` | `runtime` | `4da7ac09a114538abac9d6243a38511dcc8e2eb1847365b38301a3f580e20623` |
| `script/district_economy.js` | `runtime` | `807da2d28354366548c4c997c6222fb46412d645ab244b99952ea3f57c257581` |
| `script/engine.js` | `runtime` | `d5fa0b6b4d07dfe57b6187ea38dc70603d2783805a83b71e00c81cd2307ec465` |
| `script/events.js` | `runtime` | `adfabbd113e26b205de7d9e49593322d74c4410510b78733dc547848e5790dfa` |
| `script/events/den.js` | `runtime` | `ac5ef007cd0037147dbb93db327454087034a2b45179117506eb21bdf2211d31` |
| `script/events/district.js` | `runtime` | `e93cbd95fb130df3d688f1f0e8a04cc5ed2fe1e8ee5fe1897e74b63cd40edb8c` |
| `script/events/encounters.js` | `runtime` | `e821b3488881c17a9f335ae5f8fd6e89ac82867497cbcc93f6360060d0147ff9` |
| `script/events/global.js` | `runtime` | `f5cb3e3a5219c4a28bf5dc929bc91a2e9303f3622423757008c57a0698e68c76` |
| `script/events/parlour.js` | `runtime` | `1f37567d597e03724f839a344410994ed085b742e4846f04281c5c9f5dbf58d0` |
| `script/events/setpieces.js` | `runtime` | `3b4d5a29628d33bbd5c7c4c4f079c7a58416228b353d3f0b4ca8ebb1e974a9b4` |
| `script/expedition_service.js` | `runtime` | `5657c10d373f2280f7765ab6d5f00c4a54d75623cab817e9b3d1f456a5f1c849` |
| `script/game_coordinator.js` | `runtime` | `36438115caa0e12b6422b21f4eeb78beec1c597b3536f8522d254ab0f8ddae61` |
| `script/gate_evaluator.js` | `runtime` | `7adb9eb94ad45332b2da4ec9117477fc6abe794323f750328b6f6c9119f23200` |
| `script/header.js` | `runtime` | `41e1545d7342c7a91dd29adffe889d93c81b059a4932f526d3c9a8ac46828858` |
| `script/notifications.js` | `runtime` | `96d677dede86691493e2f39a735362098c1f78c6fddee095e6a316453a115aee` |
| `script/parlour.js` | `runtime` | `3e684c13768271982814a87a41c1e011e8ab32ab9b70284970c9219e314e5917` |
| `script/scheduler.js` | `runtime` | `75bf65d8233b2887cfb306daaf2c449b20878271754a354a0be31495fcc37575` |
| `script/startup_audit.js` | `runtime` | `b1080cc4cbaffef3715e13f0d37f3c4ef3a2a638e2dca39f253008c33f972f60` |
| `script/state_gateway.js` | `runtime` | `fd007a6fcc909832c7453ae5a83e08d68db4599e79b3f3223f5f3a9e07286e94` |
| `script/state_manager.js` | `runtime` | `6752930866dfe7526d83af0bd53820df80a835ff63880cd32d1cab2c4a0e48d3` |
| `script/world.js` | `runtime` | `2f176c86ec6131965fa1949dc205b910d66df2da730a9cef46d2f7821525f401` |
| `script/world_service.js` | `runtime` | `dedb861932579f3a835aebf940f7482144f54bd52d5bd80c410f3b781b83da41` |
| `tasks.md` | `maintained-documentation` | `07e5687089e4acb09fb07a065cab65e0b2de20ba0563e1dffe388d10cea83841` |
| `test/artifacts/task9-browser-report.json` | `tests` | `af29cdb384d3ccebe1c147860db7516484070583bdf7ab9444f88fc57bd0a356` |
| `test/browser-smoke.js` | `tests` | `9278777a67dbbff17505fb4335c32051662f713c4d21ebc132763f84257975ff` |
| `test/combat_service.test.js` | `tests` | `1b63b89a3e52a119cb13b5f0cb05093cb34e329513202c2cd9196f7b10861438` |
| `test/content_registry.test.js` | `tests` | `cebcaad6f5f63cc879dd136e456b0ac96d0d2723814227d4517b94e9cbd89d65` |
| `test/district.test.js` | `tests` | `f9e75b5cfb62e3598335db81f9c554a3a6893f7759ad9a5def37d11b96c35abf` |
| `test/embark_conservation.property.test.js` | `tests` | `18c42df3aafb64cfe8511e7bafa9d476222b400987fa5edf7234efd0b1c09793` |
| `test/encounter_service.test.js` | `tests` | `4d8e2a2c98c5154cf75df6b1eed369cd20b5610feb2dac0206b17bfd6277f245` |
| `test/expedition_world.test.js` | `tests` | `fa91276d1ef80ab3268885ecef498e38838526a8729b393dd2a07c2b97b3771f` |
| `test/fixtures/saves/current-v1.json` | `tests` | `69bf4b757f9537feef06eb0eb9d7e9ce96cfd446045953c54a7963b7d32cad23` |
| `test/fixtures/saves/current-v2-idle.json` | `tests` | `5088f8ed4a1e851bf2bcf802a3057a24ed94fc2784f3006ef30505156e792289` |
| `test/fixtures/saves/current-v2-malformed-expedition.json` | `tests` | `03b2aac06030443291c258f3631c4e13a2d5eba75910d9cfe3f7a42a4456a1e3` |
| `test/fixtures/saves/current-v2-malformed-world.json` | `tests` | `7ce79a27bf0e0a8663c9be4268521557c3ca6d530dc14f87028bd7da09e509a4` |
| `test/fixtures/saves/empty.json` | `tests` | `ca3d163bab055381827226140568f3bef7eaac187cebd76878e0b63e9e442356` |
| `test/fixtures/saves/legacy-v0.json` | `tests` | `7a0265244828e196a36c46dcc0c165593d51e221d31ebcf5c727160d168aa1b4` |
| `test/fixtures/saves/malformed.json` | `tests` | `927647e242f1af85249a96e825479a7b2b2ae99d1b82a02e3ab481db82ff10e8` |
| `test/foundation_ui.test.js` | `tests` | `696c8a99affddee89510b4acb95b689870f07a34ad7f104482cf1531b7dc9375` |
| `test/g1_runtime_bootstrap.test.js` | `tests` | `9bf4382f6654a07fa8cf37e4d6a3670a28a99758dce7f9b7eeb05a6f83cfddd6` |
| `test/g3_fixture_helpers.js` | `tests` | `6e10875dfd217cae17db5ea2cc148e780b62d70033ae6765ca68afa8b356c539` |
| `test/g3_gate_runner.test.js` | `tests` | `f111422c6734654b37b2b4b438987474c4ab0703e2bd45949870299c84ecd036` |
| `test/g3_quality_gate_runner.test.js` | `tests` | `7f460d4c8dc2b52a7d7b2ac6f7e4e31e8791e67ef13f7c6f539842652d5da668` |
| `test/game_coordinator.test.js` | `tests` | `c0e5e37304e5b1ace7e59de6f416dd9da10440a2fe059ac6bbe10dca37193b1c` |
| `test/gate_evaluator.test.js` | `tests` | `eff69a55c3ccc4be8a0e5666dd7ef788fff7122b8342cab17669b3346c96c78a` |
| `test/income_idempotence.property.test.js` | `tests` | `a82a28ee67d6c9f92b2b8216eaf7e5e19f61c2c4fc4138b175a03dd3d092a4dd` |
| `test/lifecycle_initialization.property.test.js` | `tests` | `3eea7bd94b5a470f744142a7ac24fa131031c29a49d41bb9c6ca981fbcac6a0d` |
| `test/migration_preservation.property.test.js` | `tests` | `b40a8572431d7308baa2d541332e3110b1c5dcb0c2621ba7663789190cc6483b` |
| `test/milestone_blocking.property.test.js` | `tests` | `535181f0c058382a019aa560f9271ffaf9ce75c5f47e1feb0a2d8fe40e7b42e4` |
| `test/population_conservation.property.test.js` | `tests` | `c5aa6cb25353f9e927fc77fd86320db0ecc6760147d28bad3f93a7a9f9969a3b` |
| `test/quality_gate_runner.test.js` | `tests` | `4880734bc78f91ffc2891b128559e05945737c28ec7158db7970a18af38739c7` |
| `test/run.js` | `tests` | `2efef6a1624cf550198503c4b2a0c1b3b4b4a8d281b889ef99ba0b662dc43106` |
| `test/save_round_trip.property.test.js` | `tests` | `d1a543e794c38b6d568a5e7c4c34d7abdbbabe7e7b9a3a3ff5f8561875add115` |
| `test/scene_terminality.property.test.js` | `tests` | `6566929d9e316a1600297a5473569b76bdfee732bd5af06d16036ccb36e85c84` |
| `test/scheduler.test.js` | `tests` | `72f8ecb669818fc6e5e265ed83bbe61e335daa74551b9fcd886d0b0666a66678` |
| `test/setpiece_service.test.js` | `tests` | `986bf10b1ed032f6ce713f331159119f0f8d54096bfff3b9ae2748e3fa68a3b1` |
| `test/standalone_browser.py` | `tests` | `0f115bca8e62857f786dd1a4dbec6b548cf1dbb2091a02126a3713d3b5442f49` |
| `test/startup-audit.test.js` | `tests` | `29e93f2785bab6133f67dcfeeeefcb40597dbbb712a27b02b992749a60c4ccff` |
| `test/state_gateway.test.js` | `tests` | `0a709caad6625c84563b42bb2337d791f3d9990f19ee0577d2c3432349cd4b8f` |
| `test/task9_properties.test.js` | `tests` | `1b4d376775fd40a509271e74047e27310d73b7cb2a01d5d278bd5c24a425160c` |
| `test/task9_world_integration.test.js` | `tests` | `e651954760e42ede10f9bdbb5fabf0b0fdba59d633362f72ffa1009d20ee24f3` |
| `test/temporal_chunking.property.test.js` | `tests` | `0aabba8016fc6cd2a3192a1fa201998ab2be3492c2d083a86f3690b3fb984532` |
| `test/toolchain.test.js` | `tests` | `37884a7901a542bacca99ffe5ccce34e51933422699f3cfd8b00f336d04b80b9` |
| `test/verify_browser.py` | `tests` | `703aecf5885424cc28651e8909b7a6de32804df41ba8d9ce2f8b44ae1b2f60cd` |
| `test/verify_g2_browser.py` | `tests` | `d624be6183da00f0a28def2c0d4905232f3f6bd77e42b982f8081d3780bb1108` |
| `test/verify_task9_browser.py` | `tests` | `2a53a1e4d9cdbdeb62b6fb3628ad679367cc78870ac747738f0e08614328e874` |
| `test/world_determinism.property.test.js` | `tests` | `4461209132b68396d5bbce371b90ce5ec164450204b224aa4dd3cbe2b7af8b06` |
| `test/world_gate_runner.test.js` | `tests` | `2a513edc89347abf34ce509b571bef7f4462acdbbec5e6877729e3b3b36cc0c5` |
| `test/world_recoverability.property.test.js` | `tests` | `5dd415232a9cb2b1c8a4436c231f75a4d3744429e004e699feb4a5f65bfd9747` |
| `test/world_spatial_safety.property.test.js` | `tests` | `ebd3d17bdf003f64fa49b33082e7a0a894cab8eeab81a7303a8e44099bd030e0` |
| `tools/README.md` | `maintained-documentation` | `ff96142e9847cefe8cd522a1a31cfef9873491cc04f045dabf155fa90a636234` |
| `tools/active_reference_audit.py` | `tooling` | `f0992530016f0967cfa84a4ee51363df318554c998d0a8f098891e4e74bc917d` |
| `tools/asset_crawl.py` | `tooling` | `82307bed866b672af5d2e07e9d86cf4cad6cbb751c18614ff64b8db2784ed7f4` |
| `tools/bootstrap_venv.ps1` | `tooling` | `3ac573367e4ae67b326e9b0f867e585fa1ea174d632a4978320d04a59f205cb8` |
| `tools/dependency-manifest.json` | `configuration` | `06ed8cb786f97f458ee936f15267f2bda2846874fafe6c6f0b5596a062f98c91` |
| `tools/district_gate_runner.js` | `tooling` | `15cf4e7ac96064f213a1c243a301ed66f5ff3bc96b96f64d351637a42d249b2f` |
| `tools/encounter_gate_runner.js` | `tooling` | `f98528b2a9256ea0beb3427a23cd4bb5b93d339d6104cf0b3ca1b764448b8153` |
| `tools/foundation_baseline.py` | `tooling` | `733bffad82db1f39b770d462ddc43cf6c98939576d8a32fe5a4ef876a3b4d5cb` |
| `tools/g1_runtime_bootstrap.js` | `tooling` | `ed30cb145cca4169db146436ef16f63367b17ad2c3339ba3913969ee0d35dc03` |
| `tools/g3-inventory.json` | `configuration` | `016986f0f00616b84164f7a9bb4f411c71230964e49c271c9da44aa1a3d8c014` |
| `tools/g3-policy.json` | `configuration` | `8ba746ce3585f8f3d1a1db98fa88929ca14c3b2db14e0bdf9b452e164aaad4c4` |
| `tools/g3_contract.js` | `tooling` | `80bf7afe984e0a193b8e4adee57acab597bc417b43eddd884e444c7ddd61481a` |
| `tools/g3_fixture_audit.js` | `tooling` | `a45b9ff564a74810588dd22badca87fa0bd0ec2e0603687060a7f9a2d3735253` |
| `tools/manifest_archiver.py` | `tooling` | `3efe22fdbd5a9a476f1221c4a4dbe23ab5b1214a8477fec0453555cc04f77eaa` |
| `tools/package_builder.py` | `packaging` | `f1f3466f46405aadd871d1a1915588090dc1cc87b098f36d3ea1f95bef307e5f` |
| `tools/quality_gate_runner.js` | `tooling` | `cc67db34b387a849dae6f0c223db750b51f95283886c8bffc903148bf6c51b22` |
| `tools/standalone_gate.py` | `tooling` | `5e1f9057a1940bd8951940f560edafc0e6acab1ca594ecf9d830c366c928f586` |
| `tools/static_server.py` | `server` | `cc5d82d523bdda2e7354dfb169fb368641298d81d10f91cdcb34cb6b3deadfbf` |
| `tools/test_foundation_baseline.py` | `tests` | `5344852d0f21d964a7be61315327251d44b0ff89adc7870796aaccb613ab1912` |
| `tools/test_manifest_archiver.py` | `tests` | `25c08200f97f26af0c86d4850ee650e7086ab6691352c71b8b335edd2168f7aa` |
| `tools/test_property_archive_blocking.py` | `tests` | `8319c646d1e36393d8d2bcef5635aefbbfe0cafbe85e99d3c2dff19b709a7ef1` |
| `tools/test_property_archive_reversibility.py` | `tests` | `0df6b09a90e9b8768eb1db42056fde93157153b0ffcfa91787de3133febe9c11` |
| `tools/test_property_classification_safety.py` | `tests` | `d7ed4e94ea4024036dcf08c57009b3961e0d57a04bc069710dcaa84bebcd2608` |
| `tools/test_standalone_gate.py` | `tests` | `3cd65e5daedae6f50e39bd7ee9fd466735cb4b60fd83add384dd54657e35c0e9` |
| `tools/world_gate_runner.js` | `tooling` | `fa638a3a10fba80874ffe4a7e5c2fada351eb9f2ae0f06b95ce78670c8b5dcb1` |
| `vendor/LICENSES.md` | `maintained-documentation` | `cffc79664df41029e9efa531504738f8acb60b684016defb227e3cebaa8562ae` |
| `vendor/jquery.color-2.1.2.min.js` | `runtime` | `5f9d0060381ad449e96787b33ac3f11ea4be53de0b818dbc6c93e4f15ba8988c` |
| `vendor/jquery.min.js` | `runtime` | `345b7805f2990016c9ebb73b4eb27a2955e24f55012d17a95dc4cb45c5d99f15` |

## Non-movable allowlist

- `.claude`
- `.git`
- `.gitattributes`
- `.gitignore`
- `.jshintrc`
- `.kiro`
- `.vscode`
- `_legacy`
- `CLAUDE.md`
- `LICENSE.md`
- `dev-server.js`
- `doc`
- `lib`
- `node_modules`
- `nsfw-game`
- `package-lock.json`
- `package.json`

## Parent references

| Consumer | Area | Line | Reference | Target | SHA-256 | License | License evidence | Replacement |
| --- | --- | ---: | --- | --- | --- | --- | --- | --- |
| `README.md` | `maintained-documentation` | 214 | `nsfw-game/img/` | `nsfw-game/img` | `-` | - | - | `run the equivalent command from nsfw-game/` |
| `history.md` | `maintained-documentation` | 85 | `nsfw-game/test/screenshots/01..05_` | `nsfw-game/test/screenshots/01..05_` | `-` | - | - | `run the equivalent command from nsfw-game/` |
| `test/artifacts/task9-browser-report.json` | `tests` | 8 | `nsfw-game\\.venv\\Scripts\\python.exe` | `nsfw-game/.venv/Scripts/python.exe` | `41b0358d661a6be6c3ab18409016f353a20a236b2322df4639f99f1b9879bf26` | - | - | `run the equivalent command from nsfw-game/` |
| `test/artifacts/task9-browser-report.json` | `tests` | 11 | `nsfw-game\\test\\artifacts\\task9-browser-report.json` | `nsfw-game/test/artifacts/task9-browser-report.json` | `af29cdb384d3ccebe1c147860db7516484070583bdf7ab9444f88fc57bd0a356` | - | - | `run the equivalent command from nsfw-game/` |
| `test/artifacts/task9-browser-report.json` | `tests` | 13 | `nsfw-game\\test\\screenshots\\task9` | `nsfw-game/test/screenshots/task9` | `-` | - | - | `run the equivalent command from nsfw-game/` |
| `test/artifacts/task9-browser-report.json` | `tests` | 15 | `nsfw-game\\.venv\\Scripts\\python.exe` | `nsfw-game/.venv/Scripts/python.exe` | `41b0358d661a6be6c3ab18409016f353a20a236b2322df4639f99f1b9879bf26` | - | - | `run the equivalent command from nsfw-game/` |
| `test/artifacts/task9-browser-report.json` | `tests` | 15 | `nsfw-game\\test\\artifacts\\task9-browser-report.json` | `nsfw-game/test/artifacts/task9-browser-report.json` | `af29cdb384d3ccebe1c147860db7516484070583bdf7ab9444f88fc57bd0a356` | - | - | `run the equivalent command from nsfw-game/` |
| `test/artifacts/task9-browser-report.json` | `tests` | 15 | `nsfw-game\\test\\screenshots\\task9` | `nsfw-game/test/screenshots/task9` | `-` | - | - | `run the equivalent command from nsfw-game/` |
| `test/run.js` | `tests` | 3 | `nsfw-game/test/run.js` | `nsfw-game/test/run.js` | `2efef6a1624cf550198503c4b2a0c1b3b4b4a8d281b889ef99ba0b662dc43106` | - | - | `run the equivalent command from nsfw-game/` |
| `tools/foundation_baseline.py` | `tooling` | 18 | `nsfw-game/tools` | `nsfw-game/tools` | `-` | - | - | `run the equivalent command from nsfw-game/` |
| `tools/standalone_gate.py` | `tooling` | 494 | `nsfw-game/` | `nsfw-game` | `-` | - | - | `run the equivalent command from nsfw-game/` |

## Proposed move list (not authorized)


## Commands and rollback

- Command: `powershell -ExecutionPolicy Bypass -File tools/bootstrap_venv.ps1`
- Command: `.venv\Scripts\python.exe tools\dependency_inventory.py --check`
- Command: `.venv\Scripts\python.exe tools\dependency_inventory.py --attestation`
- Command: `.venv\Scripts\python.exe -m unittest discover -s tools -p "test_*.py"`
- Rollback: No repository-root path is moved by this command.
- Rollback: To revert task 1.1, remove only the generated inventory JSON/Markdown and tooling files.
- Rollback: Future archival rollback must restore moves in reverse order and verify inventory hashes.

## Validation errors

- None.
