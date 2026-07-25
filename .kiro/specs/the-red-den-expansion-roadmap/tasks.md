# Implementation Plan: Roadmap de Expansão de The Red Den
#[[file:requirements.md]]
#[[file:design.md]]

## Overview

O plano entrega a expansão em milestones estritamente bloqueados por quality gates. A Foundation primeiro torna `nsfw-game/` autônomo de forma aditiva, estabiliza runtime, persistência e testes, e só então autoriza o arquivamento manifest-driven em `_legacy/`. Python 3.13 permanece a linguagem da automação de inventário, servidor, empacotamento, gates e rollback; o runtime do jogo permanece JavaScript global/jQuery. As etapas seguintes implementam District, World, encounters/setpieces, Final Arc e Release Readiness sem deixar componentes órfãos.

## Tasks

- [x] 1. Preparar o desacoplamento aditivo de `nsfw-game/`
  - [x] 1.1 Implementar inventário completo das dependências do projeto pai
    - Criar tooling Python em `nsfw-game/tools/` para enumerar cada item raiz e referências de runtime, testes, servidor, packaging, configuração e documentação mantida que saiam de `nsfw-game/`.
    - Registrar imports/URLs `../`, consumidor, hash, licença quando aplicável e substituição proposta; classificar cada item como `workspace-required`, `nsfw-runtime`, `development-reference` ou `legacy-only`.
    - Fixar `.git`, `.gitignore`, `.kiro`, `nsfw-game/` e infraestrutura ativa em allowlist não movível.
    - _Requisitos: 14.1, 14.2, 14.4, 14.11, 14.13_

  - [x] 1.2 Vendorizar dependências e referências ainda necessárias
    - Copiar para `nsfw-game/vendor/`, com licença e hash, `jquery.min.js`, `jquery.color-2.1.2.min.js`, `base64.js` e qualquer outra dependência runtime comprovada pelo inventário.
    - Copiar referências de desenvolvimento ainda consumidas para uma área local antes de atualizar seus consumidores, sem remover a fonte nesta etapa.
    - _Requisitos: 10.1, 10.6, 14.3, 14.4, 14.13_

  - [x] 1.3 Trocar o runtime para caminhos exclusivamente locais
    - Atualizar `nsfw-game/index.html` e carregamentos dinâmicos para usar somente assets sob a raiz standalone, preservando ordem e comportamento dos scripts.
    - Fazer a auditoria de startup identificar paths ausentes e requests acima da raiz como falhas bloqueantes.
    - _Requisitos: 10.2–10.4, 10.6, 14.4, 14.6_

  - [x] 1.4 Atualizar ferramentas e consumidores para operação standalone
    - Implementar servidor estático Python com `nsfw-game/` como served root e adaptar runner Node, Playwright, packaging e harnesses para essa raiz.
    - Atualizar configurações e documentação mantida para paths locais; rejeitar referências ativas ao pai ou a `_legacy/`.
    - _Requisitos: 10.4, 10.7, 14.5, 14.13, 14.14_

  - [x] 1.5 Implementar o gate standalone/offline pré-arquivo
    - Automatizar runner Node, browser, build de pacote, asset crawl, captura de requests, bloqueio de rede e validação offline a partir de `nsfw-game/`.
    - Persistir comandos, contagens, assets ausentes, defects e decisão; impedir qualquer criação/população de `_legacy/` enquanto a evidência não for PASS.
    - _Requisitos: 2.3–2.5, 10.2–10.4, 10.6, 12.1, 12.9, 14.6, 14.7, 14.11_
  - [x] 1.6 Escrever teste baseado na Property 19: Segurança da classificação e preservação
    - Gerar inventários e move lists variados e provar que apenas `legacy-only` pode ser movido, excluindo caminhos protegidos e consumidores ativos.
    - **Property 19: Segurança da classificação e preservação**
    - **Valida: Requisitos 14.1, 14.2, 14.8, 14.13**

  - [x] 1.7 Escrever teste baseado na Property 20: Bloqueio do arquivamento pelo standalone
    - Gerar evidências não-PASS e provar que o arquivador não cria `_legacy/` nem move caminhos.
    - **Property 20: Bloqueio do arquivamento pelo standalone**
    - **Valida: Requisitos 14.6, 14.7, 14.8**

  - [x] 1.8 Implementar arquivador manifest-driven e rollback
    - Criar comando Python que valide hashes/precondições, consuma apenas a move list aprovada após PASS e aborte sem movimento diante de divergência.
    - Gerar plano inverso com caminhos, hashes, ordem, resultados e decisão de gate; nunca usar `_legacy/` como dependência ativa.
    - _Requisitos: 14.7, 14.8, 14.11, 14.12, 14.14_

  - [x] 1.9 Escrever teste baseado na Property 21: Reversibilidade do arquivamento
    - Gerar manifestos válidos em árvores temporárias e provar que mover seguido de rollback restaura caminhos e hashes originais.
    - **Property 21: Reversibilidade do arquivamento**
    - **Valida: Requisitos 14.10, 14.11, 14.12**

- [x] 2. Estabilizar Foundation, persistência e infraestrutura de domínio
  - [x] 2.1 Consolidar dependências, locks e baseline automatizado
    - Selecionar um único lockfile, fixar versões exatas e integrar comandos reproduzíveis para Node, `fast-check`, Playwright e tooling Python.
    - Reexecutar e registrar baseline sem reduzir as 291 asserções Node e 46 browser documentadas; atribuir T-008 à Foundation/G0.
    - _Requisitos: 2.2, 2.5, 2.6, 12.1, 12.2_

  - [x] 2.2 Implementar registries e validadores de conteúdo/localização
    - Carregar Den e Parlour no runner e validar IDs, scopes, custos, imagens, probabilidades, destinos e contratos `init/onArrival/dispose`.
    - Fazer cada evento novo entrar automaticamente na validação de transições; atribuir T-010 à Foundation/G0 e cobrir regressões de comportamentos estabelecidos.
    - _Requisitos: 1.1–1.8, 2.2, 2.6, 12.3, 12.4_

  - [x] 2.3 Implementar scheduler idempotente, relógio e RNG injetáveis
    - Unificar timers por chave, restaurar timestamps sem fan-out e disponibilizar adapters determinísticos para renda, eventos e cooldowns.
    - _Requisitos: 2.2, 3.5, 3.10, 6.6, 12.5_

  - [x] 2.4 Implementar StateGateway, schema e migração transacional
    - Remover avaliação dinâmica de paths; introduzir `meta.schemaVersion`, defaults documentados e migrations contíguas.
    - Migrar `warmRoomState` para `redDenState` somente após commit/read-back válido, preservar fonte em falha e tornar import/export transacional e recuperável; atribuir T-009 ao G0.
    - _Requisitos: 2.2, 2.6, 9.1–9.10, 12.8_

  - [x] 2.5 Corrigir progressão, estados vazios e layout-base de Den/Parlour
    - Alinhar unlock do Parlour ao gate documentado, impedir init/handlers duplicados e corrigir IDs/seletores globais.
    - Implementar viewport meta e responsividade mínima nos três viewports, reposicionar `light candles` e adicionar o empty state condicional do Parlour; atribuir T-005, T-006 e T-007 à Foundation/G0.
    - _Requisitos: 1.2, 1.3, 1.8, 2.6, 11.1–11.7, 12.4, 12.10_

  - [x] 2.6 Escrever teste baseado na Property 10: Terminalidade de cena
    - Gerar eventos registrados e verificar que cada botão termina ou alcança cena existente e que probabilidades cobrem `[0,1)` sem lacunas.
    - **Property 10: Terminalidade de cena**
    - **Valida: Requisitos 7.3, 12.3**

  - [x] 2.7 Escrever teste baseado na Property 15: Round-trip de save
    - Gerar estados válidos e comparar semanticamente o estado após encode/decode.
    - **Property 15: Round-trip de save**
    - **Valida: Requisito 9.9**

  - [x] 2.8 Escrever teste baseado na Property 16: Migração preservadora
    - Gerar fixtures suportados e verificar preservação de Den, Parlour, stores, perks, buildings e config.
    - **Property 16: Migração preservadora**
    - **Valida: Requisitos 9.2, 9.6, 9.10**

  - [x] 2.9 Escrever teste baseado na Property 17: Inicialização única
    - Gerar sequências de reload, travel e init e verificar uma instância por localização e timer key.
    - **Property 17: Inicialização única**
    - **Valida: Requisito 12.4**

  - [x] 2.10 Escrever teste baseado na Property 18: Bloqueio de milestone
    - Gerar resultados, blockers e artefatos ausentes e provar que apenas PASS completo libera o milestone seguinte.
    - **Property 18: Bloqueio de milestone**
    - **Valida: Requisitos 2.3, 2.4, 12.12**

  - [x] 2.11 Integrar o avaliador e registro reutilizável de quality gates
    - Persistir milestone, comandos, ambiente, contagens, seeds/contraexemplos, defects, artefatos e decisão; reabrir o gate afetado quando surgir blocker posterior e encaminhar nova dívida crítica ao próximo gate.
    - Automatizar no G0 save vazio→Parlour, reload sem renda duplicada, import inválido, migração legada, transições de cenas e viewports.
    - _Requisitos: 2.3–2.7, 12.1–12.4, 12.8, 12.11–12.14_

- [x] 3. Concluir o gate de arquivamento e liberar a Foundation
  - [x] 3.1 Executar e registrar o gate completo pré-arquivo
    - Rodar Node, propriedades, Playwright, packaging, standalone/offline, asset crawl e auditoria de referências após todas as correções da Foundation.
    - Registrar comandos, ambiente, contagens, defects, manifesto e decisão; manter o arquivamento bloqueado em qualquer falha, request externo, acesso ao pai ou asset ausente.
    - _Requisitos: 2.3–2.5, 12.1, 12.2, 12.9, 14.6, 14.7, 14.11_

  - [x] 3.2 Mover somente conteúdo `legacy-only` após PASS standalone
    - Criar/popular `_legacy/` somente depois do PASS de 3.1 e executar o arquivador exclusivamente sobre a move list aprovada.
    - Preservar itens protegidos e registrar origem, destino e hash de cada item movido.
    - _Requisitos: 14.2, 14.7, 14.8, 14.11, 14.13_

  - [x] 3.3 Ignorar o diretório de legado na raiz
    - Adicionar exatamente `/_legacy/` ao `.gitignore` após o arquivamento aprovado, preservando as regras existentes.
    - _Requisitos: 14.2, 14.9_

  - [x] 3.4 Verificar a árvore pós-arquivo e aplicar rollback em falha
    - Repetir toda a regressão a partir do workspace preservado e de `nsfw-game/`; auditar ausência de dependências do pai e de `_legacy/`.
    - Em sucesso, registrar evidência pós-arquivo, validar estruturalmente paths/hashes do plano inverso e provar move+rollback somente em fixture ou cópia temporária.
    - Em falha na árvore real, executar o rollback real na ordem inversa, validar restauração de paths/hashes e manter G0 em FAIL.
    - _Requisitos: 10.1–10.4, 10.6, 12.1, 12.9, 14.10–14.14_

- [x] 4. Checkpoint G0 — autorizar o District somente após PASS auditável
  - Executar a suíte canônica Foundation/G0, incluindo Node, Properties 10 e 15–21, Python, Playwright, packaging, standalone/offline, asset crawl, auditoria de referências e regressão pós-arquivo.
  - Registrar comandos, executáveis/versões, contagens, seeds/contraexemplos, artefatos, zero falhas, zero blockers e `gates.G0.decision=PASS` em `gate-evidence/quality-gates.json`.
  - Manter o District bloqueado enquanto qualquer check estiver ausente ou em FAIL; reabrir G0 se surgir blocker posterior relacionado à Foundation.
  - _Requisitos: 2.3–2.5, 12.1, 12.2, 12.9, 12.12–12.14, 14.10–14.14_
- [x] 5. Implementar District e economia populacional
  - [x] 5.1 Implementar Game Coordinator e registries extensíveis
    - Coordenar transições, Shared_Resources, estado e locks de milestone, preservando Den/Parlour e preparando District/World.
    - _Requisitos: 1.1–1.4, 2.1, 2.3, 2.4_

  - [x] 5.2 Criar módulo, unlock e interface do District
    - Adicionar `script/district.js`, conteúdo/CSS da terceira localização, gate one-shot e painel com população, capacidade, assignments e taxas.
    - Integrar navegação, persistência e lifecycle idempotentes; atribuir T-001 ao Milestone District.
    - _Requisitos: 2.6, 3.1–3.3, 3.8–3.10, 12.4_

  - [x] 5.3 Implementar população, jobs, buildings, thresholds e perdas em incrementos verificáveis
    - [x] 5.3.1 Implementar o modelo populacional e invariantes de assign/unassign, preservando `assigned + unassigned = population` e limites não negativos.
    - [x] 5.3.2 Implementar buildings e aumento de capacidade com custos, persistência e limites documentados.
    - [x] 5.3.3 Implementar thresholds e unlocks, incluindo o threshold zero, sem disparos duplicados.
    - [x] 5.3.4 Implementar defesa, perdas populacionais e redução determinística de assignments.
    - Reutilizar o padrão Outside-equivalent de T-013 sem copiar texto do jogo-base; cada incremento deve possuir teste unitário específico antes do checkbox ser concluído.
    - _Requisitos: 2.6, 3.2–3.4, 3.6–3.9, 12.5_

  - [x] 5.4 Integrar produção temporal e persistência do District
    - Conectar jobs aos quatro Shared_Resources, scheduler idempotente e catch-up por timestamps persistidos.
    - _Requisitos: 1.4, 3.5, 3.10, 12.5_

  - [x] 5.5 Adicionar conteúdo District e uso coerente dos retratos
    - Criar eventos de produção, trade, defesa, perda e preparação na Narrative_Voice, usando somente portraits mapeados e scopes corretos.
    - Adicionar os eventos de retratos remanescentes de T-002 sem ampliar o Portrait_Set.
    - _Requisitos: 1.5–1.8, 2.6, 3.7, 3.8, 7.10, 12.3_

  - [x] 5.6 Escrever teste baseado na Property 1: Conservação populacional
    - Gerar estados e sequências assign/unassign/load/perda, verificando `assigned + unassigned = population`.
    - **Property 1: Conservação populacional**
    - **Valida: Requisitos 3.4, 3.6, 3.7**

  - [x] 5.7 Escrever teste baseado na Property 3: Idempotência da renda
    - Verificar que duas coletas no mesmo timestamp equivalem a uma.
    - **Property 3: Idempotência da renda**
    - **Valida: Requisitos 3.5, 12.5**

  - [x] 5.8 Escrever teste baseado na Property 4: Independência do chunking temporal
    - Gerar `t0 ≤ t1 ≤ t2` e comparar coleta fragmentada com coleta única pelos mesmos ticks.
    - **Property 4: Independência do chunking temporal**
    - **Valida: Requisitos 3.5, 3.10**

  - [x] 5.9 Escrever testes unitários e browser do District
    - Cobrir unlock, reload, navegação, bounds, thresholds, produção, perdas, scopes, regressões de Den/Parlour e os três viewports.
    - _Requisitos: 1.8, 3.1–3.10, 11.7, 12.3–12.5, 12.10_

- [x] 6. Checkpoint G1 — autorizar World somente após PASS auditável
  - Executar a suíte canônica completa mais testes unitários, propriedades, browser e regressões do District nos três viewports.
  - Registrar comandos, contagens, seeds, artefatos, zero falhas, zero blockers e `gates.G1.decision=PASS`; comprovar população, assignments, produção, perdas, persistência e regressões Den/Parlour.
  - Manter World bloqueado até o PASS e reabrir G1 diante de blocker posterior relacionado ao District.
  - _Requisitos: 2.3–2.5, 3.1–3.10, 11.7, 12.1, 12.3–12.5, 12.10, 12.12–12.14_

- [x] 7. Implementar expedições e World Map persistente
  - [x] 7.1 Implementar seleção e validação de loadout
    - Calcular peso/capacidade, faltas e excessos sem mutação; manter embarque indisponível com razões explícitas.
    - _Requisitos: 4.1–4.3, 4.5, 4.10_

  - [x] 7.2 Implementar transações de embarque, retorno e derrota
    - Transferir stores↔inventário atomicamente, integrar equipamentos/recompensas e separar retorno bem-sucedido de derrota e retorno à safe location.
    - No G2, cobrir em Node somente o contrato de domínio `Expedition` para derrota; a derrota e o loot públicos via `Encounter` pertencem à Task 9/G3.
    - _Requisitos: 4.4, 4.6–4.10, 9.10_

  - [x] 7.3 Implementar mapa seedado, versionado e recuperável em incrementos verificáveis
    - [x] 7.3.1 Definir PRNG, seed, versão e contrato de compatibilidade do gerador.
    - [x] 7.3.2 Gerar o mapa 41×41 com home, terrenos, hazards e limites válidos.
    - [x] 7.3.3 Posicionar landmarks e pré-requisitos de progressão deterministicamente.
    - [x] 7.3.4 Implementar validador de rota obrigatória e fallback determinístico para mapas inválidos.
    - Implementar o port de World Map de T-013 de forma retematizada; cada incremento deve possuir teste unitário ou property correspondente.
    - _Requisitos: 2.6, 5.1, 5.2, 5.9, 12.6_

  - [x] 7.4 Implementar movimento, visibilidade, landmarks e safe return
    - Aplicar movimento ortogonal atômico, custo de wine, bloqueios sem consumo, visibility radius 2 e safe return persistente.
    - Exibir cleared outcomes de landmarks one-shot em revisitas.
    - No G2, `setpiece-offered` é apenas placeholder; o safe-refuge aceita 5.8 por seu outcome `cleared` com `replay: false`, sem iniciar setpieces.
    - _Requisitos: 5.3–5.5, 5.7–5.8, 12.6_

  - [x] 7.5 Integrar UI, reidratação e coordenação do World em incrementos verificáveis
    - [x] 7.5.1 Implementar o adapter de renderização do mapa, status e controles sem acoplamento ao domínio.
    - [x] 7.5.2 Reidratar position, revealed, visited, cleared e expedition após reload com validação de schema.
    - [x] 7.5.3 Integrar inputs e lifecycle idempotentes, impedindo handlers e ações duplicadas.
    - Cada incremento deve ter teste de integração próprio antes da conclusão do item pai.
    - _Requisitos: 4.1–4.10, 5.1–5.5, 5.7–5.8, 11.1–11.7_

  - [x] 7.6 Escrever teste baseado na Property 5: Conservação de embarque
    - Gerar loadouts válidos e comparar a redução de stores com o incremento do inventário; verificar o fluxo inverso no retorno seguro.
    - **Property 5: Conservação de embarque**
    - **Valida: Requisitos 4.4, 4.6**

  - [x] 7.7 Escrever teste baseado na Property 7: Determinismo do mapa
    - Gerar seeds, versões e regras e verificar igualdade de mapa, landmarks e rotas para entradas iguais.
    - **Property 7: Determinismo do mapa**
    - **Valida: Requisitos 5.1, 5.2, 12.6**

  - [x] 7.8 Escrever teste baseado na Property 8: Segurança espacial
    - Gerar movimentos aceitos e verificar posição e revealed dentro dos limites.
    - **Property 8: Segurança espacial**
    - **Valida: Requisitos 5.3, 5.5**

  - [x] 7.9 Escrever teste baseado na Property 9: Progressão recuperável
    - Amostrar mapas aceitos e verificar rota home→pré-requisitos→gate final sem loot aleatório obrigatório.
    - **Property 9: Progressão recuperável**
    - **Valida: Requisito 5.9**

  - [x] 7.10 Escrever testes de integração de expedição e mapa
    - Automatizar embarcar→mover→revelar→reload→landmark→retornar e, em Node, o contrato de domínio `Expedition` para derrota, sem apresentação pública de `Encounter` ou loot; incluir fixtures, tamanho de save e viewports.
    - _Requisitos: 4.1–4.10, 5.1–5.5, 5.7–5.9, 9.10, 12.6, 12.10_

- [x] 8. Checkpoint G2 — autorizar Encounters somente após PASS auditável
  - Executar a suíte canônica completa mais jornadas públicas de embarque, movimento, visibilidade, reload, landmark e retorno nos viewports definidos; validar em Node o contrato de domínio `Expedition` para derrota, sem exigir derrota ou loot públicos via `Encounter`.
  - Registrar comandos, contagens, seeds, artefatos, zero falhas, zero blockers e `gates.G2.decision=PASS`; comprovar rota recuperável, persistência, ausência de consumo em ações rejeitadas e o aceite de 5.8 pelo safe-refuge com outcome `cleared` e `replay: false`. `setpiece-offered` permanece placeholder no G2.
  - Manter Encounters bloqueado até o PASS e reabrir G2 diante de blocker posterior relacionado a Expedition/World.
  - _Requisitos: 2.3–2.5, 4.1–4.10, 5.1–5.5, 5.7–5.9, 12.1, 12.6, 12.10–12.14_
- [x] 9. Implementar encounters, combate e setpieces
  - [x] 9.1 Implementar registry e seleção de encounters por tier
    - Criar `script/events/encounters.js` com triggers, elegibilidade, três tiers de ameaça/recompensa crescentes e resoluções fight/flight/social com custos, condições e consequências visíveis.
    - Integrar seleção determinística por scope/tier/bioma e atribuir T-003 ao Milestone Encounters.
    - _Requisitos: 2.6, 6.1, 6.2, 6.9–6.11, 12.7_

  - [x] 9.2 Implementar combate determinístico em incrementos verificáveis
    - [x] 9.2.1 Implementar state machine e fases exclusivas com HP inicial positivo e estados terminais irreversíveis.
    - [x] 9.2.2 Implementar dano, mitigação, supplies e cura sem depender do DOM.
    - [x] 9.2.3 Implementar cooldowns, elegibilidade de ações e rejeição sem efeito.
    - [x] 9.2.4 Implementar fuga, vitória, derrota e encaminhamento à safe location.
    - [x] 9.2.5 Implementar nonces, resolução única e `reward-once` para impedir duplicação.
    - Cada incremento deve possuir teste unitário determinístico antes da conclusão do item pai.
    - _Requisitos: 4.7–4.9, 6.3–6.9, 6.12, 12.7_

  - [x] 9.3 Integrar apresentação e persistência de encounters
    - Renderizar todas as resoluções disponíveis, custos, eligibility, HP e cooldowns; coordenar retorno ao World, reload seguro, loot cheio e consequências atômicas.
    - _Requisitos: 6.2–6.10, 11.1–11.7, 12.7, 12.11_

  - [x] 9.4 Implementar setpieces e registries em incrementos verificáveis
    - [x] 9.4.1 Implementar registry, schema, validação de cenas/custos/assets e contrato one-shot/repeatable.
    - [x] 9.4.2 Implementar os setpieces early de refúgio e recurso.
    - [x] 9.4.3 Implementar os setpieces mid hostil e social.
    - [x] 9.4.4 Implementar os setpieces late de lore e gate final.
    - Distribuir os seis tipos pela progressão; usar pelo menos três cenas salvo o refúgio documentado; exibir custos antes da escolha e bloquear escolhas sem recursos.
    - Preservar a Lantern House como exceção pública imediata de safe-refuge aceita pelo G2: ativar e persistir o retorno seguro sem abrir painel narrativo, mantendo revisita `cleared` com `replay: false`; suas cenas curtas documentam o contrato de registry, não uma jornada pública adicional.
    - Substituir o placeholder `setpiece-offered` pela oferta pública de setpiece nos demais landmarks; a Task 9/G3 aceita 5.6 e revalida 5.8 pelo contrato one-shot/repeatable e seus outcomes persistidos.
    - Aplicar Narrative_Voice, portraits mapeados e T-004; cada incremento deve possuir validação narrativa, de assets e de transições.
    - _Requisitos: 1.5–1.7, 2.6, 5.6, 5.8, 7.1–7.5, 7.9, 7.10_

  - [x] 9.5 Implementar estado one-shot/repeatable e progressão narrativa dos setpieces
    - Persistir unlock/completion antes do retorno ao mapa, oferecer cleared outcome e aplicar reset/cooldown documentado.
    - Conectar as revelações ao Final Arc sem regressão de flags e sem outcome aleatório irrecuperável.
    - _Requisitos: 5.2, 5.7–5.9, 7.6–7.9, 9.10_

  - [x] 9.6 Escrever teste baseado na Property 2: Limites econômicos
    - Gerar custos e perdas de District, expedição, combate e escolhas para provar não negatividade de stores, população, assignments, HP e inventário.
    - **Property 2: Limites econômicos**
    - **Valida: Requisitos 3.7, 4.10, 6.4, 6.5, 7.5**

  - [x] 9.7 Escrever teste baseado na Property 6: Rejeição sem efeito
    - Gerar embarques, movimentos, escolhas e ações inválidas e comparar snapshots antes/depois.
    - **Property 6: Rejeição sem efeito**
    - **Valida: Requisitos 4.3, 4.5, 5.4, 6.6, 7.5**

  - [x] 9.8 Escrever teste baseado na Property 11: Resolução única de combate
    - Gerar sequências com nonces repetidos e comparar HP, inventário, cooldowns e rewards após remover duplicatas.
    - **Property 11: Resolução única de combate**
    - **Valida: Requisitos 6.7, 6.12**

  - [x] 9.9 Escrever teste baseado na Property 12: Exclusão de fases
    - Gerar sequências de combate e provar fase única e impossibilidade de retorno de estado terminal para ACTIVE.
    - **Property 12: Exclusão de fases**
    - **Valida: Requisitos 6.7, 6.8**

  - [x] 9.10 Escrever testes de integração de encounters e setpieces
    - Cobrir fight/flee/social, cooldown, vitória, derrota, loot, reload, três tiers, seis tipos de landmark, one-shot/repeatable, imagens e cenas; este é o primeiro aceite público/browser de derrota e loot via `Encounter`.
    - _Requisitos: 5.6–5.8, 6.1–6.12, 7.1–7.10, 12.3, 12.7_

  - [x] 9.11 Consolidar contratos canônicos persistidos antes do G3
    - [x] 9.11.1 Fixar ownership e shape canônico de encounter, combate, reward, pending loot, completion, flags e unlocks, mantendo schema 3 enquanto os campos persistidos atuais forem reutilizados.
    - [x] 9.11.2 Implementar no `CombatService` canonicalização conservadora e idempotente de estado persistido, preservando campos desconhecidos e rejeitando definições/rewards contraditórios sem mutar a origem.
    - [x] 9.11.3 Centralizar no `ExpeditionService` cálculo de peso, capacidade, `requiredFreeWeight` e simulação atômica de descarte mais claim.
    - [x] 9.11.4 Tornar explícita a proveniência de `unlocks.red-gate`, `sickness-revealed`, `red-gate-reached` e `final-arc-introduction`.
    - Somente introduzir schema v4 se houver rename, envelope novo ou remoção persistida; nesse caso adicionar migration 3→4, fixtures v0–v3 e property de preservação antes de qualquer producer v4.
    - _Requisitos: 4.10–4.12, 6.3–6.17, 7.6–7.13, 9.6–9.12, 12.7, 12.8_

  - [x] 9.12 Endurecer StateGateway e compatibilidade de saves
    - Reconciliar aliases raiz/`world.*`: promover origem única, colapsar cópias semanticamente equivalentes e rejeitar divergência recuperavelmente.
    - Delegar invariantes intrínsecas ao serviço canônico e manter no gateway apenas relações entre encounter, combat, expedition, pending loot, resolution e setpieces.
    - Comprovar que `capacity-exceeded` excede de fato a capacidade, que pending/awarded/canonical reward coincidem e que unlocks do Red Gate possuem proveniência coerente.
    - Garantir canonicalização data-only, idempotente, sem concessão de reward, com preservação de bytes no load/import inválido e rollback transacional.
    - _Requisitos: 4.10–4.12, 6.7, 6.12, 6.17, 7.6–7.13, 9.6–9.12, 12.8_

  - [x] 9.13 Implementar cadência automática e reload-safe do ataque inimigo
    - Tornar `encounter.combat.enemy.attack.cooldownMs` a origem validada do intervalo e `activeCombat.cooldownUntil.enemy` o deadline absoluto persistido.
    - Persistir um intervalo completo antes de armar combate novo/legado sem deadline; usar timer one-shot `world.combat.enemy`, no máximo um ataque vencido e nenhum catch-up em rajada.
    - Cancelar em vitória, derrota, fuga, pending loot, retorno e dispose; em falha de save restaurar HP/inventário/nonce/deadline e não reagendar imediatamente.
    - Remover a ação pública manual de ataque inimigo e exibir somente status/countdown; testar com relógio manual no Node e espera observável no browser.
    - _Requisitos: 6.3, 6.5, 6.6, 6.12–6.16, 11.1–11.7, 12.7, 12.10, 12.11_

  - [x] 9.14 Fechar fluxos públicos de pending loot, Loom e Red Gate
    - Exibir reward, carga, capacidade e falta exata; oferecer claim integral com descarte atômico e abandono explícito pela fachada pública, sem claim parcial.
    - Garantir double-click/reload idempotentes e rollback byte-equivalente em falha; sucesso terminal limpa encounter/combat/pending exatamente uma vez.
    - Preservar no Abandoned Loom a rejeição sem efeito das duas rewards inviáveis e a rota narrativa sem recurso, incluindo reload e cooldown/repeatable.
    - Provar Quiet Hospital→Red Gate no mesmo save por ações públicas, sem injetar cleared/unlocks/flags, persistindo completion e introdução do Final Arc atomicamente.
    - _Requisitos: 4.10–4.12, 5.6, 5.8, 5.9, 6.7, 6.12, 7.5–7.13, 11.1–11.7, 12.7, 12.10, 12.11_

  - [x] 9.15 Fechar cobertura corretiva e matriz residual pré-G3
    - Fazer cada correção carregar seu teste vermelho específico: combate/gateway, cadence, loot, Loom ou proveniência, incluindo caso negativo e reload quando aplicável.
    - Cobrir residualmente `activeReplay` com completions ausente/parcial/divergente, cooldown residual, pós-condição sem cooldown, ambas as escolhas pesadas do Loom, encounter sem counter e adulteração de dano/ataque/reward.
    - Atualizar o browser para ataque automático e jornada Red Gate pública; limitar `page.evaluate` a fixtures declaradas e auditar mutações fora da allowlist.
    - Rodar Task 9 Node após cada integração e reservar a matriz completa fight/flee/social, tiers, landmarks, viewports, runtime/network errors e Properties 2/6/11/12 para o candidato congelado.
    - _Requisitos: 2.3–2.5, 4.10–4.12, 5.6, 5.8, 6.1–6.17, 7.1–7.13, 9.6–9.12, 12.1, 12.3, 12.7, 12.8, 12.10–12.14_

- [ ] 10. Checkpoint G3 — autorizar Final Arc somente após PASS auditável
  - [x] 10.1 Congelar policy, inventário e matriz Requirement→check ID do G3
    - Versionar comandos, schemas, requisitos, Properties 2/6/11/12, seeds, jornadas, viewports, timeouts, allowlists de ambiente e fixtures browser.
    - Exigir checks nomeados e semânticos; contagem mínima não substitui IDs obrigatórios nem permite promover o relatório de desenvolvimento existente.
    - _Requisitos: 2.3–2.5, 12.1, 12.7, 12.11–12.18_

  - [x] 10.2 Implementar runner filho evidence-only do G3
    - Criar runner invocável somente pelo pai com protocolo/capability efêmera e run root real contido em `.g3-runs/<runId>`.
    - Executar Task 9 Node, audit ativo/fixtures e browser com report/screenshots privados; emitir schema estrito sem ler ou escrever `quality-gates.json`.
    - Recusar execução direta, traversal, path absoluto externo, symlink/reparse, diretório reutilizado, capability inválida ou artefato fora do run root.
    - _Requisitos: 2.3–2.5, 12.1, 12.3, 12.7, 12.11–12.18_

  - [x] 10.3 Implementar `execute-g3` autoritativo no quality gate runner
    - Validar G2 íntegro/PASS, capturar revision/store/source, adquirir lock, criar runId/nonce privados e executar suíte canônica mais filho em ambiente allowlisted mínimo.
    - Produzir `attempt.json`, logs, browser report, screenshots, manifest e run; vincular hashes de pai/filho/policy/inventory/source/commands/store/G2/toolchain e identidades antes/depois.
    - Revalidar todos os artefatos e fazer um único commit CAS; somente PASS incrementa revision e adiciona `gates.G3`, seguido de read-back. Alias pós-commit é best-effort e não autoritativo.
    - Adicionar `test:g3` no package workspace e raiz como delegação exclusiva para `node tools/quality_gate_runner.js execute-g3`; não expor `record-g3 --run`.
    - _Requisitos: 2.3–2.5, 12.1, 12.11–12.18_

  - [x] 10.4 Testar fail-closed, proveniência e idempotência do runner
    - Cobrir happy path; G2 ausente/adulterado; schema/report/run/manifest truncado ou adulterado; check/journey/seed/viewport divergente; screenshot ausente/extra/inválido; path escape; command/env/source drift; stale store; concorrência; timeout/signal; run órfão; replay/overwrite; segredo no ambiente; e alias pós-commit falho.
    - Provar que falha pré-CAS preserva store/revision, que segunda execução da mesma identidade não sobrescreve evidência nem incrementa revision e que policy/source/predecessor diferente exige requalificação explícita.
    - Incluir os testes do filho e do pai em `test:gate`, usando fixtures temporárias e nunca o store real ou browser completo.
    - _Requisitos: 2.3–2.5, 12.1, 12.11–12.18_

  - [ ] 10.5 Executar e registrar oficialmente o G3 sobre fonte congelada
    - Pré-validar `test:gate`, `test:task9`, properties/migrations/scheduler e `test:canonical`; qualquer mudança posterior em source, policy, runner, inventory ou predecessor invalida o candidato.
    - Executar somente `npm run test:g3`, regenerando a suíte canônica completa mais fight/flee/social, ataque automático, vitória, derrota, pending loot/claim/abandon, reload, três tiers, seis tipos de setpiece, Loom e Quiet Hospital→Red Gate.
    - Registrar comandos, contagens, seeds, artefatos, zero falhas, zero blockers, hashes e `gates.G3.decision=PASS`; aceitar 5.6, revalidar 5.8 e comprovar resolução única, fases exclusivas, custos visíveis, persistência e proveniência.
    - Confirmar revision/read-back e `nextMilestoneLock` do Final Arc desbloqueado. Falha preserva run privado, não altera o store e mantém Task 10 aberta.
    - _Requisitos: 2.3–2.5, 4.10–4.12, 5.6, 5.8, 6.1–6.17, 7.1–7.13, 9.6–9.12, 12.1, 12.3, 12.7, 12.8, 12.11–12.18_

- [ ] 11. Implementar Final Arc multi-stage
  - [ ] 11.1 Implementar introdução e branches do Final Arc em incrementos verificáveis
    - [ ] 11.1.1 Implementar estado do arco, Red Gate introdutório, pré-requisitos e flags idempotentes.
    - [ ] 11.1.2 Implementar Ledger Wing como branch independente.
    - [ ] 11.1.3 Implementar Velvet Ward como branch independente.
    - [ ] 11.1.4 Implementar Cold Cellar como branch independente.
    - Permitir qualquer ordem entre branches e aplicar o padrão multi-wing de T-013 de forma retematizada, sem copiar texto do jogo-base; cada incremento deve possuir teste de fronteira e reload.
    - _Requisitos: 2.6, 5.9, 7.9, 8.1–8.4_

  - [ ] 11.2 Implementar gate final e conclusão
    - Listar branches faltantes, abrir The Last Door somente com todas concluídas e persistir conclusão multi-cena na Narrative_Voice.
    - _Requisitos: 1.5, 8.4–8.7_

  - [ ] 11.3 Preservar save concluído e conteúdo opcional
    - Manter acesso ao estado, mapa, setpieces e conteúdo opcional após `mainProgressionCompleted`, incluindo export/import e reload.
    - _Requisitos: 8.7, 8.8, 9.9, 13.5_

  - [ ] 11.4 Escrever teste baseado na Property 13: Gate final
    - Gerar combinações de branches e provar que gate aberto implica as três completas.
    - **Property 13: Gate final**
    - **Valida: Requisitos 8.4, 8.5**

  - [ ] 11.5 Escrever teste baseado na Property 14: Monotonicidade narrativa
    - Gerar ações normais e provar que flags one-shot e branches nunca voltam de true para false.
    - **Property 14: Monotonicidade narrativa**
    - **Valida: Requisitos 7.7, 8.3**

  - [ ] 11.6 Escrever testes das branches e conclusão
    - Cobrir as seis ordens, reload em cada fronteira, gate fechado com pendências, conclusão, save preservado e ausência de edição manual.
    - _Requisitos: 8.1–8.8, 12.11, 13.3, 13.6_

- [ ] 12. Checkpoint G4 — autorizar Release Readiness somente após PASS auditável
  - Executar a suíte canônica completa mais as seis ordens das branches, reload em cada fronteira, gate fechado com pendências, conclusão e preservação do save.
  - Registrar comandos, contagens, seeds, artefatos, zero falhas, zero blockers e `gates.G4.decision=PASS`; comprovar conclusão sem edição manual e monotonicidade narrativa.
  - Manter Release Readiness bloqueado até o PASS e reabrir G4 diante de blocker posterior relacionado ao Final Arc.
  - _Requisitos: 2.3–2.5, 8.1–8.8, 12.1, 12.11–12.14, 13.3, 13.6_

- [ ] 13. Implementar Release Readiness e evidência final
  - [ ] 13.1 Completar fixtures e migrations de todos os milestones
    - Adicionar migrations/defaults versionados e fixtures da versão anterior para District, World, combat, setpieces e Final Arc.
    - Automatizar sucesso, falha, recovery e preservação da fonte em cada versão suportada.
    - _Requisitos: 9.1–9.10, 12.8, 13.4_

  - [ ] 13.2 Finalizar responsividade e acessibilidade em incrementos verificáveis
    - [ ] 13.2.1 Consolidar contratos compartilhados de alcance, tamanho/separação, clipping, imagens e orientação.
    - [ ] 13.2.2 Auditar e corrigir Den, Parlour e District nos três viewports.
    - [ ] 13.2.3 Auditar e corrigir World, expedição, encounters e combate nos três viewports.
    - [ ] 13.2.4 Auditar e corrigir setpieces e Final Arc, incluindo retenção de localização, cena e disponibilidade de input após orientação.
    - Cada incremento deve possuir testes browser específicos e evidência de controles alcançáveis.
    - _Requisitos: 11.1–11.7, 12.10, 13.2_

  - [ ] 13.3 Implementar build versionado e manifesto do release
    - Reutilizar tooling Python standalone para produzir archive independente ou RC, com manifesto, hashes e paths relativos preservados após extração.
    - Excluir `_legacy/`, dependências remotas e arquivos externos; validar conteúdo contra required-assets.
    - _Requisitos: 10.1–10.6, 10.8–10.10, 12.9, 14.14_

  - [ ] 13.4 Implementar ajuda no jogo e geração de artefatos de release
    - Adicionar UI player-facing acessível com instruções de launch, backup, restore e reset incluídas no pacote.
    - Gerar changelog/release notes a partir de metadados estruturados validados pelo build; atribuir T-011 e T-012 ao Release Readiness.
    - _Requisitos: 2.6, 10.7, 13.2_

  - [ ] 13.5 Automatizar jornadas completas de Release Readiness
    - Executar novo save Den→conclusão, cada versão migrada→unlock final e export/reimport de completed save, offline e sem edição manual.
    - Falhar em console error, request externa, asset ausente, gate aberto ou blocker.
    - _Requisitos: 10.5, 12.1, 12.11–12.14, 13.1, 13.3–13.7_

  - [ ] 13.6 Implementar classificador de Release Candidate e relatório G5
    - Agregar G0–G4, suítes, propriedades, migrations, package, viewports, blockers e artefatos; classificar RC somente com tudo PASS.
    - Registrar decisão reproduzível, zero blockers e reabertura do gate afetado diante de blocker posterior.
    - _Requisitos: 2.3–2.5, 12.12–12.14, 13.1, 13.7–13.9_

  - [ ] 13.7 Escrever regressões finais do pacote extraído
    - Testar manifest/hashes, paths relativos, offline, ajuda, save backup/restore/reset e jornada completa a partir do archive extraído.
    - _Requisitos: 10.1–10.10, 12.9, 13.2–13.6_

- [ ] 14. Checkpoint G5 — classificar Release Candidate somente após PASS auditável
  - Executar a suíte canônica completa, jornadas novo save→conclusão, cada versão migrada→unlock final, export/reimport do save concluído e regressão do pacote extraído offline.
  - Validar G0–G4 em PASS, manifest/hashes, paths relativos, ajuda, viewports, zero requests externas, zero erros de runtime, zero falhas e zero blockers.
  - Registrar comandos, contagens, seeds, artefatos e `gates.G5.decision=PASS`; classificar Release Candidate somente quando todos os critérios 13.1–13.9 estiverem satisfeitos e reabrir o gate afetado diante de blocker posterior.
  - _Requisitos: 10.1–10.10, 12.1, 12.8–12.14, 13.1–13.9_

## Notes

- Quality gates são obrigatórios; nenhuma subtask de teste é opcional para a decisão do gate, ainda que possa ser executada isoladamente durante o desenvolvimento.
- A Task 9 e os itens 9.1–9.15 estão concluídos; a Task 10 permanece aberta porque 10.5 ainda exige a execução e o registro oficiais do G3 sobre fonte congelada.
- Testes de cada correção rodam junto do patch correspondente; a matriz residual completa da Task 9.10, Properties 2/6/11/12 e os três viewports foi revalidada para preparar o candidato, sem promover esses resultados a G3 oficial.
- O tooling auditável de G3 em 10.1–10.4 está concluído; somente 10.5 pode executar `test:g3`, alterar `quality-gates.json` e liberar a Task 11. Artefatos existentes em `test/artifacts` continuam evidence-only.
- Schema 3 permanece autoritativo enquanto o shape persistido atual for reutilizado; qualquer mudança estrutural exige migration e fixtures antes do primeiro write na nova versão.
- Marcadores concluídos `[x]` foram preservados; todos os itens ainda não concluídos usam `[ ]` para compatibilidade com o parser de Specs do Kiro CLI.
- Mapeamento do backlog legado: T-001→5.2; T-002→5.5; T-003→9.1; T-004→9.4; T-005/T-006/T-007→2.5 e 13.2; T-008→2.1; T-009→2.4; T-010→2.2/2.6; T-011/T-012→13.4; T-013→5.3/7.3/11.1.
- A ordem bloqueante da Foundation é 1 (inventário/vendorização/paths/tooling) → 2 (runtime/save/testes) → 3.1 (PASS pré-arquivo) → 3.2/3.3 (movimento e ignore) → 3.4 (regressão ou rollback) → G0.
- Nenhum item pode ser criado ou movido em `_legacy/` sem PASS registrado em 3.1; falha em 3.4 exige rollback e mantém G0 bloqueado.
- As Properties 1–21 aparecem exatamente uma vez em subtarefas dedicadas e todos os requisitos 1–14 têm cobertura de implementação e/ou teste automatizado.

## Task Dependency Graph

```json
{
  "model": "residual-pending",
  "completedPrerequisites": ["1", "2", "3", "4", "5", "6", "7", "8", "9.1", "9.2", "9.3", "9.4", "9.5", "9.6", "9.7", "9.8", "9.9", "9.10", "9.11", "9.12", "9.13", "9.14", "9.15", "10.1", "10.2", "10.3", "10.4"],
  "gatePolicy": "A primeira wave de cada milestone só pode iniciar após o checkpoint anterior registrar decision=PASS.",
  "waves": [
    { "id": 31, "tasks": ["10.5"] },
    { "id": 32, "tasks": ["11.1"] },
    { "id": 33, "tasks": ["11.2"] },
    { "id": 34, "tasks": ["11.3", "11.4"] },
    { "id": 35, "tasks": ["11.5"] },
    { "id": 36, "tasks": ["11.6"] },
    { "id": 37, "tasks": ["12"] },
    { "id": 38, "tasks": ["13.1", "13.2", "13.3"] },
    { "id": 39, "tasks": ["13.4"] },
    { "id": 40, "tasks": ["13.5", "13.7"] },
    { "id": 41, "tasks": ["13.6"] },
    { "id": 42, "tasks": ["14"] }
  ]
}
```
