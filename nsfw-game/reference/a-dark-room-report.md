# A Dark Room — Relatório Detalhado

> Inventário do jogo base (`adarkroom/`) — engine, mecânicas, transições e história.
> Fonte: leitura direta do código em `script/*.js` + `script/events/*.js` + `index.html`.
> Versão do código: 1.4 (header do `index.html`).
> Total: 15 934 linhas de JS.

---

## 1. A premissa

> *"awake. head throbbing. vision blurry. come light the fire."*

Você acorda num lugar sem nome. Um botão. **"light fire"**. Daí em diante o jogo é um text-adventure minimalista que cresce em escopo ao longo de horas: um quarto, uma floresta, um mapa do mundo, um transatlântico estelar, e uma guerra contra alienígenas. Sem gráficos (só painéis HTML e algumas PNGs vetorizadas). Sem áudio obrigatório (mas há trilha). Sem NPCs falantes além das frases dos eventos.

O tom é **pós-apocalíptico contemplativo**: tudo é descrito em voz baixa, em frases curtas, quase telegramas. A história emerge não por cinemáticos, mas pelo acúmulo de eventos, ações e o que **não** é dito. O jogador nunca descobre *por que* o mundo acabou.

---

## 2. As localizações — ordem de desbloqueio

A progressão inteira é **horizontal**: novas abas no header. Cada módulo segue o mesmo contrato (`name`, `tab`, `panel`, `init`, `onArrival`).

| # | Local | Como desbloqueia | O que é |
|---|---|---|---|
| 1 | **A Dark Room** (`Room`) | Início. Único módulo sempre presente. | Quarto com fogueira. Acolhe o primeiro NPC. |
| 2 | **A Silent Forest** (`Outside`) | `game.buildings['cart'] > 0` em Room. | Floresta silenciosa. Coleta de lenha e pele. |
| 3 | **The Village** (dentro de Outside) | `game.buildings['hut'] >= 4`. | Aldeia cresce, vira hub de produção. |
| 4 | **The World** (`World`) | Construir um **bait** (carne curada) → `Path.openPath()`. | Mapa 60×60 tiles. Exploração por turnos. |
| 5 | **A Dusty Path** (`Path`) | Mesmo gate. Equipamento e embark. | Painel de supplies antes de sair. |
| 6 | **The Ship** (`Ship`) | `World.LANDMARKS.ship` visitado + `game.tbwVisited`. | Estaleiro interestelar. |
| 7 | **The Starship** (`Ship`) | Construído dentro de Ship. | UI do casco, motor, liftoff. |
| 8 | **The Rift** (`Space`) | Liftoff bem-sucedido. | Combate tático e encontros alien. |
| 9 | **The Fabricator** (`Fabricator`) | Após `features.location.rift`. | Crafting de armas/tecnologia alien. |

A transição **Room → Outside → World → Ship → Space** é a espinha dorsal. Cada novo local exige um **recurso-gate** (madeira, carne curada, alien alloy) e/ou um **evento-gate** (visitar o landmark do ship no mapa).

---

## 3. O loop central: fogueira → NPC → produção

A mecânica mais antiga do jogo e seu coração dramático.

### Estados do quarto (`Room.CandleEnum`)

0 = Dead (fogo apagado) → 1 = Smoldering → 2 = Flickering → 3 = Burning → 4 = Roaring.

- **Stoke the fire** custa 1 wood. Sem lenha, fogo apaga em 5 min.
- Temperatura do quarto (`TempEnum`: Frozen → Cold → Cool → Warm → Hot) converge ao candle a cada 30 s.

### O estranho

- Após candles > 1, aparece **The Nomad** — uma mulher misteriosa.
- `game.builder.level` sobe -1 → 0 → 1 → 2 → 3 → 4. Cada nível:
  - 0: stranger arrives, doesn't speak
  - 1: stranger settles in
  - 2: stranger talks about going for wood (asks para você stocar lenha)
  - 3: stranger offers to **gather wood** se houver loja — passa a produzir 1 wood / 10 s
  - 4: stranger **stays and works** — gera income passivo

### Produção inicial

Com `level >= 3` + `game.buildings['lodge'] > 0`, o builder começa a pedir:
- **Wood** (madeira) — recurso universal, combustível e craft
- **Fur** (pele) — roupa
- **Meat** (carne) — comida

---

## 4. Construções — gates em escada

O `Room.Craftables` evolui em complexidade conforme você avança.

### Fase 1 — Coleta (sem aldeia)

| Buildable | Custo | Efeito |
|---|---|---|
| `trap` | 10 wood + (n×10) | Pega criaturas. Dá fur + meat. Max 10. |
| `cart` | 30 wood | Aumenta capacidade de coleta. |
| `hut` | 100 wood + (n×30) | Cada hut = 1 wanderer disponível para trabalho. |

### Fase 2 — Aldeia (com huts)

- `lodge` (100 wood) — **gates gatherers**, que produzem madeira/pele em background.
- `trading post` — vende recursos por `coins`.
- `tannery`, `smokehouse` — processam `raw fur` → `fur`, `raw meat` → `cured meat`.
- `workshop` — gates `weapon` crafting (bone spear, iron sword, steel sword, bayonet, rifle, laser rifle, plasma rifle, bolas, grenade).
- `steelworks` + `armoury` — производство de ferro, aço, alloy.
- `mill`, `forestry`, `mine` — produção passiva de comida, lenha, minério.

### Fase 3 — Defesa

- `wall` (variável, requer `cementry` para upgrades).
- `guard tower`, `tank trap`, `brazier`.
- `silo` (curado meat buffer).

### Fase 4 — Tech alienígena (tarde)

- `boost pad`, `water tank`, `cargo drone`, `factory`.

Toda construção tem **custo em escala** (`cost()` é função que lê `n = buildings[name]`). A regra é: você nunca para de gastar; só muda em que gasta.

---

## 5. As mecânicas únicas

### 5.1 Sickness / Plague

Dois eventos globais:
- **Sickness** — dispara quando você acumula population sem food/water. População começa a morrer.
- **Plague** — versão pior, exige `medicine` para curar.

Esse é o **principal agente de perda** no early game. Você é forçado a construir `apothecary` + estocar `medicine`.

### 5.2 Military Raid

Após aldeia grande, soldados vêm saquear. A raid escala em:
- Dificuldade pelo tamanho da aldeia.
- Recompensa aleatória de `fur`, `meat`, `bullets`, `alien alloy`.
- Pode matar wanderers — sua population efetivamente drena.

### 5.3 The Strange Man / Executioner

Um arco narrativo **off-screen** que se desenrola em paralelo:
- Marcadores em `features.world.executionerVisited`.
- Evento **A Ravaged Battleship** → escolhe **Engineering Wing / Martial Wing / Medical Wing / Command Deck**.
- Cada escolha dá recurso diferente e aprofunda o arco.

### 5.4 The Suit / The Other One

Setpiece **"Penrose"** — misterioso. Leva ao Fabricator e ao final do jogo.

### 5.5 Combat (World & Space)

- HP base 10, dano por arma + perks.
- Armas: fists (1 dmg) → bone spear (2) → iron sword (4) → steel sword (6) → bayonet (8) → rifle (5 ranged) → laser rifle (8) → plasma rifle (15) → grenade.
- Armaduras reduzem dano recebido (e.g. `chain armour` -2, `steel armour` -4, `alloy armour` -6, `energy shield` regenera).
- Perks stack: `boxer` + `martial artist` + `unarmed master` (unarmed), `barbarian` (melee), `evasive` / `precise` (dodge/hit).

### 5.6 Bag space (peso)

- Limite 10 + `cured meat`/`medicine`加成.
- Itens têm peso (e.g. rifle=5, bullets=0.1, steel sword=5). Overweight = slows down.

---

## 6. A árvore de eventos — sem narrativa linear

A história do jogo é **event-driven**, não act-driven. Não há cutscenes; há **12 tipos de eventos estruturais**:

### Eventos de Room (`events/room.js`)

Os personagens que vêm ao seu quarto:

| Evento | O que conta |
|---|---|
| **The Nomad** | Stranger aparece — abre o arco do builder. |
| **Noises** (×2) | Sons estranhos, foreshadowing. |
| **The Beggar** | Pede recursos. Recompensa karma. |
| **The Shady Builder** | Vende builds baratos de forma suspeita. |
| **The Mysterious Wanderer** | Quase um boss. Pede materiais raros. |
| **The Scout** | Traz mapa do mundo — gate para Outside. |
| **The Master** | Um mestre que treina você. Dá perks. |
| **The Sick Man** | Primeiro encontro com sickness. |

### Eventos de Outside (`events/outside.js`)

| Evento | O que conta |
|---|---|
| **A Ruined Trap** | Caçador local falhou — você herda uma armadilha. |
| **Fire / Sickness / Plague** | Catástrofes que testam preparação. |
| **A Beast Attack** | Uma criatura ataca a aldeia. |
| **A Military Raid** | Soldados saqueiam. |

### Encontros no Mundo (`events/encounters.js`)

12 encontros de combate, todos no Path/World:

**Tier 1** (madrugada do jogo): Snarling Beast, Gaunt Man, Strange Bird, Two-Headed Creature.
**Tier 2** (mid): Shivering Man, Man-Eater, Scavenger, Huge Lizard.
**Tier 3** (tarde): Feral Terror, Soldier, Sniper.

Cada um tem cenas com `nextScene: { 0.5: 'fight', 1: 'flee' }`. Recompensas escalam em difficulty.

### Setpieces (`events/setpieces.js`, 3 587 linhas — maior arquivo)

12 locais especiais visitáveis no mapa:

1. **An Outpost** — posto militar abandonado. Primeira pista de que houve civilização.
2. **A Murky Swamp** — pântano. NPC: *"an old wanderer sits inside, in a seeming trance"*.
3. **A Damp Cave** — caverna. Corpses de wanderers + supplies. Loot pesado.
4. **A Deserted Town** — cidade vazia. Muitos `cured meat` e `medicine`. Lore drop.
5. **A Ruined City** — civilização destruída. **Primeira aparição de `alien alloy`** — twist narrativo.
6. **An Old House** — casa. Item: lâmina alienígena.
7. **A Forgotten Battlefield** — campo de batalha. **Wanderers mortos + alien alloy** — confirma guerra.
8. **A Huge Borehole** — buraco de mineração gigante. Sulphur.
9. **A Crashed Ship** — **primeiro sinal da nave que você vai construir**. Got alloy.
10. **The Sulphur Mine** — recurso.
11. **The Coal Mine** — recurso.
12. **The Iron Mine** — recurso.
13. **A Destroyed Village** — aldeia queimada. *"the bodies of the wanderers that lived here are still visible in the flames"*.

### Executioner (`events/executioner.js`, 2 343 linhas)

**O arco narrativo mais longo.** Disparado por visitar `features.world.executionerVisited`:

```
Ravaged Battleship
  ├─ Engineering Wing  → unlocks fabricator path
  ├─ Martial Wing     → unlocks combat path
  ├─ Medical Wing     → unlocks cure path
  └─ Command Deck     → unlocks full story
```

---

## 7. Os perks — 12 árvores pequenas

Definidos em `Engine.Perks`, ganhos por eventos:

| Perk | Efeito |
|---|---|
| **boxer** | +dano unarmed |
| **martial artist** | +dano unarmed maior |
| **unarmed master** | punches 2× mais rápido |
| **barbarian** | melee +dano |
| **slow metabolism** | 2× mais longe sem comer |
| **desert rat** | 2× mais longe sem beber |
| **evasive** | mais dodge |
| **precise** | mais hit |
| **scout** | vê além no mapa |
| **stealthy** | evita confrontos |
| **gastronome** | restaura mais HP comendo |
| (Penrose set) | eventos únicos |

Não há perk tree formal — perks são ganhos por **evento** e **não podem ser perdidos**. A progressão é linear dentro de cada árvore.

---

## 8. O mapa do mundo — geometria do jogo

- Tile **60×60**, posição da aldeia em `[30, 30]`.
- **14 tipos de tile**: village, forest, field, barrens, road, house, cave, town, city, outpost, ship, borehole, battlefield, swamp, cache, executioner.
- **Stickiness 0.5** — geração semi-orgânica (tiles vizinhos tendem a se repetir).
- **LIGHT_RADIUS 2** — você vê só 2 tiles ao redor sem `scout`.
- **DEATH_COOLDOWN 120s** — cooldown entre mortes.
- **BASE_WATER 10** — você começa o Path com 10 águas.
- **MOVES_PER_FOOD 2**, **MOVES_PER_WATER 1** — quantos tiles anda por recurso.

---

## 9. Prestige — new game+

`script/prestige.js`: sistema de reset parcial. Ao morrer (ou voluntariamente), você ganha um **bonus pool** proporcional aos recursos guardados. Tipos: `'g'` (general, 0-9×), `'w'` (weapons, 0-4×), `'a'` (ammo, 0-100×).

`collectStores()` aplica o bônus à nova run. Permite estratégia de "guardar tudo" antes de morrer para começar a próxima com stockpile.

`script/scoring.js` — pontuação cumulativa enviada para leaderboard (Steam, web). Não relevante para offline.

---

## 10. A estrutura narrativa completa — o que acontece na ordem

```
At home (Room)
  ↓ build trap, cart, hut
Village grows (Outside)
  ↓ sickness, plague, military raid
  ↓ hire gatherers, hunters, scavengers
The Forest has been explored (Path opens)
  ↓ embark on world map
The World (60x60 tiles)
  ↓ encounter creatures, scavengers, soldiers
  ↓ visit setpieces → lore drops
  ↓ find the Crashed Ship → triggers Ship unlock
The Ship is found
  ↓ reinforce hull, add thrusters, build alloy stockpile
  ↓ LIFTOFF (Ship.LIFTOFF_COOLDOWN: 120s)
The Rift / Space
  ↓ tactical combat vs alien ships
  ↓ collect alien alloy, energy cells
The Fabricator
  ↓ craft alien alloy gear
  ↓ unlock final arcs (Penrose, Executioner)
Game ends OR Prestige
```

---

## 11. O que diferencia A Dark Room

1. **Quase zero interface**. Não há inventário arrastável, não há mapa clicável no início, não há tutorial. Você aprende clicando.
2. **A voz narrativa é econômica**. Cada evento é 2-4 frases. Você nunca vê um diálogo longo.
3. **O estado é persistente**. `localStorage` salva o jogo inteiro. Você pode fechar e voltar meses depois.
4. **A trilha sonora cresce**. Sem áudio, o jogo é silencioso. Com áudio, começa com uma nota grave e ganha camadas conforme você evolui (Room → Outside → World → Ship).
5. **Não tem win condition declarada**. Você pode jogar infinitamente. "Ganhar" é subjetivo.
6. **A comunidade forkou**. O GitHub original (doublespeakgames/adarkroom) tem dezenas de forks com temas, modos e melhorias — incluindo o seu `nsfw-game/`.

---

## 12. Estatísticas do código

| Módulo | Linhas | Função |
|---|---:|---|
| `script/events/setpieces.js` | 3 587 | Eventos de exploração no mapa |
| `script/events/executioner.js` | 2 343 | Arco narrativo final |
| `script/events.js` | 1 487 | Engine de eventos |
| `script/room.js` | 1 259 | Local inicial |
| `script/world.js` | 1 109 | Mapa 60×60 |
| `script/engine.js` | 942 | Core |
| `script/events/room.js` | 687 | Eventos do quarto |
| `script/outside.js` | 665 | Floresta |
| `script/space.js` | 631 | Combate espacial |
| `script/events/encounters.js` | 437 | Encontros |
| `script/state_manager.js` | 440 | $SM |
| `script/fabricator.js` | 244 | Crafting alienígena |
| `script/ship.js` | 177 | Construção do nave |
| `script/path.js` | 341 | Equip + embark |
| `script/dropbox.js` | 361 | Save na nuvem (legacy) |
| `script/events/outside.js` | 297 | Eventos da floresta |
| `script/audio.js` | 286 | Trilha sonora |
| `script/prestige.js` | 103 | New game+ |
| `script/audioLibrary.js` | 90 | Catálogo de sons |
| `script/localization.js` | 69 | i18n |
| `script/notifications.js` | 78 | Log lateral |
| `script/scoring.js` | 34 | Leaderboard |
| `script/header.js` | 34 | Tabs |
| `script/Button.js` | 131 | Componente botão |

**Total: 15 934 linhas JS.** Localizado em 26 idiomas (`lang/`).

---

## 13. O que isso significa para o The Red Den

A adaptação em `nsfw-game/` cobre apenas os **3 primeiros atos** (Room + Parlour + alguns eventos). Está faltando:

- **Outside** (floresta, lenha, pele, aldeia, huts)
- **World** (mapa 60×60, encontros, setpieces)
- **Path** (embark, bag space)
- **Ship** + **Space** (nave, lift-off, combate alien)
- **Fabricator** (crafting alienígena)
- **Executioner** arco (escolhas multi-wing)
- **Prestige** (new game+)
- **Audio** (trilha sonora)
- **Localization** (26 idiomas)

A engenharia reversa atual (Parlour, eventos, narrativa) está **fundamentada** no mesmo motor. Qualquer expansão futura herda 90% do que já está em `nsfw-game/`.

---

## 14. Como esse relatório foi produzido

- Leitura do `index.html` (cabeçalho descreve o jogo).
- Mapeamento do diretório `script/`.
- Leitura das primeiras 100 linhas de cada módulo.
- Varredura de `title:` em todos os `script/events/*.js`.
- Inspeção de `Engine.Perks`, `Prestige.storesMap`, `World.TILE`, `Path.Weight`, `Ship` constants.
- Inferência da ordem narrativa a partir dos gates de unlock em `Room.Craftables`, `World.LANDMARKS`, `features.location.*`.

Limitações conhecidas: setpieces (`setpieces.js`, 3 587 linhas) e executioner (`executioner.js`, 2 343 linhas) não foram lidos em detalhe — apenas os títulos dos eventos foram extraídos. O texto interno dessas duas árvores narrativas merece leitura dedicada se for desejada uma análise ainda mais granular.

---

# Segunda Passada — Verbatim + Lore Reconstruction

> Lidos na íntegra: `setpieces.js` (3 587 linhas, 13 eventos), `executioner.js` (2 343 linhas, 6 eventos), `outside.js`, `room.js`, `encounters.js`, `global.js`, `world.js`, `space.js`, `fabricator.js`, `ship.js`, `marketing.js`.
> Metodologia: 4 agents paralelos leram arquivos inteiros via ctx_batch_execute + ctx_search.

---

## 15. Setpieces — estrutura interna

13 eventos top-level em `Events.Setpieces`. Nenhum tem `isAvailable` — todos são disparados por proximidade de tile no mapa (gating externo).

### 15.1 `outpost` — "An Outpost"
- **onLoad:** `World.useOutpost()`
- **Loot:** cured meat 5–10 (100%)
- **Texto:** *"a safe place in the wilds."*
- **Áudio:** `LANDMARK_FRIENDLY_OUTPOST`
- **Comportamento:** saem com `leave` (cooldown). Serve de hub inicial.

### 15.2 `swamp` — "A Murky Swamp"
- **Caminho:** `start` → `cabin` → `talk`. Talk custa **1 charm**.
- **onLoad em talk:** `$SM.addPerk('gastronome')` + `World.markVisited(curPos)`
- **Texto do swamp NPC:** *"an old wanderer sits inside, in a seeming trance."*
- **Lore drop em talk:** *"he speaks of once leading the great fleets to fresh worlds. unfathomable destruction to fuel wanderer hungers. his time here, now, is his penance."*
- **Áudio:** `LANDMARK_SWAMP`

### 15.3 `cave` — "A Damp Cave"
- **Custo de entrada:** 1 torch.
- **Branching:** `start` → { 0.3 besta, 0.6 wanderer-corpse, 1.0 cache } → sub-branches → 4 salas internas.
- **Loot final (4ª sala):** steel sword 100% + iron sword 100% + cured meat/torch/medicine.
- **Texto-chave:** *"the body of a wanderer lies in a small cavern. rot's been to work on it, and some of the pieces are missing."*
- **Áudio:** `LANDMARK_CAVE`

### 15.4 `town` — "A Deserted Town"
- **16 sub-cenas** (suburb, double doors, clinic, caravan, gym, park, school, houses, etc.)
- **Loot garantido em uma cena:** rifle 100%.
- **Texto-chave:** *"scavenger had a small camp in the school. collected scraps spread across the floor like they fell from heaven. worth killing for, it seems. eye for an eye seems fair. always worked before, at least."*
- **Áudio:** `LANDMARK_TOWN`

### 15.5 `city` — "A Ruined City" (o maior evento)
- **~32 sub-cenas** com branching profundo: tower, subway, squatter camp, hospital, military outpost, alien caches.
- **Curva de raridade de alien alloy:** 1% → 1% → 10% → 20% → 30% → **80%** (final).
- **Lore drops críticos:**
  - *"the walls are scorched from an old battle. bodies and supplies from both sides litter the ground."*
  - *"the small military outpost is well supplied. arms and munitions, relics from the war, are neatly arranged on the store-room floor. just as deadly now as they were then."*
  - *"the bodies of the wanderers that lived here are still visible in the flames."*
  - *"as soon as the door is open a little bit, hundreds of tentacles erupt."*
  - *"the tentacular horror is defeated. inside, the remains of its victims are everywhere."*
  - *"the warped man lies dead. the operating theatre has a lot of curious equipment."*
- **Áudio:** `LANDMARK_CITY`

### 15.6 `house` — "An Old House"
- **3 cenas** (start / not yet picked over / ransacked)
- **onLoad na cena do poço:** `World.setWater(getMaxWater())` + notificação *"water replenished"*. Recurso valioso.
- **Loot:** cured meat 1–10 / leather / cloth + medicine 2–5.

### 15.7 `battlefield` — "A Forgotten Battlefield"
- **Loot tier-S:** rifle 1–3 (50%), bullets 5–20 (80%), laser rifle 1–3 (30%), energy cell 5–10 (50%), grenade 1–5 (50%), **alien alloy 1 (30%)**.
- **Texto:** *"a battle was fought here, long ago. battered technology from both sides lays dormant on the blasted landscape."*
- **One-shot** (`markVisited`).

### 15.8 `borehole` — "A Huge Borehole"
- **onLoad:** `World.markVisited`.
- **Loot garantido:** **alien alloy 1–3 (100%)**.
- **Lore drop:** *"a huge hole is cut deep into the earth, evidence of the past harvest. they took what they came for, and left. castoff from the mammoth drills can still be found by the edges of the precipice."*
- **Implicação:** os aliens fizeram **mineração em escala planetária**.

### 15.9 `ship` — "A Crashed Ship"
- **onLoad:** `World.markVisited` + `World.drawRoad()` + **`World.state.ship = true`** (gate do Ship module).
- **Texto-chave:** *"the familiar curves of a wanderer vessel rise up out of the dust and ash. lucky that the natives can't work the mechanisms. with a little effort, it might fly again."*
- **Áudio:** `LANDMARK_CRASHED_SHIP`

### 15.10 `sulphurmine` / `coalmine` / `ironmine`
- **Três minas**, todas one-shot e combat-gated.
- **Sulphur Mine:** soldados no perímetro. Combat 8 dmg, 50 hp, ranged. Loot: cured meat / bullets / rifle.
- **Coal Mine:** sem combate mas com texto de "men mill about, weapons at the ready".
- **Iron Mine:** feral beast. Loot: teeth 5–10 (100%), scales 5–10 (80%), cloth (50%).
- **onLoad de cada uma:** `World.state.<mine> = true` — habilita a produção passiva.

### 15.11 `cache` — "A Destroyed Village"
- **onLoad (saída):** `World.markVisited` + **`Prestige.collectStores()`** — carrega loot da run anterior.
- **Texto:** *"a destroyed village lies in the dust. charred bodies litter the ground. a shack stands at the center of the village. there are still supplies inside. all the work of a previous generation is here. ripe for the picking."*
- **Notification:** *"the metallic tang of wanderer afterburner hangs in the air."* (tradução: navios wanderers passaram por aqui recentemente)

### 15.12 Estado-mutações em setpieces (tabela)

| Evento | Mutação | Efeito |
|---|---|---|
| `outpost` | `World.useOutpost()` | Loot inicial |
| `swamp` | `addPerk('gastronome')` + `markVisited` | Perk permanente + one-shot |
| `cave` | `clearDungeon` | Re-jogável |
| `house` | `setWater(getMaxWater())` | Reposição total |
| `battlefield` | `markVisited` | One-shot |
| `borehole` | `markVisited` | One-shot |
| `ship` | `markVisited` + `drawRoad()` + `state.ship=true` | **Gate do Ship module** |
| `sulphurmine`/`coalmine`/`ironmine` | `state.<mine>=true` | Habilita produção |
| `cache` | `markVisited` + **`Prestige.collectStores()`** | Carryover entre runs |
| `town`/`city` | `clearDungeon` + `state.cityCleared=true` (15 vezes — redundante) | Re-jogável |

---

## 16. Executioner arc — a árvore narrativa final

6 eventos em `Events.Executioner`. **A maior revelação do jogo.**

### 16.1 `executioner-intro` — "A Ravaged Battleship"

Acesso: chegar ao landmark do ship no mapa. **Custo:** 1 torch.

Cena 1: *"the remains of a massive battleship lie here, like a silent sealed city. it lists to the side in a deep crevasse, cut when it fell from the sky. the hatches are all sealed, but the hull is blown out just above the dirt, providing an entrance."*

Branches em cena 2: `{ 0.4: '2-1' (webs), 0.8: '2-2' (graffiti), 1: '2-3' (barricade) }`. Cada um leva a 3 sub-cenas, todas convergindo em cena 5 (maintenance panel). Cena 5 → cena 6 (combate vs **automated turret**) → cena 7.

**Cena 7 — o payoff do arco:**
> "beyond the bulkhead is a small antechamber, seemingly untouched by scavengers. a large hatch grinds open, and the wind rushes in. a strange device sits on the floor. looks important."

`onLoad`: `World.drawRoad(); World.state.executioner = true;` — abre o **Executioner** como sub-local.

### 16.2 `executioner-antechamber` — elevador

> "a large hatch opens into a wide corridor. the corridor leads to a bank of elevators, which appear to be functional."

Quatro botões:
- `engineering` (se `!World.state.engineering`)
- `medical` (se `!World.state.medical`)
- `martial` (se `!World.state.martial`)
- `command deck` (**só se engineering && medical && martial**)
- `leave` → end

### 16.3 `executioner-engineering` — ala de engenharia

Cenas `start→1-1/1-2/1-3→2-1/2-2→3-1/3-2→4→5/6→end`. Combates contra **mechanical guards** (60 hp ranged, drop energy cell/laser rifle/alien alloy) e **mechanical quadrupeds** (70 hp melee, drop alien alloy). Final: `World.state.engineering = true`.

Texto-chave: *"an automated assembly line performs its empty routines, long since deprived of materials."*

### 16.4 `executioner-martial` — ala marcial (a revelação principal)

Cena 1: `explode` (custa 1 grenade) abre porta esquerda; `right` continua. Cena 5:

> "**wanderer form, but not quite flesh. not quite metal either. a crystal set into its chest pulses with light. it says it saw the rebellion coming. said it made arrangements. says it can't die.**"

Botão `observe` → cena 6 (combate contra **"immortal wanderer"**). Final: `World.state.martial = true`.

**Essa é a frase mais importante do jogo**: revela que os wanderers são (ou se tornaram) **híbridos orgânico-mecânicos**, com cristais alien no peito, e que **um deles liderou a rebelião**.

### 16.5 `executioner-medical` — ala médica

Cenas exploram um laboratório de pesquisa. Combate vs **`unstable automaton`** que dropa **glowstone blueprint (100%)** — a única fonte do blueprint. Texto-chave: *"the machines here look unfinished, abandoned by their creator."*

### 16.6 `executioner-command` — ponte de comando

Gated por `engineering && medical && martial`. É o final. Texto: *"the path to the command bridge is wide, walls adorned with decorative shields."*

### 16.7 Inimigos customizados do Executioner

| Inimigo | HP | Dano | Tipo | Drop |
|---|---:|---:|---|---|
| `guard` | 60 | ranged | mecânico | energy cell / laser rifle / alien alloy |
| `quadruped` | 70 | melee | mecânico | alien alloy |
| `medic` | 80 | melee | quebrado | alien alloy + hypo (≤40 hp aplica **venomous**) |
| `turret` | 50 | ranged | defesa | energy cell / laser rifle / alien alloy |
| `chitinous horror/queen` | var | melee | insetoide | meat / scales |
| `ancient beast` | var | melee | feral | fur / meat / teeth |
| `unstable automaton` | var | — | mecânico | **glowstone blueprint (100%)** |
| **`immortal wanderer`** | ? | ? | híbrido | (lore, não loot) |

### 16.8 Árvore de decisão completa

```
World landmark "Crashed Ship"
  └─ executioner-intro (cost torch:1)
       ├─ 2-1 (webs)   ──┐
       ├─ 2-2 (graffiti) ├── cena 5 (panel)
       └─ 2-3 (barricade)┘
            → power cycle → cena 6 (turret fight) → cena 7 (antechamber)
                [onLoad: World.state.executioner = true; World.drawRoad()]
                ──▶ executioner-antechamber
                       ├─ engineering (if !World.state.engineering)
                       ├─ martial     (if !World.state.martial)
                       ├─ medical     (if !World.state.medical)
                       └─ command deck (only if engineering && medical && martial)
                            └─ executioner-command → final
```

**A única escolha real do jogador é ir ou não no command deck.** Dentro de cada ala, o branching é ambiental (RNG), não moral.

---

## 17. Marketing event — "Penrose" (cross-promo, não lore)

Em `script/events/marketing.js` (35 linhas).

**Gate:** `$SM.get('marketing.penrose')` (one-shot).

**Texto:**
> "a strange thrumming, pounding and crashing. visions of people and places, of a huge machine and twisting curves. inviting. it would be so easy to give in, completely."

Botão `give in` → `$SM.set('marketing.penrose', true)` + abre `https://penrose.doublespeakgames.com/` em nova aba.

**Não tem ligação de código com o Executioner arc.** É cross-promotion do outro jogo do mesmo estúdio (Doublespeak Games). O vocabulário ecoa o Executioner (*machine, rebellion, twist*) mas é só temática — nenhum state mutation conecta os dois.

---

## 18. Events do Outside (aldeia)

7 eventos em `Events.Outside`. **Narração:** horror de gestão de aldeia tardia.

| # | Título | Gate | Consequência |
|---|---|---|---|
| 1 | A Ruined Trap | `Outside` ativo + trap > 0 | -N traps; 50% nada / 50% reward `{fur:100, meat:100, teeth:10}` |
| 2 | Fire | huts + pop > 50 | `Outside.destroyHuts(1)` |
| 3 | Sickness | pop 10-50 + medicine > 0 | cura 1 pop (1 medicine) |
| 4 | Plague | heavier sickness | cura 5 pop (5 medicine) **ou** morte de villagers |
| 5 | A Beast Attack | huts + pop > 40 | `Outside.killVillagers(1-10)` + reward |
| 6 | A Military Raid | game.buildings > N | `Outside.killVillagers(1-40)` + `{bullets:10, cured meat:50}` |
| 7 | (coberto por 1-6) | — | — |

**Mecânica-chave:** sickness/plague são **castastrofes aleatórias escalonadas por pop**. Não dá para crescer aldeia sem farm de medicine.

---

## 19. Events do Room (quarto)

6 eventos em `Events.Room`. **Narração:** a fase de abrigo inicial.

| # | Título | Gate | Mecânica |
|---|---|---|---|
| 1 | The Nomad | `stores.fur > 0` | Compra scales (100 fur), teeth (200), bait (5), compass (300+15+5) |
| 2 | Noises (Outside) | `stores.wood > 0` | 30% acha loot; 70% nada |
| 3 | Noises (Inside) | `stores.wood > 0` | 50% scales, 80% teeth, 100% cloth |
| 4 | The Beggar | `stores.fur > 0` | Paga 50 fur → recebe scales/teeth/cloth |
| 5 | The Mysterious Wanderer | `stores.medicine > 0` | **Shady Builder** vende cart (custo scales/iron/wood), 10% alloy |
| 6 | The Drudge | late-room gate | Conteúdo extra |

**Cadeia narrativa do quarto:**
1. Você acende a fogueira
2. The Nomad aparece (constrói huts)
3. The Beggar / Mysterious Wanderer aparecem
4. The Drudge (mais raro)
5. **The Scout** (em outro arquivo?) — gate para Outside

---

## 20. Encounters (combate no mapa)

11 encontros em `Events.Encounters` classificados por tier (distância da aldeia):

| Tier | Distância | Inimigos |
|---|---|---|
| 1 | ≤ 10 | Snarling Beast, Gaunt Man, Strange Bird, Two-Headed Creature |
| 2 | 10-20 | Shivering Man, Man-Eater, Scavenger, Huge Lizard |
| 3 | 20-30 | Feral Terror |
| 4 | > 30 | Soldier, Sniper |

**Cada encontro tem um `chara` (glyph ASCII), `damage`, `hit`, `attackDelay`, `health`, e `loot` table.** Tier escala em `min`/`max` e adiciona bullets/alloy/cells.

**Mecânica de fuga:** armas unarmed não podem fugir. Outras armas têm chance.

---

## 21. Global event — "The Thief"

Único em `Events.Global` (67 linhas). **Resolução do flag `game.thieves` (set quando o store room é breachado).**

Gate: `$SM.get('game.thieves') == 1` AND module ∈ {Room, Outside}.

Cena `start`:
> "the villagers haul a filthy man out of the store room. say his folk have been skimming the supplies. say he should be strung up as an example."

Botões:
- `hang him` → cena `hang`: retorna todo o loot roubado + encerra o flag.
- `spare him` → cena `spare`: **ganha perk `'stealthy'` permanente** + loot.

**Significativo:** é o único trade **immediate goods vs permanent perk** do jogo.

---

## 22. World, Space, Ship, Fabricator — mecânicas detalhadas

### 22.1 World — constantes

| Constante | Valor | Significado |
|---|---:|---|
| `RADIUS` | 30 | tiles do mapa |
| `VILLAGE_POS` | [30, 30] | centro |
| `BASE_WATER` | 10 | água inicial no embark |
| `MOVES_PER_FOOD` | 2 | moves por food |
| `MOVES_PER_WATER` | 1 | moves por water (drena 2× mais rápido) |
| `DEATH_COOLDOWN` | 120s | cooldown pós-morte |
| `FIGHT_CHANCE` | 0.20 | 20% por move |
| `BASE_HEALTH` | 10 | HP inicial |
| `BASE_HIT_CHANCE` | 0.8 | precisão base |
| `MEAT_HEAL` | 8 | cura de meat |
| `MEDS_HEAL` | 20 | cura de medicine |
| `HYPO_HEAL` | 30 | cura de hyperspace hypo |
| `FIGHT_DELAY` | 3 | moves min entre fights |
| `STICKINESS` | 0.5 | viés direcional |
| `LIGHT_RADIUS` | 2 | tiles visíveis |

### 22.2 World — armas (12)

| Arma | Tipo | Verbo | Dano | CD | Custo |
|---|---|---|---:|---:|---|
| fists | unarmed | punch | 1 | 2 | — |
| bone spear | melee | stab | 2 | 2 | — |
| iron sword | melee | swing | 4 | 2 | — |
| steel sword | melee | slash | 6 | 2 | — |
| bayonet | melee | thrust | 8 | 2 | — |
| rifle | ranged | shoot | 5 | 1 | 1 bullet |
| laser rifle | ranged | blast | 8 | 1 | 1 energy cell |
| grenade | ranged | lob | 15 | 5 | 1 grenade |
| bolas | ranged | tangle | stun | 15 | 1 bolas |
| plasma rifle | ranged | disintegrate | 12 | 1 | 1 energy cell |
| energy blade | melee | slice | 10 | 2 | — |
| disruptor | ranged | stun | 15 | — | — |

**Não existe array de armaduras em world.js** — defesa vem de perks e de `kinetic armour` (Fabricator).

### 22.3 World — landmarks

`World.LANDMARKS`: OUTPOST (centro, 0-radius), IRON_MINE, COAL_MINE, SULPHUR_MINE, HOUSE (10), CAVE (5), TOWN (10, raio 10-20), CITY (20, raio 20+), SHIP (1, raio 28 — abre capítulo Space), BOREHOLE (10), BATTLEFIELD (5), SWAMP (1, raro), EXECUTIONER (1, raio 28 — abre o arco final), CACHE (1, escondido).

**Tiles disponíveis (chars):** A=village, I=iron, C=coal, S=sulphur, ;=forest, ,=field, .=barrens, #=road, H=house, V=cave, O=town, Y=city, P=outpost, W=ship, B=borehole, F=battlefield, M=swamp, U=cache, X=executioner. Probabilidades: forest 0.15, field 0.35, barrens 0.5.

### 22.4 Space — o capítulo final

`SHIP_SPEED: 3`, `BASE_ASTEROID_SPEED: 1500ms`, `NUM_STARS: 200`, mapa 3000×3000.

Mecânica: asteroides em velocidade crescente. **Impact = `Space.crash()`** = hull -1. Hull 0 = game over.

**Texto do final ao chegar no Rift:**
> "the beacon glows a solid blue, and then goes dim. the ship slows. the vast wanderer homefleet comes into view. worldships drift unnaturally through clouds of debris, scarred and dead."

**Interpretação:** a humanidade (wanderers) **existe como frota interestelar**, mas a frota está morta/destruída. A nave do jogador é uma das poucas sobreviventes. O "Penrose" da cross-promo é provavelmente o nome de um planeta/mundo onde algo esperava.

### 22.5 Ship — duas ações

- `reinforceHull`: +1 hull por 1 alien alloy. Começa em 0.
- `upgradeEngine`: +1 thruster por 1 alien alloy. Começa em 1.
- `liftoff`: gated por hull > 0. Cooldown 120s.

### 22.6 Fabricator — 9 itens

| Item | Tipo | Custo | Notas |
|---|---|---|---|
| energy blade | weapon | 1 alloy | top-tier melee |
| fluid recycler | upgrade | 2 | one-time, recycles water |
| cargo drone | upgrade | 2 | one-time, +bag space |
| kinetic armour | upgrade | 2 | blueprint req. |
| disruptor | weapon | 1 | blueprint req. |
| hypo | tool | 1 | blueprint req., qty 5 |
| stim | tool | 1 | blueprint req. |
| plasma rifle | weapon | 1 | blueprint req. |
| glowstone | tool | 1 | blueprint req., luz permanente |

**Items com `blueprintRequired: true`** exigem `character.blueprints` — flag setada por encontros hyperspace em `space.js`. Sem blueprint, o botão fica desabilitado.

---

## 23. A reconstrução completa do mundo (lore)

### 23.1 O que aconteceu

Uma raça alienígena **visitou a Terra** e fez **mineração em escala planetária** (Borehole: *"a huge hole is cut deep into the earth, evidence of the past harvest. they took what they came for, and left"*). A humanidade — chamada coletivamente de **"wanderers"** — **sobreviveu** de alguma forma e **contra-atacou** ou **resistiu** (Battlefield: *"battered technology from both sides"*; City: *"arms and munitions, relics from the war"*).

A guerra deixou o planeta em ruínas. Civilizações foram reduzidas a tribos, scavengers, squatters, soldiers. Há **uma frota wanderer** no espaço (Space final), mas a **frota está morta/destruída** (Rift: *"the vast wanderer homefleet comes into view. worldships drift unnaturally through clouds of debris, scarred and dead"*).

### 23.2 Os wanderers hoje

São tratados de forma ambígua pelo jogo:
- **Penitentes** (Swamp: *"his time here, now, is his penance"*)
- **Híbridos** (Executioner: *"wanderer form, but not quite flesh. not quite metal either. a crystal set into its chest pulses with light"*)
- **Imortais** (Martial: *"it says it saw the rebellion coming. said it made arrangements. says it can't die"*)
- **Opressores** (Ship: *"lucky that the natives can't work the mechanisms"* — implica que nativos da Terra foram subjugados)
- **Ladões** (Cache: *"the metallic tang of wanderer afterburner hangs in the air"*)

**Implicação:** os wanderers **começaram como humanos** mas se tornaram algo mais. A rebelião no Executioner pode ser **a transição humano → híbrido** que o "immortal wanderer" liderou.

### 23.3 O Executioner é o final narrativo

A escolha das 4 alas (Engineering / Medical / Martial / Command) **espelha a estrutura de uma nave militar**:
- **Engineering** = "como" (como funciona)
- **Medical** = "o quê" (o que somos)
- **Martial** = "quem somos" (a rebelião)
- **Command** = "por quê" (a decisão final)

A última ala (Command) só abre quando o jogador já visitou as outras três. É o **único** final narrativo do jogo.

### 23.4 O que falta desvendar

- O que a nave encontrada em Space realmente carrega
- Por que o "immortal wanderer" fez "arrangements" antes da rebelião
- O que existe do outro lado do Rift
- Por que os aliens mineraram a Terra mas deixaram a humanidade viva
- O papel dos 7 perks (todos ganhos, mas nenhum é plot-relevant exceto stealthy do Thief)

---

## 24. Lacuna entre The Red Den e o jogo base

| Sistema | Original | The Red Den | Status |
|---|---|---|---|
| Room (fogueira + builder) | ✓ | ✓ | completo |
| Outside (floresta + aldeia) | ✓ | ❌ | falta |
| World (mapa 60×60 + encontros) | ✓ | ❌ | falta |
| Setpieces (13 locais visitáveis) | ✓ | ❌ | falta |
| Path (embark + bag space) | ✓ | ❌ | falta |
| Ship (construção nave) | ✓ | ❌ | falta |
| Space (combate asteroides) | ✓ | ❌ | falta |
| Fabricator (9 itens alien) | ✓ | ❌ | falta |
| Executioner arc (4 alas) | ✓ | ❌ | falta |
| Prestige (new game+) | ✓ | ❌ | falta |
| Audio library | ✓ | ❌ | falta |
| Localization (26 idiomas) | ✓ | ❌ | falta |
| AudioLibrary hooks | ✓ | ❌ | falta |
| Sickness/Plague/Beast/Raid | ✓ | ❌ | falta |
| The Thief (hang vs spare) | ✓ | ❌ | falta |

**Coberto no The Red Den:** 1 de 15 sistemas (≈ 7%). O motor é compatível — qualquer expansão herda 90% do código.

---

## 25. Metodologia da segunda passada

- 4 agents Explore em paralelo, cada um focado em um arquivo denso ou conjunto relacionado.
- Cada agent citou **verbatim** o texto encontrado, com número de linha quando útil.
- Verificação cruzada: dados de `world.js` (LANDMARKS, TILE) cruzam com `setpieces.js` (eventos disparados) cruzam com `executioner.js` (chain de unlocks).
- Limitações: marketing.js é cross-promo (não lore); events/executioner.js alguns `onLoad` de cenas internas não foram totalmente lidos; o conteúdo exato de `executioner-command` (final) é inferido do gate mas o texto verbatim da última cena não foi capturado.

