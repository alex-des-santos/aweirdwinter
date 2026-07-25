# Documento de Design: Roadmap de Expansão de The Red Den
#[[file:requirements.md]]

## Overview

The Red Den já é um fork funcional de A Dark Room, executado como aplicação web estática em JavaScript global e jQuery. O estado atual entrega Den, Parlour, progressão temporizada, crafting, renda passiva, 18 eventos documentados, retratos/ASCII e persistência em `localStorage`. O objetivo deste design é conduzir essa base até District, expedições, mapa persistente, encontros, setpieces e um arco final conclusivo, sem implementar código nesta fase.

A expansão será incremental. Den e Parlour permanecem reconhecíveis, os quatro recursos compartilhados (`wine`, `coin`, `charm`, `cloth`) continuam sendo a base econômica, e a voz narrativa sombria/poética e os sete retratos existentes são preservados. Antes de cada grande camada de gameplay haverá um gate obrigatório de testes e manutenção; nenhuma fase seguinte começa com o gate anterior aberto.

O desenho evita uma reescrita prematura. A UI global/jQuery continua como adaptador, mas regras novas são isoladas em serviços determinísticos, sem DOM, com RNG e relógio injetáveis. Essa separação permite testar economia, mapa, combate e migrações no runner Node e reservar Playwright para integração, acessibilidade e jornadas completas.

## Baseline histórico que originou o roadmap

A tabela abaixo registra o estado observado quando o design foi criado; ela não representa o candidato pré-G3 atual. A seção **Sincronização normativa pré-G3** contém o contrato vigente para encounters, combate, loot, setpieces, persistência e G3.

| Área | Já existe | Lacuna ou risco que bloqueia expansão |
|---|---|---|
| Runtime | HTML/CSS, JavaScript global, jQuery, Button/Header | Ordem de scripts e dependência de `../lib`; pacote não autônomo |
| Localizações | Den e Parlour com contrato `name/tab/panel/init/onArrival` | District só está comentado; largura e seletores globais fixos |
| Progressão | Velas, atmosfera, companion/hostess, crafting | Gate do Parlour diverge: timer libera antes da construção documentada |
| Economia | Stores globais e fontes de renda | `collectIncome` pode multiplicar agendamentos ao percorrer todas as fontes |
| Eventos | Global/Den/Parlour, cenas, custos, loot e imagens | String `nextScene` diferente de `end` é tratada como mapa probabilístico |
| Combate | UI de HP, ataques e cooldowns em `events.js` | Cura é placeholder; HP/derrota/loot não formam domínio persistente |
| Save | `redDenState`, export/import Base64 | Sem schema/migrações; import não é transacional; legado não migra |
| Testes | Runner Node e Playwright | Node não carrega Parlour; browser não cobre jornada Parlour; sem fake clock/PBT |
| Baseline | Node executado nesta análise: 291/291 | Browser 46/46 apenas documentado; exige servidor manual para revalidar |
| Conteúdo tardio | Backlog e relatório profundo do jogo-base | Não há District, expedição, mapa, encounters, setpieces nem final |

## Decisões arquiteturais

1. Preservar a UI jQuery e os módulos globais até o release; não introduzir framework de UI.
2. Mover regras novas para módulos de domínio puros e adaptadores explícitos.
3. Usar um único scheduler idempotente para renda, eventos e cooldowns.
4. Separar `meta.schemaVersion` da versão do jogo e migrar saves transacionalmente.
5. Tornar RNG e relógio injetáveis para testes reproduzíveis.
6. Declarar escopo de eventos (`global`, `den`, `parlour`, `district`, `world`, `final`) em vez de depender apenas de `isAvailable`.
7. Gerar o mapa por seed, persistindo seed, versão do gerador e deltas do jogador.
8. Manter o final no planeta; Ship, Space, Fabricator, Prestige, áudio e localização ficam fora deste escopo.
9. Eliminar a dependência operacional dos arquivos do A Dark Room original: toda dependência ainda necessária deve existir sob `nsfw-game/` antes de qualquer arquivamento.
10. Usar Python para a nova automação de inventário, servidor local, empacotamento e validação offline; preservar JavaScript global/jQuery no runtime do jogo para evitar reescrita fora do escopo.
11. Tratar `_legacy/` como destino pós-validação apenas para conteúdo comprovadamente exclusivo do jogo original, nunca como fonte ativa de runtime, teste, servidor, pacote ou documentação mantida.
12. Manter `CombatService` como autoridade das invariantes intrínsecas e da canonicalização conservadora de combate persistido; `StateGateway` valida relações entre branches e nunca repara corrupção inequívoca.
13. Derivar definição de combate, recompensa e intervalo inimigo do `Encounter` registrado, sem literais autoritativos no adapter `World`.
14. Modelar o ataque inimigo automático como timer one-shot com deadline persistido, no máximo uma resolução vencida após reload e nenhum catch-up em rajada.
15. Manter `world.pendingLoot` como recompensa integral pendente, derivando peso excedente por uma única API de capacidade e resolvendo claim/discard ou abandono em uma transação terminal.
16. Tratar `setpieces.unlocks.red-gate` como autoridade pública do Red Gate e exigir proveniência coerente entre completion, flags, unlocks e landmarks.
17. Executar G3 por um runner pai autoritativo e um runner filho evidence-only, com evidência privada por run, hashes, binding ao G2, lock, CAS e política fail-closed.

## Sincronização normativa pré-G3

Esta seção registra o contrato observado após a implementação da Task 9 e prevalece sobre os modelos genéricos anteriores onde houver conflito. G0, G1 e G2 continuam evidência histórica; nenhum artefato de desenvolvimento da Task 9 autoriza G3 por reaproveitamento.

### Ownership e estado canônico

- A representação runtime autoritativa permanece em `world.activeEncounter`, `world.activeCombat`, `world.pendingLoot`, `world.combatResolution` e `world.setpieces`.
- `CombatService` canonicaliza apenas invariantes intrínsecas: definição imutável do encontro, HP máximo, ações, supplies, ataque inimigo, reward, fase, nonce e coerência de resolução.
- `ExpeditionService` é a única autoridade para peso, capacidade, descarte e aplicação integral de loot.
- `SetpieceService` produz completion, flags e unlocks; `WorldService` consome a disponibilidade; `StateGateway` comprova a coerência cruzada.
- Aliases históricos na raiz podem ser promovidos somente quando houver uma única origem ou quando as cópias forem semanticamente equivalentes. Cópias válidas porém divergentes são erro recuperável.
- Campos desconhecidos fora dos aliases documentados são preservados. Canonicalização de import é idempotente, não muta a entrada e nunca concede reward nem executa outro efeito de gameplay.

O schema permanece na versão corrente enquanto forem reutilizados `enemyAttack.cooldownMs`, `cooldownUntil.enemy`, `world.pendingLoot` e os mapas atuais de flags/unlocks. Qualquer rename, envelope novo ou remoção persistida exige incremento de `meta.schemaVersion`, migration contígua e fixtures das versões anteriores.

### Cadência automática do inimigo

- `encounter.combat.enemy.attack.cooldownMs` é o intervalo positivo e finito autoritativo.
- `activeCombat.cooldownUntil.enemy` é o deadline absoluto persistido do próximo ataque.
- Combate novo e save legado sem deadline recebem um intervalo completo; o deadline deve ser persistido antes de armar o timer.
- O adapter agenda somente `world.combat.enemy` como one-shot. Render, reinit e state updates substituem a mesma chave em vez de criar timers adicionais.
- Um reload após o deadline aplica no máximo um ataque e rearma a partir do relógio atual; nunca reproduz todos os intervalos perdidos.
- Vitória, derrota, fuga, pending loot, retorno e `World.dispose()` cancelam a chave.
- Falha de persistência restaura HP, inventário, nonce e deadline e deixa o ataque pausado até uma transação posterior ou reload; não há retry imediato.

### Pending loot público

- Vitória com capacidade aplica a reward uma vez e encerra o encontro.
- Vitória sem capacidade preserva `activeEncounter`, `activeCombat.phase=VICTORY`, `awardedReward`, `pendingLoot` e `combatResolution.rewardStatus=capacity-exceeded`; inventário permanece byte-equivalente.
- `pendingLoot` deve ser mapa não vazio, conter quantidade positiva, coincidir com a reward canônica e realmente exceder a capacidade corrente.
- O read-model exibe reward, carga, capacidade e `requiredFreeWeight` derivado.
- Claim aceita um mapa de descarte, simula descarte mais reward e confirma tudo ou nada. Abandono não altera inventário. Ambos são terminais, idempotentes e restauram o snapshot diante de falha de save.

### Loom e proveniência do Red Gate

- No Abandoned Loom, cada escolha com reward que não cabe retorna `capacity-exceeded` sem custo, reward ou progressão parcial.
- Uma rota narrativa sem custo/reward permanece alcançável, sobrevive a reload e permite conclusão; cooldown/repeatable só muda após commit válido.
- `unlocks.red-gate=true` exige Quiet Hospital concluído/cleared e `flags.sickness-revealed=true`.
- A conclusão do Red Gate persiste atomicamente completion/cleared, `red-gate-reached` e `final-arc-introduction`; flags e unlocks são monotônicos.
- O browser deve provar Quiet Hospital → Red Gate no mesmo save por ações públicas, sem injetar cleared, unlocks ou flags da jornada provada.

### Evidência browser

`page.evaluate`, `$SM.set`, `$SM.setM` e `Engine.saveGame` são permitidos somente em fixtures determinísticas declaradas, snapshots read-only e posicionamento controlado. Toda consequência de domínio usada como evidência deve ocorrer por controles públicos. Um audit versionado rejeita mutação de domínio fora da allowlist e exige propósito, snapshot validado e ação pública subsequente para cada fixture.

### Arquitetura G3

`tools/quality_gate_runner.js execute-g3` é o único comando gravador. O pai valida G2, captura identidade de fonte/store, cria `gate-evidence/.g3-runs/<runId>` exclusivamente, executa a suíte canônica e invoca um filho evidence-only com capability efêmera. O filho executa Task 9 Node, audit ativo e browser com report/screenshots dentro do run privado; ele nunca lê nem altera `quality-gates.json`.

Cada run contém `attempt.json`, logs, `browser-report.json`, screenshots, `manifest.json` e `run.json`. O manifest inventaria folhas por path relativo, bytes, media type e SHA-256. O run vincula manifest, comandos, toolchain, policy, inventory, source tree, predecessor G2, store inicial, nonce e identidades antes/depois. O pai revalida schemas, IDs, contagens, viewports, screenshots, hashes e ausência de erros antes de um único commit CAS.

Falha, timeout, signal, artefato ausente/extra, path escape, symlink/reparse point, replay, source drift, G2 inválido, store stale ou concorrência preservam o store e mantêm Final Arc bloqueado. Somente PASS faz read-back, incrementa revision e adiciona `gates.G3`; aliases legados são best-effort pós-commit e nunca autoridade.

### Ordem bloqueante pré-G3

```text
contratos congelados
→ serviços puros de combate/capacidade/proveniência em paralelo
→ canonicalização e validações cruzadas no StateGateway
→ timer automático no World
→ UX pública de pending loot
→ matriz residual e browser sem injeção da jornada
→ fonte/policy congeladas
→ execute-g3
```

O tooling G3 pode ser desenvolvido em paralelo após o congelamento da policy, mas a execução autoritativa só ocorre após a integração do candidato e a estabilidade da identidade de fonte.

## Architecture

```mermaid
graph TD
    UI[UI jQuery: Den / Parlour / District / World] --> APP[Game Coordinator]
    UI --> EVT[Event Presenter]
    APP --> LOC[Location Registry]
    APP --> ECO[Economy Service]
    APP --> EXP[Expedition Service]
    APP --> MAP[World Service]
    APP --> COMBAT[Encounter & Combat Service]
    APP --> FINAL[Setpiece & Final Arc Service]
    EVT --> REG[Content Registry]
    ECO --> SCH[Scheduler]
    COMBAT --> SCH
    APP --> STATE[State Gateway]
    ECO --> STATE
    EXP --> STATE
    MAP --> STATE
    COMBAT --> STATE
    FINAL --> STATE
    STATE --> MIG[Save Validator & Migrator]
    MIG --> LS[(localStorage)]
    MAP --> RNG[Seeded RNG]
    COMBAT --> RNG
    REG --> RNG
    TEST[Node / PBT / Playwright] -. relógio e RNG injetados .-> SCH
    TEST -. contratos puros .-> ECO
    TEST -. invariantes .-> MAP
    TEST -. jornadas .-> UI
```

### Fronteiras

- **Apresentação:** DOM, animações, botões, tabs, retratos e renderização do mapa. Não decide regras.
- **Aplicação:** coordena transições entre localização, expedição, encontro, setpiece e save.
- **Domínio:** funções puras para economia, capacidade, movimento, visibilidade, combate, loot e gates.
- **Infraestrutura:** persistência, migração, scheduler, RNG, relógio, empacotamento e telemetria local de gate.
- **Conteúdo:** registries declarativos de itens, jobs, encontros, landmarks, cenas e branches finais.

## Sequência de inicialização e migração

```mermaid
sequenceDiagram
    participant B as Browser
    participant E as Engine
    participant S as SaveService
    participant M as Migrator
    participant G as StateGateway
    participant L as LocationRegistry

    B->>E: init()
    E->>S: loadCandidate()
    S->>S: escolher redDenState ou legado
    S->>M: validateAndMigrate(candidate)
    M-->>S: estado válido + versão atual
    S->>S: gravar current e validar round-trip
    S-->>G: estado normalizado
    G-->>E: snapshot imutável
    E->>L: initUnlockedLocations()
    L-->>E: Den + localizações liberadas, uma vez cada
    E-->>B: tela restaurada
```

## Sequência de expedição, movimento e encontro

```mermaid
sequenceDiagram
    participant P as Player
    participant D as District UI
    participant X as ExpeditionService
    participant W as WorldService
    participant C as EncounterService
    participant S as StateGateway

    P->>D: selecionar loadout e embarcar
    D->>X: embark(selection)
    X->>X: validar recursos e capacidade
    X->>S: transação stores -> expedition
    X->>W: loadOrGenerate(seed, generatorVersion)
    W-->>P: mapa e posição inicial
    P->>W: move(direction)
    W->>W: validar terreno e custo
    W->>S: posição, consumo e visibilidade
    W->>C: rollEncounter(tile, tier, seedState)
    alt encontro elegível
        C-->>P: opções disponíveis
        P->>C: ação
        C->>S: resultado atômico
    else sem encontro
        W-->>P: próximo turno
    end
```

## Sequência dos quality gates

```mermaid
stateDiagram-v2
    [*] --> Foundation
    Foundation --> G0
    G0 --> Foundation: falhou
    G0 --> District: passou
    District --> G1
    G1 --> District: falhou
    G1 --> World
    World --> G2
    G2 --> World: falhou
    G2 --> Encounters
    Encounters --> G3
    G3 --> Encounters: falhou
    G3 --> FinalArc
    FinalArc --> G4
    G4 --> FinalArc: falhou
    G4 --> Release
    Release --> G5
    G5 --> Release: falhou
    G5 --> [*]: release candidate
```
## Components and Interfaces

### Game Coordinator

**Responsabilidade:** bootstrap, transições de alto nível e aplicação do bloqueio de milestone.

```pascal
INTERFACE GameCoordinator
  PROCEDURE initialize()
  PROCEDURE travelTo(locationId: LocationId)
  PROCEDURE beginExpedition(selection: LoadoutSelection)
  PROCEDURE returnFromExpedition(reason: ReturnReason)
  PROCEDURE completeMilestone(milestone: MilestoneId, evidence: GateEvidence)
END INTERFACE
```

### State Gateway e Save Service

**Responsabilidade:** única fronteira de leitura/escrita, transações atômicas, validação e migrações. Substitui gradualmente caminhos com `eval`, sem quebrar chamadas legadas durante a Foundation.

```pascal
INTERFACE StateGateway
  FUNCTION get(path: StatePath, defaultValue: Any): Any
  PROCEDURE set(path: StatePath, value: Any)
  PROCEDURE update(path: StatePath, reducer: PureFunction)
  FUNCTION transaction(command: StateCommand): TransactionResult
  FUNCTION snapshot(): GameState
END INTERFACE

INTERFACE SaveService
  FUNCTION loadCandidate(): EncodedSave OPTIONAL
  FUNCTION validate(save: GameState): ValidationResult
  FUNCTION migrate(save: GameState): MigrationResult
  FUNCTION commit(save: GameState): CommitResult
  FUNCTION exportSave(): EncodedSave
  FUNCTION importSave(encoded: EncodedSave): ImportResult
END INTERFACE
```

### Scheduler

**Responsabilidade:** manter no máximo um timer por chave lógica e restaurar produção por timestamp, sem fan-out recursivo.

```pascal
INTERFACE Scheduler
  PROCEDURE schedule(key: TimerKey, dueAt: Timestamp, callback: Procedure)
  PROCEDURE repeat(key: TimerKey, intervalMs: Integer, callback: Procedure)
  PROCEDURE cancel(key: TimerKey)
  FUNCTION isScheduled(key: TimerKey): Boolean
  PROCEDURE disposeScope(scope: ScopeId)
END INTERFACE
```

### Location e Content Registries

```pascal
INTERFACE LocationModule
  id: LocationId
  name: String
  PROCEDURE init()
  PROCEDURE onArrival(distance: Integer)
  PROCEDURE dispose()
END INTERFACE

INTERFACE ContentRegistry
  PROCEDURE registerItem(item: ItemDefinition)
  PROCEDURE registerJob(job: JobDefinition)
  PROCEDURE registerEvent(event: EventDefinition)
  PROCEDURE registerLandmark(landmark: LandmarkDefinition)
  FUNCTION eligibleEvents(scope: ScopeId, state: GameState): List<EventDefinition>
END INTERFACE
```

### District Economy

```pascal
INTERFACE DistrictService
  FUNCTION unlock(state: GameState): GameState
  FUNCTION increaseCapacity(buildingId: ItemId): EconomyResult
  FUNCTION assign(jobId: JobId, count: Integer): EconomyResult
  FUNCTION unassign(jobId: JobId, count: Integer): EconomyResult
  FUNCTION collect(now: Timestamp): EconomyResult
  FUNCTION applyPopulationLoss(count: Integer): EconomyResult
  FUNCTION availablePopulation(): Integer
END INTERFACE
```

Os jobs iniciais reutilizam recursos existentes: `host` produz wine, `runner` produz coin, `confidante` produz charm e `seamstress` produz cloth. Buildings ampliam capacidade, produtividade, defesa e preparação de expedição; valores permanecem em tabelas de conteúdo, não em condicionais de UI.

### Expedition e World

```pascal
INTERFACE ExpeditionService
  FUNCTION validateLoadout(selection: LoadoutSelection): LoadoutValidation
  FUNCTION embark(selection: LoadoutSelection): ExpeditionResult
  FUNCTION addLoot(loot: Inventory): LootResult
  FUNCTION previewPendingLoot(loot: Inventory): PendingLootReadModel
  FUNCTION claimPendingLoot(discard: Inventory): LootResolutionResult
  FUNCTION abandonPendingLoot(): LootResolutionResult
  FUNCTION returnSafely(): ReturnResult
  FUNCTION defeat(cause: DefeatCause): DefeatResult
END INTERFACE

INTERFACE WorldService
  FUNCTION loadOrGenerate(seed: Seed, generatorVersion: Integer): WorldMap
  FUNCTION move(direction: Direction): MoveResult
  FUNCTION reveal(center: Coordinate, radius: Integer): Set<Coordinate>
  FUNCTION activateLandmark(id: LandmarkId): LandmarkResult
  FUNCTION findRecoverableRoute(from: Coordinate, to: Coordinate): Route OPTIONAL
END INTERFACE
```

### Encounter, Combat, Setpiece e Final Arc

```pascal
INTERFACE EncounterService
  FUNCTION select(context: EncounterContext): EncounterDefinition OPTIONAL
  FUNCTION availableResolutions(encounter: EncounterDefinition): List<Resolution>
  FUNCTION resolveNonCombat(resolutionId: ResolutionId): EncounterResult
END INTERFACE

INTERFACE CombatService
  FUNCTION start(definition: CombatDefinition): CombatState
  FUNCTION canonicalizePersisted(candidate: CombatState, encounter: EncounterDefinition): CanonicalizationResult
  FUNCTION armEnemyDeadline(combat: CombatState, now: Timestamp): CombatResult
  FUNCTION playerAction(actionId: ActionId, now: Timestamp): CombatResult
  FUNCTION enemyAction(now: Timestamp): CombatResult
  FUNCTION attemptEscape(now: Timestamp): CombatResult
  FUNCTION useSupply(itemId: ItemId, now: Timestamp): CombatResult
END INTERFACE

INTERFACE SetpieceService
  FUNCTION enter(landmarkId: LandmarkId): SceneState
  FUNCTION choose(choiceId: ChoiceId): SceneResult
  FUNCTION complete(setpieceId: SetpieceId): CompletionResult
  FUNCTION validateProgressionProvenance(state: GameState): ValidationResult
END INTERFACE

INTERFACE FinalArcService
  FUNCTION unlockIfEligible(): Boolean
  FUNCTION completeBranch(branchId: FinalBranchId): FinalArcState
  FUNCTION missingBranches(): Set<FinalBranchId>
  FUNCTION enterFinalGate(): SceneResult
  FUNCTION completeConclusion(): GameState
END INTERFACE
```
## Data Models

```pascal
STRUCTURE GameState
  meta: SaveMetadata
  features: FeatureState
  stores: Map<ItemId, NonNegativeInteger>
  character: CharacterState
  income: Map<IncomeSourceId, IncomeDefinition>
  game: ExistingGameState
  district: DistrictState OPTIONAL
  expedition: ExpeditionState OPTIONAL
  world: WorldState OPTIONAL
  finalArc: FinalArcState OPTIONAL
  config: ConfigState
END STRUCTURE

STRUCTURE SaveMetadata
  schemaVersion: PositiveInteger
  gameVersion: String
  savedAt: Timestamp
  migrationHistory: List<MigrationId>
END STRUCTURE

STRUCTURE DistrictState
  unlocked: Boolean
  population: NonNegativeInteger
  capacity: NonNegativeInteger
  assignments: Map<JobId, NonNegativeInteger>
  buildings: Map<ItemId, NonNegativeInteger>
  lastCollectedAt: Timestamp
  defenses: NonNegativeInteger
END STRUCTURE

STRUCTURE IncomeDefinition
  intervalMs: PositiveInteger
  output: Map<ItemId, NonNegativeInteger>
  lastCollectedAt: Timestamp
END STRUCTURE

STRUCTURE ExpeditionState
  status: ExpeditionStatus
  inventory: Map<ItemId, NonNegativeInteger>
  equipment: Set<ItemId>
  capacity: PositiveInteger
  currentWeight: NonNegativeInteger
  health: BoundedInteger
  maxHealth: PositiveInteger
  safeReturnPoint: Coordinate
END STRUCTURE

STRUCTURE WorldState
  seed: Seed
  generatorVersion: PositiveInteger
  width: PositiveInteger
  height: PositiveInteger
  home: Coordinate
  position: Coordinate
  revealed: Set<Coordinate>
  visited: Set<Coordinate>
  landmarks: Map<LandmarkId, LandmarkState>
  encounterCounter: NonNegativeInteger
  activeEncounter: EncounterState OPTIONAL
  activeCombat: CombatState OPTIONAL
  pendingLoot: Inventory OPTIONAL
  combatResolution: CombatResolutionState OPTIONAL
  setpieces: SetpieceProgressionState
END STRUCTURE

STRUCTURE LandmarkState
  coordinate: Coordinate
  type: LandmarkType
  status: UNDISCOVERED | AVAILABLE | IN_PROGRESS | CLEARED | COOLDOWN
  completedAt: Timestamp OPTIONAL
  cooldownUntil: Timestamp OPTIONAL
END STRUCTURE

STRUCTURE CombatState
  encounterId: EncounterId
  playerHp: BoundedInteger
  playerMaxHp: PositiveInteger
  enemyHp: BoundedInteger
  enemyMaxHp: PositiveInteger
  playerActions: Map<ActionId, CombatActionDefinition>
  enemyAttack: EnemyAttackDefinition
  cooldownUntil: Map<ActionId | "enemy", Timestamp>
  statusEffects: Map<StatusId, StatusState>
  phase: ACTIVE | VICTORY | DEFEAT | ESCAPED
  rewardResolved: Boolean
  awardedReward: Inventory OPTIONAL
  commandNonce: NonNegativeInteger
END STRUCTURE

STRUCTURE FinalArcState
  unlocked: Boolean
  introCompleted: Boolean
  branches: Map<FinalBranchId, Boolean>
  finalGateOpened: Boolean
  conclusionCompleted: Boolean
END STRUCTURE

STRUCTURE GateEvidence
  milestone: MilestoneId
  runId: RunId
  executedAt: Timestamp
  commands: List<CommandEvidence>
  assertionsPassed: NonNegativeInteger
  assertionsFailed: NonNegativeInteger
  blockerDefects: List<DefectId>
  artifacts: List<ArtifactBinding>
  predecessor: GateBinding OPTIONAL
  sourceIdentitySha256: Sha256
  manifestSha256: Sha256
  decision: PASS | FAIL
END STRUCTURE
```

### Regras de validação

- Stores, população, assignments, inventário e HP nunca ficam negativos.
- Soma de assignments nunca excede população; população nunca excede capacidade.
- Peso calculado deve igualar a soma de quantidade × peso e não exceder capacidade ao embarcar.
- Posição, home, safe return point, revealed e landmarks devem estar dentro dos limites do mapa.
- `schemaVersion` e `generatorVersion` são obrigatórios após a Foundation.
- Eventos e landmarks referenciam apenas IDs existentes nos registries.
- Estados terminais de combate são mutuamente exclusivos; recompensa é resolvida no máximo uma vez.
- Definição imutável e reward do combate coincidem com o Encounter canônico; divergência em load/import é recuperável, não normalizada silenciosamente.
- `cooldownUntil.enemy` é um deadline absoluto derivado do intervalo positivo do Encounter; no máximo um ataque vencido é aplicado após retomada.
- `pendingLoot` existe apenas em vitória unresolved-by-capacity, coincide com `awardedReward` e a reward canônica, e excede de fato a capacidade corrente.
- Claim com descarte e abandono são resoluções terminais atômicas; falha de persistência preserva o snapshot anterior.
- Unlocks e flags do Red Gate possuem proveniência coerente com completion/cleared de Quiet Hospital e do próprio gate.
- O gate final só abre quando as três branches obrigatórias estão concluídas.

## Configuração inicial recomendada do mapa

O mapa é quadrado, seedado e versionado. A configuração inicial é 41×41, home em `[20,20]`, movimento ortogonal, raio de visão 2 e um `wine` consumido por movimento. `cloth` alimenta cura, enquanto `coin` e `charm` habilitam resoluções alternativas. Esses números ficam em `WorldRules` e podem ser balanceados sem alterar o formato do save. O gerador deve garantir ao menos uma rota recuperável entre home, refúgios, progressão intermediária e landmark final.

## Catálogo mínimo de setpieces

| Papel | Setpiece proposto | Efeito persistente |
|---|---|---|
| Refúgio | Lantern House | Novo safe return point e reposição limitada |
| Recurso | Abandoned Loom | Produção/loot de cloth |
| Hostil | Old Checkpoint | Combate e abertura de rota |
| Social | Night Market | Trocas com coin/charm e informação |
| Lore | Quiet Hospital | Revelação da sickness e flag narrativa |
| Gate final | The Red Gate | Introdução do arco final |

O arco final segue introdução + três branches independentes + gate + conclusão. Nomes de trabalho: **Ledger Wing** (economia), **Velvet Ward** (social) e **Cold Cellar** (combate/exploração), convergindo em **The Last Door**. Nomes e texto podem mudar na escrita narrativa sem alterar os contratos de estado.
## Algorithmic Pseudocode

### Migração transacional de save

```pascal
ALGORITHM loadAndMigrateSave
INPUT: currentSave, legacySave, currentSchemaVersion
OUTPUT: LoadResult

BEGIN
  source ← SELECT currentSave IF present ELSE legacySave
  IF source IS absent THEN
    RETURN Success(createDefaultState(currentSchemaVersion))
  END IF

  backup ← copy(source)
  decoded ← decodeAndParse(source)
  IF decoded IS Error THEN
    RETURN RecoverableFailure(backup, "save inválido")
  END IF

  working ← deepCopy(decoded.state)
  WHILE working.meta.schemaVersion < currentSchemaVersion DO
    ASSERT migrationExists(working.meta.schemaVersion)
    working ← applyNextMigration(working)
    IF validate(working) IS Error THEN
      RETURN RecoverableFailure(backup, "migração inválida")
    END IF
  END WHILE

  committed ← commitAndReadBack(working)
  IF committed IS Error OR committed.state ≠ working THEN
    RETURN RecoverableFailure(backup, "falha de persistência")
  END IF

  IF source = legacySave THEN
    deleteLegacySave()
  END IF
  RETURN Success(working)
END
```

**Pré-condições:** a sequência de migrações é contígua; a fonte não é alterada durante validação.  
**Pós-condições:** sucesso retorna estado válido na versão atual; falha preserva bytes originais; legado só é removido após round-trip válido.  
**Invariante de laço:** `working` é válido para sua versão atual e a versão aumenta exatamente uma unidade por iteração.

### Coleta idempotente de renda

```pascal
ALGORITHM collectDistrictIncome
INPUT: district, incomeDefinitions, now
OUTPUT: updatedDistrict, storeDelta

BEGIN
  ASSERT now ≥ district.lastCollectedAt
  storeDelta ← emptyMap()

  FOR EACH source IN incomeDefinitions DO
    elapsed ← now - source.lastCollectedAt
    ticks ← FLOOR(elapsed / source.intervalMs)
    ASSERT ticks ≥ 0

    FOR EACH item, amount IN source.output DO
      storeDelta[item] ← storeDelta[item] + ticks × amount
    END FOR

    source.lastCollectedAt ← source.lastCollectedAt + ticks × source.intervalMs
  END FOR

  district.lastCollectedAt ← now
  RETURN district, storeDelta
END
```

**Pré-condições:** intervalos são positivos; outputs são não negativos; timestamps são válidos.  
**Pós-condições:** cada intervalo transcorrido é contabilizado uma vez; duas chamadas no mesmo `now` produzem delta zero na segunda.  
**Invariantes:** deltas permanecem não negativos; timestamps de cada fonte nunca ultrapassam `now`.

### Assignment com conservação populacional

```pascal
ALGORITHM assignWorkers
INPUT: district, jobId, requested
OUTPUT: EconomyResult

BEGIN
  ASSERT requested ≥ 0
  available ← district.population - SUM(district.assignments.values)
  IF requested > available THEN
    RETURN Rejected("população insuficiente", district)
  END IF

  updated ← copy(district)
  updated.assignments[jobId] ← updated.assignments[jobId] + requested
  ASSERT SUM(updated.assignments.values) ≤ updated.population
  RETURN Accepted(updated)
END
```

**Pré-condições:** estado District válido e job registrado.  
**Pós-condições:** sucesso conserva população total; rejeição não altera estado.  
**Invariante de laço:** não aplicável.

### Geração e validação do mapa

```pascal
ALGORITHM generateRecoverableWorld
INPUT: seed, rules, contentRegistry
OUTPUT: WorldMap

BEGIN
  FOR attempt FROM 0 TO rules.maxGenerationAttempts - 1 DO
    rng ← SeededRng(seed, attempt)
    map ← generateTerrain(rng, rules)
    placeHome(map, rules.home)
    placeRequiredLandmarks(map, rng, contentRegistry)

    IF allCoordinatesValid(map) AND
       routeExists(map, HOME, SAFE_REFUGE) AND
       routeExists(map, SAFE_REFUGE, FINAL_GATE) AND
       noRequiredRouteNeedsRandomReward(map) THEN
      RETURN map
    END IF
  END FOR

  RETURN deterministicFallbackMap(seed, rules, contentRegistry)
END
```

**Pré-condições:** regras cabem nas dimensões e landmarks obrigatórios estão registrados.  
**Pós-condições:** o mesmo par seed/versão gera o mesmo mapa; sempre há rota recuperável até o final.  
**Invariante de laço:** cada tentativa usa sub-seed distinta e não altera estado persistente.

### Movimento atômico

```pascal
ALGORITHM moveExpedition
INPUT: world, expedition, direction, rules
OUTPUT: MoveResult

BEGIN
  target ← adjacent(world.position, direction)
  IF NOT insideBounds(target, world) THEN
    RETURN Rejected("limite do mapa", world, expedition)
  END IF
  IF NOT traversable(world.tileAt(target)) THEN
    RETURN Rejected("terreno bloqueado", world, expedition)
  END IF
  IF expedition.inventory.wine < rules.winePerMove THEN
    RETURN Rejected("wine insuficiente", world, expedition)
  END IF

  updatedWorld ← copy(world)
  updatedExpedition ← copy(expedition)
  updatedExpedition.inventory.wine -= rules.winePerMove
  updatedWorld.position ← target
  updatedWorld.revealed ← updatedWorld.revealed UNION reveal(target, rules.visibilityRadius)

  ASSERT updatedExpedition.inventory.wine ≥ 0
  RETURN Accepted(updatedWorld, updatedExpedition)
END
```

**Pré-condições:** direction é ortogonal e estado atual é válido.  
**Pós-condições:** rejeição não consome recurso; sucesso move exatamente uma célula e revela a vizinhança.  
**Invariante de laço:** não aplicável.
### Resolução idempotente de ação de combate

```pascal
ALGORITHM resolvePlayerAction
INPUT: combat, action, commandNonce, now
OUTPUT: CombatResult

BEGIN
  IF combat.phase ≠ ACTIVE THEN
    RETURN Rejected("combate encerrado", combat)
  END IF
  IF commandNonce ≤ combat.commandNonce THEN
    RETURN DuplicateIgnored(combat)
  END IF
  IF now < combat.cooldownUntil[action.id] THEN
    RETURN Rejected("cooldown ativo", combat)
  END IF
  IF NOT canPay(action.cost) THEN
    RETURN Rejected("custo indisponível", combat)
  END IF

  updated ← copy(combat)
  pay(action.cost)
  damage ← calculateDamage(action, updated)
  updated.enemyHp ← MAX(0, updated.enemyHp - damage)
  updated.cooldownUntil[action.id] ← now + action.cooldownMs
  updated.commandNonce ← commandNonce

  IF updated.enemyHp = 0 THEN
    updated.phase ← VICTORY
    IF NOT updated.rewardResolved THEN
      grantRewardOnce(updated.encounterId)
      updated.rewardResolved ← true
    END IF
  END IF

  RETURN Accepted(updated)
END
```

**Pré-condições:** action pertence ao encounter e nonce é inteiro não negativo.  
**Pós-condições:** ação aceita não gera HP negativo; nonce repetido não muda estado; vitória concede recompensa uma vez.  
**Invariante de laço:** não aplicável.

### Roteamento de cenas

```pascal
ALGORITHM resolveNextScene
INPUT: nextScene, event, randomValue
OUTPUT: SceneTarget

BEGIN
  IF nextScene IS String THEN
    IF nextScene = "end" THEN RETURN EndEvent END IF
    ASSERT event.scenes CONTAINS nextScene
    RETURN LoadScene(nextScene)
  END IF

  ASSERT probabilityKeys(nextScene) ARE strictlyIncreasing
  ASSERT maximumProbability(nextScene) = 1
  FOR EACH threshold, target IN nextScene ASCENDING BY threshold DO
    IF randomValue < threshold THEN
      ASSERT target = "end" OR event.scenes CONTAINS target
      RETURN target = "end" ? EndEvent : LoadScene(target)
    END IF
  END FOR
END
```

**Pré-condições:** `randomValue` está em `[0,1)` e definição foi validada no startup.  
**Pós-condições:** exatamente um destino é produzido e todo destino existe ou é `end`.  
**Invariante:** thresholds já percorridos são menores ou iguais a `randomValue`.

### Gate de milestone

```pascal
ALGORITHM evaluateQualityGate
INPUT: milestone, testResults, defects, artifacts
OUTPUT: GateEvidence

BEGIN
  evidence ← buildEvidence(milestone, testResults, defects, artifacts)
  IF testResults.failed > 0 OR
     EXISTS defect IN defects WHERE defect.severity = BLOCKER OR
     NOT requiredArtifactsPresent(milestone, artifacts) THEN
    evidence.decision ← FAIL
    lockNextMilestone(milestone)
  ELSE
    evidence.decision ← PASS
    unlockNextMilestone(milestone)
  END IF
  persistEvidence(evidence)
  RETURN evidence
END
```

**Pré-condições:** todas as suítes obrigatórias foram tentadas e seus comandos foram registrados.  
**Pós-condições:** somente PASS libera o próximo milestone; toda decisão deixa evidência persistida.  
**Invariante de laço:** não aplicável.

## Key Functions with Formal Specifications

### `validateLoadout(selection)`

```pascal
FUNCTION validateLoadout(selection: LoadoutSelection): LoadoutValidation
```

**Pré-condições:** quantidades são inteiras; IDs existem no item registry.  
**Pós-condições:** retorna peso calculado, capacidade e faltas; `valid = true` se e somente se peso ≤ capacidade e stores cobrem todas as quantidades. Não altera stores.  
**Invariante:** durante a soma, peso parcial é a soma exata dos itens já visitados.

### `applyPopulationLoss(count)`

```pascal
FUNCTION applyPopulationLoss(count: Integer): EconomyResult
```

**Pré-condições:** `count ≥ 0`; assignments iniciais são válidos.  
**Pós-condições:** nova população é `MAX(0, antiga-count)`; assignments são reduzidos deterministicamente até sua soma caber na população; nenhum valor negativo.  
**Invariante:** a cada redução, soma de assignments diminui e nenhuma assignment aumenta.

### `selectEncounter(context)`

```pascal
FUNCTION selectEncounter(context: EncounterContext): EncounterDefinition OPTIONAL
```

**Pré-condições:** tier, bioma e seed state são válidos.  
**Pós-condições:** vazio ou encounter elegível para scope/tier/bioma; mesma entrada determinística produz mesmo resultado.  
**Invariante:** não aplicável.

### `completeBranch(branchId)`

```pascal
FUNCTION completeBranch(branchId: FinalBranchId): FinalArcState
```

**Pré-condições:** branch registrada e arc desbloqueado.  
**Pós-condições:** branch fica concluída; chamadas repetidas são idempotentes; gate abre se e somente se todas as três branches estão concluídas.  
**Invariante:** conjunto de branches concluídas só cresce.
## Example Usage

```pascal
SEQUENCE
  game.initialize()

  IF state.features.location.district = false AND
     state.game.buildings["district gate"] > 0 THEN
    DistrictService.unlock(state)
  END IF

  DistrictService.assign("seamstress", 3)
  DistrictService.collect(clock.now())

  selection ← LoadoutSelection(
    inventory = { wine: 20, cloth: 4, coin: 10, charm: 8 },
    equipment = { "key card" }
  )

  validation ← ExpeditionService.validateLoadout(selection)
  IF validation.valid THEN
    ExpeditionService.embark(selection)
    world ← WorldService.loadOrGenerate(state.world.seed, state.world.generatorVersion)
    result ← WorldService.move(EAST)

    IF result.encounter EXISTS THEN
      options ← EncounterService.availableResolutions(result.encounter)
      IF options CONTAINS "fight" THEN
        combat ← CombatService.start(result.encounter.combat)
        CombatService.playerAction("strike", nextNonce(), clock.now())
      END IF
    END IF
  ELSE
    DISPLAY validation.missingResources
    DISPLAY validation.excessWeight
  END IF
END SEQUENCE
```

## Plano de desacoplamento e arquivamento seguro

A retirada dos arquivos do A Dark Room original passa a integrar a Foundation e obedece a um gate destrutivo em duas fases. A primeira fase é somente aditiva: inventariar a raiz, classificar cada item, vendorizar dependências, atualizar consumidores e provar que `nsfw-game/` funciona como raiz servida e offline. A segunda fase só é liberada após PASS: criar/popular `_legacy/`, mover exclusivamente itens classificados como legados e repetir todas as regressões. `.git`, `.gitignore`, `.kiro`, `nsfw-game/` e qualquer infraestrutura ativa permanecem na raiz; `/_legacy/` é acrescentado ao `.gitignore`.

### Classificação e artefatos

O inventário gerado por tooling Python registra, para cada caminho raiz, uma das classes `workspace-required`, `nsfw-runtime`, `development-reference` ou `legacy-only`, junto de evidência, consumidores e destino proposto. O gate exige uma allowlist explícita dos itens preservados e uma move list explícita dos itens `legacy-only`; padrões amplos ou inferência apenas por nome não autorizam movimento. As três bibliotecas atualmente carregadas via `../lib` (`jquery.min.js`, `jquery.color-2.1.2.min.js` e `base64.js`) são copiadas com licença/hash para um diretório local de vendor em `nsfw-game/`.

O registro de rollback contém inventário inicial, hashes, caminhos originais, caminhos de destino, comandos executados e ordem inversa de restauração. Referências de desenvolvimento, como o relatório profundo do jogo-base, só podem ser arquivadas depois de uma cópia necessária estar sob `nsfw-game/` e todos os consumidores terem sido atualizados e validados.

### Sequência bloqueante

```mermaid
graph LR
    I[Inventário classificado] --> V[Vendorização e cópias de referência]
    V --> U[Atualizar runtime, testes, servidor e docs]
    U --> S[Gate standalone na raiz nsfw-game]
    S -->|FAIL| U
    S -->|PASS| A[Mover legacy-only para _legacy]
    A --> G[Gitignore + regressão pós-arquivo]
    G -->|FAIL| R[Rollback para caminhos originais]
    R --> U
    G -->|PASS| F[Foundation liberada]
```

O gate standalone usa servidor Python apontado diretamente para `nsfw-game/`, bloqueia request externa ou acima dessa raiz, verifica assets e executa os testes offline. O arquivamento nunca é executado pela mesma etapa que decide a classificação; ele consome apenas o manifesto validado e deve abortar se a árvore divergir dos hashes inventariados.

## Correctness Properties

### Property 1: Conservação populacional

**Validates: Requirements 3.4, 3.6, 3.7**

Para todo District válido, `assigned + unassigned = population` após assign, unassign, load e perda.

### Property 2: Limites econômicos

**Validates: Requirements 3.7, 4.10, 6.4, 6.5**

Para toda operação de custo ou perda, stores, população, assignments e inventário permanecem maiores ou iguais a zero.

### Property 3: Idempotência da renda

**Validates: Requirements 3.5, 12.5**

Para todo estado e timestamp `t`, coletar em `t` duas vezes produz o mesmo estado final que coletar uma vez.

### Property 4: Independência do chunking temporal

**Validates: Requirements 3.5, 3.10**

Para todo intervalo `[t0,t2]`, coletar em `t1` e `t2` equivale a coletar apenas em `t2`, descontados exatamente os mesmos ticks.

### Property 5: Conservação de embarque

**Validates: Requirements 4.4, 4.6**

Para todo loadout válido, a redução em stores é igual ao incremento do inventário de expedição.

### Property 6: Rejeição sem efeito

**Validates: Requirements 4.3, 4.5, 5.4**

Para toda tentativa inválida de embarque, movimento, escolha ou ação, o snapshot depois é igual ao snapshot antes.

### Property 7: Determinismo do mapa

**Validates: Requirements 5.1, 5.2, 12.6**

Para toda seed, versão e regras iguais, mapa, landmarks e rotas gerados são iguais.

### Property 8: Segurança espacial

**Validates: Requirements 5.3, 5.5**

Para todo movimento aceito, posição e células reveladas permanecem dentro dos limites.

### Property 9: Progressão recuperável

**Validates: Requirements 5.9**

Para todo mapa aceito pelo gerador, existe uma rota de home ao gate final passando por pré-requisitos sem depender de loot aleatório obrigatório.

### Property 10: Terminalidade de cena

**Validates: Requirements 7.3, 12.3**

Para todo evento registrado, todo botão alcança uma cena existente ou `end`, e todo mapa probabilístico cobre `[0,1)` sem lacunas.

### Property 11: Resolução única de combate

**Validates: Requirements 6.7, 6.12**

Para toda sequência contendo nonces repetidos, remover repetições não altera HP, inventário, cooldowns ou recompensa finais.

### Property 12: Exclusão de fases

**Validates: Requirements 6.7, 6.8**

Para todo combate, exatamente uma fase está ativa; estados terminais não retornam a ACTIVE.

### Property 13: Gate final

**Validates: Requirements 8.4, 8.5**

Para todo FinalArcState, `finalGateOpened` implica as três branches concluídas.

### Property 14: Monotonicidade narrativa

**Validates: Requirements 7.7, 8.3**

Flags one-shot e branches concluídas nunca voltam de true para false por gameplay normal.

### Property 15: Round-trip de save

**Validates: Requirements 9.9**

Para todo GameState válido, `decode(encode(state))` é semanticamente igual ao estado original.

### Property 16: Migração preservadora

**Validates: Requirements 9.2, 9.6, 9.10**

Para todo fixture suportado, a migração preserva Den, Parlour, stores, perks, buildings e config existentes.

### Property 17: Inicialização única

**Validates: Requirements 12.4**

Para toda sequência de reload/travel/init, cada localização e cada timer key possuem no máximo uma instância ativa.

### Property 18: Bloqueio de milestone

**Validates: Requirements 2.3, 2.4, 12.12**

Para todo gate com falha ou blocker, o milestone seguinte permanece bloqueado.

### Property 19: Segurança da classificação e preservação

**Validates: Requirements 14.1, 14.2, 14.8, 14.13**

Para todo inventário aceito, apenas caminhos classificados como `legacy-only` pertencem à move list, e nenhum caminho preservado ou ainda consumido pertence à move list.

### Property 20: Bloqueio do arquivamento pelo standalone

**Validates: Requirements 14.6, 14.7, 14.8**

Para toda evidência de gate standalone diferente de PASS, a transformação de arquivamento é identidade: nenhum caminho é criado em ou movido para `_legacy/`.

### Property 21: Reversibilidade do arquivamento

**Validates: Requirements 14.10, 14.11, 14.12**

Para todo manifesto de movimento válido, aplicar os movimentos e depois o rollback restaura caminhos e hashes do inventário pré-arquivo.

## Error Handling

| Cenário | Resposta | Recuperação |
|---|---|---|
| Save malformado | Não sobrescrever; registrar erro legível | Oferecer import, backup ou reset confirmado |
| Migração falha | Preservar fonte e current anterior | Corrigir migration e repetir sobre cópia |
| Quota de localStorage | Manter estado em memória e alertar | Export manual; retry após liberar espaço |
| Timer duplicado | Scheduler substitui a mesma key | Diagnóstico no gate; reidratação idempotente |
| Definição de conteúdo inválida | Falhar validação no startup/teste | Não registrar evento/item/landmark inválido |
| Movimento inválido | Rejeitar sem consumo | Mostrar limite, terreno ou recurso faltante |
| Inventário cheio | Preservar reward pendente sem alterar inventário | Exibir falta exata; permitir descarte+claim integral ou abandono atômico |
| Reload durante encounter | Restaurar snapshot ou checkpoint anterior documentado | Nunca duplicar recompensa ou ação |
| Asset ausente | Placeholder somente em desenvolvimento | Falhar packaging gate em release |
| Geração não encontra rota | Usar fallback determinístico | Registrar seed e falhar teste do gerador |
| Erro JS não capturado | Interromper o gate corrente | Corrigir antes de novo milestone |
| Gate falha | Persistir FAIL e manter lock | Reexecutar suíte completa após correção |
| Inventário ambíguo ou consumidor ativo | Não incluir caminho na move list | Reclassificar ou copiar dependência antes do gate |
| Arquivamento solicitado antes do standalone PASS | Abortar sem criar/mover conteúdo | Corrigir vendorização/referências e repetir o gate |
| Regressão pós-arquivo falha | Manter gate em FAIL | Aplicar rollback em ordem inversa e validar hashes |
## Testing Strategy

### Testes unitários e de contrato

O runner Node passa a carregar todos os módulos e testar serviços puros. Den e Parlour recebem o mesmo contrato de localização; registries validam IDs, custos, imagens, scopes e destinos de cenas. Fake clock testa renda, cooldowns e eventos sem espera real. RNG seedado torna mapa, loot, fuga e seleção de encounters reproduzíveis.

### Testes baseados em propriedades

**Biblioteca:** `fast-check`, com versão exata fixada no lockfile escolhido durante Foundation. Propriedades prioritárias: conservação de população, idempotência de renda, embarque/retorno, rejeição sem efeito, limites do mapa, determinismo por seed, terminalidade de cenas, nonces de combate e round-trip/migração de saves. Falhas devem registrar seed e contraexemplo.

### Testes de integração no navegador

Playwright cobre: save vazio; Den → Parlour → District; reload em cada unlock; preparação e retorno de expedição; movimento e fog; encounter por cada resolução; derrota; setpiece one-shot; branches finais; conclusão; import/export; migrações; desktop 1366×768, tablet 768×1024 e mobile 360×640. Na cadência dos gates, G2 limita derrota ao contrato de domínio `Expedition` validado em Node; a derrota e o loot públicos via `Encounter`, assim como setpieces públicos, começam somente na Task 9/G3. Console error, request externa e asset ausente falham a execução.

### Teste de empacotamento e desacoplamento

Um servidor Python iniciado com `nsfw-game/` como raiz deve carregar o jogo sem request acima dessa raiz. O gate confere manifesto, hashes, paths relativos, funcionamento offline e jornada completa. O pacote inclui as bibliotecas hoje referenciadas por `../lib`. Antes do arquivamento, uma varredura automatizada falha para referências ativas ao pai ou a `_legacy/`; depois do movimento, a mesma suíte e os testes Node/Playwright são repetidos. Testes baseados em propriedades verificam que um gate standalone não-PASS não produz movimentos e que move+rollback restaura caminhos e hashes.

### Evidência do baseline

- Verificado nesta fase: `node nsfw-game/test/run.js` → 291 passed, 0 failed.
- Documentado no repositório, mas não reexecutado nesta fase por exigir servidor: `py -3.13 nsfw-game/test/verify_browser.py` → 46/46.
- G0 deve reexecutar ambas, fixar ambiente e registrar contagens reais antes de adicionar novas asserções.

## Roadmap e gates obrigatórios

### Milestone 0 — Foundation e estabilização

**Escopo:** escolher um único gerenciador de pacotes e limpar locks (T-008); registrar baseline; inventariar/classificar toda a raiz; vendorizar sob `nsfw-game/` as três bibliotecas de `../lib` e qualquer outra dependência ativa; copiar referências de desenvolvimento ainda necessárias; criar tooling Python local para servir, inventariar, empacotar, validar e registrar rollback; atualizar runtime, testes e documentação para paths locais; provar standalone/offline sem request acima da raiz; somente após esse PASS mover itens `legacy-only` para `_legacy/`, adicionar `/_legacy/` ao `.gitignore` e repetir regressões; corrigir gate do Parlour; corrigir strings `nextScene`; validar todos os pools, inclusive Parlour; scheduler idempotente; IDs/seletores DOM escopados; `StateGateway` sem `eval`; `meta.schemaVersion`; migração do `warmRoomState` (T-009); import transacional; fake clock/RNG; responsividade mínima (T-005); teste de transições (T-010).

**G0:** Node e Playwright sem falhas antes e depois do arquivamento; inventário, hashes, move list e rollback registrados; servidor iniciado em `nsfw-game/`; nenhum request acima da raiz ou de rede; nenhum consumidor ativo do pai ou de `_legacy/`; `.git`, `.gitignore`, `.kiro`, `nsfw-game/` e infraestrutura ativa preservados; save vazio chega ao Parlour pelo gate escolhido; reload não duplica renda; import inválido não perde dados; fixture legado migra; todos os destinos de cena resolvem; nenhum ID duplicado; controles alcançáveis em 360×640; contagens e defeitos registrados.

### Milestone 1 — District e economia populacional

**Escopo:** `District` como terceira localização (T-001); registry de location/content; população, capacidade, jobs, buildings, defesa, eventos de perda e UI de taxas; preparation hub; novos eventos/uso coerente dos retratos remanescentes (T-002), sem ampliar o Portrait Set.

**G1:** unlock one-shot; init/reload/navegação idempotentes; propriedades de conservação e limites; renda offline limitada e determinística; perda nunca gera negativos; eventos filtrados por scope; regressão Den/Parlour; desktop/tablet/mobile verdes.

### Milestone 2 — Expedições e World Map

**Escopo:** loadout, capacidade e transação stores↔expedition; mapa 41×41 seedado/versionado; terrain, fog, home, posição, safe return, landmarks; renderização e input; persistência compacta; rota recuperável; retorno e contrato de domínio de derrota básica em `Expedition`, validado em Node e sem fluxo público de `Encounter` ou loot.

**G2:** PBT de geração/movimento; mesmas seeds geram mesmos mapas; custos exatos; ações inválidas sem efeito; E2E embarcar→mover→reload→retornar; contrato de derrota de `Expedition` em Node; fixtures de migração; quota/tamanho de save medidos; toda seed amostrada tem rota de progressão. O requisito 5.8 é aceito no G2 pelo safe-refuge com outcome `cleared` e `replay: false`; `setpiece-offered` é apenas placeholder e não inicia Encounters ou setpieces.

### Milestone 3 — Encounters e setpieces

**Escopo concluído originalmente:** domínio de HP, ataque, cooldown, supply, fuga, resolução social, vitória, derrota e loot públicos via `Encounter`, além de nonce; três tiers; `events/encounters.js` (T-003); seis setpieces mínimos e `events/setpieces.js` (T-004), incluindo refúgio, recurso, hostil, social, lore e gate final. A oferta pública substitui o placeholder `setpiece-offered`.

**Correções obrigatórias antes do G3:** canonicalizar definição de combate e reward no domínio e no StateGateway; automatizar a cadência inimiga por deadline persistido; comprovar semanticamente `capacity-exceeded`; oferecer resolução pública atômica de pending loot; preservar a saída resource-neutral do Abandoned Loom; e provar a proveniência Quiet Hospital→Red Gate sem edição de estado. Os itens 9.1–9.10 permanecem como incrementos históricos concluídos, enquanto 9.11–9.15 reabrem o milestone até essas garantias passarem.

**G3:** caminhos fight/flee/social; ataque inimigo automático com fake clock e reload sem burst; vitória/derrota/loot cheio públicos; claim/abandon once-only; reward canônica; reload seguro; Loom viável sem recurso; progressão Quiet Hospital→Red Gate no mesmo save; eventos e imagens válidos; one-shot/repeatable persistem; E2E de cada tipo de landmark; regressões e viewports verdes. G3 aceita 5.6 pela oferta pública, revalida 5.8 pelos outcomes persistidos e só libera Final Arc por evidência regenerada e ligada ao G2.

A execução autoritativa usa `quality_gate_runner.js execute-g3`: runner filho evidence-only, run privado imutável, manifest/hashes, policy versionada, identidade estável, lock e commit CAS. Relatórios anteriores em `test/artifacts` não são promovidos.

### Milestone 4 — Final Arc

**Escopo:** introdução no Red Gate; Ledger Wing, Velvet Ward e Cold Cellar em qualquer ordem; flags idempotentes; The Last Door; conclusão multi-cena; `mainProgressionCompleted`; conteúdo opcional permanece acessível. É o port conceitual do padrão multi-wing descrito em T-013, retematizado e sem copiar texto do jogo-base.

**G4:** nenhuma branch pode ser concluída duas vezes; gate fechado lista pendências; todas as 6 ordens de branches funcionam; reload em cada fronteira; conclusão preserva save; debug E2E do início ao final sem edição manual de estado.

### Milestone 5 — Release Readiness

**Escopo:** revalidar e versionar o pacote standalone já desacoplado na Foundation, instruções de jogar/backup/restore/reset (T-011), changelog (T-012), release notes, manifesto e archive versionado; auditoria de acessibilidade, performance, segurança e compatibilidade.

**G5:** todas as suítes e propriedades verdes; novo save ao final; cada versão suportada migra ao unlock final; completed save exporta/importa; pacote roda offline sem paths externos; zero blocker; todos os gates anteriores permanecem PASS.

### Política de gate

Cada gate produz um artefato com comando, ambiente, contagem de pass/fail, seeds falhas, screenshots relevantes, defects e decisão. Descobrir blocker após PASS reabre o gate afetado. Contagem de assertions não substitui cobertura de capacidades; o gate lista explicitamente quais jornadas e invariantes foram exercitados.
## Performance Considerations

- Substituir save síncrono por dirty flag + debounce e flush em transições críticas.
- Persistir seed/versão/deltas do mapa, não matriz DOM ou mapa regenerável completo.
- Renderizar somente viewport visível e atualizar células alteradas.
- Calcular renda offline por aritmética de ticks, nunca reproduzir tick por tick.
- Limitar catch-up offline, filas de notificações e encontros agendados.
- Medir tamanho e duração de serialize/parse nos gates G2–G5.
- Remover timers ao sair de scopes e impedir handlers DOM duplicados.

## Security Considerations

- Remover `eval` de paths de estado e aceitar apenas IDs registrados.
- Tratar import como dado não confiável: Base64, JSON, schema, limites e migrações antes do commit.
- Escapar todo texto no DOM; manter uso de `.text()` para conteúdo narrativo.
- Não carregar scripts/assets remotos no pacote final; validar paths e hashes.
- Não transmitir saves, conteúdo ou dados do jogador; toda operação permanece local.
- Limitar profundidade/tamanho do save importado para evitar travamento ou quota abuse.
- Usar command nonce e locks de transação para impedir double-click e reward duplicado.

## Dependencies

### Existentes

- Browser DOM, Canvas, Image e localStorage.
- jQuery, jQuery Color e Base64 temporariamente carregados do projeto pai, a serem vendorizados na Foundation.
- Button, Header, Notifications e Events como globais.
- Node.js para runner lógico existente.
- Python + Playwright + Chromium para E2E e nova automação standalone.
- `dev-server.js` do repositório pai apenas como infraestrutura transitória até o servidor Python local ser validado.

### Planejadas

- Diretório vendor sob `nsfw-game/` com jQuery, jQuery Color, Base64, licenças e hashes.
- Tooling Python sob `nsfw-game/` para inventário, servidor estático, auditoria de requests, empacotamento, arquivamento manifest-driven e rollback.
- PRNG seedado pequeno, preferencialmente implementado localmente e versionado.
- `fast-check` com versão exata para propriedades, após escolha do package manager.
- Manifesto/build script mínimo para produzir archive standalone sem ler `_legacy/` nem paths pais.
- Nenhum framework de UI, backend, banco, serviço de nuvem ou dependência runtime remota.

## Riscos e mitigação

| Risco | Impacto | Mitigação |
|---|---|---|
| Corrigir arquitetura altera balanceamento atual | Regressão para jogadores existentes | Fixtures e golden tests de Den/Parlour antes da extração |
| Saves crescem com mapa | Quota e travamento síncrono | Seed + deltas, debounce, medição e recovery |
| Timers duplicam recursos/recompensas | Economia corrompida | Scheduler por key, fake clock e idempotência |
| Mapa aleatório bloqueia final | Run impossível | Validador de rota + fallback determinístico |
| Eventos globais vazam de localização | Conteúdo fora de contexto | Scope declarativo no registry |
| Combate baseado no DOM diverge do save | Reload/duplication bugs | CombatState puro; DOM apenas renderiza |
| Conteúdo final aumenta combinatória | Branches quebradas | Flags monotônicas e teste das 6 ordens |
| Refactor amplo paralisa roadmap | Atraso | Migração incremental por adapter, sem reescrita de UI |
| Dependência do pai quebra release | Pacote incompleto | Vendorização na Foundation, servidor com raiz em `nsfw-game/` e gate sem requests externos |
| Classificação incorreta arquiva infraestrutura ativa | Workspace ou testes quebrados | Allowlist preservada, evidência por consumidor e movimento só após PASS standalone |
| Árvore muda entre inventário e movimento | Manifesto obsoleto move caminho errado | Conferir hashes/precondições e abortar sem movimento |
| Regressão surge após mover legado | Estado limpo não é confiável | Regressão pós-arquivo obrigatória e rollback manifest-driven |
| E2E atual depende de ambiente manual | Gate inconsistente | Script Python único, versões fixadas e instruções de bootstrap |

## Matriz de dependência entre milestones

```mermaid
graph LR
    I[Inventário da raiz] --> V[Vendorização]
    V --> T[Standalone e offline PASS]
    T --> L[Arquivar legacy-only]
    L --> F[Foundation]
    F --> D[District]
    F --> S[Save versionado]
    D --> X[Expedition]
    S --> X
    X --> W[World Map]
    W --> C[Encounters]
    W --> P[Setpieces]
    C --> A[Final Arc]
    P --> A
    A --> R[Release]
    S --> R
```

## Critérios de conclusão do design

Este design está pronto para derivação/ajuste de requisitos e criação posterior de tasks quando: (1) Foundation é tratada como bloqueadora; (2) o gate real do Parlour é decidido na implementação; (3) os estados e interfaces acima são aceitos como contratos; (4) o final planetário e os seis setpieces mínimos permanecem dentro do escopo; e (5) nenhum código de gameplay é implementado durante esta fase de especificação.
