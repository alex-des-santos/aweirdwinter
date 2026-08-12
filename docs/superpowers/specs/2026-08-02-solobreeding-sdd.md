# SoloBreeding — Software Design Document

| Campo | Definição |
|---|---|
| **Documento** | Software Design Document (SDD) |
| **Versão** | 1.0 — especificação para revisão |
| **Data** | 2 de agosto de 2026 |
| **Autor** | Manus AI |
| **Base** | Código existente em `nsfw-game/` |
| **Runtime** | Navegador; aplicação estática; sem backend obrigatório |
| **Persistência** | Estado local versionado, validado, exportável e transacional |
| **Estado** | Arquitetura aprovada; nenhuma implementação autorizada por este documento |

## 1. Objetivo e escopo

Este documento define a arquitetura de software necessária para transformar o **The Red Den** em **SoloBreeding** sem recomeçar a engine e sem adicionar complexidade desnecessária. A base atual já possui o padrão central desejado: um jogo estático de navegador, estado único controlado por `$SM`, eventos textuais, módulos de localização, timers, save local e testes automatizados.[1] [2]

O SDD cobre responsabilidades de módulos, contratos de conteúdo, estado persistido, fluxo de comandos, tempo, assets, segurança, erros, testes e marcos técnicos. Não contém implementação do jogo, conteúdo erótico completo, prompts de arte, cronograma comercial ou decisão de distribuição.

> **Diretriz arquitetural:** evoluir a base existente por serviços pequenos e contratos explícitos; não substituir a engine por um framework de visual novel, frontend reativo ou backend.

## 2. Restrições vinculantes

| Restrição | Consequência arquitetural |
|---|---|
| O jogo começa com texto e um botão | A UI deve ser controlada por feature flags persistidas; módulos ocultos não deixam espaços vazios. |
| Single-player e offline | Toda regra, conteúdo e asset necessário está no pacote local. |
| Sem backend | Save, configuração e galeria ficam no dispositivo; não há autenticação. |
| Sem drenagem offline | O scheduler ignora tempo transcorrido com aba oculta ou aplicação fechada. |
| Conteúdo explícito opcional | A seleção de asset e texto passa por um guardião de classificação antes de renderizar. |
| Fork do Red Den | `Engine`, `$SM`, `StateGateway`, registries, serviços de combate e quality gates são preservados e evoluídos. |
| Estado confiável | Toda mutação relevante ocorre por comando validado e commit transacional. |
| Escopo simples | Vanilla JavaScript/CommonJS compatível com a base; nenhuma nova dependência de runtime sem necessidade comprovada. |
| Privacidade | Nenhuma telemetria, CDN, fonte remota ou requisição externa na build de lançamento. |

## 3. Decisões arquiteturais

### 3.1. ADR-001 — Preservar a engine ADR/The Red Den

**Decisão:** manter o orquestrador `Engine`, a navegação por locations, o `StateManager`, o `StateGateway`, o scheduler, o `ContentRegistry` e os serviços puros já presentes. A UI continuará baseada em DOM direcionado e pub/sub; não haverá migração para React, Vue, Monogatari ou outro motor.

**Razão:** a base já implementa save, timers, eventos, ilustrações, combate, expedição, validação e testes. Substituí-la ampliaria risco sem melhorar a promessa central, que depende mais de conteúdo, revelação progressiva e contratos de estado do que de um framework visual.[1] [3]

### 3.2. ADR-002 — Usar `localStorage` com serviço transacional

**Decisão:** manter save principal em `localStorage`, com JSON pequeno, schema versionado, validação estrutural, read-back, rollback, import/export e bloqueio de escrita quando houver corrupção. O navegador expõe `localStorage` como armazenamento persistente por origem; a implementação atual já adiciona camadas de integridade além dessa API.[4] [8]

**Razão:** o estado não contém imagens, áudio nem texto integral de cenas; guarda apenas IDs, números e flags. IndexedDB fica reservado a uma revisão futura caso um save real ultrapasse o orçamento de 512 KiB. A versão base não adota dois bancos locais.

### 3.3. ADR-003 — Separar save de SoloBreeding

**Decisão:** o novo jogo usa a chave `soloBreedingState`. A chave existente `redDenState` nunca é lida, sobrescrita, removida ou migrada automaticamente.

**Razão:** os dois produtos têm ontologias incompatíveis. Uma migração automática poderia converter recursos e relações de forma enganosa ou destruir o progresso anterior.

### 3.4. ADR-004 — Conteúdo registrado e validado

**Decisão:** cenas, encontros, itens, Monarcas, habilidades, portais e assets são módulos de dados registrados em catálogos. Regras de domínio permanecem em serviços. Conteúdo não altera diretamente o estado por callbacks arbitrários; escolhe comandos e efeitos permitidos.

**Razão:** o `ContentRegistry` atual já valida IDs, escopos, recursos, imagens e roteamento de cenas.[5] Essa fronteira permite testar conteúdo sem acoplar narrativa à implementação.

### 3.5. ADR-005 — Aleatoriedade determinística

**Decisão:** resultados persistentes usam seed e cursor; nenhum serviço de domínio chama `Math.random()` diretamente. Uma escolha já feita produz o mesmo resultado após recarregar.

**Razão:** save/reload não pode rerrolar loot, linhagem, encontro ou desfecho.

### 3.6. ADR-006 — Explicitude é apresentação, não progressão

**Decisão:** os três modos de conteúdo compartilham o mesmo `sceneId`, comando, recompensa e flags. Apenas variantes de texto e asset mudam.

**Razão:** ocultar ou pular uma cena nunca pode ser uma desvantagem mecânica.

## 4. Contexto do sistema

```mermaid
flowchart TB
    U[Jogador] --> UI[Camada de apresentação]
    UI --> GC[GameCoordinator / Engine]
    GC --> CS[Serviços de domínio]
    CS --> TX[StateGateway.transaction]
    TX --> SM[Estado canônico]
    SM --> LS[(localStorage)]
    SM --> BUS[Pub/Sub stateUpdate]
    BUS --> UI
    CR[ContentRegistry] --> GC
    AM[AssetManifest] --> UI
    RS[RuntimeScheduler] --> GC
```

O navegador é o único ambiente de execução. O usuário pode servir os arquivos localmente ou abrir um pacote estático por mecanismo suportado pela distribuição. A build standalone deve funcionar com rede bloqueada, como já é verificado pelo gate atual do projeto.[1]

## 5. Mapeamento da base atual para o produto-alvo

| Componente existente | Situação | Papel em SoloBreeding |
|---|---|---|
| `script/engine.js` | Preservar e parametrizar | Bootstrap, navegação, save, scheduler, menus e lifecycle. |
| `script/state_manager.js` | Preservar | API `$SM`, eventos de atualização e operações simples. |
| `script/state_gateway.js` | Evoluir | Schema 4, chave própria, validação, migração e transações. |
| `script/events.js` | Evoluir | Renderização de cenas, imagem, modal e adaptação de eventos legados. |
| `script/content_registry.js` | Expandir | Catálogos de Monarcas, habilidades, portais, cenas e assets. |
| `script/game_coordinator.js` | Expandir | Milestones, locations e orquestração de incursão/retorno. |
| `script/world.js` | Reconfigurar | Localização **Portais**, mapa progressivo e composição dos serviços. |
| `script/den.js` | Reconfigurar | Localização **Núcleo**, manutenção, construção e recuperação. |
| `script/parlour.js` | Reconfigurar | Câmara de pactos, diálogos e linhagem após desbloqueio. |
| `script/district.js` | Remover da UI ou reaproveitar depois | Não aparece no escopo inicial; suas ideias econômicas não justificam uma aba própria. |
| `combat_service.js` | Preservar e generalizar | Máquina de estados determinística, cooldown e idempotência. |
| `encounter_service.js` | Preservar e rethemar | Seleção determinística e resoluções de encontro. |
| `setpiece_service.js` | Preservar e expandir | Sequências autorais, chefes, pactos e finais. |
| Quality gates | Preservar | Piso de regressão e novas suites SoloBreeding. |

O trabalho de evolução não deve realizar refatorações não relacionadas. Um módulo só muda quando sua responsabilidade participa diretamente do SoloBreeding.

## 6. Arquitetura de módulos

### 6.1. Orquestração

`Engine` permanece responsável por bootstrap, save/load, scheduler, menu, resize e travel. `GameCoordinator` controla milestones e quais locations podem inicializar. Nenhum dos dois contém fórmulas de combate, afinidade ou linhagem.

| Módulo | Responsabilidade | Dependências permitidas | Não deve fazer |
|---|---|---|---|
| `Engine` | Ciclo de aplicação e integração | Gateway, scheduler, registries, UI global | Regras de personagem ou conteúdo |
| `GameCoordinator` | Milestones e transições entre locations | Engine, LocationRegistry, serviços de expedição | Renderizar cenas ou calcular dano |
| `LocationRegistry` | Contrato e lifecycle de módulos | Definições de location | Conhecer histórias específicas |
| Location (`Core`, `Portals`, `Sanctum`) | Adaptar estado/serviços ao DOM | Serviços, `$SM`, componentes de UI | Mutar estado persistente fora de transação |

### 6.2. Serviços de domínio

Serviços são funções puras ou objetos sem DOM. Recebem snapshot/command/context e retornam resultado. O contrato padrão é:

```text
CommandResult = {
  ok: boolean,
  state?: CanonicalState,
  events?: DomainEvent[],
  error?: { code, messageKey, recovery }
}
```

| Serviço | Comandos principais | Invariantes |
|---|---|---|
| `CoreService` | `feed`, `advanceActiveTime`, `emergencyHarvest`, `resolveInvasion`, `repair` | Carga 0–100; perda limitada; sem tick offline. |
| `CharacterService` | `gainExperience`, `allocatePoint`, `equip`, `learnSkill`, `setLoadout` | Nível 1–50; cinco atributos; 3 slots/3 ativas. |
| `PortalService` | `unlock`, `enter`, `advance`, `extract`, `seal` | Portal conhecido; custo disponível; retorno permitido quando não selado. |
| `ExpeditionService` | `embark`, `addPendingLoot`, `returnSafely`, `defeat` | Loot pendente separado; carga e suprimentos válidos. |
| `EncounterService` | `select`, `availableResolutions`, `resolveNonCombat` | Seleção por seed; opção elegível e custo visível. |
| `CombatService` | `playerAction`, `enemyAction`, `useSupply`, `attemptEscape` | Nonce idempotente; cooldown; HP e recompensas válidos. |
| `RelationshipService` | `resolveChoice`, `grantMilestone`, `offerPact`, `canEnterIntimacy` | Estágio válido; sem cena íntima durante coerção/dependência. |
| `LineageService` | `preview`, `confirm`, `advanceIncubation`, `assignRole`, `harmonize` | Preview determinístico; roster adulto; não romanceável; limite respeitado. |
| `StoryService` | `setFlag`, `unlockAct`, `resolveEnding` | Proveniência de flags e final reproduzível. |
| `ContentModeService` | `setMode`, `selectVariant`, `canRenderAsset` | Modo explícito exige confirmação adulta; estado mecânico idêntico. |

### 6.3. Eventos de domínio

Serviços retornam eventos descritivos para que UI e áudio reajam sem conhecer a fórmula executada.

| Evento | Consumidor típico |
|---|---|
| `core.stateChanged` | Painel do Núcleo, log e ambiência |
| `feature.unlocked` | GameCoordinator e UI progressiva |
| `combat.intentAnnounced` | Log, botão defender e acessibilidade |
| `relationship.stageChanged` | Sanctum, portrait e diário |
| `lineage.matured` | Roster, notificação e galeria segura |
| `story.sceneQueued` | Engine de eventos |
| `content.modeChanged` | Renderer de texto/imagem e galeria |
| `save.recoveryRequired` | Menu de save e notificação persistente |

Eventos não são persistidos como fila infinita. O estado guarda apenas notificações pendentes essenciais e IDs de cenas ainda não consumidas.

## 7. Fluxo de dados e transações

### 7.1. Ação comum

```mermaid
sequenceDiagram
    participant P as Jogador
    participant UI as Location/UI
    participant S as Serviço
    participant G as StateGateway
    participant D as localStorage
    P->>UI: clica em uma ação
    UI->>S: command(snapshot, payload, nonce)
    S-->>UI: CommandResult
    UI->>G: transaction(state, command)
    G->>G: migrar + validar
    G->>D: escrever candidato
    G->>D: ler e validar novamente
    alt commit válido
        G-->>UI: novo estado
        UI->>UI: publicar stateUpdate e renderizar
    else falha
        G->>D: restaurar save anterior
        G-->>UI: erro recuperável
    end
```

A UI não aplica metade de uma ação. Custo, recompensa, flag e transição acontecem na mesma transação. Se validação ou armazenamento falhar, o snapshot anterior permanece canônico.

### 7.2. Combate

Ao entrar em combate, o `EncounterService` produz uma definição canônica; o `CombatService` instancia estado com seed, HP, ações e prazo inimigo. Cada comando possui nonce crescente. Repetir o mesmo nonce após duplo clique ou reload não duplica dano, custo ou recompensa. O scheduler somente desperta o comando devido; a regra pertence ao serviço.

### 7.3. Vínculo e cena adulta

```mermaid
flowchart LR
    A[Escolha de vínculo] --> B[RelationshipService]
    B --> C{marco e autonomia válidos?}
    C -->|não| D[Cena de diálogo/recusa]
    C -->|sim| E[Oferta de intimidade]
    E --> F{jogador confirma?}
    F -->|não/pular| G[Variante de transição]
    F -->|sim| H[ContentModeService seleciona variante]
    G --> I[Mesmo comando de pacto]
    H --> I
    I --> J[Commit de flags, habilidade e galeria]
```

A validação de consentimento não depende de texto. Flags estruturadas indicam idade adulta, autonomia atual, estágio de vínculo, ausência de condição coercitiva e confirmação do jogador.

## 8. Estado persistido

### 8.1. Schema canônico 4

O schema preserva branches existentes necessárias à engine e adiciona domínios específicos. Campos desconhecidos são preservados durante migração, desde que não violem validação.

```json
{
  "meta": {
    "schemaVersion": 4,
    "gameVersion": "0.1.0",
    "savedAt": 0,
    "migrationHistory": []
  },
  "features": {
    "locations": { "core": true, "portals": false, "sanctum": false },
    "systems": { "combat": false, "archive": false, "lineage": false, "map": false }
  },
  "stores": {
    "mana-stone": 0,
    "monster-remains": 0,
    "condensed-essence": 0,
    "sovereign-seal": 0
  },
  "character": {
    "level": 1,
    "experience": 0,
    "hp": 10,
    "maxHp": 10,
    "personalMana": 0,
    "maxPersonalMana": 0,
    "attributes": { "str": 1, "agi": 1, "int": 1, "sen": 1, "vit": 1 },
    "unspentPoints": 0,
    "equipment": { "weapon": null, "protection": null, "relic": null },
    "activeSkills": [],
    "learnedSkills": {}
  },
  "game": {
    "core": {
      "charge": 3,
      "state": "critical",
      "lastActiveTickAt": 0,
      "emergencyHarvestAvailable": true,
      "invasion": null
    },
    "buildings": {},
    "activePlayMs": 0
  },
  "portals": {
    "unlocked": {},
    "completed": {},
    "route": null,
    "seeds": {}
  },
  "expedition": {},
  "encounter": {},
  "combat": {},
  "relationships": {},
  "lineages": {
    "capacity": 0,
    "entries": {},
    "activeCompanionId": null,
    "preview": null
  },
  "story": {
    "act": "prologue",
    "scene": "core-awakening",
    "flags": {},
    "ending": null,
    "newGamePlus": 0,
    "legacyTraitId": null
  },
  "gallery": { "unlockedSceneIds": {} },
  "config": {
    "contentMode": "hidden",
    "adultConfirmed": false,
    "textScale": 1,
    "highContrast": false,
    "reducedMotion": false,
    "audioEnabled": false
  },
  "timers": {},
  "cooldown": {}
}
```

O exemplo mostra forma, não valores finais de balanceamento.

### 8.2. Invariantes de schema

| Branch | Validação obrigatória |
|---|---|
| `meta` | Versão inteira suportada; histórico em array; timestamp finito. |
| `stores` | IDs registrados; inteiros entre 0 e `MAX_STORE`. |
| `character` | Nível 1–50; HP/mana dentro do máximo; 5 atributos inteiros; até 3 habilidades ativas. |
| `game.core` | Carga inteira 0–100; estado coerente com a faixa; timestamps não futuros além da tolerância. |
| `portals` | IDs registrados; seed inteiro; rota `null`, `winter` ou `iron`. |
| `expedition` | Status conhecido; loadout possuído; loot pendente não negativo. |
| `combat` | Definição canônica; nonce monotônico; deadline finito; recompensas não coletadas duas vezes. |
| `relationships` | Monarca registrada; estágio 0–4; flags permitidas; nenhum estado íntimo sem pré-condições. |
| `lineages` | Máximo 4; IDs únicos; `lifeStage` sempre `adult`; `romanceEligible` sempre `false`. |
| `story` | Ato, cena e final registrados; flags com proveniência válida. |
| `config` | Modo `explicit`, `sensual` ou `hidden`; explícito requer `adultConfirmed`. |

### 8.3. Paths e proteção estrutural

Todo acesso por path passa pelo parser seguro já existente. As chaves `__proto__`, `prototype` e `constructor` continuam proibidas, e não se usa `eval` para acessar o estado.[4] Texto importado é tratado como dados.

## 9. Persistência, save e migração

### 9.1. Política de gravação

O `$SM` pode continuar disparando save após mutações simples, mas ações multietapa usam `StateGateway.transaction`. O save também ocorre após combate, extração, pacto, criação de linhagem, final e mudança de configuração. Um debounce curto pode agrupar alterações cosméticas, nunca decisões críticas.

A chave é:

```text
soloBreedingState
```

`redDenState` e `warmRoomState` são explicitamente excluídas da lista de legacy keys do SoloBreeding.

### 9.2. Commit transacional

A sequência obrigatória replica o serviço atual: preparar candidato, aplicar migrações contíguas, preencher defaults, validar, serializar, escrever, ler de volta, validar igualdade e, se necessário, restaurar o valor anterior. Quando rollback falha, novas gravações são bloqueadas até import, reset ou backup compatível.[4]

### 9.3. Migração para schema 4

A migração `3-to-4` destina-se apenas a saves de desenvolvimento da nova chave. Ela adiciona `portals`, `relationships`, `lineages`, `story` e `gallery`, converte configurações de conteúdo se existentes e preserva campos desconhecidos seguros. Ela **não traduz** vinho, charm, District, hóspedes ou portraits do Red Den em recursos do SoloBreeding.

Uma instalação sem `soloBreedingState` cria estado novo no prólogo, mesmo que `redDenState` exista.

### 9.4. Exportação e importação

O usuário exporta uma string codificada contendo JSON canônico. Importação remove apenas whitespace permitido, limita o payload a 1 MiB, decodifica, verifica complexidade, versão, schema, IDs e invariantes antes de substituir o save. Em falha, o save atual permanece intocado. Base64 é transporte, não criptografia; a UI não o descreve como proteção secreta.

### 9.5. Orçamento de save

O save deve permanecer abaixo de 512 KiB em campanha completa e abaixo do limite de importação de 1 MiB. Texto, imagens e definições não são duplicados no estado. Cada entrada de linhagem guarda IDs e valores compactos; logs históricos têm limite circular.

## 10. Tempo, scheduler e visibilidade

O `RuntimeScheduler` é a única fonte de timers de gameplay. Serviços não criam `setInterval` independentes. `Engine.now()` é injetável nos testes.

| Regra | Implementação especificada |
|---|---|
| Tick do Núcleo | Timer nomeado `core.decay`, escopo `core`, 60 s por tick inicial. |
| Ação de portal | Custo aplicado na mesma transação do avanço. |
| Cooldown de combate | Deadline persistido; scheduler agenda o próximo evento. |
| Incubação | Contador de ações significativas, não wall-clock. |
| Expedição delegada | Contador de ações ou ticks ativos; nunca progride fechada. |
| Aba oculta | Evento `visibilitychange` pausa gameplay e registra o instante sem compensar o intervalo.[9] |
| Retorno à aba | Reagenda a partir do estado atual; não acumula dívida. |
| Modo debug | Pode comprimir tempos, mas não altera fórmulas ou saves de release. |

Timers são cancelados ao sair de uma location, encerrar combate, reiniciar ou carregar outro save. IDs duplicados são rejeitados para evitar dois ticks do mesmo sistema.

## 11. Aleatoriedade e reprodutibilidade

`RandomService` expõe streams separadas para mundo, encontros, combate, loot e linhagem. Cada stream possui seed e cursor persistidos.

```text
next(streamId) -> { value: 0..1, nextCursor }
```

A regra “preview não rerrola” é garantida guardando `lineages.preview` com seed, Monarca, traços e custo. A confirmação consome exatamente esse preview. O mesmo padrão vale para encontro selecionado e loot de chefe.

Testes podem fornecer seeds fixos e verificar sequências completas. O conteúdo nunca depende da ordem acidental de iteração de objetos.

## 12. Modelo de conteúdo

### 12.1. Registries

O `ContentRegistry` deve oferecer registries adicionais, todos com IDs kebab-case únicos.

| Registry | Conteúdo | Validações principais |
|---|---|---|
| `Scenes` | Texto, variante, imagem e escolhas | IDs referenciados existem; saída alcançável. |
| `Monarchs` | Metadados, estágios e benefícios | `adult: true`; domínio e rota válidos. |
| `Skills` | Custo, cooldown, efeitos e requisitos | Até um efeito primário; referências conhecidas. |
| `Portals` | Classe, seed, nós e setpieces | Entrada/saída, risco e boss definidos. |
| `Items` | Tipo, peso e efeitos | Recurso/slot conhecido; números limitados. |
| `LineageTraits` | Origem, função e compatibilidade | Sem flag de romance; função conhecida. |
| `Assets` | Caminho, rating, alt e fallback | Arquivo local existente; rating válido. |
| `Endings` | Requisitos e epílogo | Flags registradas e solução alcançável. |

### 12.2. Cena declarativa

Uma cena é dado. Funções de lógica não são serializadas nem definidas em conteúdo novo.

```js
{
  id: 'nhyra-truce-offer',
  scope: 'sanctum',
  textKey: 'scene.nhyra.truce.offer',
  assetId: 'nhyra-portrait-truce',
  tags: ['relationship', 'safe'],
  choices: [
    {
      id: 'accept-truce',
      textKey: 'choice.acceptTruce',
      requirements: [{ type: 'flag', id: 'nhyra-defeated' }],
      command: { type: 'relationship.resolveChoice', choiceId: 'nhyra-truce-accept' },
      next: 'nhyra-truce-result'
    }
  ]
}
```

O exemplo descreve contrato, não implementação pronta. `textKey` é resolvido pelo catálogo de idioma. `command.type` precisa existir em um allowlist. Custos, requisitos e consequências visíveis podem ser renderizados sem executar a escolha.

### 12.3. Compatibilidade com eventos legados

`events.js` continua aceitando definições atuais enquanto o conteúdo antigo existir, incluindo `scene.image`, probability maps e combate.[6] Conteúdo SoloBreeding novo usa o formato declarativo e um adaptador o converte à apresentação existente. Callbacks `onLoad` só permanecem em módulos legados e não são permitidos em cenas novas.

### 12.4. Validação de grafo

O build valida que cada cena inicial existe, cada `next` resolve, cenas finais são marcadas, escolhas irreversíveis têm aviso, cenas explícitas possuem variante segura e todos os finais têm caminho alcançável. Loops precisam declarar limite ou condição de saída.

## 13. Assets e conteúdo classificado

### 13.1. Manifesto

Nenhuma cena referencia caminho livre. Ela referencia `assetId`, resolvido em `assets/manifest.js`.

```js
{
  id: 'nhyra-pact-explicit-01',
  path: 'assets/images/monarchs/nhyra/scenes/explicit/pact-01.webp',
  rating: 'explicit',
  characterIds: ['nhyra'],
  sceneId: 'nhyra-pact',
  width: 1600,
  height: 900,
  altKey: 'asset.nhyra.pact.alt',
  fallbackId: 'nhyra-pact-safe-01'
}
```

### 13.2. Guardião de conteúdo

`ContentModeService.selectVariant(sceneId, mode)` devolve texto e asset permitidos. A UI não recebe o caminho explícito quando o modo é `hidden` ou quando `adultConfirmed` é falso. Se uma referência indevida atravessar a camada, `canRenderAsset` falha de forma fechada e usa fallback seguro.

### 13.3. Carregamento

A página inicial carrega apenas CSS, scripts, fontes locais e assets seguros necessários ao prólogo. Retratos e ambientes são pré-carregados apenas quando a próxima cena conhecida os utilizar. Assets explícitos só podem ser solicitados após confirmação adulta e no momento de uma cena correspondente.

Falta de imagem não bloqueia jogo. O renderer oculta o painel, registra diagnóstico local e mostra texto alternativo quando útil. A auditoria de build verifica paths, dimensões, duplicatas, classificação e ausência de URLs externas.

## 14. Camada de apresentação

### 14.1. Locations

| Location | Condição de inicialização | Componentes |
|---|---|---|
| `Core` | Sempre | Log, ação principal, estado qualitativo, recursos revelados, estruturas. |
| `Portals` | Primeira brecha/expedição | Preparação, exploração, combate, loot pendente e retorno. |
| `Sanctum` | Primeira trégua | Conversa, vínculo, Câmara de Ressonância e roster. |
| `Archive` | Despertar do Arquivo; pode ser painel, não tab | Status, atributos, equipamento, habilidades e diário. |

O mapa é um modo dentro de `Portals`, não uma quinta location. A galeria fica no menu, não na navegação principal.

### 14.2. Feature gates

A UI consulta `features.locations` e `features.systems`. Elementos não desbloqueados não são apenas desabilitados: não são inseridos no DOM. A exceção é quando mostrar um comando bloqueado tem função narrativa explícita, como a primeira habilidade desconhecida; nesse caso há label compreensível e ele não recebe foco de ação.

### 14.3. Renderização segura

Texto narrativo entra no DOM com `.text()`/`textContent`, nunca `innerHTML` oriundo de save ou localização. Markup permitido usa tokens conhecidos renderizados por componentes. Imagens recebem caminho somente do manifesto. A interface é navegável por teclado, possui foco visível e envia atualizações importantes a uma região `aria-live` sem repetir o log inteiro.

### 14.4. Responsividade

Desktop usa narrativa central e status lateral. Abaixo do breakpoint, status passa para acordeão após a narrativa e ações permanecem próximas ao texto. Nenhuma interação depende de posição absoluta, hover ou largura fixa de 700 px. A animação de deslizamento entre locations respeita `prefers-reduced-motion` e a configuração interna.

## 15. Estrutura de arquivos proposta

A estrutura respeita o projeto existente e introduz agrupamento apenas para novos domínios.

```text
nsfw-game/
├── index.html
├── assets/
│   ├── manifest.js
│   ├── images/
│   │   ├── environments/
│   │   ├── monarchs/
│   │   ├── lineages/
│   │   └── ui/
│   └── audio/
├── css/
│   ├── main.css
│   ├── core.css
│   ├── portals.css
│   ├── sanctum.css
│   └── content-modes.css
├── script/
│   ├── engine.js
│   ├── game_coordinator.js
│   ├── state_manager.js
│   ├── state_gateway.js
│   ├── content_registry.js
│   ├── runtime_scheduler.js
│   ├── random_service.js
│   ├── locations/
│   │   ├── core.js
│   │   ├── portals.js
│   │   └── sanctum.js
│   ├── services/
│   │   ├── core_service.js
│   │   ├── character_service.js
│   │   ├── relationship_service.js
│   │   ├── lineage_service.js
│   │   ├── content_mode_service.js
│   │   └── story_service.js
│   ├── content/
│   │   ├── scenes/
│   │   ├── monarchs/
│   │   ├── portals/
│   │   ├── items/
│   │   ├── skills/
│   │   └── endings/
│   └── localization/
│       └── pt-BR.js
├── test/
├── tools/
└── package.json
```

A reorganização de arquivos legados deve ser incremental. Não se move `engine.js` ou serviços existentes apenas para coincidir com a árvore; novos arquivos seguem a estrutura e módulos antigos migram quando forem alterados por uma feature.

## 16. Erros e recuperação

| Falha | Comportamento para o usuário | Comportamento interno |
|---|---|---|
| Save inválido ao carregar | Aviso persistente com exportar fonte, importar backup ou resetar | Preserva raw, carrega estado seguro, bloqueia gravação. |
| Commit falha | Ação não é confirmada; mensagem de tentativa novamente | Rollback e validação do valor anterior. |
| Import inválido | Save atual permanece | Rejeita antes do commit e registra código local. |
| Asset ausente | Texto continua; imagem é ocultada/fallback | StartupAudit registra ID/path. |
| Cena inexistente | Retorna a um ponto seguro do ato | Erro de conteúdo com scene ID; não avança flags. |
| Timer duplicado | Nenhum tick adicional | Scheduler rejeita chave/escopo duplicado. |
| Comando repetido | Nenhum efeito duplicado | Nonce já consumido retorna resultado idempotente. |
| Conteúdo explícito indevido | Variante segura | Guard falha fechado e registra violação. |
| Estado impossível em runtime | Ação cancelada e recuperação oferecida | Snapshot anterior permanece; validação detalha branch. |

Mensagens ao usuário evitam stack traces. Diagnósticos detalhados aparecem apenas no console/debug build e nunca incluem texto explícito ou save completo por padrão.

## 17. Segurança e privacidade

O jogo não executa conteúdo baixado, não usa `eval`, não interpreta HTML de save e não faz chamadas externas. Importação aplica limite de tamanho, profundidade, número de nós, versão, IDs permitidos e proteção contra prototype pollution antes de qualquer mutação.[4]

Uma Content Security Policy de release deve restringir scripts, estilos, imagens, fontes e mídia a `'self'`/recursos empacotados, com exceções documentadas apenas para o servidor local de desenvolvimento. A build não contém chaves, tokens ou endpoints.

A confirmação adulta e o modo de conteúdo são configurações locais. O sistema não tenta verificar identidade nem envia esse dado. A tela inicial informa que o produto é para maiores de idade e permite sair antes de carregar assets explícitos.

## 18. Desempenho e compatibilidade

| Meta | Orçamento inicial |
|---|---|
| JavaScript/CSS inicial comprimido | Até 500 KiB, excluindo assets de cena |
| Asset inicial | Até 1 MiB; nenhuma imagem explícita |
| Save de campanha completa | Até 512 KiB |
| Atualização de UI após ação | Abaixo de 100 ms em hardware-alvo mediano |
| Long task | Nenhuma acima de 50 ms durante interação comum |
| Nós de log no DOM | Janela limitada; histórico antigo resumido/virtualizado |

Os valores são gates de engenharia, sujeitos a medição. O alvo inclui versões atuais de Chromium, Firefox e Safari; mobile recebe testes em viewport e input touch. A build standalone é testada com rede bloqueada.

## 19. Estratégia de testes

A base já possui suites Node, property-based, Python, navegador e quality gates.[1] SoloBreeding amplia esse piso em vez de substituí-lo.

### 19.1. Pirâmide

| Camada | Escopo | Exemplos |
|---|---|---|
| Unidade | Serviços puros e validadores | Dreno do Núcleo, dano, estágio de vínculo, preview de linhagem. |
| Propriedade | Invariantes sob muitos inputs | Recursos nunca negativos; carga 0–100; skip mantém recompensa; nonce não duplica. |
| Integração | Composição serviço + gateway | Combate → loot pendente → extração; pacto → galeria → habilidade. |
| Conteúdo | Registries e grafo | IDs, paths, variantes seguras, finais alcançáveis e ausência de loops infinitos. |
| Navegador | Fluxo real e DOM | Primeiro botão, revelação progressiva, teclado, responsividade e save/reload. |
| Standalone | Pacote final | Rede bloqueada, assets locais, import/export e ausência de URLs externas. |

### 19.2. Propriedades obrigatórias

1. Fechar ou ocultar a aba por qualquer duração não altera carga, incubação ou expedição delegada.
2. `CoreService` nunca retorna carga fora de 0–100.
3. Uma derrota nunca remove item único, flag de história, Monarca ou todo o recurso comum.
4. Repetir comando com o mesmo nonce não altera estado pela segunda vez.
5. Recarregar antes de confirmar um preview de linhagem mantém os mesmos traços.
6. `contentMode` explícito, sensual e oculto produzem os mesmos efeitos mecânicos.
7. Uma cena íntima é impossível quando `adultConfirmed` é falso, `autonomous` é falso ou `stage < pactThreshold`.
8. Toda linhagem persistida tem `lifeStage: adult` e `romanceEligible: false`.
9. Import inválido não modifica o save atual.
10. Nenhum path de asset de release aponta para HTTP(S).

### 19.3. Jornadas de navegador

| Jornada | Verificação |
|---|---|
| Novo jogo | Só texto e `alimentar o núcleo`; nenhum painel antecipado. |
| Primeiro recurso | Pedras surgem após descoberta e persistem após reload. |
| Primeira brecha | Vida e comandos de combate aparecem; ataque anunciado é legível. |
| Apagão | Emergência disponível; invasão é recuperável; fechar jogo não piora estado. |
| Primeira Monarca | Vitória leva a diálogo, não a cena íntima. |
| Pacto em modo oculto | Cena é substituída; habilidade, flags e galeria segura avançam. |
| Linhagem | Preview persiste, confirmação consome custo uma vez e roster é adulto. |
| Escolha de rota | Rota bloqueia conteúdo correto na campanha e abre alternativa no New Game+. |
| Save corrompido | Escrita bloqueada e opções de recuperação visíveis. |
| Offline | Campanha carrega e avança com rede bloqueada. |

### 19.4. Quality gates

A implementação deverá preservar o comando canônico existente e adicionar suites específicas sem enfraquecer assertions anteriores. O gate de release exige: testes Node, propriedades, navegador, auditoria de assets, verificação offline, validação de conteúdo, acessibilidade automatizada básica e evidência de dois playthroughs completos por seed controlado.

## 20. Observabilidade de desenvolvimento

A release não envia analytics. Em debug, um painel local pode exibir schema version, seed/cursor, timers ativos, scene ID, feature flags, último comando e resultado de validação. O painel não altera o estado canônico; comandos de cheat ficam em módulo separado e são excluídos ou desabilitados na build final.

Relatórios de gate são gravados em `gate-evidence/` como já ocorre no projeto. Saves de teste usam storage em memória ou origem isolada e não compartilham a chave de produção.

## 21. Marcos técnicos e dependências

Este é um **mapa de decomposição**, não autorização de implementação.

| Marco | Resultado verificável | Dependências |
|---|---|---|
| M0 — Preservação | Baseline atual verde e evidência arquivada | Nenhuma |
| M1 — Identidade e save | Chave própria, schema 4, config adulta e shell rethematizado | M0 |
| M2 — Núcleo | Prólogo de um botão, recursos, carga, emergência e invasão | M1 |
| M3 — Caçador | Combate, Arquivo, atributos, equipamento e habilidades | M2 |
| M4 — Três Coroas | Nhyra, Varka, Maelith e `RelationshipService` | M3 |
| M5 — Linhagem | Preview determinístico, incubação, roster e funções | M4 |
| M6 — Guerra Dividida | Mapa, duas rotas, Serevine/Ferrasha e companheiro | M5 |
| M7 — Ruína e legado | Azhrana, finais, New Game+ e Oriane | M6 |
| M8 — Conteúdo e release | Assets finais, localização, acessibilidade, offline e gates | M7 |

Cada marco deve ser planejado e aprovado separadamente. O escopo total é grande demais para uma única implementação sem checkpoints.

## 22. Critérios de aceite arquitetural

| Área | Aceite |
|---|---|
| Boundaries | Nenhum serviço de domínio acessa DOM ou `localStorage` diretamente. |
| Estado | Toda branch possui default, validação e migração; paths perigosos são rejeitados. |
| Save | Chave separada; read-back/rollback; import/export; Red Den intocado. |
| Tempo | Scheduler único; sem progresso oculto/offline; timers canceláveis por escopo. |
| RNG | Seeds/cursors persistidos; reload não rerrola decisões. |
| Conteúdo | Registries validam grafo, IDs, variantes e assets antes do bootstrap. |
| NSFW | Guard fail-closed; modo oculto equivalente; assets explícitos não carregam antecipadamente. |
| UI | Feature gates removem elementos não descobertos; teclado e mobile suportados. |
| Testes | Unitários, propriedades, integração, browser e offline cobrem as invariantes críticas. |
| Manutenção | Constantes de balanceamento e texto ficam fora dos serviços; nenhum arquivo assume múltiplas responsabilidades novas. |

## 23. Itens explicitamente adiados

IndexedDB, PWA instalável, cloud save, contas, multiplayer, geração procedural por IA, mod support, Steam/Electron, dublagem, telemetria de produção, loja, conquistas de plataforma e localização adicional não pertencem à primeira implementação. Qualquer um deles exige novo design e revisão de privacidade, armazenamento e distribuição.

## 24. Referências

[1]: ../../../nsfw-game/README.md "The Red Den — README e arquitetura atual"
[2]: ../../../nsfw-game/script/state_manager.js "StateManager atual"
[3]: ../../../nsfw-game/script/engine.js "Engine atual"
[4]: ../../../nsfw-game/script/state_gateway.js "StateGateway, schema, migrações e SaveService atuais"
[5]: ../../../nsfw-game/script/content_registry.js "ContentRegistry atual"
[6]: ../../../nsfw-game/script/events.js "Engine de eventos e ilustrações atual"
[7]: ../../../nsfw-game/script/world.js "Integração atual de exploração, encontro, combate e setpieces"
[8]: https://developer.mozilla.org/en-US/docs/Web/API/Window/localStorage "MDN — Window: localStorage property"
[9]: https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API "MDN — Page Visibility API"

---

**Documento complementar:** [SoloBreeding — Game Design Document](./2026-08-02-solobreeding-gdd.md)
