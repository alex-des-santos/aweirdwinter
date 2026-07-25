# Requirements Document

## Introduction

This document defines a complete expansion roadmap for The Red Den, from the existing Den and Parlour experience through a District, a population economy, world exploration, combat, landmark setpieces, and a conclusive final arc. The roadmap preserves the established A Dark Room mechanical foundation and The Red Den's existing narrative and visual decisions. Technical-debt, maintenance, compatibility, packaging, responsive-layout, and automated-quality work form mandatory gates between major gameplay milestones.

## Glossary

- **Expansion_Roadmap**: The planned expansion of The Red Den and the system responsible for satisfying this document.
- **The_Red_Den**: The static JavaScript and jQuery game contained in `nsfw-game/`.
- **Base_Mechanics**: The A Dark Room progression model based on gated locations, resource production, persistent state, exploration, encounters, and event-driven narrative.
- **Den**: The existing starting location and its candle, atmosphere, companion, crafting, and event loops.
- **Parlour**: The existing second location, implemented as an independent mirror of the Den.
- **District**: The planned third location that provides the Outside-equivalent population and production phase.
- **Population_Economy**: The District system for population capacity, worker assignment, resource production, consumption, and population loss.
- **Shared_Resources**: The existing `wine`, `coin`, `charm`, and `cloth` stores used across locations.
- **Expedition**: A player journey from the District into the World_Map with selected supplies and equipment.
- **World_Map**: A persistent, partially concealed map used for movement, resource consumption, encounters, and landmark discovery.
- **Encounter**: A map-triggered event that offers combat, flight, or another explicitly available resolution.
- **Combat_System**: The turn-based resolution model for player health, enemy health, attacks, cooldowns, escape, victory, defeat, and rewards.
- **Setpiece**: A multi-scene landmark event with persistent consequences and narrative significance.
- **Final_Arc**: A gated, multi-stage late-game sequence that concludes the expansion's main progression.
- **Portrait_Set**: The seven existing character portraits in `nsfw-game/img/` and their established character mappings.
- **Narrative_Voice**: The established somber, poetic, first-person style with melancholic black humour.
- **Save_State**: The complete persistent game data stored by The Red Den.
- **Legacy_Save**: Save data stored under the pre-rename `warmRoomState` key.
- **Current_Save**: Save data stored under the `redDenState` key.
- **Save_Schema_Version**: A persisted identifier that determines which migration sequence applies to a Save_State.
- **Standalone_Package**: A distributable copy of `nsfw-game/` that runs without files from the parent A Dark Room repository.
- **Responsive_Layout**: A layout that keeps required gameplay controls reachable at the defined viewport sizes.
- **Major_Milestone**: A roadmap stage that introduces a substantial progression layer.
- **Quality_Gate**: A mandatory, objectively verifiable completion check between Major_Milestones.
- **Automated_Test_Suite**: The Node test suite and browser end-to-end test suite for The Red Den.
- **Release_Candidate**: A build that has completed every Major_Milestone and passed every Quality_Gate.

## Requirements

### Requirement 1: Preserve the Established Foundation

**User Story:** As a returning player, I want the expansion to preserve established mechanics, tone, resources, and characters, so that the expanded game remains recognizably The Red Den.

#### Acceptance Criteria

1. THE Expansion_Roadmap SHALL retain the Base_Mechanics as the progression foundation for all Major_Milestones.
2. THE Expansion_Roadmap SHALL retain the Den as the starting location.
3. THE Expansion_Roadmap SHALL retain the Parlour as an independent Den mirror.
4. THE Expansion_Roadmap SHALL use Shared_Resources across the Den, Parlour, District, and late-game progression.
5. THE Expansion_Roadmap SHALL apply the Narrative_Voice to every new player-facing narrative passage.
6. THE Expansion_Roadmap SHALL retain the Portrait_Set as the complete portrait collection for the roadmap scope.
7. WHEN a new scene uses an established character, THE Expansion_Roadmap SHALL use the portrait mapped to that character.
8. WHEN a Major_Milestone changes an established Den or Parlour behavior, THE Expansion_Roadmap SHALL provide an automated regression test for the changed behavior.

### Requirement 2: Define Ordered Milestones and Mandatory Gates

**User Story:** As a maintainer, I want an ordered roadmap with mandatory gates, so that expansion work cannot compound unresolved technical debt.

#### Acceptance Criteria

1. THE Expansion_Roadmap SHALL order Major_Milestones as Foundation, District Economy, World Exploration, Encounters and Setpieces, Final Arc, and Release Readiness.
2. THE Expansion_Roadmap SHALL include dependency-lock cleanup, event-transition validation, Save_Schema_Version introduction, and baseline-test stabilization in the Foundation Major_Milestone.
3. WHEN a Major_Milestone is completed, THE Expansion_Roadmap SHALL prevent the next Major_Milestone from beginning until the associated Quality_Gate evaluation completes successfully.
4. IF a Quality_Gate reports one or more failures, THEN THE Expansion_Roadmap SHALL prevent work on the next Major_Milestone until every reported failure is resolved and the Quality_Gate passes.
5. WHEN a Quality_Gate is evaluated, THE Expansion_Roadmap SHALL record the test commands, result counts, unresolved defects, and release decision.
6. THE Expansion_Roadmap SHALL assign each known maintenance item from `nsfw-game/tasks.md` to a Major_Milestone or Quality_Gate.
7. WHEN a new technical-debt item affects persistence, progression, packaging, accessibility, or test reliability, THE Expansion_Roadmap SHALL assign the item to the next Quality_Gate.

### Requirement 3: Add the District and Population Economy

**User Story:** As a player, I want the Den's influence to extend into a populated District, so that local crafting grows into strategic production and preparation.

#### Acceptance Criteria

1. WHEN the player satisfies the District unlock condition, THE Expansion_Roadmap SHALL make the District available as the third location.
2. THE Expansion_Roadmap SHALL define a visible population count for the District.
3. WHEN the player increases population capacity, THE Expansion_Roadmap SHALL increase the maximum supported District population by a defined amount.
4. WHEN the player assigns available population to a job, THE Expansion_Roadmap SHALL decrease unassigned population by the assigned amount.
5. WHILE a District job has assigned population, THE Expansion_Roadmap SHALL update the corresponding Shared_Resource production at a documented interval.
6. WHEN the player removes population from a job, THE Expansion_Roadmap SHALL return the removed amount to unassigned population.
7. IF a population-loss event occurs, THEN THE Expansion_Roadmap SHALL reduce population and worker assignments without producing a negative value.
8. WHEN the actual District population equals or exceeds a documented progression threshold, including a threshold of zero, THE Expansion_Roadmap SHALL unlock the corresponding production, trade, defense, or expedition capability.
9. THE Expansion_Roadmap SHALL expose District production rates, assigned population, unassigned population, and capacity in the District interface.
10. WHEN District state changes, THE Expansion_Roadmap SHALL persist population, assignments, buildings, and production timestamps in the Save_State.

### Requirement 4: Prepare and Resolve Expeditions

**User Story:** As a player, I want to prepare expeditions with finite supplies and equipment, so that exploration decisions carry measurable risk.

#### Acceptance Criteria

1. WHEN the player unlocks expedition preparation, THE Expansion_Roadmap SHALL provide controls for selecting expedition supplies and equipment.
2. THE Expansion_Roadmap SHALL define a carrying capacity for each Expedition.
3. WHEN selected supplies exceed carrying capacity, THE Expansion_Roadmap SHALL identify the excess amount and keep embarkation unavailable.
4. WHEN the player embarks with sufficient Shared_Resources, THE Expansion_Roadmap SHALL transfer the selected supplies from Shared_Resources to the Expedition inventory.
5. IF required embarkation supplies are missing or Shared_Resources cannot fulfill the selected quantities, THEN THE Expansion_Roadmap SHALL keep embarkation unavailable and identify each missing supply.
6. WHEN an Expedition returns without player defeat, THE Expansion_Roadmap SHALL transfer surviving Expedition inventory and acquired rewards to Shared_Resources.
7. IF the player is defeated during an Expedition, THEN THE Expansion_Roadmap SHALL exclude the Expedition from successful return processing.
8. WHEN an Expedition defeat is confirmed, THE Expansion_Roadmap SHALL apply the documented defeat consequences.
9. WHEN Expedition defeat consequences are complete, THE Expansion_Roadmap SHALL return the player to the designated safe location.
10. WHEN Expedition inventory changes, THE Expansion_Roadmap SHALL enforce non-negative quantities and carrying capacity.
11. WHEN a combat reward exceeds the remaining Expedition carrying capacity, THE Expansion_Roadmap SHALL preserve the exact reward as pending, leave inventory unchanged, and identify the exact weight that must be freed.
12. WHEN the player claims a pending reward by discarding carried inventory or abandons that reward, THE Expansion_Roadmap SHALL apply the complete resolution atomically, prevent duplicate resolution, and restore the preceding snapshot if persistence fails.

### Requirement 5: Provide Persistent World Exploration

**User Story:** As a player, I want to explore a concealed persistent world, so that travel reveals routes, threats, resources, and narrative landmarks.

#### Acceptance Criteria

1. WHEN the player embarks on the first Expedition, THE Expansion_Roadmap SHALL generate or load a World_Map containing a home position, traversable terrain, hazards, and landmarks.
2. THE Expansion_Roadmap SHALL preserve the World_Map layout, player position, revealed cells, visited landmarks, and cleared landmarks in the Save_State.
3. WHEN the player successfully moves to an adjacent traversable cell, THE Expansion_Roadmap SHALL consume the documented movement supplies.
4. IF the player lacks a required movement supply or selects a non-traversable cell, THEN THE Expansion_Roadmap SHALL preserve movement supplies, prevent movement, and identify the blocking condition.
5. WHEN the player enters an unrevealed area, THE Expansion_Roadmap SHALL reveal cells within the documented visibility radius.
6. WHEN the player reaches a landmark, THE Expansion_Roadmap SHALL offer the Setpiece associated with the landmark state.
7. WHEN the player activates a safe return point, THE Expansion_Roadmap SHALL persist the safe return point for later Expeditions.
8. WHEN the player revisits a cleared one-shot landmark, THE Expansion_Roadmap SHALL present the documented cleared-state outcome instead of replaying the original Setpiece.
9. THE Expansion_Roadmap SHALL provide a complete progression route from the District to the Final_Arc without requiring an unrecoverable random outcome.

### Requirement 6: Add Encounters and Combat

**User Story:** As a player, I want escalating encounters with understandable combat choices, so that world exploration has tactical risk and progression.

#### Acceptance Criteria

1. WHEN an Expedition satisfies a documented Encounter trigger, THE Expansion_Roadmap SHALL select an eligible Encounter for the current progression tier.
2. WHEN an Encounter starts, THE Expansion_Roadmap SHALL present every resolution currently available to the player.
3. WHEN the player chooses combat, THE Expansion_Roadmap SHALL initialize player health and enemy health with values greater than zero and initialize available actions and action cooldowns.
4. WHEN a valid player attack resolves, THE Expansion_Roadmap SHALL reduce enemy health by the calculated damage.
5. WHEN a valid enemy attack resolves, THE Expansion_Roadmap SHALL reduce player health by the calculated damage after applicable mitigation.
6. WHILE an action cooldown is active, THE Expansion_Roadmap SHALL display the remaining unavailable state for that action.
7. WHEN enemy health reaches zero, THE Expansion_Roadmap SHALL end combat as a victory and award the documented rewards.
8. WHEN player health reaches zero, THE Expansion_Roadmap SHALL end combat as a defeat and apply the documented Expedition defeat consequences.
9. WHEN the player chooses flight, THE Expansion_Roadmap SHALL resolve escape using the documented eligibility and probability rules.
10. WHERE an Encounter offers a non-combat resolution, THE Expansion_Roadmap SHALL display the cost, eligibility condition, and consequence before selection.
11. THE Expansion_Roadmap SHALL provide at least three Encounter tiers with higher documented threat values and reward ranges in successive tiers.
12. WHEN a combat action changes health, inventory, status, or rewards, THE Expansion_Roadmap SHALL prevent duplicate resolution from repeated input during the same action window.
13. WHILE combat is ACTIVE, THE Expansion_Roadmap SHALL schedule enemy actions automatically from the positive finite interval in the canonical Encounter definition and persist the absolute deadline of the next enemy action.
14. WHEN a new or supported legacy active combat lacks an armed enemy deadline, THE Expansion_Roadmap SHALL persist one complete interval before scheduling and SHALL NOT apply enemy damage during that arming transaction.
15. WHEN an enemy deadline expires or a delayed reload resumes after that deadline, THE Expansion_Roadmap SHALL resolve at most one enemy action and schedule the following deadline from the current clock without burst catch-up.
16. WHEN combat becomes terminal, loot becomes pending, the Expedition returns, or the World combat scope is disposed, THE Expansion_Roadmap SHALL cancel the scheduled enemy action.
17. IF a loaded or imported combat's immutable definition, documented reward, or pending reward differs from its canonical Encounter, THEN THE Expansion_Roadmap SHALL reject the state recoverably and preserve both the current committed save and the source bytes.

### Requirement 7: Deliver Landmark Setpieces and Narrative Progression

**User Story:** As a player, I want distinctive landmark stories that alter the world and reveal the larger mystery, so that exploration advances both mechanics and narrative.

#### Acceptance Criteria

1. THE Expansion_Roadmap SHALL define at least six Setpieces distributed across early, middle, and late World_Map progression.
2. THE Expansion_Roadmap SHALL define at least one safe refuge, one resource site, one hostile site, one social site, one lore site, and one Final_Arc gate among the Setpieces.
3. WHEN a Setpiece starts, THE Expansion_Roadmap SHALL present a sequence of at least three connected scenes unless the Setpiece is the documented safe refuge.
4. WHEN a Setpiece choice has a resource cost, THE Expansion_Roadmap SHALL display the resource type and quantity before selection.
5. IF the player lacks a Setpiece choice cost, THEN THE Expansion_Roadmap SHALL keep the choice unavailable.
6. WHEN a Setpiece grants a persistent unlock, THE Expansion_Roadmap SHALL store the unlock in the Save_State.
7. WHEN a one-shot Setpiece reaches completion, THE Expansion_Roadmap SHALL persist a completion flag before returning control to the World_Map.
8. WHEN a repeatable Setpiece reaches completion, THE Expansion_Roadmap SHALL apply the documented reset or cooldown state.
9. THE Expansion_Roadmap SHALL connect Setpiece revelations into a coherent narrative path from the District to the Final_Arc.
10. THE Expansion_Roadmap SHALL express every new Setpiece passage in the Narrative_Voice.
11. IF every reward-bearing choice in the Abandoned Loom exceeds carrying capacity, THEN THE Expansion_Roadmap SHALL reject each such choice without effect and preserve a resource-neutral narrative route that remains completable after reload.
12. WHEN the Red Gate unlock is persisted, THE Expansion_Roadmap SHALL require coherent provenance from a completed and cleared Quiet Hospital plus the persisted sickness revelation.
13. WHEN the Red Gate Setpiece completes, THE Expansion_Roadmap SHALL persist its completion, cleared landmark, `red-gate-reached`, and `final-arc-introduction` atomically and monotonically before returning control to the World_Map.

### Requirement 8: Complete a Multi-Stage Final Arc

**User Story:** As a player, I want a substantial final sequence with gated branches and a conclusion, so that the expanded progression has a meaningful destination.

#### Acceptance Criteria

1. WHEN the player completes the documented World_Map prerequisites, THE Expansion_Roadmap SHALL unlock the Final_Arc landmark.
2. THE Expansion_Roadmap SHALL divide the Final_Arc into an introduction, three independently completable branches, a final gate, and a conclusion.
3. WHEN the player completes any of the three Final_Arc branches, THE Expansion_Roadmap SHALL persist the completion flag corresponding to the completed branch.
4. WHILE one or more required Final_Arc branches remain incomplete, THE Expansion_Roadmap SHALL keep the final gate unavailable and identify the incomplete branches.
5. WHEN all required Final_Arc branches are complete, THE Expansion_Roadmap SHALL make the final gate available.
6. WHEN the player passes the final gate, THE Expansion_Roadmap SHALL present a multi-scene conclusion in the Narrative_Voice.
7. WHEN the conclusion completes, THE Expansion_Roadmap SHALL persist a main-progression completion flag.
8. WHEN the main-progression completion flag exists, THE Expansion_Roadmap SHALL preserve access to the completed Save_State and remaining optional content.

### Requirement 9: Version and Migrate Save Data

**User Story:** As an existing player, I want old and current saves to survive the expansion, so that roadmap releases do not erase established progress.

#### Acceptance Criteria

1. THE Expansion_Roadmap SHALL persist a Save_Schema_Version in every newly written Current_Save.
2. WHEN The_Red_Den loads a valid Legacy_Save without a Current_Save, THE Expansion_Roadmap SHALL migrate the Legacy_Save into a Current_Save.
3. WHEN a Legacy_Save migration succeeds, THE Expansion_Roadmap SHALL preserve the original Legacy_Save until the migrated Current_Save has been validated.
4. WHEN an attempted Legacy_Save migration completes and the migrated Current_Save has been validated, THE Expansion_Roadmap SHALL remove the Legacy_Save and notify the player of migration success.
5. IF a Legacy_Save migration fails, THEN THE Expansion_Roadmap SHALL preserve the Legacy_Save and notify the player that migration failed.
6. WHEN The_Red_Den loads an older Save_Schema_Version, THE Expansion_Roadmap SHALL apply each required migration in version order.
7. WHEN a Save_State lacks newly introduced optional state, THE Expansion_Roadmap SHALL initialize the missing state with documented defaults.
8. IF a Save_State contains malformed required state, THEN THE Expansion_Roadmap SHALL preserve the source data and offer recovery through import, reset, or a compatible backup.
9. WHEN the player exports and imports a Save_State, THE Expansion_Roadmap SHALL preserve the Save_Schema_Version and all unlocked roadmap progression.
10. WHEN a Major_Milestone changes the Save_State structure, THE Expansion_Roadmap SHALL add automated migration fixtures for the preceding supported versions.
11. WHEN historical root aliases and canonical `world.*` branches coexist, THE Expansion_Roadmap SHALL promote a single source or collapse semantically equivalent copies, but SHALL reject divergent copies recoverably without choosing one silently.
12. WHEN migration or persisted-state canonicalization runs, THE Expansion_Roadmap SHALL preserve unknown progression fields, remain idempotent, avoid every gameplay side effect including reward application, and leave source bytes unchanged on failure.

### Requirement 10: Produce a Standalone Package

**User Story:** As a distributor, I want The Red Den to run independently of the parent repository, so that the expanded game can be packaged and shared as a complete static release.

#### Acceptance Criteria

1. THE Expansion_Roadmap SHALL include every runtime script, style, image, font, and library required by the Standalone_Package.
2. IF the Standalone_Package requests a file outside its own root directory during startup, THEN THE Expansion_Roadmap SHALL prevent the initial screen from loading.
3. IF the Standalone_Package requests a file outside its own root directory during startup, THEN THE Expansion_Roadmap SHALL fail the packaging Quality_Gate.
4. WHEN the Standalone_Package is served from its own root directory without external requests, THE Expansion_Roadmap SHALL load the initial screen.
5. WHEN the Standalone_Package is served without network access, THE Expansion_Roadmap SHALL support the complete progression from the Den through the Final_Arc.
6. IF a required Standalone_Package asset is missing, THEN THE Expansion_Roadmap SHALL fail the packaging Quality_Gate with the missing path.
7. THE Expansion_Roadmap SHALL include player-facing launch, save backup, save restore, and reset instructions in the Standalone_Package.
8. WHEN a Release_Candidate is built, THE Expansion_Roadmap SHALL produce a versioned distributable archive and a manifest of included files.
9. WHERE an independent package build is requested, THE Expansion_Roadmap SHALL permit production of a versioned distributable archive before Release_Candidate classification.
10. WHEN the distributable archive is extracted, THE Expansion_Roadmap SHALL preserve all relative runtime paths.

### Requirement 11: Support Responsive Play

**User Story:** As a player using a small or large screen, I want all controls and status information to remain reachable, so that viewport size does not block progression.

#### Acceptance Criteria

1. WHILE the viewport is 360 by 640 pixels, THE Expansion_Roadmap SHALL keep the active location selector, primary action, Shared_Resources, notifications, event choices, and save menu reachable by scrolling.
2. WHILE the viewport is 360 by 640 pixels, THE Expansion_Roadmap SHALL keep interactive controls at least 44 by 44 pixels or provide 8 pixels of separation between adjacent controls.
3. WHILE the viewport is 768 by 1024 pixels, THE Expansion_Roadmap SHALL display gameplay panels without horizontal clipping of interactive controls.
4. WHILE the viewport is 1366 by 768 pixels, THE Expansion_Roadmap SHALL display the active gameplay panel and scene image without overlap that hides interactive controls.
5. WHEN a scene image is wider than the available scene-image area, THE Expansion_Roadmap SHALL scale the scene image within the available area while preserving aspect ratio.
6. WHEN the player changes viewport orientation, THE Expansion_Roadmap SHALL retain the active location, open event scene, and current input availability.
7. WHEN a Responsive_Layout check runs, THE Expansion_Roadmap SHALL verify the defined viewport sizes through automated browser tests.

### Requirement 12: Enforce Automated Quality Gates

**User Story:** As a maintainer, I want automated evidence for every milestone, so that progression, compatibility, and packaging regressions are caught before expansion continues.

#### Acceptance Criteria

1. WHEN any Quality_Gate runs, THE Expansion_Roadmap SHALL execute the complete Automated_Test_Suite with zero failed assertions.
2. THE Expansion_Roadmap SHALL retain at least the documented baseline of 291 Node assertions and 46 browser assertions in the Foundation Quality_Gate before counting new roadmap assertions.
3. WHEN an event is added or changed, THE Expansion_Roadmap SHALL validate every referenced scene, probability boundary, resource cost, and terminal outcome automatically.
4. WHEN a location is added or changed, THE Expansion_Roadmap SHALL validate location unlock, arrival, state persistence, and navigation automatically.
5. WHEN a Population_Economy rule is added or changed, THE Expansion_Roadmap SHALL validate population conservation, assignment bounds, production rates, and loss handling automatically.
6. WHEN World_Map behavior is added or changed, THE Expansion_Roadmap SHALL validate movement costs, visibility, persistence, landmark state, and a recoverable progression route automatically.
7. WHEN Combat_System behavior is added or changed, THE Expansion_Roadmap SHALL validate victory, defeat, escape, cooldown, reward, and duplicate-input handling automatically.
8. WHEN Save_State behavior is added or changed, THE Expansion_Roadmap SHALL validate load, save, export, import, migration success, and migration failure automatically.
9. WHEN the Standalone_Package changes, THE Expansion_Roadmap SHALL validate runtime paths, required assets, offline loading, and archive contents automatically.
10. WHEN the Responsive_Layout changes, THE Expansion_Roadmap SHALL validate the defined viewport sizes and required reachable controls automatically.
11. IF the browser reports an uncaught runtime error during an automated progression path, THEN THE Expansion_Roadmap SHALL fail the current Quality_Gate.
12. IF a blocker defect is discovered during Major_Milestone work or Quality_Gate evaluation, THEN THE Expansion_Roadmap SHALL fail the active work stage immediately and prevent further milestone work until the blocker defect is resolved.
13. WHEN a Quality_Gate passes, THE Expansion_Roadmap SHALL record zero known blocker defects for the completed Major_Milestone.
14. IF a blocker defect is discovered after a Quality_Gate passes, THEN THE Expansion_Roadmap SHALL reopen the affected Quality_Gate before further milestone work proceeds.
15. WHEN G3 executes, THE Expansion_Roadmap SHALL regenerate every authoritative log, browser report, screenshot, run record, and manifest inside a new immutable run directory bound to the evaluated source instead of promoting pre-existing development artifacts.
16. WHEN G3 evidence is finalized, THE Expansion_Roadmap SHALL cryptographically bind the parent runner, child runner, policy, inventory, source tree, commands, artifacts, initial quality-store identity, toolchain, nonce, and the accepted G2 predecessor.
17. IF any G3 command, schema, required check, journey, viewport, artifact, hash, source identity, predecessor, or store precondition fails validation, THEN THE Expansion_Roadmap SHALL preserve the quality store and its revision unchanged and keep the Final_Arc locked.
18. WHEN G3 commits PASS, THE Expansion_Roadmap SHALL serialize concurrent execution with locks, update the quality store through compare-and-swap, reject replay or overwrite, verify the committed read-back, and make repeated evaluation of the same identity idempotent.

### Requirement 13: Define Release Readiness

**User Story:** As a project owner, I want an objective release threshold, so that the expansion is considered complete only after the full journey is playable and maintainable.

#### Acceptance Criteria

1. WHEN every preceding Major_Milestone has passed the associated Quality_Gate, THE Expansion_Roadmap SHALL permit Release Readiness evaluation.
2. THE Expansion_Roadmap SHALL include Legacy_Save migration, Standalone_Package production, Responsive_Layout verification, player documentation, and release notes in the Release Readiness Major_Milestone.
3. WHEN Release Readiness evaluation runs, THE Expansion_Roadmap SHALL complete an automated progression path from a new Save_State to the Final_Arc conclusion.
4. WHEN Release Readiness evaluation runs, THE Expansion_Roadmap SHALL complete an automated migrated-save path from each supported Save_Schema_Version to the Final_Arc unlock.
5. WHEN Release Readiness evaluation runs, THE Expansion_Roadmap SHALL verify export and re-import of a completed Save_State.
6. IF any mandatory progression path requires manual Save_State editing, THEN THE Expansion_Roadmap SHALL reject the Release_Candidate.
7. IF any Major_Milestone Quality_Gate is open or failed, THEN THE Expansion_Roadmap SHALL reject the Release_Candidate.
8. WHEN every Release Readiness acceptance criterion passes, THE Expansion_Roadmap SHALL classify the build as a Release_Candidate.
9. IF one or more Release Readiness acceptance criteria remain incomplete or failed, THEN THE Expansion_Roadmap SHALL withhold Release_Candidate classification.

### Requirement 14: Decouple from and Archive the Original Repository Safely

**User Story:** As a maintainer, I want `nsfw-game/` to own every dependency it still needs before obsolete A Dark Room files are archived, so that cleanup cannot break development, tests, or offline distribution.

#### Acceptance Criteria

1. BEFORE any root item is moved to `_legacy/`, THE Expansion_Roadmap SHALL inventory every root file and directory and classify it as workspace-required infrastructure, `nsfw-game` runtime dependency, development reference, or exclusively legacy content.
2. THE Expansion_Roadmap SHALL preserve `.git`, `.gitignore`, `.kiro`, `nsfw-game`, and every item classified as active workspace infrastructure at the repository root.
3. BEFORE standalone validation, THE Expansion_Roadmap SHALL copy or vendor into `nsfw-game/` every runtime and development dependency that it still consumes from the parent repository.
4. THE Expansion_Roadmap SHALL vendor `jquery.min.js`, `jquery.color-2.1.2.min.js`, and `base64.js` beneath the `nsfw-game/` root and update runtime references to their local paths.
5. BEFORE standalone validation, THE Expansion_Roadmap SHALL replace every necessary parent-root reference used by runtime, automated tests, local server tooling, and maintained documentation with an `nsfw-game`-local equivalent.
6. WHEN the standalone validation runs from `nsfw-game/` as the served root, THE Expansion_Roadmap SHALL fail if any runtime request resolves above that root or requires network access.
7. THE Expansion_Roadmap SHALL prevent creation or population of `_legacy/` until the standalone package, offline-load checks, required-asset checks, and complete pre-archive regressions pass.
8. AFTER the standalone gate passes, THE Expansion_Roadmap SHALL move only items classified as exclusively legacy content into the root `_legacy/` directory.
9. THE Expansion_Roadmap SHALL add the root-anchored pattern `/_legacy/` to `.gitignore`.
10. WHEN legacy items are moved, THE Expansion_Roadmap SHALL rerun the complete regression suite from the preserved workspace and from the `nsfw-game/` root.
11. WHEN inventory, vendoring, standalone validation, archival, or post-archive regression runs, THE Expansion_Roadmap SHALL record commands, classification decisions, moved paths, results, and a reversible rollback procedure.
12. IF post-archive validation fails, THEN THE Expansion_Roadmap SHALL restore moved items to their original paths according to the rollback record and keep the affected Quality_Gate failed.
13. THE Expansion_Roadmap SHALL retain any development reference that remains necessary until an equivalent copy has been placed under `nsfw-game/` and its consumers have been updated and validated.
14. WHEN root cleanup completes, THE Expansion_Roadmap SHALL verify that no active runtime, test, server, package, or maintained-documentation reference depends on `_legacy/`.
