# SoloBreeding — Game Design Document

| Campo | Definição |
|---|---|
| **Documento** | Game Design Document (GDD) |
| **Versão** | 1.0 — especificação para revisão |
| **Data** | 2 de agosto de 2026 |
| **Autor** | Manus AI |
| **Plataforma** | Navegador, single-player, offline-first |
| **Classificação pretendida** | Somente adultos; conteúdo sexual explícito opcional e ilustrado |
| **Base técnica** | Evolução temática e sistêmica do The Red Den, derivado da arquitetura de *A Dark Room* |
| **Estado** | Design aprovado em sessões iterativas; nenhuma implementação autorizada por este documento |

## 1. Resumo executivo

**SoloBreeding** é um RPG textual adulto de sobrevivência, progressão e formação de vínculos. O jogador desperta sozinho em uma câmara arruinada, diante de um **Núcleo de Mana quase extinto**, e começa com apenas uma frase, um botão e uma necessidade: impedir que a última fonte de segurança se apague. A interface se expande somente quando a ficção cria uma nova necessidade, preservando o princípio de descoberta gradual observado em *A Dark Room*: primeiro uma ação, depois um recurso, depois uma ameaça, e só então sistemas como vida, combate, atributos, mapa e linhagem.[1] [2]

A fantasia de progressão adota apenas princípios abstratos associados a narrativas de crescimento como *Solo Leveling*: vulnerabilidade inicial, evolução incomum, portais escalonados, aquisição de habilidades e conflito entre soberanas.[3] **Personagens, nomes, cosmologia, diálogos, eventos e identidade visual serão originais.** “SoloBreeding” é um título de trabalho e deverá passar por análise de marca e posicionamento antes de qualquer lançamento comercial.

O conteúdo adulto não constitui um minijogo isolado. Ele integra relações entre adultos, pactos de poder e o sistema de linhagem, sempre com autonomia, consentimento explícito e uma alternativa de apresentação não gráfica. O mesmo progresso mecânico pode ser obtido com cenas explícitas habilitadas ou com a opção **“ocultar conteúdo explícito”**, que substitui a representação por uma transição narrativa.

> **Promessa central:** começar impotente diante de um único cristal moribundo e terminar capaz de decidir o destino de sete Monarcas, de uma dinastia sobrenatural e da rede de portais que ameaça o mundo.

## 2. Decisões consolidadas

Este documento formaliza as decisões tomadas durante o brainstorming e resolve ambiguidades encontradas na auto-revisão.

| Tema | Decisão vinculante |
|---|---|
| Relação com The Red Den | **Fork/evolução.** Reutilizar padrões, serviços e infraestrutura; substituir tema, conteúdo e progressão. |
| Estrutura de jogo | Dois modos interdependentes: **Núcleo** e **Portais**. |
| Complexidade inicial | A primeira tela contém texto e **um único botão**. Sistemas aparecem por descoberta, não por menu antecipado. |
| Pressão de sobrevivência | A carga do Núcleo diminui durante jogo ativo e por ações de exploração; nunca há drenagem enquanto o jogo está fechado. |
| Combate | Textual, legível, com vida, cooldowns, ataques anunciados e poucos comandos. |
| Progressão | Níveis, cinco atributos, equipamento compacto e habilidades que alteram possibilidades, não apenas números. |
| Relações | Vínculo narrativo e mecânico com sete Monarcas adultas, sem intimidade automática após vitória ou captura. |
| Conteúdo adulto | Textual e visual, explicitamente opt-in, pulável e sem penalidade mecânica. |
| Linhagem | Herdeiros/manifestações combinam traços e auxiliam base ou combate; não há simulação genética complexa. |
| Ordem das Monarcas | Três iniciais em ordem fixa; uma escolha de rota; final compartilhado; sétima Monarca revelada no New Game+. |
| Persistência | Local, exportável e sem conta, backend, telemetria remota ou multiplayer. |
| Implementação | Fora do escopo desta etapa; este GDD e o SDD são os entregáveis. |

## 3. Identidade do produto

### 3.1. Fantasia do jogador

O jogador deve sentir quatro transformações. Primeiro, **sobrevive** ao espaço. Depois, **compreende** suas regras. Em seguida, **domina** o combate e estabelece alianças com seres que antes pareciam inalcançáveis. Por fim, **constrói um legado** que altera a própria cosmologia.

A progressão deve ser percebida na linguagem da interface. Um recurso não aparece porque o tutorial o anunciou; aparece porque o jogador acabou de encontrá-lo. Uma barra de vida não existe antes do primeiro ferimento. O mapa não existe antes de haver escolhas reais de destino. A tela de linhagem não existe antes que uma relação torne essa possibilidade concreta.

### 3.2. Público e formato

O produto é destinado a adultos que apreciam jogos incrementais textuais, dungeon crawlers leves, narrativa ramificada e erotismo ilustrado. A experiência é **single-player**, funciona no navegador e deve permanecer totalmente jogável offline após o carregamento dos arquivos locais.

| Dimensão | Meta de design |
|---|---|
| Primeira campanha | 8–12 horas, conforme exploração e leitura |
| Campanha completa com New Game+ | 14–20 horas |
| Sessão típica | 10–30 minutos, com pontos seguros de saída frequentes |
| Complexidade inicial | 1 recurso, 1 ação, 0 menus de sistema |
| Complexidade máxima | Até 4 recursos principais, 3 equipamentos, 3 habilidades ativas e 1 companheiro ativo |
| Rejogabilidade | Rota alternativa, combinações de linhagem e final verdadeiro |

Esses tempos são **alvos de produção e playtest**, não promessas externas. O balanceamento final deve privilegiar ritmo e descoberta, nunca prolongamento artificial.

### 3.3. Pilares

| Pilar | Regra de design | Sinal de falha |
|---|---|---|
| **Descoberta gradual** | Cada componente visual é desbloqueado por uma experiência concreta. | A tela inicial parece um dashboard de RPG. |
| **Urgência justa** | O Núcleo exige manutenção durante jogo ativo, mas oferece recuperação garantida. | Ausência no mundo real pune o jogador ou cria soft lock. |
| **Poder perceptível** | Habilidades abrem novas ações e rotas, além de aumentar números. | Subir de nível apenas reduz o tempo de grind. |
| **Relações consequentes** | Escolhas alteram habilidades, cenas, aliados e finais. | Afinidade vira uma barra preenchida por presentes repetidos. |
| **Texto primeiro** | A narrativa e os comandos continuam compreensíveis sem imagem ou som. | Uma cena não pode ser entendida com imagens ocultas. |
| **Adulto responsável** | Toda intimidade envolve adultos autônomos, consentimento e opção de saída. | Derrota, dependência ou coerção são tratadas como consentimento. |

### 3.4. Não objetivos

SoloBreeding não será um MMO, um live service, um gacha, um simulador genético profundo, um jogo de combate animado, uma visual novel com centenas de poses por personagem ou uma plataforma com login. Não haverá drenagem offline, compras, anúncios, leaderboard, geração de texto por IA em tempo de execução, dependência de APIs externas, voz completa ou conteúdo sexual envolvendo personagens menores ou de idade ambígua.

## 4. Estrutura macro da experiência

### 4.1. Dois modos, uma única economia

O **Núcleo** é o abrigo, lugar de manutenção, recuperação, construção, conversa e linhagem. Os **Portais** concentram exploração, risco, combate e coleta. Cada lado resolve uma necessidade do outro: o Núcleo prepara a incursão; a incursão mantém o Núcleo vivo e produz recursos de vínculo.

```mermaid
flowchart LR
    A[Alimentar e preparar o Núcleo] --> B[Entrar em uma incursão]
    B --> C[Explorar eventos e combater]
    C --> D{Continuar ou extrair?}
    D -->|Continuar| C
    D -->|Retornar| E[Depositar loot e recuperar]
    E --> F[Construir, conversar e desenvolver linhagem]
    F --> A
```

| Fase | Decisão do jogador | Custo principal | Recompensa principal |
|---|---|---|---|
| Preparação | Alimentar, curar, equipar e escolher companheiro | Pedras de mana e materiais | Alcance e segurança |
| Incursão | Escolher caminho, evento e nível de risco | Carga do Núcleo, vida e suprimentos | Loot, experiência e informação |
| Extração | Voltar cedo ou buscar recompensa superior | Oportunidade ou risco de derrota | Conversão segura do loot |
| Interação | Construir, dialogar, vincular e incubar | Essências e decisões narrativas | Habilidades, alianças e linhagens |
| Defesa | Responder a falha do Núcleo ou invasão | Materiais e tempo ativo | Preservação do abrigo |

### 4.2. Escada de revelação da interface

A sequência abaixo é obrigatória para a primeira campanha. O mockup aprovado encontra-se em [assets/solobreeding-interface-progression.html](./assets/solobreeding-interface-progression.html).

| Estágio | Gatilho ficcional | Elementos revelados | Elementos ainda ocultos |
|---|---|---|---|
| 1. Despertar | O protagonista percebe o Núcleo morrendo | Log textual e **alimentar o núcleo** | Recursos, vida, mapa, atributos |
| 2. Abrigo | O primeiro fragmento estabiliza a câmara | Pedras de mana, estado qualitativo do Núcleo, busca e reforço | Vida, mana pessoal, inventário completo |
| 3. Primeira brecha | Uma criatura invade | Vida, inimigo, atacar e fugir | Nível, atributos, habilidades |
| 4. Despertar do Arquivo | O primeiro guardião é vencido | Nível, experiência, equipamento e cinco atributos | Mapa e vínculos |
| 5. Primeira Monarca | Combate não resolve o conflito | Diálogo, estágio de vínculo e escolhas persistentes | Linhagem e rotas |
| 6. Pacto de Sangue | A terceira Monarca revela o legado | Linhagem, traços e companheiro | Mapa completo |
| 7. Guerra dos Portais | Duas ameaças exigem uma escolha | Mapa, classificação de portais e rota | Verdade do Núcleo |
| 8. Legado | Primeira campanha concluída | New Game+, arquivo de cenas e herança preservada | Final verdadeiro, até reunir os requisitos |

## 5. Núcleo de Mana e sobrevivência

### 5.1. Carga e urgência

A carga do Núcleo varia de 0 a 100. No início, o jogador vê apenas descrições; o valor numérico torna-se opcional após o Arquivo despertar.

| Faixa | Estado narrativo | Efeito |
|---|---|---|
| 60–100 | **Estável** | Cura, produção e benefícios funcionam normalmente. |
| 25–59 | **Vacilante** | Produção desacelera; o texto passa a alertar sobre fissuras. |
| 1–24 | **Crítico** | Cura fica indisponível; invasões e falhas ganham prioridade. |
| 0 | **Extinto** | Produção para, a base perde proteção e inicia uma janela de recuperação. |

A cada 60 segundos de jogo visível e não pausado, o Núcleo perde 1 ponto. Cada avanço relevante em um portal consome 2 pontos adicionais. O relógio pausa quando a aba deixa de estar visível, quando o menu de pausa está aberto ou quando o jogo é fechado. **Não existe compensação retroativa nem cálculo de tempo offline.** Os números são parâmetros iniciais e permanecerão centralizados em dados de balanceamento.

Uma pedra de mana restaura 15 pontos. Com o Núcleo extinto, surge a ação emergencial **raspar resíduos**, que fornece carga suficiente para retomar o ciclo uma vez por apagão. A ação nunca exige outro recurso e impede bloqueio irreversível.

### 5.2. Consequência, não game over

O apagão não encerra a campanha. Após uma curta janela de aviso, ocorre uma invasão ao retornar ao Núcleo. A penalidade pode danificar uma estrutura ou remover até 20% de recursos comuns, mas nunca elimina itens únicos, Monarcas, linhagens, flags narrativas ou todo o estoque. O jogador recebe uma rota explícita de reparo.

> **Regra de justiça:** o jogador deve temer o apagão, mas jamais concluir que seu save está perdido ou que precisa esperar tempo real para continuar.

### 5.3. Economia progressiva

O jogo evita dezenas de moedas. Cada recurso aparece somente quando ganha uma função imediatamente compreensível.

| Recurso | Primeiro desbloqueio | Fontes | Usos |
|---|---|---|---|
| **Pedra de mana** | Primeira busca | Destroços, criaturas e portais | Alimentar o Núcleo e habilidades básicas |
| **Restos monstruosos** | Primeiro combate | Inimigos comuns | Reforços, consumíveis e equipamento simples |
| **Essência condensada** | Primeiro elite | Elites, chefes e eventos raros | Relíquias, pactos e criação de linhagem |
| **Selo soberano** | Primeiro arco de Monarca | Marcos de vínculo e chefes de domínio | Upgrades finais, rota e New Game+ |

Não existe ouro, loja aleatória ou loot box na versão base. Receitas são curtas e visíveis. O jogador nunca precisa adivinhar se um material terá utilidade: a primeira unidade desbloqueia uma explicação e ao menos um uso.

## 6. Exploração e portais

### 6.1. Antes do mapa

Nos primeiros atos, “exploração” significa avançar pelo corredor adjacente ao Núcleo. O jogador escolhe entre ações simples como **vasculhar**, **avançar** e **retornar**. Essa fase ensina extração e risco sem exibir um mapa.

Depois da terceira Monarca, o Arquivo revela uma rede de portais. Cada portal é um conjunto finito de nós narrativos conectados, gerado a partir de um seed persistido e de um catálogo validado. A seleção é reproduzível: recarregar a página não altera o resultado de uma decisão já registrada.

### 6.2. Classes de risco originais

Para manter identidade própria, o jogo não utiliza a escala E–S na interface final.

| Classe | Leitura | Estrutura típica | Risco de selamento |
|---|---|---|---|
| **Frágil** | Ameaça local | 4–6 nós e inimigo comum | Nenhum |
| **Instável** | Incursão curta | 6–9 nós e um elite | Baixo e anunciado |
| **Profundo** | Expedição preparada | 9–13 nós, bifurcações e chefe | Médio |
| **Soberano** | Domínio de Monarca | Setpieces autorais e chefe narrativo | Alto, com confirmação |
| **Abissal** | Conteúdo final/New Game+ | Regras especiais e múltiplas fases | Obrigatório e explícito |

### 6.3. Extração, carga e derrota

Antes de uma incursão, o jogador escolhe uma arma, uma proteção, uma relíquia, suprimentos limitados e, quando disponível, um companheiro de linhagem. O loot encontrado fica **pendente** até uma extração segura. Retornar voluntariamente deposita tudo; a derrota remove o loot pendente, aplica um ferimento temporário e devolve o protagonista ao Núcleo.

Portais não escondem condições irreversíveis. Entradas que selam a saída apresentam uma confirmação clara, informam o estado do Núcleo e permitem revisar equipamento. Fora desses pontos, **retornar** permanece disponível.

### 6.4. Estrutura de eventos

Cada nó pode ser combate, recurso, descoberta, escolha de atributo, encontro de vínculo ou setpiece ilustrado. Eventos aleatórios usam pesos e pré-requisitos, mas decisões relevantes não dependem de uma rolagem invisível única. Falhas críticas oferecem consequência e outra rota, não perda arbitrária de campanha.

## 7. Combate, personagem e poder

### 7.1. Linguagem de combate

O primeiro encontro mostra apenas **atacar** e **fugir**. Defender, usar mana e equipar habilidades surgem depois de experiências que justifiquem esses verbos. O combate utiliza cooldowns curtos, log textual, barras compactas e intenções inimigas anunciadas.

| Elemento | Regra |
|---|---|
| Ações básicas | Atacar, defender e fugir; nem todas aparecem no primeiro encontro. |
| Habilidades | Até 3 equipadas; no máximo 5 comandos simultâneos na tela. |
| Inimigo | Atua por prazo persistido; ataques fortes são anunciados antes de resolver. |
| Pausa | Prazos congelam quando a aba está oculta ou o jogo é pausado. |
| Vitória | Experiência, loot pendente e possível habilidade/flag. |
| Derrota | Retorno ao Núcleo, perda do loot pendente e ferimento temporário. |
| Chefes | Duas ou três fases com mudança textual e uma regra central legível. |

A variação de dano é determinística por seed. A fórmula inicial é:

```text
dano = max(1, floor((poder_da_arma + FOR × 1,4) × multiplicador_da_ação
                    − defesa_do_alvo × 0,6) × variação_seed))
```

`variação_seed` permanece entre 0,90 e 1,10. Crítico, evasão e resistências possuem limites rígidos para evitar estratégias invulneráveis. Todas as constantes ficam em um catálogo de balanceamento, não espalhadas pelo código ou conteúdo.

### 7.2. Nível e atributos

O Arquivo desperta após o primeiro chefe. Antes disso, o jogador não vê números de atributo. Depois, cinco atributos governam sistemas coerentes.

| Atributo | Combate | Exploração e narrativa |
|---|---|---|
| **Força (FOR)** | Dano físico e carga de equipamento | Romper obstáculos e intimidar quando apropriado |
| **Agilidade (AGI)** | Cooldown, evasão e fuga | Caçada, travessia e reação |
| **Inteligência (INT)** | Mana pessoal e potência de habilidade | Decifrar mecanismos e administrar rituais |
| **Sentido (SEN)** | Crítico e percepção de intenção | Rotas ocultas, armadilhas e leitura social |
| **Vitalidade (VIT)** | Vida, defesa e resistência a estados | Sobrevivência ambiental e proteção de aliados |

Subir de nível aumenta vida e mana automaticamente. A cada três níveis, o jogador distribui um ponto, mantendo decisão sem microgerenciamento. O primeiro ciclo tem alvo de nível 25–30; o teto de 50 pertence ao New Game+. A curva de experiência e esses limites são parâmetros de playtest.

### 7.3. Equipamento e habilidades

Existem apenas três slots: **arma**, **proteção** e **relíquia**. Equipamentos mudam uma propriedade principal e, nos tiers superiores, uma regra contextual. Não há comparação entre dezenas de itens quase idênticos.

Habilidades provêm do Arquivo, de chefes, de vínculos e de linhagens. Cada habilidade deve cumprir ao menos uma destas condições: introduzir uma decisão de combate, abrir uma solução em evento, mudar a forma de explorar ou criar sinergia com companheiro. Bônus puramente percentuais são preferencialmente passivos.

Exemplos aprovados incluem **Visão de Mana**, que revela uma rota; **Passo do Véu**, que torna uma fuga segura; **Sangue Invernal**, que reduz dano ambiental; e **Comando de Linhagem**, que habilita um companheiro.

## 8. As sete Monarcas

Todas as Monarcas possuem apresentação adulta inequívoca, objetivos próprios, poder político e capacidade de recusar o protagonista. Seus nomes e domínios abaixo são originais e podem ser refinados editorialmente sem alterar suas funções sistêmicas.

| Ordem | Monarca | Domínio e personalidade | Papel de aprendizagem | Benefício de vínculo | Herança de linhagem |
|---|---|---|---|---|---|
| 1 | **Nhyra, Monarca do Véu** | Sombras, silêncio e fronteiras; cautelosa e estratégica | Ensina que vitória abre diálogo, não posse | **Passo do Véu** e defesa reativa | Intercepta um golpe por combate |
| 2 | **Varka, Monarca das Presas** | Caça e feras; competitiva, direta e avessa a formalidades | Ensina missão conjunta e respeito por competência | Rastreamento e coleta superior | Agilidade e descoberta de loot |
| 3 | **Maelith, Monarca da Fonte Rubra** | Sangue, mana e memória; maternal sem submissão | Revela o pacto e desbloqueia linhagem | Regeneração e espaço de linhagem | Amplificação de mana e suporte |
| 4A | **Serevine, Monarca do Inverno Pestilento** | Geada, fungos e decadência; distante e contemplativa | Rota de controle, leitura e sobrevivência | Resistência, lentidão e dano contínuo | Imunidade ambiental e debuff |
| 4B | **Ferrasha, Monarca da Crisálida de Ferro** | Corpo rúnico e transfiguração; marcial e experimental | Rota de defesa, risco e adaptação | Armadura mutável e quebra de defesa | Proteção, mutação e carga |
| 6 | **Azhrana, Monarca da Ruína** | Dragões e destruição; soberana e intransigente | Clímax compartilhado e teste das alianças | Poder de área e traço de legado | Aura ofensiva de New Game+ |
| 7 | **Oriane, Monarca do Início** | Gravidade, origem e causalidade; serena e enigmática | Conteúdo oculto do New Game+ e verdade do Arquivo | Reescrever um resultado por incursão | Traço de final verdadeiro |

A numeração expressa a ordem de revelação no catálogo completo. Em uma primeira campanha, o jogador encontra Nhyra, Varka, Maelith, **uma** das Monarcas 4A/4B e Azhrana. O New Game+ abre a rota não escolhida e, ao reunir os dois selos, revela Oriane. Essa estrutura preserva exatamente sete personagens e uma ramificação significativa sem duplicar quatro atos inteiros.

### 8.1. Vínculo

Cada relação progride por cinco estados: **Rival**, **Trégua**, **Respeito**, **Confiança** e **Pacto**. O estado é resultado de marcos, não de uma barra infinita.

| Fonte de progresso | Frequência | Regra |
|---|---|---|
| Decisão de história | Alta relevância | Altera confiança, flags e cenas futuras. |
| Missão conjunta | Uma ou duas por Monarca | Demonstra competência no domínio dela. |
| Presente significativo | No máximo um marco por categoria | Nunca vira grind repetível. |
| Proteção ou sacrifício | Contextual | Precisa respeitar a agência da personagem. |
| Conversa de reparação | Após conflito | Permite reconhecer erro sem “comprar” perdão. |

Uma escolha incompatível pode atrasar um pacto ou mudar sua forma, mas nenhuma personagem fica permanentemente bloqueada por uma resposta de formulação ambígua. Decisões irreversíveis exibem aviso.

### 8.2. Consentimento e estrutura relacional

Uma Monarca derrotada, ferida, capturada, dependente de cura ou sob ameaça **não pode iniciar cena íntima**. O jogo exige uma fase posterior de autonomia e conversa. Cada cena adulta possui um convite explícito, confirmação do jogador e opção de saída. Recusar ou pular não reduz vínculo, não remove habilidade e não fecha final.

Os vínculos podem coexistir em uma estrutura não exclusiva, mas isso é reconhecido em diálogo. Cada participante conhece os pactos existentes e pode impor limites. “Harém” pode existir como fantasia do protagonista, mas a ficção final o trata como **coalizão íntima entre soberanas adultas**, não coleção de personagens.

### 8.3. Conteúdo explícito

No primeiro início, o jogo apresenta classificação, temas e controles. Após confirmação adulta, o jogador escolhe:

| Modo | Texto | Imagem | Mecânica |
|---|---|---|---|
| **Explícito** | Descrição adulta completa | Ilustração explícita local | Idêntica aos outros modos |
| **Sensual** | Descrição reduzida | Ilustração não explícita/recortada | Idêntica |
| **Ocultar** | Transição e resumo emocional | Nenhuma imagem adulta | Idêntica |

O modo pode ser alterado a qualquer momento fora de uma cena. Toda cena inclui **pular** e **ocultar imagem**. A galeria respeita o modo atual. Nenhuma cena íntima contém menor, personagem de idade ambígua, manifestação de linhagem, coerção tratada como consentimento, incesto ou bestialidade com criatura não senciente.

## 9. Linhagem e legado

### 9.1. Criação

Maelith desbloqueia a **Câmara de Ressonância**. Uma criação exige Pacto com a Monarca, uma Essência condensada e um espaço de linhagem. A união pode ser representada por cena explícita, sensual ou transição; o resultado mecânico é sempre igual.

Antes da confirmação, o jogador vê um resultado determinístico composto por:

1. um traço da Monarca;
2. um traço do protagonista, derivado do maior atributo elegível;
3. uma peculiaridade de seed que altera função, não aparência sexual.

O custo só é consumido ao confirmar. Reabrir a tela não rerrola o resultado; uma nova combinação exige outra Essência e outro seed de linhagem. A incubação avança por ações significativas de jogo, não por relógio offline.

### 9.2. Representação segura

A narrativa pode reconhecer gestação e descendência, mas o jogo **não transforma fases infantis em unidades, retratos ou interesses românticos**. Uma linhagem entra no roster apenas após um salto temporal/maturação sobrenatural, como uma manifestação adulta e autônoma. Manifestações nunca participam de cenas íntimas e não recebem flags de romance.

### 9.3. Funções e limites

O jogador começa com dois espaços e pode chegar a quatro. Uma manifestação pode ocupar uma função por vez.

| Função | Efeito | Interação necessária |
|---|---|---|
| **Guardião do Núcleo** | Reduz perda em invasão e estabiliza produção | Passiva |
| **Coletor** | Acrescenta pequena chance de recurso em ações de base | Passiva |
| **Companheiro** | Participa da incursão com uma habilidade automática | Um slot de expedição |
| **Expedição delegada** | Resolve uma missão curta após certo número de ações | Escolha inicial e coleta posterior |

Não haverá dezenas de unidades descartáveis. Duplicatas podem ser **harmonizadas**, transferindo uma melhoria permanente a uma linhagem da mesma casa. O texto enquadra isso como fusão voluntária de ecos mágicos, não descarte de pessoa.

## 10. Estrutura narrativa

### 10.1. Premissa original

O protagonista acorda após uma incursão fracassada em um portal considerado frágil. Não há corpos, saída ou memória completa. Um Núcleo quase morto mantém uma única câmara fora do alcance das criaturas. Ao alimentá-lo, o protagonista desperta fragmentos do **Arquivo**, uma inteligência antiga que registra poderes e reorganiza matéria viva.

O mistério central é que o Núcleo não protege apenas o abrigo: ele cultiva uma **Semente de Continuidade**. As Monarcas discordam sobre sua finalidade. Algumas querem extingui-la, outras controlá-la, e outras acreditam que uma linhagem híbrida é a única resposta ao colapso dos portais. O Arquivo, porém, pode estar conduzindo todas as partes a repetir um ciclo anterior.

### 10.2. Atos

| Ato | Conflito | Mecânica introduzida | Fecho |
|---|---|---|---|
| **Prólogo — O Núcleo Moribundo** | Sobreviver e reforçar a câmara | Mana, manutenção e primeiro recurso | A primeira brecha se abre |
| **Ato I — O Arquivo Desperta** | Derrotar o guardião e entender a anomalia | Combate, nível, atributos e equipamento | O protagonista recebe uma marca impossível |
| **Ato II — As Três Coroas** | Negociar com Nhyra, Varka e Maelith | Vínculo, missão conjunta e linhagem | Duas rotas soberanas aparecem |
| **Ato III — A Guerra Dividida** | Escolher Serevine ou Ferrasha | Mapa, domínio, companheiro e decisão de rota | Um selo revela o caminho de Azhrana |
| **Ato IV — A Ruína** | Enfrentar Azhrana e decidir o destino da Semente | Exército de linhagem e escolhas finais | Um dos finais de primeira campanha |
| **New Game+ — Sangue que Recorda** | Levar um legado à linha temporal seguinte | Rota alternativa e memória parcial | Dois selos abrem o domínio de Oriane |
| **Final verdadeiro — O Primeiro Erro** | Descobrir quem construiu o Arquivo | Reescrita limitada de causalidade | Quebra ou aceitação consciente do ciclo |

### 10.3. Finais

| Final | Requisitos | Decisão |
|---|---|---|
| **Vigília** | Núcleo preservado e alianças suficientes | Distribuir a Semente entre os domínios |
| **Ascensão** | Poder pessoal e pacto com Azhrana | Absorver a Semente e tornar-se seu guardião único |
| **Dinastia** | Linhagens diversificadas e Câmara aprimorada | Criar uma rede de herdeiros autônomos |
| **Primeiro Amanhecer** | Duas rotas, Oriane e flags de verdade | Romper o ciclo do Arquivo sem apagar os vínculos |

O final não depende apenas de nível. Flags de confiança, uso das linhagens e decisões sobre o Núcleo alteram cenas e epílogos.

## 11. Interface, acessibilidade e apresentação

### 11.1. Layout progressivo

A tela utiliza tipografia monoespaçada, fundo escuro e uma coluna narrativa central. Recursos surgem lateralmente apenas quando existem; tabs aparecem apenas quando há mais de um local. Cores têm função semântica: cinza para texto, violeta para mana, vermelho para ameaça, azul pálido para o Arquivo e a cor própria de cada Monarca em cenas especiais.

O visual permanece legível em desktop e mobile. Em telas estreitas, status e ações ficam abaixo do log; nenhuma ação essencial depende de hover. Os comandos são navegáveis por teclado e possuem foco visível.

### 11.2. Regras de texto

O log usa frases curtas no início e permite parágrafos maiores somente em setpieces e diálogos. Botões descrevem verbos, não resultados secretos. Condições bloqueadas devem explicar o requisito quando essa informação já é conhecida pelo protagonista.

| Situação | Forma correta | Forma incorreta |
|---|---|---|
| Recurso insuficiente | “reforçar a entrada — requer 4 pedras” | Botão silenciosamente desabilitado |
| Ataque anunciado | “a fera abaixa o corpo. ela vai saltar.” | Dano letal sem pista |
| Escolha irreversível | Confirmação com consequência conhecida | Uma resposta casual encerra uma rota |
| Cena adulta | Convite, modo e saída disponíveis | Iniciar automaticamente após combate |

### 11.3. Acessibilidade e privacidade

O jogo inclui tamanho de texto, alto contraste, redução de movimento, silenciar áudio, ocultar imagens, modo de conteúdo e pausa. Toda informação visual relevante também aparece em texto. Não existe telemetria externa na versão base; dados de playtest são coletados somente em builds específicas e com consentimento separado.

## 12. Direção de arte e assets

Imagens aparecem como **pontuação dramática**, não decoração constante. O texto continua sendo a superfície principal.

| Categoria | Baseline de produção | Uso |
|---|---|---|
| Ambientes | 8–12 | Núcleo, corredores, quatro domínios e finais |
| Retratos | 2 expressões × 7 Monarcas | Entrada e estado de confiança |
| Cenas de vínculo não explícitas | 1–2 × 7 | Marcos emocionais e pactos |
| Cenas explícitas | 1–2 × 7, com variante segura | Marcos opcionais de intimidade |
| Linhagens | 1 silhueta/portrait por arquétipo | Roster e companheiro |
| UI e ícones | 12–20 | Recursos, estados e equipamento |

A estrutura canônica será:

```text
assets/
├── manifest.js
├── images/
│   ├── environments/
│   ├── monarchs/<monarch-id>/portraits/
│   ├── monarchs/<monarch-id>/scenes/safe/
│   ├── monarchs/<monarch-id>/scenes/explicit/
│   ├── lineages/
│   └── ui/
└── audio/
    ├── ambience/
    └── ui/
```

Cada asset possui ID, caminho local, personagem, cena, classificação, dimensões, texto alternativo e fallback no manifesto. Assets explícitos não são pré-carregados antes da confirmação adulta. O pacote final não depende de URLs remotas.

## 13. Áudio

Áudio é complementar e pode ser removido sem perda de compreensão. A baseline inclui ambiência discreta do Núcleo, uma textura por domínio, sinais curtos de interface e alertas de ameaça. Voz, música contínua orquestral e sons explícitos detalhados ficam fora da versão base. O jogo inicia sem áudio até uma interação do usuário e oferece controle persistente de volume.

## 14. Conteúdo, autoria e localização

Cenas são escritas como unidades curtas, identificáveis e testáveis. Cada Monarca precisa de uma ficha com objetivo, medo, limite, voz, arco, condições de vínculo, consequências e vocabulário proibido. A revisão deve verificar agência e continuidade, não apenas gramática.

O idioma canônico inicial será português brasileiro. IDs, código e nomes de arquivo permanecem em inglês/kebab-case; todo texto exibido ao jogador passa por catálogo de localização. A estrutura permite tradução futura, mas a primeira versão não exige múltiplos idiomas.

## 15. Balanceamento e playtest

Sem analytics de produção, as metas abaixo serão verificadas por testes locais e sessões observadas.

| Objetivo | Critério de playtest |
|---|---|
| Abertura legível | O jogador realiza a primeira ação em até 10 segundos sem instrução externa. |
| Descoberta natural | Pelo menos 80% dos testadores explicam o ciclo Núcleo → portal → retorno após 10 minutos. |
| Urgência justa | Nenhum testador perde progresso essencial por fechar o jogo ou deixar a aba oculta. |
| Combate compreensível | Ataques anunciados são reconhecidos antes da segunda luta de chefe. |
| Relação significativa | O jogador consegue explicar por que uma Monarca confiou ou recusou uma decisão. |
| Ausência de grind | Nenhum marco principal exige repetir a mesma ação trivial por mais de cinco minutos. |
| Conteúdo controlável | Modos explícito, sensual e ocultar levam ao mesmo estado mecânico. |
| Rejogabilidade | A rota alternativa muda conteúdo, habilidade e final de arco, não apenas texto cosmético. |

## 16. Critérios de conclusão do jogo completo

O design será considerado implementado somente quando todos os itens abaixo estiverem atendidos:

| Área | Critério de aceite |
|---|---|
| Prólogo | Começa com um botão e chega à primeira brecha sem menu antecipado. |
| Núcleo | Possui quatro estados, drenagem apenas ativa, emergência e invasão recuperável. |
| Progressão | Cinco atributos, nível, três slots de equipamento e três habilidades equipáveis funcionam. |
| Exploração | Classes de portal, extração, loot pendente e derrota segura estão completas. |
| Monarcas | As sete possuem arco, vínculo, benefício e conteúdo visual; a ordem respeita a estrutura definida. |
| Consentimento | Nenhuma cena adulta pode iniciar sem estado adulto, autonomia e confirmação; skip preserva mecânica. |
| Linhagem | Geração determinística, limite, quatro funções e regra de não sexualização estão implementados. |
| Narrativa | Quatro finais, New Game+ e final verdadeiro são alcançáveis e testados. |
| Offline | O pacote funciona sem rede e não dispara requisições externas. |
| Save | Autosave, exportar, importar, recuperar e migrar passam pelos testes definidos no SDD. |
| Acessibilidade | Teclado, foco, texto ajustável, redução de movimento e ocultação de imagens funcionam. |

## 17. Riscos e mitigação

| Risco | Impacto | Mitigação de design |
|---|---|---|
| Escopo de sete rotas | Conteúdo e arte podem crescer além do sustentável | Três atos compartilhados, uma bifurcação compacta, final convergente e New Game+. |
| Erotismo eclipsar personagens | Monarcas tornam-se recompensas planas | Arco, objetivo e recusa próprios; intimidade só após autonomia e vínculo. |
| Linhagem sugerir conteúdo impróprio | Risco ético e de distribuição | Unidades entram apenas adultas; nunca romanceáveis; nenhum asset infantil. |
| Pressão parecer punição real | Abandono e save perdido | Sem drenagem offline, perdas limitadas e recuperação garantida. |
| Inspiração parecer cópia | Risco criativo e jurídico | Terminologia, elenco, lore e arte originais; revisão de marca/licença antes de lançar. |
| Interface crescer demais | Perda da identidade minimalista | Orçamento de componentes por estágio e testes de revelação. |
| Assets explícitos vazarem em modo seguro | Quebra de confiança | Manifesto por classificação, carregamento condicionado e testes de rede/DOM. |
| Save do Red Den ser sobrescrito | Perda de progresso anterior | Chave de save separada e nenhuma migração automática entre jogos. |

## 18. Referências

[1]: https://adarkroom.doublespeakgames.com/ "A Dark Room — jogo público"
[2]: https://github.com/doublespeakgames/adarkroom "doublespeakgames/adarkroom — A Minimalist Text Adventure"
[3]: https://www.tecmundo.com.br/minha-serie/600240-solo-leveling-conheca-todos-os-arcos-do-manhwa-e-do-anime.htm "Solo Leveling: conheça todos os arcos do manhwa e do anime"

---

**Próximo documento:** [SoloBreeding — Software Design Document](./2026-08-02-solobreeding-sdd.md)
