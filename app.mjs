import { registrarDesempenhoGrafico, resumirDesempenhoGrafico } from './graficos.mjs';
import { verificarViradaAnoDesempenho as aplicarViradaAnoDesempenho } from './game/desempenho.mjs';
import { parseBancoPerguntas, parseQuestoesModulos, parseConceitosModulos } from './banco-perguntas.mjs';
import { reduzirPontos } from './game/pontuacao.mjs';
import { faseLiberaGabarito } from './game/gabaritos.mjs';
import {
    componentes as componentesMisturas,
    pontuarEntrega,
    receitas as receitasMisturas,
    validarMistura
} from './game/minijogo-misturas.mjs';
import {
    collection,
    deleteDoc,
    doc,
    getDoc,
    getDocs,
    onSnapshot,
    query,
    serverTimestamp,
    setDoc,
    where,
    writeBatch
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import {
    cadastrarComEmailESenha,
    carregarPerfilFirestore,
    db,
    entrarComEmailESenha,
    encerrarSessaoFirebase,
    firebaseConfigurado,
    obterUsuarioAtualFirebase,
    observarSessaoInicial,
    salvarPerfilFirestore
} from './firebase.mjs';

const SALA_CODIGO_CARACTERES = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function gerarCodigoSala() {
    const bytes = new Uint8Array(12);
    if (!globalThis.crypto?.getRandomValues) {
        const error = new Error('Este navegador não oferece geração segura de códigos.');
        error.code = 'crypto-unavailable';
        throw error;
    }
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, byte => SALA_CODIGO_CARACTERES[byte % SALA_CODIGO_CARACTERES.length]).join('');
}

function formatarCodigoSala(codigo) {
    return codigo.match(/.{1,4}/g)?.join('-') || codigo;
}

function mensagemErroFirestore(error, contexto) {
    const mensagens = {
        'permission-denied': 'O Firestore negou a operação. Confirme se as regras publicadas correspondem ao projeto Firebase configurado.',
        unauthenticated: 'O Firebase não reconheceu sua sessão. Saia e entre novamente.',
        unavailable: 'O Firestore está indisponível. Verifique a conexão ou tente novamente mais tarde.',
        'failed-precondition': 'O Firestore não está pronto para esta operação. Confirme se o banco de dados está criado e configurado.',
        'not-found': 'O banco de dados ou recurso solicitado não foi encontrado.',
        'resource-exhausted': 'O limite de uso do Firebase foi atingido. Aguarde e tente novamente.',
        'deadline-exceeded': 'A conexão com o Firestore expirou. Tente novamente.',
        'already-exists': 'O código da sala já existe. Tente criar a sala novamente.',
        'invalid-argument': 'Os dados enviados para criar a sala são inválidos.',
        'crypto-unavailable': 'Este navegador não oferece geração segura de códigos. Atualize o navegador ou use um contexto HTTPS.',
        'auth/network-request-failed': 'Não foi possível conectar ao Firebase Auth. Verifique a conexão.',
        'auth/user-token-expired': 'Sua sessão expirou. Saia e entre novamente.',
        'auth/invalid-user-token': 'A sessão Firebase é inválida. Saia e entre novamente.',
        'auth/operation-not-allowed': 'O método de autenticação usado pelo projeto Firebase está desativado.',
        'auth/project-not-found': 'O projeto Firebase configurado não foi encontrado.',
        'auth/invalid-api-key': 'A chave de API do Firebase configurada é inválida.',
        'auth/app-not-authorized': 'Este domínio não está autorizado para usar o Firebase.',
        'auth/unauthorized-domain': 'Este domínio não está autorizado no Firebase Authentication.'
    };
    const mensagem = mensagens[error?.code] || `${contexto} Verifique a conexão e a configuração do Firebase.`;
    const diagnostico = error?.code
        || [error?.name, typeof error?.message === 'string' ? error.message.slice(0, 180) : 'erro sem detalhes']
            .filter(Boolean)
            .join(': ');
    return `${mensagem} (diagnóstico: ${diagnostico})`;
}

//não sei onde estava o erro mas se resolveu sozinho
const app = {
            usuarioAtual: null,
            firebaseUid: null,
            // --- NOVAS PROPRIEDADES ADICIONADAS ---
            usuario: null,
            temaSelecionado: 'light-1',
            fonteSelecionada: 'inter',
            tamanhoFonte: 'medio',
            categoriaLojaSelecionada: 'todos',
            filtroInventario: 'claros',
            leituraEmAndamento: false,
            falaAcessibilidade: null,
            // --------------------------------------
            perguntaAtualIdx: 0,
            bancoPerguntas: null,
            bancoModulos: null,
            bancoConceitos: null,
            bancoPerguntasPromise: null,
            gameState: { 
                nivelAtual: 1, 
                pontuacao: 0, 
                pontuacaoAtual: 0,
                acertos: 0,
                dicasUsadas: 0,
                dicasDisponiveis: 3,
                CUSTO_DICA: 10
            },
            auxiliarSelecionado: null,
            nivelPendente: null,
            tagPendente: null,
            ordemFasePendente: null,
            ordemFaseAtual: null,
            sons: {},
            desempenhoChart: null,
            graficosEstudoChart: null,
            intervaloVerificacaoHistorico: null,
            graficosMinigameChart: null,
            memoryMatch: { dificuldade: 'facil', cartas: [], abertas: [], pares: 0, erros: 0, pontuacao: 0, inicio: 0, timer: null, bloqueado: false },
            periodicGraph: { dificuldade: 'facil', propriedade: null, elementos: [], colocados: 0, tentativas: 0, pontuacao: 0, finalizado: false },
            equationBalance: { dificuldade: 'facil', equacao: null, coeficientes: [], inicio: 0, tentativas: 0, pontuacao: 0, finalizado: false, timer: null },
            minijogoMisturas: { estoques: {}, bancada: {}, pedido: null, pontuacao: 0, feedback: '', misturado: false },
            origemMinigames: 'tabela',
            salaAtual: null,
            salaUnsubscribers: [],
            salaAtividades: [],
            salaMembros: [],
            conclusoesAtividadeUnsubscribers: new Map(),
            atividadeEmEdicao: null,
            atividadeEmAndamento: null,
            salasPublicasUnsubscribe: null,

            ajustarFonteAcessibilidade(direcao) {
                const tamanhos = ['pequeno', 'medio', 'grande'];
                const tamanhoAtual = this.contaPadrao?.tamanhoFonte
                    || localStorage.getItem('tamanhoFonte')
                    || this.tamanhoFonte
                    || 'medio';
                const indiceSalvo = tamanhos.indexOf(tamanhoAtual);
                const indiceAtual = indiceSalvo === -1 ? 1 : indiceSalvo;
                const novoIndice = Math.max(0, Math.min(tamanhos.length - 1, indiceAtual + direcao));
                if (novoIndice !== indiceAtual) this.alterarTamanhoFonte(tamanhos[novoIndice]);
            },

            alternarModoEscuro() {
                const ativado = document.body.classList.toggle('accessibility-dark-mode');
                localStorage.setItem('modoEscuroAcessibilidade', String(ativado));
                document.getElementById('accessibility-dark-toggle')?.setAttribute('aria-pressed', String(ativado));
            },

            carregarPreferenciasAcessibilidade() {
                const modoEscuro = localStorage.getItem('modoEscuroAcessibilidade') === 'true';
                document.body.classList.remove('accessibility-high-contrast');
                localStorage.removeItem('altoContrasteAcessibilidade');
                document.body.classList.toggle('accessibility-dark-mode', modoEscuro);
                document.getElementById('accessibility-dark-toggle')?.setAttribute('aria-pressed', String(modoEscuro));
            },

            alternarLeitura() {
                const status = document.getElementById('accessibility-status');
                const botao = document.getElementById('accessibility-read-toggle');
                const rotulo = document.getElementById('accessibility-read-label');
                const sintese = window.speechSynthesis;

                if (!sintese || typeof window.SpeechSynthesisUtterance !== 'function') {
                    status.textContent = 'Leitura em voz alta não é compatível com este navegador.';
                    return;
                }

                if (this.leituraEmAndamento) {
                    this.leituraEmAndamento = false;
                    this.falaAcessibilidade = null;
                    sintese.cancel();
                    botao.setAttribute('aria-pressed', 'false');
                    rotulo.textContent = 'Leitura';
                    status.textContent = 'Leitura interrompida.';
                    return;
                }

                const texto = document.body.innerText.trim();
                if (!texto) {
                    status.textContent = 'Não há conteúdo visível para leitura.';
                    return;
                }

                const fala = new window.SpeechSynthesisUtterance(texto);
                fala.lang = 'pt-BR';
                fala.rate = 0.95;
                fala.onend = () => {
                    if (this.falaAcessibilidade !== fala) return;
                    this.leituraEmAndamento = false;
                    this.falaAcessibilidade = null;
                    botao.setAttribute('aria-pressed', 'false');
                    rotulo.textContent = 'Leitura';
                    status.textContent = 'Leitura finalizada.';
                };
                fala.onerror = () => {
                    if (this.falaAcessibilidade !== fala) return;
                    this.leituraEmAndamento = false;
                    this.falaAcessibilidade = null;
                    botao.setAttribute('aria-pressed', 'false');
                    rotulo.textContent = 'Leitura';
                    status.textContent = 'Não foi possível concluir a leitura em voz alta.';
                };

                sintese.cancel();
                this.falaAcessibilidade = fala;
                this.leituraEmAndamento = true;
                botao.setAttribute('aria-pressed', 'true');
                rotulo.textContent = 'Parar leitura';
                status.textContent = 'Leitura em andamento.';
                sintese.speak(fala);
            },

            observarVisibilidadeMenu() {
                const mainMenu = document.getElementById('main-menu');
                const controles = document.querySelector('.top-controls');
                if (!mainMenu || !controles) return;

                const atualizar = () => {
                    controles.style.display = mainMenu.style.display === 'block' ? 'flex' : 'none';
                };
                atualizar();
                new MutationObserver(atualizar).observe(mainMenu, { attributes: true, attributeFilter: ['style'] });
            },
            observarVisibilidadeLogo() {
                const cabecalho = document.querySelector('.brand-header');
                const telasPermitidas = ['login-screen', 'main-menu', 'config-screen', 'tutorial-intro-screen']
                    .map(id => document.getElementById(id))
                    .filter(Boolean);
                const dashboard = document.getElementById('config-screen');
                if (!cabecalho || !dashboard || telasPermitidas.length === 0) return;

                const atualizar = () => {
                    const logoVisivel = telasPermitidas.some(tela => tela.style.display !== 'none');
                    cabecalho.style.display = logoVisivel ? 'flex' : 'none';
                    cabecalho.classList.toggle('brand-header--dashboard-enter', dashboard.style.display !== 'none');
                };

                atualizar();
                telasPermitidas.forEach(tela => {
                    new MutationObserver(atualizar).observe(tela, { attributes: true, attributeFilter: ['style'] });
                });
            },
            observarVisibilidadePlayer() {
                const player = document.getElementById('music-player');
                if (!player) return;

                const telasPermitidas = ['main-menu', 'levels-screen'];
                const telasQueBloqueiamPlayer = [
                    'login-screen',
                    'tutorial-intro-screen',
                    'conceito-box',
                    'question-box',
                    'stats-screen',
                    'final-warning-screen',
                    'auxiliar-screen',
                    'minigame-screen',
                    'rooms-screen',
                    'config-screen',
                    'inventory-screen',
                    'profile-screen',
                    'shop-screen',
                    'ranking-screen',
                    'periodic-table-screen'
                ];
                const overlay = document.getElementById('modal-overlay');
                const telasObservadas = [...telasPermitidas, ...telasQueBloqueiamPlayer]
                    .map(id => document.getElementById(id))
                    .filter(Boolean);

                const atualizar = () => {
                    const telaPermitidaVisivel = telasPermitidas.some(id => {
                        const tela = document.getElementById(id);
                        return tela && getComputedStyle(tela).display !== 'none';
                    });
                    const telaQueBloqueiaVisivel = telasQueBloqueiamPlayer.some(id => {
                        const tela = document.getElementById(id);
                        return tela && getComputedStyle(tela).display !== 'none';
                    });
                    const playerDeveFicarOculto = !telaPermitidaVisivel
                        || telaQueBloqueiaVisivel
                        || (overlay && getComputedStyle(overlay).display !== 'none');
                    player.classList.toggle('music-player-hidden', playerDeveFicarOculto);
                    player.setAttribute('aria-hidden', String(playerDeveFicarOculto));
                };

                atualizar();
                [...telasObservadas, overlay].filter(Boolean).forEach(tela => {
                    new MutationObserver(atualizar).observe(tela, { attributes: true, attributeFilter: ['style'] });
                });

                const atualizarEstadoExpandido = () => {
                    const expandido = player.dataset.pinned === 'true'
                        || player.matches(':hover, :focus-within');
                    player.classList.toggle('music-player-expanded', expandido);
                    player.setAttribute('aria-expanded', String(expandido));
                    this.atualizarControlesPlaylist();
                };
                player.addEventListener('mouseenter', atualizarEstadoExpandido);
                player.addEventListener('mouseleave', atualizarEstadoExpandido);
                player.addEventListener('focusin', atualizarEstadoExpandido);
                player.addEventListener('focusout', () => requestAnimationFrame(atualizarEstadoExpandido));
                player.addEventListener('click', event => {
                    if (event.target.closest('button, input')) {
                        player.dataset.pinned = 'true';
                    } else {
                        player.dataset.pinned = String(player.dataset.pinned !== 'true');
                    }
                    atualizarEstadoExpandido();
                });
                player.addEventListener('keydown', event => {
                    if (event.target !== player || !['Enter', ' '].includes(event.key)) return;
                    event.preventDefault();
                    player.dataset.pinned = String(player.dataset.pinned !== 'true');
                    atualizarEstadoExpandido();
                });
            },
            ocultarTodasAsTelas() {
    const telas = [
        'main-menu',
        'levels-screen',
        'conceito-box',
        'question-box',
        'stats-screen',
        'config-screen',
        'stats-panel',
        'inventory-screen',
        'final-warning-screen',
        'auxiliar-screen',
        'profile-screen',
        'shop-screen',
        'ranking-screen',
                    'rooms-screen',
                'periodic-table-screen',
                'minigame-screen'
    ];

        this.limparObservadoresSala();
        this.limparObservadorSalasPublicas();
    telas.forEach(id => {
        const tela = document.getElementById(id);

        if (tela) {
            tela.style.display = 'none';
        }
    });

    const overlay = document.getElementById('modal-overlay');

    if (overlay) {
        overlay.style.display = 'none';
    }
},
            
            inicializarSons() {
                const basePath = 'sounds/';
                this.sons = {
                    acerto: new Howl({ src: [basePath + 'acerto.mp3'], volume: 0.8 }),
                    erro: new Howl({ src: [basePath + 'erro.mp3'], volume: 0.8 }),
                    conquista: new Howl({ src: [basePath + 'conquista.mp3'], volume: 0.8 }),
                    vitoria: new Howl({ src: [basePath + 'vitoria.mp3'], volume: 0.8 }),
                    derrota: new Howl({ src: [basePath + 'derrota.mp3'], volume: 0.8 })
                };
            },

            tocarSom(chave) {
                if (this.sons && this.sons[chave]) {
                    try {
                        this.sons[chave].play();
                    } catch (e) {
                        console.warn('Não foi possível tocar o som:', chave, e);
                    }
                }
            },
            
            // ============================================
            // VERIFICAÇÃO DE DISPONIBILIDADE DO LOCALSTORAGE
            // ============================================
            isLocalStorageAvailable() {
                try {
                    const test = '__teste__';
                    localStorage.setItem(test, test);
                    localStorage.removeItem(test);
                    return true;
                } catch (e) {
                    return false;
                }
            },

            salvarDados(chave, dados, sincronizarFirestore = true) {
                if (this.isLocalStorageAvailable()) {
                    try {
                        localStorage.setItem(chave, JSON.stringify(dados));
                    } catch (e) {}
                }

                if (sincronizarFirestore && chave.startsWith('usuario_') && this.firebaseUid && dados && typeof dados === 'object') {
                    const perfilSnapshot = JSON.parse(JSON.stringify(dados));
                    salvarPerfilFirestore(this.firebaseUid, perfilSnapshot).catch(error => {
                        console.error('Não foi possível sincronizar o perfil com o Firestore:', error);
                    });
                }
            },

            carregarDados(chave, padraoValor = null) {
                if (!this.isLocalStorageAvailable()) return padraoValor;
                try {
                    const dados = localStorage.getItem(chave);
                    return dados ? JSON.parse(dados) : padraoValor;
                } catch (e) {
                    return padraoValor;
                }
            },

            verificarViradaAnoDesempenho(persistir = true) {
                if (!this.usuarioAtual || !this.contaPadrao) return false;

                const resultado = aplicarViradaAnoDesempenho(this.contaPadrao);
                if (resultado.limpo && this.isLocalStorageAvailable()) {
                    localStorage.removeItem(`historico_${this.usuarioAtual}`);
                }
                if (resultado.atualizado && persistir) {
                    this.salvarDados(`usuario_${this.usuarioAtual}`, this.contaPadrao);
                }
                return resultado.atualizado;
            },

            inicializarVerificacaoAnualDesempenho() {
                this.verificarViradaAnoDesempenho(false);
                if (!this.intervaloVerificacaoHistorico) {
                    this.intervaloVerificacaoHistorico = setInterval(
                        () => this.verificarViradaAnoDesempenho(),
                        60_000
                    );
                }
            },

            obterCatalogoBadges() {
                return [
                    { nome: "Primeiros Passos", icone: "👶", descricao: "Conclua a sua primeira fase com pontuação mínima.", pontos: 10 },
                    { nome: "Independente", icone: "💪", descricao: "Complete uma fase sem usar nenhuma dica!", pontos: 50 },
                    { nome: "Rápido Aprendiz", icone: "⚡", descricao: "Avance para a 3ª fase com pontuação mínima!", pontos: 50 },
                    { nome: "Perfeição Química", icone: "🏆", descricao: "Gabarite todas as perguntas em uma única fase!", pontos: 100 },
                    { nome: "Mente Brilhante", icone: "⭐", descricao: "Acumule um total de 125 pontos em sua jornada.", pontos: 100 },
                    { nome: "Aprendiz Consistente", icone: "📈", descricao: "Complete 5 fases seguidas com 4 ou mais acertos!", pontos: 500 },
                    { nome: "Inteligência Pura", icone: "🧠", descricao: "Complete 5 fases sem usar nenhuma dica!", pontos: 150 },
                    { nome: "Mestre da Química Básica", icone: "📚", descricao: "Conclua as fases jogáveis do Módulo 2: Química básica.", pontos: 100 },
                    { nome: "Sábio Físico-Químico", icone: "🔬", descricao: "Conclua as fases jogáveis do Módulo 3: Físico-química.", pontos: 100 },
                    { nome: "Gênio da Química Orgânica", icone: "🧪", descricao: "Conclua as fases jogáveis do Módulo 4: Química orgânica.", pontos: 100 },
                    { nome: "Vencedor de Desafios", icone: "🎯", descricao: "Complete a 10ª fase (Cinética Química)!", pontos: 120 },
                    { nome: "Químico Impecável", icone: "✨", descricao: "Gabarite uma fase a partir do Módulo 2!", pontos: 100 },
                    { nome: "Lenda Viva", icone: "👑", descricao: "Acumule um total de 250 pontos em sua jornada!", pontos: 100 },
                    { nome: "Jornada Épica", icone: "🚀", descricao: "Complete 10 fases com desempenho consistente!", pontos: 150 },
                    { nome: "Mestre Supremo", icone: "👨‍🎓", descricao: "Gabarite a prova final - você é um verdadeiro Doutor em Química!", pontos: 1000 },
                    { nome: "Campeão do Breaking Game", icone: "🎮", descricao: "Complete o desafio final com 60% ou mais de acerto!", pontos: 150 },
                    { nome: "Padrão Periódico", icone: "📈", descricao: "Complete uma rodada do gráfico de propriedades periódicas.", pontos: 150 },
                    { nome: "Memória Atômica", icone: "🧠", descricao: "Complete o Memory Match sem erros.", pontos: 150 },
                    { nome: "Mestre do Balanceamento", icone: "🎯", descricao: "Balanceie uma equação química corretamente.", pontos: 150 }
                ];
            },

            obterBadgeMeta(nome) {
                return this.obterCatalogoBadges().find(b => b.nome === nome) || { pontos: 0 };
            },

            obterPerfilPadrao() {
                const itensCompletos = this.temasDisponiveis.map(item => item.id);

                return {
                    nome: "user",
                    pontuacaoTotal: 100000,
                    nivelMaximo: 14,
                    badges: this.obterCatalogoBadges(),
                    historico: [],
                    dificuldade: 'facil',
                    temaCurrent: "light-1",
                    tamanhoFonte: "medio",
                    avatarUrl: "",
                    itensComprados: itensCompletos,
                    bonusDobroPontos: { fasesRestantes: 3 },
                    dicasCompradas: 100,
                    elementosDesbloqueados: this.elementosQuimicos.map(elemento => elemento.numero)
                };
            },

            obterPerfilUser0() {
                return {
                    nome: "user0",
                    pontuacaoTotal: 100000,
                    nivelMaximo: 14,
                    badges: this.obterCatalogoBadges(),
                    historico: [
                        { fase: 1, data: "01/01/2026 às 10:00", acertos: 5, pontos: 250, dicasUsadas: 0 },
                        { fase: 2, data: "01/01/2026 às 10:30", acertos: 5, pontos: 250, dicasUsadas: 0 },
                        { fase: 3, data: "01/01/2026 às 11:00", acertos: 5, pontos: 250, dicasUsadas: 0 },
                        { fase: 4, data: "01/01/2026 às 11:30", acertos: 5, pontos: 250, dicasUsadas: 0 },
                        { fase: 5, data: "01/01/2026 às 12:00", acertos: 5, pontos: 250, dicasUsadas: 0 },
                        { fase: 10, data: "01/01/2026 às 12:30", acertos: 5, pontos: 250, dicasUsadas: 0 },
                        { fase: 14, data: "01/01/2026 às 13:00", acertos: 10, pontos: 500, dicasUsadas: 0 }
                    ],
                    temaCurrent: "light-1",
                    tamanhoFonte: "medio",
                    itensComprados: ['light-1','light-2','light-3','light-4','light-5','light-6','light-7','dark-1','dark-2','dark-3','dark-4','dark-5','dark-6','dark-7','daltonismo','deuteranomalia','protanomalia','protanopia','deuteranopia','tritanomalia','tritanopia']
                };
            },

            inicializarConta() {
                this.contaPadrao = this.obterPerfilPadrao();
            },
            carregarBancoPerguntas() {
                if (!this.bancoPerguntasPromise) {
                    this.bancoPerguntasPromise = Promise.all([
                        fetch(new URL('./perguntas.md', import.meta.url)),
                        fetch(new URL('./modulos/questoes_quimica_modulo_1_breaking_game.md', import.meta.url)),
                        fetch(new URL('./modulos/questoes_quimica_modulo_2_breaking_game.md', import.meta.url)),
                        fetch(new URL('./modulos/conceitos_modulo1.md', import.meta.url)),
                        fetch(new URL('./modulos/conceitos_modulo2.md', import.meta.url)),
                        fetch(new URL('./modulos/conceitos_modulo3.md', import.meta.url)),
                        fetch(new URL('./modulos/conceitos_modulo4.md', import.meta.url))
                    ]).then(async (respostas) => {
                        const [
                            respostaBanco,
                            respostaModulo1,
                            respostaModulo2,
                            respostaConceitos1,
                            respostaConceitos2,
                            respostaConceitos3,
                            respostaConceitos4
                        ] = respostas;
                        if (!respostaBanco.ok) throw new Error(`Falha ao carregar perguntas.md: HTTP ${respostaBanco.status}`);
                        if (!respostaModulo1.ok) throw new Error(`Falha ao carregar questões do módulo 1: HTTP ${respostaModulo1.status}`);
                        if (!respostaModulo2.ok) throw new Error(`Falha ao carregar questões do módulo 2: HTTP ${respostaModulo2.status}`);
                        respostas.slice(3).forEach((resposta, indice) => {
                            if (!resposta.ok) throw new Error(`Falha ao carregar conceitos do módulo ${indice + 1}: HTTP ${resposta.status}`);
                        });

                        const [
                            markdownBanco,
                            markdownModulo1,
                            markdownModulo2,
                            markdownConceitos1,
                            markdownConceitos2,
                            markdownConceitos3,
                            markdownConceitos4
                        ] = await Promise.all(respostas.map(resposta => resposta.text()));
                        this.bancoPerguntas = parseBancoPerguntas(markdownBanco);
                        this.bancoModulos = {
                            ...parseQuestoesModulos(markdownModulo1),
                            ...parseQuestoesModulos(markdownModulo2)
                        };
                        this.bancoConceitos = {
                            ...parseConceitosModulos(markdownConceitos1),
                            ...parseConceitosModulos(markdownConceitos2),
                            ...parseConceitosModulos(markdownConceitos3),
                            ...parseConceitosModulos(markdownConceitos4)
                        };
                        return this.bancoPerguntas;
                    }).catch(error => {
                        this.bancoPerguntasPromise = null;
                        throw error;
                    });
                }
                return this.bancoPerguntasPromise;
            },
            obterDificuldadeSelecionada() {
                const dificuldade = this.contaPadrao?.dificuldade;
                return ['facil', 'medio', 'dificil', 'vestibular'].includes(dificuldade) ? dificuldade : 'facil';
            },
            obterPerguntasNivel(nivel, dificuldade = this.obterDificuldadeSelecionada()) {
                if (Number(nivel) === 14) return this.questoes.nivel14;

                const topicosPorFase = {
                    15: '1.1',
                    1: '1.3',
                    5: '1.2',
                    2: '2.4',
                    3: '2.4',
                    4: '2.4'
                };
                const topicoModulo = topicosPorFase[Number(nivel)];
                if (topicoModulo) {
                    return this.bancoModulos?.[topicoModulo]?.[dificuldade]
                        || this.bancoPerguntas?.fases[nivel]?.[dificuldade];
                }
                return this.bancoPerguntas?.fases[nivel]?.[dificuldade];
            },
            obterConceitoNivel(nivel) {
                const topicosPorFase = {
                    15: '1.1',
                    5: '1.2',
                    1: '1.4',
                    16: '1.5',
                    20: '2.1',
                    21: '2.2',
                    22: '2.3',
                    23: '2.4',
                    4: '2.5',
                    3: '2.6',
                    2: '2.7',
                    24: '2.8',
                    12: '3.1',
                    6: '3.2',
                    7: '3.3',
                    8: '3.4',
                    9: '3.5',
                    10: '3.6',
                    17: '3.7',
                    11: '4.1',
                    13: '4.2',
                    18: '4.3',
                    19: '4.4'
                };
                const topico = topicosPorFase[Number(nivel)];
                const dificuldade = this.obterDificuldadeSelecionada();
                return topico ? this.bancoConceitos?.[topico]?.[dificuldade] : null;
            },
            atualizarInterfaceDificuldade() {
                const dificuldade = this.obterDificuldadeSelecionada();
                document.querySelectorAll('#tutorial-difficulty-select, #dashboard-difficulty-select')
                    .forEach(seletor => { seletor.value = dificuldade; });
                const resumo = this.bancoPerguntas?.resumosDificuldade[dificuldade] || '';
                const nomeDificuldade = {
                    facil: 'Fácil',
                    medio: 'Médio',
                    dificil: 'Difícil',
                    vestibular: 'Vestibular'
                }[dificuldade];
                ['tutorial-difficulty-summary', 'dashboard-difficulty-summary', 'concept-difficulty-summary']
                    .forEach(id => {
                        const elemento = document.getElementById(id);
                        if (elemento) {
                            elemento.textContent = id === 'concept-difficulty-summary'
                                ? `Foco ${nomeDificuldade}: ${resumo}`
                                : resumo;
                        }
                    });
            },
            alterarDificuldade(dificuldade) {
                if (!['facil', 'medio', 'dificil', 'vestibular'].includes(dificuldade)) {
                    console.warn('Dificuldade inválida:', dificuldade);
                    this.atualizarInterfaceDificuldade();
                    return;
                }
                if (!this.contaPadrao) return console.warn('Não foi possível salvar a dificuldade sem um perfil carregado.');
                this.contaPadrao.dificuldade = dificuldade;
                this.salvarDados(`usuario_${this.usuarioAtual}`, this.contaPadrao);
                this.atualizarInterfaceDificuldade();
                if (document.getElementById('gabaritos-view')?.style.display === 'block') {
                    this.renderizarGabaritos();
                }
            },
            podeAcessarDesafioFinal() {
    const historico = this.contaPadrao?.historico || [];

    const resultadoFase13 = historico
        .filter(resultado => Number(resultado.fase) === 13)
        .sort((a, b) => new Date(b.data) - new Date(a.data))[0];

    if (!resultadoFase13) {
        return false;
    }

    const acertos = Number(resultadoFase13.acertos) || 0;

    return acertos >= 3;
},


            contaPadrao: null,

            curriculo: [
                {
                    titulo: "Módulo 1: Matéria, Energia e Laboratório",
                    fases: [
                        { id: 15, ordem: 0, tag: "1.1", nome: "Matéria, energia e transformações" },
                        { id: 5, ordem: 1, tag: "1.2", nome: "Estados físicos e mudanças de fase" },
                        { id: 1, ordem: 2, tag: "1.3", nome: "Métodos de separação de misturas" },
                        { conceitoId: 16, tag: "1.4", nome: "Laboratório: vidrarias, medição e segurança" }
                    ]
                },
                {
                    titulo: "Módulo 2: Átomos, Tabela Periódica e Ligações",
                    fases: [
                        { conceitoId: 20, tag: "2.1", nome: "Estrutura atômica" },
                        { conceitoId: 21, tag: "2.2", nome: "Evolução dos modelos atômicos" },
                        { conceitoId: 22, tag: "2.3", nome: "Propriedades periódicas" },
                        { conceitoId: 23, tag: "2.4", nome: "Tabela periódica" },
                        { id: 4, ordem: 3, tag: "2.4", nome: "Ligações químicas e intermoleculares" },
                        { id: 3, ordem: 4, tag: "2.4", nome: "Polaridade molecular" },
                        { id: 2, ordem: 5, tag: "2.4", nome: "Forças intermoleculares" },
                        { conceitoId: 24, tag: "2.5", nome: "Funções inorgânicas" }
                    ]
                },
                {
                    titulo: "Módulo 3: Química e suas Transformações",
                    fases: [
                        { id: 12, ordem: 6, tag: "3.1", nome: "Reações químicas" },
                        { id: 6, ordem: 7, tag: "3.2", nome: "Estequiometria" },
                        { id: 7, ordem: 8, tag: "3.3", nome: "Soluções" },
                        { id: 8, ordem: 9, tag: "3.4", nome: "Eletroquímica" },
                        { id: 9, ordem: 10, tag: "3.5", nome: "Termoquímica" },
                        { id: 10, ordem: 11, tag: "3.6", nome: "Cinética química" },
                        { conceitoId: 17, tag: "3.7", nome: "Equilíbrio químico" }
                    ]
                },
                {
                    titulo: "Módulo 4: Química Orgânica e Biomoléculas",
                    fases: [
                        { id: 11, ordem: 12, tag: "4.1", nome: "Química orgânica: conceitos e fundamentos" },
                        { id: 13, ordem: 13, tag: "4.2", nome: "Isomeria" },
                        { conceitoId: 18, tag: "4.3", nome: "Polímeros" },
                        { conceitoId: 19, tag: "4.4", nome: "Bioquímica" }
                    ]
                },
                {
                    titulo: "Desafio Final",
                    fases: [
                        { id: 14, tag: "FINAL", nome: "Prova Abrangente - 10 Perguntas" }
                    ]
                }
            ],

            conceitos: {
                nivel1: {
                    professor: "Nesta fase, estudamos <strong>separação de misturas</strong>. Misturas heterogêneas têm duas ou mais fases e podem ser separadas por catação, peneiração, filtração, decantação, levigação, centrifugação ou separação magnética. Misturas homogêneas podem exigir evaporação ou destilação.",
                    assistente: "Antes de escolher o método, identifique o número de fases e a propriedade que diferencia os componentes. Tamanho indica peneiração ou filtração; densidade indica decantação ou levigação; magnetismo indica separação magnética; pontos de ebulição diferentes indicam destilação.",
                    conselheiro: "Relacione cada técnica à propriedade física usada. Água e óleo podem ser separados por decantação, água e sal por evaporação ou destilação simples, e líquidos com pontos de ebulição próximos por destilação fracionada."
                },
                nivel2: {
                    professor: "Nesta fase, estudamos as <strong>forças intermoleculares</strong>. Moléculas apolares apresentam forças de London; moléculas polares apresentam dipolo-dipolo; e ligações de hidrogênio aparecem quando H está ligado a F, O ou N.",
                    assistente: "As forças também explicam pontos de fusão e ebulição. A ordem geral de intensidade é: ligação de hidrogênio, dipolo-dipolo e London. Quanto mais intensa a interação entre moléculas, maior tende a ser a energia necessária para separar as partículas.",
                    conselheiro: "Identifique primeiro a polaridade da molécula e os átomos ligados ao hidrogênio. Depois compare a força mais intensa presente em cada substância para prever suas propriedades físicas."
                },
                nivel3: {
                    professor: "A <strong>polaridade molecular</strong> depende da diferença de eletronegatividade entre os átomos e da geometria da molécula. A soma vetorial dos dipolos pode ser nula em estruturas simétricas ou apresentar resultado diferente de zero em estruturas assimétricas.",
                    assistente: "Água é polar por sua geometria angular. CO₂ é apolar porque é linear e seus dipolos se anulam. CCl₄ é apolar pela simetria tetraédrica; CHCl₃ é polar porque a substituição quebra essa simetria.",
                    conselheiro: "Faça dois passos: analise as diferenças de eletronegatividade e depois a geometria. Solventes polares dissolvem solutos polares ou iônicos com melhor afinidade; substâncias apolares tendem a dissolver outras substâncias apolares."
                },
                nivel4: {
                    professor: "Os átomos formam ligações para alcançar maior estabilidade. Na <strong>ligação iônica</strong>, elétrons são transferidos; na <strong>covalente</strong>, são compartilhados; e na <strong>metálica</strong>, elétrons estão deslocalizados em um mar de elétrons.",
                    assistente: "Metal com ametal tende à ligação iônica, ametais entre si tendem à covalente e átomos metálicos formam ligação metálica. A regra do octeto é uma referência geral, mas existem exceções, como BF₃.",
                    conselheiro: "Identifique a natureza dos elementos envolvidos. Depois relacione o tipo de ligação às propriedades: compostos iônicos formam sólidos cristalinos, metais são maleáveis e conduzem eletricidade, e moléculas covalentes podem apresentar diferentes forças intermoleculares."
                },
                nivel5: {
                    professor: "As propriedades físicas da matéria podem ser extensivas, quando dependem da quantidade, ou intensivas, quando não dependem dela. Mudanças de estado incluem fusão, vaporização, condensação, solidificação e sublimação.",
                    assistente: "A massa e o volume são extensivas. Densidade, ponto de fusão e ponto de ebulição são intensivas. Sólidos têm forma e volume definidos, líquidos têm volume definido e forma variável, e gases têm forma e volume variáveis.",
                    conselheiro: "Observe o sentido da mudança e a quantidade de calor envolvida. Roupa secando é evaporação, água fervendo é ebulição, gotículas na tampa da panela são condensação e gelo seco é sublimação."
                },
                nivel6: {
                    professor: "A <strong>estequiometria</strong> calcula as quantidades de reagentes e produtos usando uma equação balanceada. Os coeficientes representam proporções em mols; um mol contém aproximadamente 6,02 × 10²³ partículas.",
                    assistente: "Converta os dados em mols, aplique a proporção dos coeficientes e transforme o resultado em massa, volume ou número de partículas. Nas CNTP, um mol de gás ocupa 22,4 L.",
                    conselheiro: "Compare reagentes pela mesma unidade molar. O reagente limitante determina o máximo de produto; reagente em excesso sobra. Considere pureza e rendimento quando forem informados no problema."
                },
                nivel7: {
                    professor: "Uma <strong>solução</strong> é uma mistura homogênea formada por soluto e solvente. Concentração expressa a quantidade de soluto em relação à solução total.",
                    assistente: "A molaridade é M = n/V, com volume em litros. Porcentagens podem comparar massa do soluto com massa da solução ou volume do soluto com volume da solução. Na diluição, usa-se M₁V₁ = M₂V₂.",
                    conselheiro: "Diferencie volume de solvente e volume final da solução. Para preparar uma solução, dissolve-se o soluto e completa-se o volume até a marca indicada, não apenas adicionam-se os volumes dos componentes."
                },
                nivel8: {
                    professor: "A <strong>eletroquímica</strong> relaciona reações químicas e eletricidade. Oxidação é perda de elétrons e redução é ganho de elétrons. O ânodo realiza oxidação e o cátodo realiza redução.",
                    assistente: "Uma pilha é uma célula galvânica espontânea que gera energia elétrica. Uma célula eletrolítica usa uma fonte externa para forçar uma reação não espontânea. A ponte salina mantém o equilíbrio elétrico entre os compartimentos.",
                    conselheiro: "Identifique a reação em cada eletrodo e o sentido do fluxo eletrônico. Em uma pilha, elétrons percorrem o circuito externo do ânodo ao cátodo. O potencial da célula pode ser obtido pela diferença Ecátodo − Eânodo."
                },
                nivel9: {
                    professor: "A <strong>termoquímica</strong> estuda o calor absorvido ou liberado nas reações. Reações exotérmicas têm ΔH negativo e liberam calor; reações endotérmicas têm ΔH positivo e absorvem calor.",
                    assistente: "Quebrar ligações absorve energia e formar ligações libera energia. Pela Lei de Hess, a entalpia depende dos estados inicial e final, não do caminho. Ao inverter uma equação, o sinal de ΔH também é invertido.",
                    conselheiro: "Na Lei de Hess, ajuste as equações fornecidas e some as entalpias correspondentes. Em cálculos por ligações, estime ΔH pela diferença entre energia das ligações quebradas e energia das ligações formadas."
                },
                nivel10: {
                    professor: "A <strong>cinética química</strong> estuda a velocidade das reações. Pela teoria das colisões, as partículas precisam colidir com orientação adequada e energia mínima para produzir uma reação efetiva.",
                    assistente: "Aumento de concentração, temperatura e superfície de contato podem aumentar a velocidade. Catalisadores oferecem um caminho com menor energia de ativação e não são consumidos na reação global.",
                    conselheiro: "Analise como o fator muda o número ou a eficácia das colisões. Temperatura eleva energia e frequência de colisões; concentração aumenta o número de colisões; área exposta aumenta o contato; catalisador reduz a barreira energética."
                },
                nivel11: {
                    professor: "A <strong>Química Orgânica</strong> estuda compostos do carbono. O carbono forma quatro ligações e pode produzir cadeias abertas, fechadas, ramificadas ou com heteroátomos, além de ligações simples, duplas e triplas.",
                    assistente: "Hidrocarbonetos possuem somente carbono e hidrogênio. Funções como álcool, aldeído, cetona, ácido carboxílico e amina são identificadas por grupos característicos. A nomenclatura IUPAC combina prefixo, infixo e sufixo.",
                    conselheiro: "Classifique a cadeia pelos critérios de disposição, ramificação, saturação e natureza dos átomos. Depois identifique o grupo funcional e use o nome para reconstruir a estrutura ou a estrutura para nomear o composto."
                },
                nivel12: {
                    professor: "As <strong>reações químicas</strong> transformam reagentes em produtos e são representadas por equações balanceadas. Síntese, decomposição, simples troca e dupla troca são os principais padrões gerais.",
                    assistente: "A conservação da massa exige o mesmo número de átomos em ambos os lados da equação. Reações podem apresentar mudança de cor, formação de gás ou precipitado. Ajuste os coeficientes sem alterar as fórmulas químicas.",
                    conselheiro: "Classifique pelo padrão dos reagentes e produtos, balanceie a equação e relacione evidências experimentais à representação química. Em síntese formam-se produtos; em decomposição um composto se divide."
                },
                nivel13: {
                    professor: "<strong>Isômeros</strong> têm a mesma fórmula molecular, mas estruturas diferentes. A isomeria pode ser plana, pela conectividade dos átomos, ou espacial, pelo arranjo tridimensional.",
                    assistente: "Na isomeria plana aparecem cadeia, função, posição e compensação. Na isomeria geométrica, cis e trans diferem pela disposição ao redor de uma ligação dupla ou anel. Na isomeria óptica, enantiômeros são imagens no espelho não superponíveis.",
                    conselheiro: "Identifique primeiro se a diferença está na conectividade ou no espaço. Para reconhecer um carbono quiral, procure quatro ligantes diferentes. Misturas racêmicas contêm quantidades iguais de enantiômeros e não apresentam atividade óptica líquida."
                },
                nivel14: {
                    professor: "Esta é a <strong>prova abrangente</strong> do Breaking Game. O desafio integra matéria, estruturas atômicas, ligações, propriedades, cálculos, transformações, energia, cinética e compostos orgânicos dos quatro módulos.",
                    assistente: "Leia cada situação e identifique qual conceito controla a resposta: propriedade da matéria, estrutura molecular, proporção estequiométrica, transferência de elétrons, energia da reação ou classificação orgânica.",
                    conselheiro: "Conecte os padrões estudados em cada módulo. Quando o enunciado combinar técnicas, propriedades e cálculos, resolva em etapas: identifique dados, escolha o princípio químico, aplique a relação correta e confira as unidades."
                }
            },
            
            questoes: {
                nivel1: [
                    { pergunta: "Para separar um sólido de um líquido, qual método você usaria?", opcoes: ["Destilação", "Filtração", "Decantação", "Evaporação"], resposta: 1, explicacao: "Filtração é ideal para separar sólidos de líquidos usando um filtro.", dica: "O papel de filtro retém o sólido e deixa o líquido passar." },
                    { pergunta: "Qual método separa dois líquidos com diferentes pontos de ebulição?", opcoes: ["Filtração", "Decantação", "Destilação", "Catação"], resposta: 2, explicacao: "Destilação aquece a mistura e separa os líquidos por seus pontos de ebulição diferentes.", dica: "O líquido que ferve primeiro é o de menor ponto de ebulição." },
                    { pergunta: "Uma mistura de feijão com impurezas deve ser separada por qual método?", opcoes: ["Centrifugação", "Catação", "Filtração", "Decantação"], resposta: 1, explicacao: "Catação é a separação manual, como catar feijão impuro um por um.", dica: "Este é o processo mais simples: separação com as mãos!" },
                    { pergunta: "Se você tem uma mistura de agua e areia, o que acontece se deixar em repouso?", opcoes: ["Ambos desaparecem", "A areia decanta no fundo", "A água seca", "Ficam misturados para sempre"], resposta: 1, explicacao: "Decantação usa a densidade: areia (mais densa) vai para o fundo, água fica em cima.", dica: "Densidade diferente = decantação por gravidade." },
                    { pergunta: "Qual método é mais rápido para separar um sólido denso de um líquido?", opcoes: ["Decantação lenta", "Centrifugação", "Evaporação", "Destilação"], resposta: 1, explicacao: "Centrifugação usa rotação rápida para acelerar a decantação, forçando o sólido para o fundo.", dica: "A força centrífuga simula uma 'gravidade' muito mais forte!" }
                ],
                nivel2: [
                    { pergunta: "Entre forças de London, dipolo-dipolo e ligação de hidrogênio, qual é a mais fraca?", opcoes: ["Ligação de Hidrogênio", "Dipolo-dipolo", "Forças de London", "Todas iguais"], resposta: 2, explicacao: "Forças de London são as mais fracas, ocorrem entre moléculas apolares.", dica: "Londres é uma força muito fraca (London)!" },
                    { pergunta: "Por que a água ferve a 100°C enquanto gasolina ferve a ~70°C?", opcoes: ["Água tem mais átomos", "Água tem ligações de hidrogênio mais fortes", "Gasolina é mais pesada", "Não há razão"], resposta: 1, explicacao: "Água tem ligações de hidrogênio muito fortes, exigindo mais calor para evaporar.", dica: "Quanto mais forte a intermolecular, maior o ponto de ebulição." },
                    { pergunta: "Moléculas apolares interagem mainly por qual força?", opcoes: ["Ligação de Hidrogênio", "Dipolo-dipolo", "Forças de London", "Ligação Iônica"], resposta: 2, explicacao: "Moléculas apolares (sem carga distribuída) só podem interagir por forças de London, as mais fracas.", dica: "Apolares = sem dipolos permanentes = só London!" },
                    { pergunta: "O hidrogênio em uma ligação de hidrogênio está ligado a qual(is) elemento(s)?", opcoes: ["Carbono", "Oxigênio, Nitrogênio ou Flúor", "Qualquer elemento", "Apenas Oxigênio"], resposta: 1, explicacao: "Ligações de hidrogênio ocorrem quando H está ligado a O, N ou F (elementos muito eletronegativos).", dica: "O, N, F = elementos muito eletronegativos!" },
                    { pergunta: "Aumentar a força intermolecular afeta qual propriedade?", opcoes: ["Densidade somente", "Ponto de ebulição e ponto de fusão", "Cor da substância", "Nenhuma propriedade"], resposta: 1, explicacao: "Quanto mais forte a intermolecular, mais calor é necessário para mudar de estado.", dica: "Força intermolecular controla transições de fase!" }
                ],
                nivel3: [
                    { pergunta: "Uma molécula é apolar quando:", opcoes: ["Tem poucas ligações", "Seus vetores de dipolo se anulam", "É muito grande", "Contém apenas hidrogênio"], resposta: 1, explicacao: "Geometria linear como CO2 faz os vetores se cancelarem, resultando em molécula apolar.", dica: "Geometria simétrica = vetores se anulam = apolar!" },
                    { pergunta: "A água é polar porque:", opcoes: ["É um líquido", "Tem geometria angular e os dipolos não se anulam", "Tem hidrogênio", "Tem oxigênio"], resposta: 1, explicacao: "H2O tem geometria angular (não linear), então o dipolo O-H não é cancelado.", dica: "Angular = polar, Linear = pode ser apolar!" },
                    { pergunta: "Por que óleo não se mistura com água?", opcoes: ["Têm densidades diferentes", "Óleo flutua", "Água é polar e óleo é apolar", "Óleo é mais denso"], resposta: 2, explicacao: "Semelhante dissolve semelhante: polar dissolve polar, apolar dissolve apolar. Água e óleo não se misturam.", dica: "'Semelhante dissolve semelhante' é a regra!" },
                    { pergunta: "Qual propriedade define se uma molécula é polar?", opcoes: ["Sua massa molecular", "Eletronegatividade + Geometria", "O número de átomos", "Sua cor"], resposta: 1, explicacao: "Polaridade depende tanto de diferenças de eletronegatividade quanto da geometria molecular.", dica: "Dois fatores: diferença de carga + forma da molécula!" },
                    { pergunta: "Uma molécula tetrahédrica com 4 grupos diferentes será:", opcoes: ["Sempre apolar", "Polar", "Nem polar nem apolar", "Depende da temperatura"], resposta: 1, explicacao: "Geometria tetraédrica assimétrica (4 grupos diferentes) gera um dipolo resultante = polar.", dica: "Assimétrica = polar, Simétrica = apolar!" }
                ],
                nivel4: [
                    { pergunta: "Qual tipo de ligação ocorre entre um metal e um não-metal?", opcoes: ["Covalente", "Iônica", "Metálica", "Dativa"], resposta: 1, explicacao: "Metal + Não-metal = Ligação Iônica (transferência de elétrons).", dica: "Metal perde, não-metal ganha = Iônico!" },
                    { pergunta: "Na ligação covalente, os elétrons são:", opcoes: ["Completamente transferidos", "Compartilhados entre os átomos", "Perdidos", "Destruídos"], resposta: 1, explicacao: "Ligação covalente é o compartilhamento de elétrons entre dois átomos não-metálicos.", dica: "Co-valência = compartilhamento!" },
                    { pergunta: "Por que metais são bons condutores de eletricidade?", opcoes: ["Têm muitos átomos", "Têm uma 'nuvem' de elétrons livres", "São sólidos", "Têm cor brilhante"], resposta: 1, explicacao: "Metais têm elétrons delocalizados em um 'mar', permitindo fluxo de corrente elétrica.", dica: "Mar de elétrons = movimento livre!" },
                    { pergunta: "A Regra do Octeto busca que átomos tenham quantos elétrons na valência?", opcoes: ["2", "4", "8", "18"], resposta: 2, explicacao: "Átomos buscam 8 elétrons na camada de valência, como os gases nobres (exceto He com 2).", dica: "8 = Octeto! Gases nobres são o modelo!" },
                    { pergunta: "NaCl é um composto iônico porque:", opcoes: ["Tem dois elementos", "Na é metal (cede elétron) e Cl é não-metal (recebe)", "É branco", "Tem sódio"], resposta: 1, explicacao: "Sódio (metal) perde 1 elétron para Cloro (não-metal), formando ligação iônica.", dica: "Metal perde elétron = cátion positivo. Não-metal recebe = ânion negativo." }
                ],
                nivel5: [
                    { pergunta: "Qual é a relação entre massa, volume e densidade?", opcoes: ["Densidade = Volume / Massa", "Densidade = Massa / Volume", "Densidade = Massa + Volume", "Sem relação"], resposta: 1, explicacao: "Densidade = Massa ÷ Volume. 1g de ouro e 1g de algodão têm MESMA densidade.", dica: "D = m/v (massa dividido por volume)" },
                    { pergunta: "Quando um sólido vira gás DIRETAMENTE, sem passar por líquido, chama-se:", opcoes: ["Fusão", "Evaporação", "Sublimação", "Condensação"], resposta: 2, explicacao: "Sublimação: sólido → gás (ex: gelo seco, naftalina). É uma transição de fase direta.", dica: "Sub = embaixo/direto. Liga = mudança. Direto = sublimação!" },
                    { pergunta: "Ponto de fusão é:", opcoes: ["A temperatura que sólido vira gás", "A temperatura que sólido vira líquido", "A temperatura que líquido vira gás", "Uma propriedade extensiva"], resposta: 1, explicacao: "Ponto de fusão é quando um sólido muda para líquido. Para gelo = 0°C.", dica: "FUSão = Fusão (sólido para líquido)" },
                    { pergunta: "Densidade é uma propriedade intensiva porque:", opcoes: ["Depende da quantidade", "NÃO depende da quantidade", "Muda com a temperatura", "É sempre a mesma"], resposta: 1, explicacao: "1g ou 100g de ouro têm a MESMA densidade. Propriedades intensivas NÃO dependem da quantidade.", dica: "Intensiva = Independente da quantidade!" },
                    { pergunta: "Uma reação QUÍMICA altera:", opcoes: ["Apenas a forma", "Apenas a posição", "A natureza da matéria (forma novas substâncias)", "Nada permanente"], resposta: 2, explicacao: "Reações químicas formam novas substâncias (combustão cria CO2 + H2O). Diferentes de mudanças físicas.", dica: "Química = NOVA substância formada!" }
                ],
                nivel6: [
                    { pergunta: "Qual a massa de 1 mol de água (H2O)? (H=1, O=16)", opcoes: ["17g", "18g", "10g", "20g"], resposta: 1, explicacao: "(2x1) + 16 = 18g/mol.", dica: "Some 2 hidrogênios (1+1) + 1 oxigênio (16) = 18" },
                    { pergunta: "O que indica o coeficiente estequiométrico?", opcoes: ["A cor", "A proporção em mols", "A temperatura", "A velocidade"], resposta: 1, explicacao: "Mostram a proporção molar entre reagentes e produtos.", dica: "Os números na frente da fórmula mostram as proporções." },
                    { pergunta: "Nas CNTP, o volume de 1 mol de gás é:", opcoes: ["10L", "22,4L", "100L", "5L"], resposta: 1, explicacao: "Valor padrão para gases ideais nas CNTP.", dica: "Número memorável para gases: 22,4" },
                    { pergunta: "Reagente limitante é aquele que:", opcoes: ["Sobra no final", "Acaba primeiro", "Não reage", "Explode"], resposta: 1, explicacao: "Ele determina quando a reação para pois é consumido totalmente.", dica: "É o primeiro a acabar, limitando a reação." },
                    { pergunta: "Massa molar do CO2? (C=12, O=16)", opcoes: ["28g", "32g", "44g", "50g"], resposta: 2, explicacao: "12 + (2x16) = 44g/mol.", dica: "1 carbono (12) + 2 oxigênios (2x16=32) = 44" }
                ],
                nivel7: [
                    { pergunta: "Uma solução saturada é aquela que:", opcoes: ["Não tem soluto", "Atingiu o limite de solubilidade", "Está diluída", "É pura"], resposta: 1, explicacao: "Contém o máximo de soluto que o solvente consegue dissolver.", dica: "Já absorveu o máximo possível de soluto." },
                    { pergunta: "Na diluição, o que acontece?", opcoes: ["Aumenta o soluto", "Diminui o solvente", "Aumenta o solvente", "Aumenta a molaridade"], resposta: 2, explicacao: "Adiciona-se solvente, mantendo a massa do soluto constante.", dica: "Você adiciona mais solvente (água) para diluir." },
                    { pergunta: "Unidade de Molaridade (M):", opcoes: ["g/L", "mol/L", "kg/m", "L/mol"], resposta: 1, explicacao: "Mols de soluto por litro de solução.", dica: "Mols dividido por Litro" },
                    { pergunta: "O que define o solvente?", opcoes: ["É o que está em menor quantidade", "É o que dissolve o soluto", "Sempre é a água", "É um sólido"], resposta: 1, explicacao: "Substância que dispersa o soluto (geralmente em maior quantidade).", dica: "É a substância que dissolve a outra." },
                    { pergunta: "Mistura homogênea de duas substâncias:", opcoes: ["Solução", "Suspensão", "Coloide", "Precipitado"], resposta: 0, explicacao: "Soluções são sempre misturas homogêneas.", dica: "Tem aspecto uniforme em toda a mistura." }
                ],
                nivel8: [
                    { pergunta: "Na pilha, o ânodo é onde ocorre a:", opcoes: ["Redução", "Oxidação", "Fusão", "Combustão"], resposta: 1, explicacao: "Ânodo oxida (perde elétrons), Cátodo reduz (ganha).", dica: "ANODE = Anodo = oxida (perde elétrons)" },
                    { pergunta: "O fluxo de elétrons na pilha vai do:", opcoes: ["Cátodo para Ânodo", "Ânodo para Cátodo", "Positivo para Negativo", "Norte para Sul"], resposta: 1, explicacao: "Elétrons fluem de quem perde (ânodo) para quem ganha (cátodo).", dica: "Elétrons vão do lado negativo (ânodo) para o positivo (cátodo)." },
                    { pergunta: "Eletrólise é um processo:", opcoes: ["Espontâneo", "Não espontâneo (precisa de energia)", "Que produz pilhas", "Lento demais"], resposta: 1, explicacao: "Eletrólise consome energia elétrica para forçar uma reação química forçada.", dica: "Eletrólise precisa de uma bateria/fonte externa." },
                    { pergunta: "A ponte salina serve para:", opcoes: ["Conduzir elétrons", "Manter o equilíbrio de íons nas soluções", "Aumentar a voltagem", "Esquentar a pilha"], resposta: 1, explicacao: "Permite a migração de íons para neutralizar o excesso de cargas.", dica: "Mantém as soluções eletricamente neutras através de íons." },
                    { pergunta: "O metal que sofre corrosão está:", opcoes: ["Reduzindo", "Oxidando (perdendo elétrons)", "Derretendo", "Ganhando massa"], resposta: 1, explicacao: "Corrosão é a oxidação indesejada do metal exposto.", dica: "Oxidação destrói o metal puro, virando óxido/ferrugem." }
                ],
                nivel9: [
                    { pergunta: "Uma reação exotérmica:", opcoes: ["Absorve calor", "Libera calor (ΔH negativo)", "Não muda temperatura", "Produz gelo"], resposta: 1, explicacao: "Exo = para fora, térmica = calor. Combustão é um exemplo clássico.", dica: "Libera energia/calor para o ambiente." },
                    { pergunta: "O que é entalpia (H)?", opcoes: ["A velocidade", "A cor", "O conteúdo de energia de uma substância", "A massa de gás"], resposta: 2, explicacao: "Grandeza que mede a energia térmica contida em um sistema.", dica: "H de 'Heat content' (conteúdo de calor)." },
                    { pergunta: "A energia mínima para uma reação começar chama-se:", opcoes: ["Energia cinética", "Energia de ativação", "Entalpia de formação", "Energia livre"], resposta: 1, explicacao: "É a barreira energética inicial que os reagentes precisam transpor.", dica: "Energia necessária para 'ativar' os reagentes." },
                    { pergunta: "Em uma reação endotérmica, a temperatura do ambiente ao redor:", opcoes: ["Aumenta", "Diminui (o sistema rouba calor)", "Fica igual", "Ferve"], resposta: 1, explicacao: "Como a reação puxa calor para dentro, o entorno esfria.", dica: "Endo = absorve. Se absorve de fora, fora fica mais frio!" },
                    { pergunta: "Processo de quebra de ligações químicas é:", opcoes: ["Exotérmico", "Endotérmico (consome energia)", "Espontâneo sempre", "Físico"], resposta: 1, explicacao: "Separar átomos exige investimento de energia (endotérmico).", dica: "Pense: quebrar algo sempre custa esforço/energia!" }
                ],
                nivel10: [
                    { pergunta: "Um catalisador aumenta a velocidade da reação porque:", opcoes: ["Aumenta a temperatura", "Diminui a energia de ativação", "Aumenta a concentração", "Consome os produtos"], resposta: 1, explicacao: "Cria um caminho alternativo mais fácil (menor montanha energética).", dica: "Abaixa a barreira (energia de ativação) para os reagentes passarem rápidos." },
                    { pergunta: "Triturar um sólido faz a reação com ele ser mais rápida porque:", opcoes: ["Aumenta a temperatura", "Aumenta a superfície de contato", "Diminui a massa", "Muda a cor"], resposta: 1, explicacao: "Mais área exposta significa mais colisões simultâneas.", dica: "Mais pedacinhos = mais contato direto para reagir." },
                    { pergunta: "Segundo a Teoria das Colisões, o que é necessário para ocorrer reação?", opcoes: ["Apenas contato", "Choque com orientação correta e energia mínima", "Gases quentes", "Muita luz"], resposta: 1, explicacao: "A colisão precisa ser efetiva (geometria certa + energia suficiente).", dica: "Batida certeira + força mínima necessária." },
                    { pergunta: "Aumentar a concentração dos reagentes acelera a reação porque:", opcoes: ["Diminui a energia", "Aumenta o número de colisões por segundo", "Muda o ΔH", "Cria catalisadores"], resposta: 1, explicacao: "Mais moléculas no mesmo espaço = maior chance de trombarem.", dica: "Mais carros na pista = mais chances de batidas (colisões)." },
                    { pergunta: "O que acontece com o catalisador no final da reação?", opcoes: ["É totalmente consumido", "É regenerado/permanece inalterado", "Vira um gás", "Explode"], resposta: 1, explicacao: "Ele participa mas não é gasto no processo global.", dica: "Entra e sai intacto, pronto para outra!" }
                ],
                nivel11: [
                    { pergunta: "Qual grupo funcional caracteriza um álcool?", opcoes: ["-COOH", "-CHO", "-OH (Hidroxila)", "-O-"], resposta: 2, explicacao: "Presença de hidroxila (-OH) ligada a carbono saturado.", dica: "Grupo terminal ou interno contendo -OH." },
                    { pergunta: "Prefixo para uma cadeia orgânica com 3 carbonos:", opcoes: ["Met", "Et", "Prop", "But"], resposta: 2, explicacao: "Met=1, Et=2, Prop=3, But=4.", dica: "Pense em Gás Propano (3 carbonos)." },
                    { pergunta: "O grupo funcional -COOH pertence a qual função?", opcoes: ["Aldeído", "Ácido Carboxílico", "Cetona", "Éster"], resposta: 1, explicacao: "Carboxila (-COOH) define os ácidos orgânicos (ex: vinagre).", dica: "Ácido carboxílico tem esse grupo forte na ponta." },
                    { pergunta: "A acetona usada para remover esmaltes pertence a qual função?", opcoes: ["Álcool", "Aldeído", "Cetona", "Éter"], resposta: 2, explicacao: "Possui uma carbonila (C=O) entre dois carbonos.", dica: "Carbonila no MEIO da cadeia." },
                    { pergunta: "Qual a função orgânica caracterizada por um oxigênio entre dois carbonos (R-O-R)?", opcoes: ["Éster", "Éter", "Cetona", "Álcool"], resposta: 1, explicacao: "Éteres têm oxigênio como heteroátomo central.", dica: "Oxigênio 'gêmeo' no meio de dois radicais (Éter)." }
                ],
                nivel12: [
                    { pergunta: "A reação entre um Ácido Carboxílico e um Álcool produz:", opcoes: ["Sabão e Água", "Éster e Água (Esterificação)", "Polímero", "Petróleo"], resposta: 1, explicacao: "Reação clássica de esterificação, produz aromas de frutas.", dica: "Ácido + Álcool = Éster + Água." },
                    { pergunta: "Saponificação é a hidrólise alcalina de:", opcoes: ["Plásticos", "Gorduras/Óleos (Triglicerídeos)", "Proteínas", "Açúcar"], resposta: 1, explicacao: "Gordura + Base forte (soda) produz sabão e glicerina.", dica: "Processo milenar para fazer sabão caseiro." },
                    { pergunta: "Reação de adição ocorre principalmente em moléculas com:", opcoes: ["Ligações simples apenas", "Ligações duplas ou triplas (insaturadas)", "Metais", "Oxigênios terminais"], resposta: 1, explicacao: "A ligação π é quebrada, permitindo a entrada de novos grupos. Ex: eteno + Br2 → 1,2-dibromoetano", dica: "ADição = a DUPLA abre para novos átomos entrarem" },
                    { pergunta: "Saponificação é a reação de:", opcoes: ["Gordura com água", "Gordura com base em meio aquoso", "Óleo com ácido", "Éster com ácido"], resposta: 1, explicacao: "Gordura/Óleo + NaOH (ou KOH) → Sabão + Glicerol. Produz o sabão que usamos!", dica: "SAPON (sabão) + GORDURA + NaOH = SABÃO + glicerol" },
                    { pergunta: "Polimerização por adição ocorre quando:", opcoes: ["Monômeros abrem suas duplas ligações para se unirem", "Moléculas eliminam água", "Substâncias queimam", "Metais oxidam"], resposta: 0, explicacao: "Monômeros insaturados (como etileno) ligam-se em cadeia gigante.", dica: "União em massa abrindo ligações duplas para formar plásticos." }
                ],
                nivel13: [
                    { pergunta: "Isômeros são compostos que possuem:", opcoes: ["Mesma estrutura, massas diferentes", "Mesma fórmula molecular, estruturas diferentes", "Propriedades idênticas", "Mesmo nome sempre"], resposta: 1, explicacao: "Mesmos blocos de construção, arranjados de formas distintas.", dica: "Iso = igual, meros = partes. Mesmas partes, formas diferentes!" },
                    { pergunta: "Para apresentar isomeria óptica, a molécula precisa ter:", opcoes: ["Uma ligação tripla", "Um carbono quiral (4 ligantes diferentes)", "Um oxigênio central", "Geometria linear"], resposta: 1, explicacao: "O carbono assimétrico gera imagens espelhadas não superponíveis.", dica: "Carbono quiral ou assimétrico." },
                    { pergunta: "A isomeria Cis/Trans é um tipo de:", opcoes: ["Isomeria plana", "Isomeria geométrica (espacial)", "Isomeria óptica", "Tautomeria"], resposta: 1, explicacao: "Depende da disposição espacial em torno de uma dupla ligação rígida.", dica: "Cis = mesmo lado; Trans = lados opostos." },
                    { pergunta: "Tautomeria é um caso especial de isomeria de:", opcoes: ["Cadeia", "Função (em equilíbrio dinâmico)", "Posição", "Compensação"], resposta: 1, explicacao: "Equilíbrio químico estável entre isômeros de função (como Ceto-Enólico).", dica: "Mudança dinâmica rápida de posição de um H entre funções." },
                    { pergunta: "Etanol e Metoximetano têm fórmula C2H6O. São isômeros de:", opcoes: ["Cadeia", "Função", "Posição", "Ópticos"], resposta: 1, explicacao: "Um é álcool, o outro é éter. Mesma fórmula, funções diferentes.", dica: "Diferem na classe funcional química." }
                ],
                nivel14: [
                    { pergunta: "Se você misturar areia, sal e água, quais métodos usaria em ordem para recuperar a areia seca e o sal sólido?", opcoes: ["Destilação e Filtração", "Filtração e Destilação (ou Evaporação)", "Decantação e Catação", "Centrifugação apenas"], resposta: 1, explicacao: "Filtração retém a areia. Destilação/Evaporação separa a água do sal.", dica: "Primeiro tire o sólido insolúvel, depois separe o soluto dissolvido." },
                    { pergunta: "Qual das seguintes substâncias terá o maior ponto de ebulição devido às suas forças intermoleculares?", opcoes: ["CH4 (London)", "H2O (Ligações de Hidrogênio)", "HCl (Dipolo-dipolo)", "H2 (London)"], resposta: 1, explicacao: "A água faz ligações de hidrogênio muito fortes, exigindo muita energia térmica para ferver.", dica: "Ligações de Hidrogênio são as interações intermoleculares mais fortes." },
                    { pergunta: "O composto CH3-CH2-OH pertence a qual função orgânica?", opcoes: ["Aldeído", "Álcool", "Cetona", "Éter"], resposta: 1, explicacao: "CH3-CH2-OH é etanol, que tem 2 carbonos e grupo -OH = álcool. A porcentagem de álcool (ethanol) em bebidas vem dessa molécula!", dica: "2 carbonos (ET) + OH (ALcool) = ETanol!" },
                    { pergunta: "Como se chama a molécula CH3-CHO?", opcoes: ["Metanal (aldeído)", "Etanal (aldeído)", "Metanol (álcool)", "Metatona (cetona)"], resposta: 0, explicacao: "CH3-CHO tem 1 carbono na cadeia + CHO = Metanal (formol usado em laboratório).", dica: "MET (1 carbono) + AL (aldeído) = METanal!" },
                    { pergunta: "Qual grupo funcional está presente em CH3-CO-CH3?", opcoes: ["Álcool (-OH)", "Carboxila (-COOH)", "Cetona (-CO-)", "Aldeído (-CHO)"], resposta: 2, explicacao: "O grupo -CO- no MEIO da cadeia identifica uma cetona. Esta é a acetona usada para remover esmalte!", dica: "-CO- no meio (não na ponta) = CETONA!" },
                    { pergunta: "Qual molécula tem a fórmula HCOOH?", opcoes: ["Ácido fórmico", "Ácido acético", "Formol", "Etanol"], resposta: 0, explicacao: "HCOOH é ácido fórmico (picada de formiga). Tem 1 carbono + COOH = ácido.", dica: "H-COOH = ácido FÓRMIco!" },
                    { pergunta: "Em uma célula galvânica (pilha), o polo positivo e o processo que ocorre nele são:", opcoes: ["Ânodo / Oxidação", "Cátodo / Redução", "Ânodo / Redução", "Cátodo / Oxidação"], resposta: 1, explicacao: "O cátodo atrai cátions, recebe elétrons e sofre redução (polo positivo da pilha).", dica: "CRAO: Cátodo Reduz / Ânodo Oxida." },
                    { pergunta: "Um estudante quer acelerar a reação de um comprimido efervescente em água. Qual ação NÃO ajuda?", opcoes: ["Triturar o comprimido", "Usar água gelada", "Usar água quente", "Agitar a solução"], resposta: 1, explicacao: "Água gelada diminui a energia cinética das moléculas, deixando a reação mais lenta.", dica: "O resfriamento reduz o número de colisões efetivas por segundo." },
                    { pergunta: "Identifique o tipo de isomeria entre o Cis-but-2-eno e o Trans-but-2-eno:", opcoes: ["Isomeria de Cadeia", "Isomeria Geométrica", "Isomeria Óptica", "Isomeria de Posição"], resposta: 1, explicacao: "Diferem na posição espacial dos ligantes ao redor da dupla ligação rígida.", dica: "Cis e Trans são designações da estereoisomeria geométrica." },
                    { pergunta: "A molécula de paracetamol possui anel aromático ligado a um grupo hidroxila e a um grupo amida substituído. Ela NÃO possui qual característica?", opcoes: ["Função Fenol", "Função Amida", "Átomo de Carbono Quiral", "Ligações pi conjugadas"], resposta: 2, explicacao: "O paracetamol possui fenol (OH no anel) e amida (C=O + N no anel). Tem 3 ligações pi (anel + dupla ligação da cadeia + C=O da amida). Não possui carbonos quirais em sua estrutura padrão.", dica: "Identifique cada grupo funcional: C=O + N–H = amida; –OH no aromático = fenol; –O– no anel = éter." }
                ]
            },
            
            async entrarComUsuario(modo = 'login') {
                const email = document.getElementById('email-input')?.value.trim().toLowerCase();
                const senha = document.getElementById('password-input')?.value;
                const status = document.getElementById('login-status');
                if (!email || !senha) {
                    if (status) status.textContent = 'Informe seu e-mail e sua senha.';
                    return;
                }
                if (!firebaseConfigurado()) {
                    if (status) status.textContent = 'Configure firebaseConfig em firebase.mjs antes de entrar.';
                    return;
                }

                if (status) status.textContent = 'Carregando perguntas...';
                try {
                    await this.carregarBancoPerguntas();
                } catch (error) {
                    console.error('Não foi possível carregar o banco de perguntas:', error);
                    if (status) status.textContent = 'Não foi possível carregar as perguntas. Verifique sua conexão e tente novamente.';
                    return;
                }

                if (status) status.textContent = 'Conectando ao Firebase...';
                try {
                    const credencial = modo === 'cadastro'
                        ? await cadastrarComEmailESenha(email, senha)
                        : await entrarComEmailESenha(email, senha);
                    await this.carregarContaFirebase(credencial.user);
                } catch (error) {
                    const mensagens = {
                        'auth/email-already-in-use': 'Este e-mail já possui uma conta.',
                        'auth/invalid-credential': 'E-mail ou senha incorretos.',
                        'auth/invalid-email': 'Informe um e-mail válido.',
                        'auth/weak-password': 'A senha precisa ter pelo menos 6 caracteres.',
                        'auth/too-many-requests': 'Muitas tentativas. Aguarde e tente novamente.'
                    };
                    if (status) status.textContent = mensagens[error.code] || 'Não foi possível autenticar. Verifique o Firebase e tente novamente.';
                    console.error('Falha na autenticação Firebase:', error);
                }
            },

            async carregarContaFirebase(usuarioFirebase) {
                await this.carregarBancoPerguntas();
                const perfilSalvo = await carregarPerfilFirestore(usuarioFirebase.uid);
                const nome = perfilSalvo?.nome || usuarioFirebase.email?.split('@')[0] || 'Usuário';
                this.firebaseUid = usuarioFirebase.uid;
                this.usuarioAtual = nome;
                this.usuario = nome;
                this.contaPadrao = Object.assign(this.obterPerfilPadrao(), perfilSalvo || {}, { nome });
                this.inicializarVerificacaoAnualDesempenho();
                this.salvarDados('nomeUsuario', nome);
                this.salvarDados('usuarioAtual', nome);
                this.salvarDados(`usuario_${nome}`, this.contaPadrao, false);
                await salvarPerfilFirestore(usuarioFirebase.uid, this.contaPadrao);

                const login = document.getElementById('login-screen');
                if (login) {
                    login.style.opacity = '0';
                    setTimeout(() => {
                        login.style.display = 'none';
                        login.style.opacity = '1';
                        if (!localStorage.getItem('tutorialVisualizado')) {
                            this.mostrarTutorialIntro();
                        } else {
                            this.carregarMenuPrincipal();
                            this.atualizarInfosMenu();
                        }
                    }, 300);
                }
            },
            
            // =========================================
            // FUNÇÕES DE TUTORIAL E UI ADICIONADAS
            // =========================================
            mostrarTutorialIntro: function() {
                document.getElementById('main-menu').style.display = 'none';
                document.getElementById('config-screen').style.display = 'none';
                document.getElementById('modal-overlay').style.display = 'none';
                document.getElementById('tutorial-intro-screen').style.display = 'block';
                this.atualizarInterfaceDificuldade();
            },
            
            finalizarTutorialIntro: function() {
                localStorage.setItem('tutorialVisualizado', 'true');
                document.getElementById('tutorial-intro-screen').style.display = 'none';
                document.getElementById('main-menu').style.display = 'block';
                this.atualizarInterfaceDificuldade();
                this.carregarMenuPrincipal();
                this.atualizarInfosMenu();
            },

            setStatusSala(mensagem, erro = false) {
                const status = document.getElementById('salas-status');
                if (!status) return;
                status.textContent = mensagem;
                status.classList.toggle('room-status-error', erro);
            },

            validarSessaoSala() {
                if (!firebaseConfigurado()) {
                    this.setStatusSala('O Firebase não está configurado para acessar as salas.', true);
                    return false;
                }
                const usuarioAutenticado = obterUsuarioAtualFirebase();
                if (!usuarioAutenticado) {
                    this.firebaseUid = null;
                    this.setStatusSala('Entre na sua conta para criar ou acessar salas.', true);
                    return false;
                }
                this.firebaseUid = usuarioAutenticado.uid;
                return true;
            },

            limparObservadoresSala() {
                this.salaUnsubscribers.forEach(cancelar => cancelar());
                this.salaUnsubscribers = [];
                this.conclusoesAtividadeUnsubscribers.forEach(cancelar => cancelar());
                this.conclusoesAtividadeUnsubscribers.clear();
                this.salaAtividades = [];
                this.salaMembros = [];
                this.atividadeEmEdicao = null;
            },

            limparObservadorSalasPublicas() {
                if (this.salasPublicasUnsubscribe) {
                    this.salasPublicasUnsubscribe();
                    this.salasPublicasUnsubscribe = null;
                }
            },

            prepararFormularioAtividade() {
                const seletorFase = document.getElementById('sala-atividade-fase');
                if (!seletorFase.options.length) {
                    const fases = this.curriculo.flatMap(capitulo => capitulo.fases)
                        .filter(fase => Number.isInteger(fase.id));
                    seletorFase.replaceChildren(...fases.map(fase => {
                        const opcao = document.createElement('option');
                        opcao.value = String(fase.id);
                        opcao.textContent = `${fase.tag} · ${fase.nome}`;
                        return opcao;
                    }));
                }

                const souCriador = this.salaAtual?.ownerUid === this.firebaseUid;
                document.getElementById('sala-criar-atividade').style.display = souCriador ? 'inline-block' : 'none';
                this.cancelarEdicaoAtividade();
            },

            abrirCriarAtividade() {
                if (this.salaAtual?.ownerUid !== this.firebaseUid) return;
                this.cancelarEdicaoAtividade();
                document.getElementById('sala-atividades-lista-view').style.display = 'none';
                document.getElementById('sala-atividade-editor-titulo').textContent = 'Criar atividade';
                document.getElementById('sala-atividade-editor').style.display = 'block';
                document.getElementById('sala-atividade-nome').focus();
            },

            fecharEditorAtividade() {
                this.cancelarEdicaoAtividade();
            },

            atualizarCamposTipoAtividade() {
                const tipo = document.getElementById('sala-atividade-tipo').value;
                document.getElementById('sala-atividade-fase-campo').style.display = tipo === 'fase' ? 'grid' : 'none';
                document.getElementById('sala-atividade-enunciado-campo').style.display = tipo === 'fase' ? 'none' : 'grid';
            },

            cancelarEdicaoAtividade() {
                const formulario = document.getElementById('sala-atividade-form');
                if (!formulario) return;
                formulario.reset();
                this.atividadeEmEdicao = null;
                document.getElementById('sala-atividade-form-titulo').textContent = 'Nova atividade';
                formulario.querySelector('[type="submit"]').textContent = 'Criar atividade';
                document.getElementById('sala-atividade-cancelar').style.display = 'none';
                document.getElementById('sala-atividade-editor').style.display = 'none';
                document.getElementById('sala-atividades-lista-view').style.display = 'block';
                this.atualizarCamposTipoAtividade();
            },

            async salvarAtividadeSala(event) {
                event.preventDefault();
                if (!this.salaAtual || this.salaAtual.ownerUid !== this.firebaseUid) return;

                const tipo = document.getElementById('sala-atividade-tipo').value;
                const titulo = document.getElementById('sala-atividade-nome').value.trim();
                const faseId = tipo === 'fase' ? Number(document.getElementById('sala-atividade-fase').value) : null;
                const enunciado = tipo === 'resposta'
                    ? document.getElementById('sala-atividade-enunciado').value.trim()
                    : '';
                const respostasAceitas = tipo === 'resposta'
                    ? [...new Set(document.getElementById('sala-atividade-respostas').value
                        .split(/\r?\n/)
                        .map(resposta => resposta.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleLowerCase('pt-BR'))
                        .filter(Boolean))]
                    : [];

                if (!titulo || titulo.length > 70) {
                    this.setStatusSala('Informe um título com até 70 caracteres.', true);
                    return;
                }
                if (tipo === 'fase' && !this.curriculo.some(capitulo => capitulo.fases.some(fase => fase.id === faseId))) {
                    this.setStatusSala('Selecione uma fase válida.', true);
                    return;
                }
                if (tipo === 'resposta' && (!enunciado || !respostasAceitas.length || respostasAceitas.length > 30)) {
                    this.setStatusSala('Informe o enunciado e de 1 a 30 respostas aceitas, uma por linha.', true);
                    return;
                }

                const salaId = this.salaAtual.id;
                const atividadeRef = this.atividadeEmEdicao
                    ? doc(db, 'salas', salaId, 'atividades', this.atividadeEmEdicao)
                    : doc(collection(db, 'salas', salaId, 'atividades'));
                const gabaritoRef = doc(db, 'salas', salaId, 'atividades', atividadeRef.id, 'gabarito', 'privado');
                const dados = {
                    titulo,
                    tipo,
                    enunciado,
                    faseId,
                    atualizadoEm: serverTimestamp()
                };

                try {
                    const lote = writeBatch(db);
                    if (this.atividadeEmEdicao) {
                        lote.update(atividadeRef, dados);
                    } else {
                        lote.set(atividadeRef, {
                            ...dados,
                            criadoPor: this.firebaseUid,
                            criadoEm: serverTimestamp()
                        });
                    }
                    if (tipo === 'resposta') {
                        lote.set(gabaritoRef, { respostasAceitas });
                    } else if (this.atividadeEmEdicao && (await getDoc(gabaritoRef)).exists()) {
                        lote.delete(gabaritoRef);
                    }
                    await lote.commit();
                    this.cancelarEdicaoAtividade();
                    this.setStatusSala('Atividade salva.');
                } catch (error) {
                    console.error('Não foi possível salvar a atividade:', error);
                    this.setStatusSala(mensagemErroFirestore(error, 'Não foi possível salvar a atividade.'), true);
                }
            },

            async editarAtividadeSala(atividadeId) {
                if (this.salaAtual?.ownerUid !== this.firebaseUid) return;
                const atividade = this.salaAtividades.find(item => item.id === atividadeId);
                if (!atividade) return;

                let respostasAceitas = [];
                if (atividade.tipo === 'resposta') {
                    try {
                        const gabarito = await getDoc(doc(db, 'salas', this.salaAtual.id, 'atividades', atividadeId, 'gabarito', 'privado'));
                        respostasAceitas = gabarito.data()?.respostasAceitas || [];
                    } catch (error) {
                        this.setStatusSala('Não foi possível carregar as respostas aceitas.', true);
                        return;
                    }
                }

                this.atividadeEmEdicao = atividadeId;
                document.getElementById('sala-atividades-lista-view').style.display = 'none';
                document.getElementById('sala-atividade-editor-titulo').textContent = 'Editar atividade';
                document.getElementById('sala-atividade-editor').style.display = 'block';
                document.getElementById('sala-atividade-form-titulo').textContent = 'Editar atividade';
                document.getElementById('sala-atividade-nome').value = atividade.titulo || '';
                document.getElementById('sala-atividade-tipo').value = atividade.tipo;
                if (atividade.faseId) document.getElementById('sala-atividade-fase').value = String(atividade.faseId);
                document.getElementById('sala-atividade-enunciado').value = atividade.enunciado || '';
                document.getElementById('sala-atividade-respostas').value = respostasAceitas.join('\n');
                document.querySelector('#sala-atividade-form [type="submit"]').textContent = 'Salvar alterações';
                document.getElementById('sala-atividade-cancelar').style.display = 'inline-block';
                this.atualizarCamposTipoAtividade();
                document.getElementById('sala-atividade-nome').focus();
            },

            async excluirAtividadeSala(atividadeId) {
                if (this.salaAtual?.ownerUid !== this.firebaseUid) return;
                const atividade = this.salaAtividades.find(item => item.id === atividadeId);
                if (!atividade || !confirm(`Excluir a atividade "${atividade.titulo}" e seus registros?`)) return;

                try {
                    const conclusoes = await getDocs(collection(db, 'salas', this.salaAtual.id, 'atividades', atividadeId, 'conclusoes'));
                    const documentos = [
                        doc(db, 'salas', this.salaAtual.id, 'atividades', atividadeId),
                        doc(db, 'salas', this.salaAtual.id, 'atividades', atividadeId, 'gabarito', 'privado'),
                        ...conclusoes.docs.map(conclusao => conclusao.ref)
                    ];
                    for (let inicio = 0; inicio < documentos.length; inicio += 400) {
                        const lote = writeBatch(db);
                        documentos.slice(inicio, inicio + 400).forEach(referencia => lote.delete(referencia));
                        await lote.commit();
                    }
                    this.setStatusSala('Atividade excluída.');
                } catch (error) {
                    console.error('Não foi possível excluir a atividade:', error);
                    this.setStatusSala(mensagemErroFirestore(error, 'Não foi possível excluir a atividade.'), true);
                }
            },

            atualizarObservadoresConclusoes(salaId) {
                const souCriador = this.salaAtual?.ownerUid === this.firebaseUid;
                const idsAtivos = new Set(this.salaAtividades.map(atividade => atividade.id));
                this.conclusoesAtividadeUnsubscribers.forEach((cancelar, atividadeId) => {
                    if (!idsAtivos.has(atividadeId)) {
                        cancelar();
                        this.conclusoesAtividadeUnsubscribers.delete(atividadeId);
                    }
                });

                this.salaAtividades.forEach(atividade => {
                    if (!souCriador) {
                        if (atividade.minhaConclusaoCarregada) return;
                        atividade.minhaConclusaoCarregada = true;
                        getDoc(doc(db, 'salas', salaId, 'atividades', atividade.id, 'conclusoes', this.firebaseUid))
                            .then(snapshot => {
                                const atividadeAtual = this.salaAtividades.find(item => item.id === atividade.id);
                                if (!atividadeAtual) return;
                                atividadeAtual.minhaConclusao = snapshot.exists()
                                    ? { uid: this.firebaseUid, ...snapshot.data() }
                                    : null;
                                this.renderizarAtividadesSala();
                            })
                            .catch(error => {
                                console.error('Não foi possível carregar sua conclusão:', error);
                            });
                        return;
                    }
                    if (this.conclusoesAtividadeUnsubscribers.has(atividade.id)) return;
                    const conclusoes = collection(db, 'salas', salaId, 'atividades', atividade.id, 'conclusoes');
                    const cancelar = onSnapshot(conclusoes, snapshot => {
                        const atividadeAtual = this.salaAtividades.find(item => item.id === atividade.id);
                        if (!atividadeAtual) return;
                        atividadeAtual.conclusoes = snapshot.docs.map(conclusao => ({
                            uid: conclusao.id,
                            ...conclusao.data()
                        }));
                        this.renderizarAtividadesSala();
                    }, error => {
                        console.error('Não foi possível atualizar as conclusões:', error);
                        this.setStatusSala('Não foi possível atualizar o acompanhamento das atividades.', true);
                    });
                    this.conclusoesAtividadeUnsubscribers.set(atividade.id, cancelar);
                });
            },

            renderizarAtividadesSala() {
                const lista = document.getElementById('sala-atividades-lista');
                if (!lista || !this.salaAtual) return;
                lista.replaceChildren();
                const souCriador = this.salaAtual.ownerUid === this.firebaseUid;

                if (!this.salaAtividades.length) {
                    const vazio = document.createElement('p');
                    vazio.className = 'room-empty';
                    vazio.textContent = 'Nenhuma atividade enviada para esta sala.';
                    lista.append(vazio);
                    return;
                }

                this.salaAtividades.forEach(atividade => {
                    const card = document.createElement('article');
                    card.className = 'room-activity-card';
                    const cabecalho = document.createElement('div');
                    cabecalho.className = 'room-activity-card-header';
                    const titulo = document.createElement('h3');
                    titulo.textContent = atividade.titulo;
                    const tipo = document.createElement('span');
                    tipo.className = 'room-activity-meta';
                    const faseAtribuida = atividade.tipo === 'fase'
                        ? this.curriculo.flatMap(capitulo => capitulo.fases).find(fase => fase.id === atividade.faseId)
                        : null;
                    tipo.textContent = faseAtribuida ? `${faseAtribuida.tag} · ${faseAtribuida.nome}` : 'Resposta';
                    cabecalho.append(titulo, tipo);
                    card.append(cabecalho);

                    if (atividade.enunciado) {
                        const enunciado = document.createElement('p');
                        enunciado.textContent = atividade.enunciado;
                        card.append(enunciado);
                    }

                    const concluidas = atividade.conclusoes || [];
                    const minhaConclusao = atividade.minhaConclusao
                        || concluidas.find(conclusao => conclusao.uid === this.firebaseUid);
                    if (souCriador) {
                        const nomes = concluidas.map(conclusao =>
                            this.salaMembros.find(membro => membro.uid === conclusao.uid)?.nome || conclusao.uid
                        );
                        const participantes = document.createElement('ul');
                        participantes.className = 'room-activity-completions';
                        participantes.style.display = 'none';
                        if (nomes.length) {
                            nomes.forEach(nome => {
                                const participante = document.createElement('li');
                                participante.textContent = nome;
                                participantes.append(participante);
                            });
                        } else {
                            const vazio = document.createElement('li');
                            vazio.textContent = 'Nenhum participante concluiu ainda.';
                            participantes.append(vazio);
                        }

                        const acoes = document.createElement('div');
                        acoes.className = 'room-activity-card-actions';
                        const verificar = document.createElement('button');
                        verificar.className = 'btn-option';
                        verificar.type = 'button';
                        verificar.textContent = 'Verificar alunos';
                        verificar.setAttribute('aria-expanded', 'false');
                        verificar.addEventListener('click', () => {
                            const expandido = participantes.style.display === 'none';
                            participantes.style.display = expandido ? 'grid' : 'none';
                            verificar.textContent = expandido ? 'Ocultar alunos' : 'Verificar alunos';
                            verificar.setAttribute('aria-expanded', String(expandido));
                        });
                        const editar = document.createElement('button');
                        editar.className = 'btn-option';
                        editar.type = 'button';
                        editar.textContent = 'Editar';
                        editar.addEventListener('click', () => this.editarAtividadeSala(atividade.id));
                        const excluir = document.createElement('button');
                        excluir.className = 'config-close';
                        excluir.type = 'button';
                        excluir.textContent = 'Excluir';
                        excluir.addEventListener('click', () => this.excluirAtividadeSala(atividade.id));
                        acoes.append(verificar, editar, excluir);
                        card.append(acoes, participantes);
                    } else if (minhaConclusao) {
                        const concluida = document.createElement('p');
                        concluida.className = 'room-activity-feedback room-activity-feedback-success';
                        concluida.textContent = 'Concluída';
                        card.append(concluida);
                    } else {
                        const acessar = document.createElement('button');
                        acessar.className = 'btn-option';
                        acessar.type = 'button';
                        acessar.textContent = 'Acessar atividade';
                        if (atividade.tipo === 'fase') {
                            acessar.addEventListener('click', () => this.iniciarFaseAtividade(atividade.id));
                            card.append(acessar);
                            lista.append(card);
                            return;
                        }

                        const formulario = document.createElement('form');
                        formulario.className = 'room-activity-answer-form';
                        formulario.style.display = 'none';
                        const resposta = document.createElement('input');
                        resposta.className = 'room-activity-answer-input';
                        resposta.type = 'text';
                        resposta.maxLength = 100;
                        resposta.required = true;
                        resposta.setAttribute('aria-label', `Sua resposta para ${atividade.titulo}`);
                        resposta.placeholder = 'Sua resposta';
                        const enviar = document.createElement('button');
                        enviar.className = 'btn-option';
                        enviar.type = 'submit';
                        enviar.textContent = 'Enviar';
                        const feedback = document.createElement('span');
                        feedback.className = 'room-activity-feedback';
                        formulario.append(resposta, enviar);
                        formulario.addEventListener('submit', event => {
                            event.preventDefault();
                            this.entregarRespostaAtividade(atividade.id, resposta.value, feedback);
                        });
                        acessar.addEventListener('click', () => {
                            const aberto = formulario.style.display === 'none';
                            formulario.style.display = aberto ? 'flex' : 'none';
                            feedback.textContent = '';
                            acessar.textContent = aberto ? 'Fechar atividade' : 'Acessar atividade';
                        });
                        card.append(acessar, formulario, feedback);
                    }

                    lista.append(card);
                });
            },

            async entregarRespostaAtividade(atividadeId, resposta, feedback) {
                const atividade = this.salaAtividades.find(item => item.id === atividadeId);
                if (!atividade || atividade.tipo !== 'resposta' || !this.firebaseUid) return;
                const respostaNormalizada = resposta.normalize('NFD')
                    .replace(/[\u0300-\u036f]/g, '')
                    .trim()
                    .toLocaleLowerCase('pt-BR');
                if (!respostaNormalizada) return;

                try {
                    await setDoc(doc(db, 'salas', this.salaAtual.id, 'atividades', atividadeId, 'conclusoes', this.firebaseUid), {
                        uid: this.firebaseUid,
                        resposta: respostaNormalizada,
                        concluidaEm: serverTimestamp()
                    });
                    atividade.minhaConclusao = { uid: this.firebaseUid };
                    this.renderizarAtividadesSala();
                    feedback.className = 'room-activity-feedback room-activity-feedback-success';
                    feedback.textContent = 'Resposta aceita. Atividade concluída.';
                } catch (error) {
                    feedback.className = 'room-activity-feedback room-activity-feedback-error';
                    feedback.textContent = error?.code === 'permission-denied'
                        ? 'Resposta não aceita ou atividade já concluída.'
                        : 'Não foi possível enviar a resposta. Tente novamente.';
                }
            },

            async registrarConclusaoFaseAtividade(acertos, totalPerguntas) {
                const atividadeAtual = this.atividadeEmAndamento;
                if (!atividadeAtual) return;
                try {
                    await setDoc(doc(db, 'salas', atividadeAtual.salaId, 'atividades', atividadeAtual.atividadeId, 'conclusoes', this.firebaseUid), {
                        uid: this.firebaseUid,
                        faseId: atividadeAtual.faseId,
                        acertos,
                        totalPerguntas,
                        concluidaEm: serverTimestamp()
                    });
                    const atividade = this.salaAtividades.find(item => item.id === atividadeAtual.atividadeId);
                    if (atividade) atividade.minhaConclusao = { uid: this.firebaseUid };
                    return true;
                } catch (error) {
                    console.error('Não foi possível registrar a conclusão da fase atribuída:', error);
                    this.setStatusSala('A fase terminou, mas não foi possível registrar sua conclusão na sala.', true);
                    return false;
                }
            },

            async abrirSalas() {
                this.ocultarTodasAsTelas();
                this.salaAtual = null;
                document.getElementById('rooms-screen').style.display = 'flex';
                document.querySelector('.room-layout').classList.remove('room-layout-lobby');
                document.getElementById('salas-menu-panel').style.display = 'block';
                document.getElementById('sala-lobby-panel').style.display = 'none';
                document.getElementById('sala-atividades-panel').style.display = 'none';
                this.setStatusSala('');
                if (this.validarSessaoSala()) {
                    await this.carregarSalasCriadas();
                    this.carregarSalasPublicas();
                }
            },

            async carregarSalasCriadas() {
                const lista = document.getElementById('salas-criadas-lista');
                const vazio = document.getElementById('salas-criadas-vazio');
                if (!lista || !vazio || !this.firebaseUid) return;
                lista.replaceChildren();
                vazio.style.display = 'none';

                try {
                    const salas = await getDocs(query(
                        collection(db, 'salas'),
                        where('ownerUid', '==', this.firebaseUid)
                    ));
                    vazio.style.display = salas.empty ? 'block' : 'none';
                    salas.forEach(salaSnapshot => {
                        const sala = salaSnapshot.data();
                        const botao = document.createElement('button');
                        botao.type = 'button';
                        botao.className = 'room-list-item';
                        botao.textContent = sala.nome;
                        botao.addEventListener('click', () => this.abrirSalaCriada(salaSnapshot.id));
                        lista.append(botao);
                    });
                } catch (error) {
                    console.error('Não foi possível carregar as salas criadas:', error);
                    this.setStatusSala(
                        error?.code === 'permission-denied'
                            ? 'O Firestore bloqueou a leitura. Publique as regras atualizadas de firestore.rules.'
                            : 'Não foi possível carregar suas salas. Verifique a conexão e tente novamente.',
                        true
                    );
                }
            },

            carregarSalasPublicas() {
                const lista = document.getElementById('salas-publicas-lista');
                const vazio = document.getElementById('salas-publicas-vazio');
                if (!lista || !vazio) return;

                this.limparObservadorSalasPublicas();
                lista.replaceChildren();
                vazio.style.display = 'none';
                this.salasPublicasUnsubscribe = onSnapshot(
                    query(collection(db, 'salas'), where('publica', '==', true)),
                    salas => {
                        lista.replaceChildren();
                        vazio.style.display = salas.empty ? 'block' : 'none';
                        salas.forEach(salaSnapshot => {
                            const sala = salaSnapshot.data();
                            const item = document.createElement('article');
                            item.className = 'room-public-entry';

                            const informacoes = document.createElement('div');
                            informacoes.className = 'room-public-info';
                            const nome = document.createElement('strong');
                            nome.textContent = sala.nome;
                            const criador = document.createElement('small');
                            criador.textContent = `Criada por ${sala.ownerName}`;
                            informacoes.append(nome, criador);

                            const botao = document.createElement('button');
                            botao.type = 'button';
                            botao.className = 'room-public-join';
                            botao.textContent = 'Entrar';
                            botao.addEventListener('click', () => {
                                this.entrarEmSalaPublica(salaSnapshot.id, botao);
                            });
                            item.append(informacoes, botao);
                            lista.append(item);
                        });
                    },
                    error => {
                        console.error('Não foi possível carregar as salas públicas:', error);
                        this.setStatusSala(
                            error?.code === 'permission-denied'
                                ? 'O Firestore bloqueou a lista pública. Publique as regras atualizadas de firestore.rules.'
                                : 'Não foi possível carregar as salas públicas. Verifique sua conexão.',
                            true
                        );
                    }
                );
            },

            async criarSala(event) {
                event.preventDefault();
                if (!this.validarSessaoSala()) return;

                const botao = document.querySelector('#criar-sala-form button[type="submit"]');
                const nomeInformado = document.getElementById('sala-nome-input').value.trim();
                const nomeUsuario = String(this.usuarioAtual || 'Usuário');
                const nomePadrao = Array.from(`Sala de ${nomeUsuario}`).slice(0, 40).join('');
                const nome = nomeInformado || nomePadrao;
                const ownerName = Array.from(nomeUsuario).slice(0, 40).join('');
                const publica = document.getElementById('sala-publica-input').checked;
                if (nome.length > 40) {
                    this.setStatusSala('O nome da sala deve ter no máximo 40 caracteres.', true);
                    return;
                }
                if (botao) botao.disabled = true;
                this.setStatusSala('Criando sala...');

                try {
                    const salaRef = doc(collection(db, 'salas'));
                    const codigo = publica ? null : gerarCodigoSala();
                    const membroRef = doc(db, 'salas', salaRef.id, 'membros', this.firebaseUid);
                    const lote = writeBatch(db);
                    const criadoEm = serverTimestamp();

                    lote.set(salaRef, {
                        nome,
                        ownerUid: this.firebaseUid,
                        ownerName,
                        publica,
                        createdAt: criadoEm
                    });
                    lote.set(membroRef, {
                        uid: this.firebaseUid,
                        nome: ownerName,
                        joinedAt: criadoEm
                    });
                    if (codigo) {
                        lote.set(doc(db, 'codigosSala', codigo), {
                            roomId: salaRef.id,
                            ownerUid: this.firebaseUid,
                            createdAt: criadoEm
                        });
                        lote.set(doc(db, 'salasPrivadas', salaRef.id), {
                            roomId: salaRef.id,
                            ownerUid: this.firebaseUid,
                            codigo
                        });
                    }
                    await lote.commit();
                    document.getElementById('sala-nome-input').value = '';
                    document.getElementById('sala-publica-input').checked = false;
                    await this.carregarSalasCriadas();
                    try {
                        await this.abrirSala(salaRef.id);
                    } catch (error) {
                        console.error('A sala foi criada, mas não foi possível abri-la:', error);
                        this.setStatusSala('Sala criada, mas não foi possível abrir o lobby. Verifique as regras e sua conexão.', true);
                    }
                } catch (error) {
                    console.error('Não foi possível criar a sala:', error);
                    this.setStatusSala(
                        mensagemErroFirestore(error, 'Não foi possível criar a sala.'),
                        true
                    );
                } finally {
                    if (botao) botao.disabled = false;
                }
            },

            async entrarEmSala(event) {
                event.preventDefault();
                if (!this.validarSessaoSala()) return;

                const botao = document.querySelector('#entrar-sala-form button[type="submit"]');
                const codigo = document.getElementById('sala-codigo-input').value
                    .toUpperCase()
                    .replace(/[^A-Z0-9]/g, '');
                const formatoCodigo = new RegExp(`^[${SALA_CODIGO_CARACTERES}]{12}$`);
                if (!formatoCodigo.test(codigo)) {
                    this.setStatusSala('Digite um código de sala válido com 12 caracteres.', true);
                    return;
                }

                if (botao) botao.disabled = true;
                this.setStatusSala('Validando código da sala...');
                const provaRef = doc(db, 'salaEntradas', this.firebaseUid);
                let provaCriada = false;
                let provaNaoRemovida = false;
                let salaId = null;

                try {
                    await setDoc(provaRef, { codigo });
                    provaCriada = true;
                    const codigoSnapshot = await getDoc(doc(db, 'codigosSala', codigo));
                    if (!codigoSnapshot.exists()) {
                        this.setStatusSala('Código inválido ou sala indisponível.', true);
                        return;
                    }

                    salaId = codigoSnapshot.data().roomId;
                    const membroRef = doc(db, 'salas', salaId, 'membros', this.firebaseUid);
                    const membroExistente = await getDoc(membroRef);
                    if (!membroExistente.exists()) {
                        await setDoc(membroRef, {
                            uid: this.firebaseUid,
                            nome: (this.usuarioAtual || 'Usuário').slice(0, 40),
                            joinedAt: serverTimestamp()
                        });
                    }
                    document.getElementById('sala-codigo-input').value = '';
                } catch (error) {
                    console.error('Não foi possível entrar na sala:', error);
                    this.setStatusSala(
                        error?.code === 'permission-denied'
                            ? 'Código inválido ou acesso bloqueado. Confira o código e se as regras do Firestore foram publicadas.'
                            : 'Não foi possível entrar na sala. Verifique sua conexão e tente novamente.',
                        true
                    );
                    salaId = null;
                } finally {
                    if (provaCriada) {
                        try {
                            await deleteDoc(provaRef);
                        } catch (error) {
                            console.error('Não foi possível remover a prova temporária de entrada:', error);
                            provaNaoRemovida = true;
                        }
                    }
                    if (botao) botao.disabled = false;
                }

                if (salaId) {
                    try {
                        await this.abrirSala(salaId);
                        if (provaNaoRemovida) {
                            this.setStatusSala('Você entrou, mas não foi possível remover a prova temporária de entrada. Tente novamente.', true);
                        }
                    } catch (error) {
                        console.error('Você entrou na sala, mas o lobby não pôde ser carregado:', error);
                        this.setStatusSala('Você entrou, mas o lobby não pôde ser carregado. Verifique sua conexão.', true);
                    }
                }
            },

            async entrarEmSalaPublica(salaId, botao) {
                if (!this.validarSessaoSala()) return;
                if (botao) botao.disabled = true;

                try {
                    const salaSnapshot = await getDoc(doc(db, 'salas', salaId));
                    if (!salaSnapshot.exists() || salaSnapshot.data().publica !== true) {
                        this.setStatusSala('Esta sala não está mais disponível para entrada pública.', true);
                        return;
                    }

                    const membroRef = doc(db, 'salas', salaId, 'membros', this.firebaseUid);
                    const membroExistente = await getDoc(membroRef);
                    if (!membroExistente.exists()) {
                        await setDoc(membroRef, {
                            uid: this.firebaseUid,
                            nome: (this.usuarioAtual || 'Usuário').slice(0, 40),
                            joinedAt: serverTimestamp()
                        });
                    }
                    await this.abrirSala(salaId);
                } catch (error) {
                    console.error('Não foi possível entrar na sala pública:', error);
                    this.setStatusSala(
                        error?.code === 'permission-denied'
                            ? 'O Firestore bloqueou a entrada. Publique as regras atualizadas de firestore.rules.'
                            : 'Não foi possível entrar na sala pública. Verifique sua conexão e tente novamente.',
                        true
                    );
                } finally {
                    if (botao) botao.disabled = false;
                }
            },

            async abrirSalaCriada(salaId) {
                if (!this.validarSessaoSala()) return;
                try {
                    await this.abrirSala(salaId);
                } catch (error) {
                    console.error('Não foi possível abrir a sala criada:', error);
                    this.setStatusSala('Não foi possível abrir esta sala. Verifique sua conexão e tente novamente.', true);
                }
            },

            async abrirSala(salaId) {
                this.limparObservadoresSala();
                const salaSnapshot = await getDoc(doc(db, 'salas', salaId));
                if (!salaSnapshot.exists()) throw new Error('A sala não existe ou não está acessível.');

                const sala = salaSnapshot.data();
                this.salaAtual = { id: salaId, ...sala };
                document.querySelector('.room-layout').classList.add('room-layout-lobby');
                document.getElementById('salas-menu-panel').style.display = 'none';
                document.getElementById('sala-lobby-panel').style.display = 'flex';
                document.getElementById('sala-atividades-panel').style.display = 'block';
                document.getElementById('sala-nome-display').textContent = sala.nome;
                document.getElementById('sala-criador-display').textContent = sala.ownerName;
                document.getElementById('sala-codigo-proprietario').style.display = 'none';
                document.getElementById('sala-codigo-display').textContent = '';
                document.getElementById('sala-visibilidade-display').textContent = sala.publica
                    ? 'Sala pública — qualquer pessoa pode entrar sem código.'
                    : 'Sala privada — é necessário o código de acesso para entrar.';
                this.setStatusSala('');
                this.prepararFormularioAtividade();

                if (sala.ownerUid === this.firebaseUid && !sala.publica) {
                    try {
                        const segredo = await getDoc(doc(db, 'salasPrivadas', salaId));
                        if (!segredo.exists()) throw new Error('O código privado não foi encontrado.');
                        document.getElementById('sala-codigo-display').textContent =
                            formatarCodigoSala(segredo.data().codigo);
                        document.getElementById('sala-codigo-proprietario').style.display = 'grid';
                    } catch (error) {
                        console.error('Não foi possível carregar o código privado da sala:', error);
                        this.setStatusSala('Não foi possível carregar o código da sala. Verifique as regras publicadas no Firestore.', true);
                    }
                }

                const membros = collection(db, 'salas', salaId, 'membros');
                const cancelarMembros = onSnapshot(membros, snapshot => {
                    this.salaMembros = snapshot.docs.map(membro => ({
                        uid: membro.id,
                        ...membro.data()
                    }));
                    const lista = document.getElementById('sala-membros-lista');
                    lista.replaceChildren();
                    snapshot.forEach(membroSnapshot => {
                        if (membroSnapshot.id === sala.ownerUid) return;
                        const item = document.createElement('li');
                        item.textContent = membroSnapshot.data().nome || 'Usuário';
                        lista.append(item);
                    });
                    document.getElementById('sala-membros-total').textContent = String(
                        snapshot.docs.filter(membro => membro.id !== sala.ownerUid).length
                    );
                    this.renderizarAtividadesSala();
                }, error => {
                    console.error('Não foi possível atualizar os participantes da sala:', error);
                    this.setStatusSala('Não foi possível atualizar a lista de participantes. Verifique sua conexão.', true);
                });
                this.salaUnsubscribers.push(cancelarMembros);

                const atividades = collection(db, 'salas', salaId, 'atividades');
                const cancelarAtividades = onSnapshot(atividades, snapshot => {
                    this.salaAtividades = snapshot.docs.map(atividade => ({
                        id: atividade.id,
                        ...atividade.data(),
                        conclusoes: this.salaAtividades.find(item => item.id === atividade.id)?.conclusoes || [],
                        minhaConclusao: this.salaAtividades.find(item => item.id === atividade.id)?.minhaConclusao || null,
                        minhaConclusaoCarregada: this.salaAtividades.find(item => item.id === atividade.id)?.minhaConclusaoCarregada || false
                    }));
                    this.atualizarObservadoresConclusoes(salaId);
                    this.renderizarAtividadesSala();
                }, error => {
                    console.error('Não foi possível carregar as atividades da sala:', error);
                    this.setStatusSala('Não foi possível carregar as atividades. Verifique as regras do Firestore.', true);
                });
                this.salaUnsubscribers.push(cancelarAtividades);
            },

            voltarDaSala() {
                this.limparObservadoresSala();
                this.salaAtual = null;
                document.querySelector('.room-layout').classList.remove('room-layout-lobby');
                document.getElementById('sala-lobby-panel').style.display = 'none';
                document.getElementById('sala-atividades-panel').style.display = 'none';
                document.getElementById('salas-menu-panel').style.display = 'block';
                this.setStatusSala('');
                this.carregarSalasCriadas();
            },

            async copiarCodigoSala() {
                const codigo = document.getElementById('sala-codigo-display').textContent.replace(/-/g, '');
                try {
                    await navigator.clipboard.writeText(codigo);
                    this.setStatusSala('Código copiado. Compartilhe-o apenas com quem deve entrar na sala.');
                } catch (error) {
                    console.error('Não foi possível copiar o código da sala:', error);
                    this.setStatusSala('Não foi possível copiar automaticamente. Selecione e copie o código manualmente.', true);
                }
            },
            
            atualizarInfosMenu: function() {
                if (this.usuarioAtual && this.contaPadrao) {
                    const perfil = this.contaPadrao;
                    document.getElementById('username-display').textContent = this.usuarioAtual;
                    document.getElementById('total-points').textContent = perfil.pontuacaoTotal || 0;
                    document.getElementById('max-level').textContent = perfil.nivelMaximo || 1;
                    this.atualizarAvatares();
                }
            },

                        atualizarAvatares() {
                const perfil = this.contaPadrao || this.obterPerfilPadrao();
                const nome = this.usuarioAtual || perfil.nome || 'Usuário';
                const url = typeof perfil.avatarUrl === 'string' ? perfil.avatarUrl.trim() : '';
                const inicial = nome.charAt(0).toUpperCase() || 'U';
                const pares = [
                    ['dash-avatar-image', 'dash-avatar'],
                    ['main-menu-avatar', 'main-menu-avatar-fallback'],
                    ['menu-avatar', 'menu-avatar-fallback']
                ];

                pares.forEach(([imageId, fallbackId]) => {
                    const image = document.getElementById(imageId);
                    const fallback = document.getElementById(fallbackId);
                    if (!image || !fallback) return;
                    fallback.textContent = inicial;
                    fallback.style.display = url ? 'none' : 'flex';
                    image.style.display = url ? 'block' : 'none';
                    image.onerror = () => {
                        image.style.display = 'none';
                        fallback.style.display = 'flex';
                    };
                    if (url) image.src = url;
                    else image.removeAttribute('src');
                });
            },

            alterarNomePerfil(event) {
                event.preventDefault();
                const input = document.getElementById('profile-name-input');
                const status = document.getElementById('profile-name-status');
                const novoNome = input?.value.trim();
                const nomeAnterior = this.usuarioAtual;
                if (!novoNome || !nomeAnterior || !this.contaPadrao) return;

                if (novoNome !== nomeAnterior && localStorage.getItem(`usuario_${novoNome}`) !== null) {
                    if (status) status.textContent = 'Este nome já está em uso.';
                    return;
                }

                const perfilAtualizado = { ...this.contaPadrao, nome: novoNome };
                try {
                    localStorage.setItem(`usuario_${novoNome}`, JSON.stringify(perfilAtualizado));
                    if (!localStorage.getItem(`usuario_${novoNome}`)) throw new Error('Não foi possível salvar o perfil.');

                    const historicoAntigo = localStorage.getItem(`historico_${nomeAnterior}`);
                    if (historicoAntigo !== null && localStorage.getItem(`historico_${novoNome}`) === null) {
                        localStorage.setItem(`historico_${novoNome}`, historicoAntigo);
                        localStorage.removeItem(`historico_${nomeAnterior}`);
                    }

                    if (novoNome !== nomeAnterior) localStorage.removeItem(`usuario_${nomeAnterior}`);
                    ['nomeUsuario', 'usuarioAtual', 'usuario', 'ultimoUsuario'].forEach(chave => {
                        if (localStorage.getItem(chave) === nomeAnterior) localStorage.setItem(chave, novoNome);
                    });
                    this.usuarioAtual = novoNome;
                    this.usuario = novoNome;
                    this.contaPadrao = perfilAtualizado;
                    this.salvarDados(`usuario_${novoNome}`, perfilAtualizado);
                    document.getElementById('username-display').textContent = novoNome;
                    document.getElementById('dash-username').textContent = novoNome;
                    input.value = novoNome;
                    if (status) status.textContent = 'Nome atualizado.';
                    this.atualizarAvatares();
                } catch (error) {
                    if (status) status.textContent = 'Não foi possível salvar o novo nome.';
                }
            },

            selecionarAvatar(event) {
                const file = event.target.files?.[0];
                const status = document.getElementById('profile-image-status');
                if (!file) return;
                if (!file.type.startsWith('image/')) {
                    if (status) status.textContent = 'Selecione um arquivo de imagem.';
                    event.target.value = '';
                    return;
                }
                if (file.size > 2 * 1024 * 1024) {
                    if (status) status.textContent = 'A imagem deve ter no máximo 2 MB.';
                    event.target.value = '';
                    return;
                }

                const reader = new FileReader();
                reader.onload = () => {
                    const avatarUrl = reader.result;
                    if (typeof avatarUrl !== 'string' || !avatarUrl.startsWith('data:image/')) return;
                    const avatarAnterior = this.contaPadrao.avatarUrl;
                    this.contaPadrao.avatarUrl = avatarUrl;
                    try {
                        this.salvarDados(`usuario_${this.usuarioAtual}`, this.contaPadrao);
                        document.getElementById('avatar-url-input').value = '';
                        if (status) status.textContent = 'Imagem de perfil atualizada.';
                        this.atualizarAvatares();
                    } catch (error) {
                        this.contaPadrao.avatarUrl = avatarAnterior;
                        if (status) status.textContent = 'Não foi possível salvar esta imagem.';
                    }
                    event.target.value = '';
                };
                reader.onerror = () => {
                    if (status) status.textContent = 'Não foi possível ler esta imagem.';
                    event.target.value = '';
                };
                reader.readAsDataURL(file);
            },

            async sairDaConta() {
                if (this.usuarioAtual && this.contaPadrao) {
                    try {
                        await salvarPerfilFirestore(this.firebaseUid, this.contaPadrao);
                    } catch (error) {
                        console.error('Não foi possível salvar o perfil antes de sair:', error);
                    }
                }
                try {
                    await encerrarSessaoFirebase();
                } catch (error) {
                    console.error('Não foi possível encerrar a sessão Firebase:', error);
                }
                ['nomeUsuario', 'usuarioAtual', 'usuario', 'ultimoUsuario'].forEach(chave => localStorage.removeItem(chave));
                this.usuarioAtual = null;
                this.usuario = null;
                this.firebaseUid = null;
                this.contaPadrao = null;
                document.getElementById('config-screen').style.display = 'none';
                document.getElementById('modal-overlay').style.display = 'none';
                document.getElementById('main-menu').style.display = 'none';
                document.getElementById('login-screen').style.display = 'block';
                document.getElementById('email-input').value = '';
                document.getElementById('password-input').value = '';
                document.getElementById('login-status').textContent = '';
            },
            
            carregarConfiguracoesSalvas: function() {
                const temaSalvo = localStorage.getItem('tema') || 'light-1';
                const fonteSalva = localStorage.getItem('fonte') || 'inter';
                const tamanhoSalvo = localStorage.getItem('tamanhoFonte') || 'medio';
                if (this.setTema) this.setTema(temaSalvo);
                if (this.alterarFonte) this.alterarFonte(fonteSalva);
                if (this.alterarTamanhoFonte) this.alterarTamanhoFonte(tamanhoSalvo);
            },
            
            fecharTudoComOverlay: function() {
                const overlay = document.getElementById('modal-overlay');
                if (!overlay) return;

                const isOverlayVisible = overlay.style.display === 'block' || overlay.style.display === '' && window.getComputedStyle(overlay).display === 'block';
                if (!isOverlayVisible) return;

                overlay.style.display = 'none';
                document.querySelectorAll('.modal-animated').forEach(el => {
                    el.style.display = 'none';
                });
                const mainMenu = document.getElementById('main-menu');
                if (mainMenu) mainMenu.style.display = 'block';
            },

            fecharOverlay() {
                const overlay = document.getElementById('modal-overlay');
                if (overlay) overlay.style.display = 'none';
                const elementos = [
                    'config-screen',
                    'final-warning-screen',
                    'auxiliar-screen',
                    'profile-screen',
                    'periodic-table-screen',
                    'minigame-screen',
                    'seletor-conceitos-screen',
                    'conceito-box',
                    'conceito-livre-box',
                    'shop-screen',
                    'stats-screen',
                    'inventory-screen',
                    'tutorial-intro-screen'
                ];
                elementos.forEach(id => {
                    const el = document.getElementById(id);
                    if (el) el.style.display = 'none';
                });
                const mainMenu = document.getElementById('main-menu');
                if (mainMenu) mainMenu.style.display = 'block';
            },
            
            carregarMenuPrincipal() {
                const perfil = this.contaPadrao || this.obterPerfilPadrao();
                const usernameDisplay = document.getElementById('username-display');
                const totalPoints = document.getElementById('total-points');
                const maxLevel = document.getElementById('max-level');
                const mainMenu = document.getElementById('main-menu');

                if (usernameDisplay) usernameDisplay.textContent = this.usuarioAtual || this.usuario || 'Usuário';
                if (totalPoints) totalPoints.textContent = perfil.pontuacaoTotal || 0;
                if (maxLevel) maxLevel.textContent = perfil.nivelMaximo || 1;
                this.atualizarAvatares();
                if (mainMenu) mainMenu.style.display = 'block';

                if (this.aplicarTamanhoFonte) this.aplicarTamanhoFonte(perfil.tamanhoFonte);
                if (perfil.temaCurrent) document.body.setAttribute('data-theme', perfil.temaCurrent);
            },
            
            obterTaxaPorFase(perfil) {
                const fases = Array.from({ length: 13 }, () => null);
                if (!perfil || !Array.isArray(perfil.historico)) return fases;
                return fases;
            },

            // Configuração estruturada dos temas com ID e preço respetivo
            temasDisponiveis: [
                { id: 'light-1', preco: 0, tipo: 'tema' },
                { id: 'light-2', preco: 100, tipo: 'tema' },
                { id: 'light-3', preco: 150, tipo: 'tema' },
                { id: 'light-4', preco: 200, tipo: 'tema' },
                { id: 'light-5', preco: 250, tipo: 'tema' },
                { id: 'light-6', preco: 300, tipo: 'tema' },
                { id: 'light-7', preco: 350, tipo: 'tema' },
                { id: 'dark-1', preco: 100, tipo: 'tema' },
                { id: 'dark-2', preco: 150, tipo: 'tema' },
                { id: 'dark-3', preco: 200, tipo: 'tema' },
                { id: 'dark-4', preco: 250, tipo: 'tema' },
                { id: 'dark-5', preco: 300, tipo: 'tema' },
                { id: 'dark-6', preco: 350, tipo: 'tema' },
                { id: 'dark-7', preco: 400, tipo: 'tema' },
                { id: 'inter', preco: 0, tipo: 'fonte' },
                { id: 'special', preco: 120, tipo: 'fonte' },
                { id: 'lobster', preco: 130, tipo: 'fonte' },
                { id: 'times', preco: 140, tipo: 'fonte' },
                { id: 'double', preco: 150, tipo: 'fonte' },
                { id: 'serif-bold', preco: 160, tipo: 'fonte' }
            ],

            // Altera apenas entre os temas que o utilizador já comprou no seu perfil
            toggleTema() {
                const body = document.body;
                const atual = body.getAttribute('data-theme') || 'light-1';
                
                const comprados = (this.contaPadrao && this.contaPadrao.itensComprados)
                    ? this.contaPadrao.itensComprados.filter(id => this.obterItemPorId(id)?.tipo === 'tema')
                    : ['light-1'];
                
                if (!comprados.length) comprados.push('light-1');

                let idx = comprados.indexOf(atual);
                if (idx === -1) idx = 0;
                
                const novo = comprados[(idx + 1) % comprados.length];
                this.setTema(novo);
            },

            mudarTemaAleatorio() {
                const status = document.getElementById('accessibility-status');
                if (!this.contaPadrao || !Array.isArray(this.contaPadrao.itensComprados)) {
                    status.textContent = 'Entre na sua conta para usar os temas do inventário.';
                    return;
                }

                const temaAtual = document.body.getAttribute('data-theme') || 'light-1';
                const temasDisponiveis = this.temasDisponiveis
                    .filter(item => item.tipo === 'tema' && this.contaPadrao.itensComprados.includes(item.id))
                    .map(item => item.id);
                const opcoes = temasDisponiveis.filter(tema => tema !== temaAtual);

                if (opcoes.length === 0) {
                    status.textContent = temasDisponiveis.length
                        ? 'Você tem apenas um tema disponível no inventário.'
                        : 'Seu inventário não tem temas de cor disponíveis.';
                    return;
                }

                const temaAleatorio = opcoes[Math.floor(Math.random() * opcoes.length)];
                this.setTema(temaAleatorio);
                status.textContent = `Tema alterado para ${this.obterNomeTema(temaAleatorio)}.`;
            },

            setTema(tema) {
                const item = this.obterItemPorId(tema);
                if (item && item.tipo === 'fonte') {
                    console.warn('Use alterarFonte para itens de fonte.');
                    return;
                }
                if (item && !this.itemEstaComprado(tema)) {
                    console.warn('Você precisa comprar esse tema na loja antes de usar.');
                    return;
                }
                const body = document.body;
                body.setAttribute('data-theme', tema);
                document.querySelectorAll('.theme-swatch').forEach(el => {
                    el.classList.toggle('active', el.getAttribute('data-theme-value') === tema);
                });
                if (this.usuarioAtual && this.contaPadrao) {
                    this.contaPadrao.temaCurrent = tema;
                    this.salvarDados(`usuario_${this.usuarioAtual}`, this.contaPadrao);
                }
                this.temaSelecionado = tema;
                localStorage.setItem('tema', tema);
            },

            // Lógica de validação e compra na Loja de Temas
            comprarTemaNaLoja(temaId) {
                if (!this.contaPadrao) {
                    console.warn("Você precisa estar logado para efetuar compras.");
                    return;
                }

                if (!this.contaPadrao.itensComprados) {
                    this.contaPadrao.itensComprados = ["light-1", "inter"];
                }

                const infoTema = this.obterItemPorId(temaId);
                if (!infoTema) return;

                // Se o utilizador já comprou o item, apenas aplica-o
                if (this.contaPadrao.itensComprados.includes(temaId)) {
                    if (infoTema.tipo === 'tema') {
                        this.setTema(temaId);
                    } else if (infoTema.tipo === 'fonte') {
                        this.alterarFonte(temaId);
                    }
                    this.atualizarInfosMenu();
                    this.renderizarLoja();
                    this.filtrarLoja();
                    this.renderInventario();
                    return;
                }

                // Verifica se possui saldo suficiente
                if (this.contaPadrao.pontuacaoTotal >= infoTema.preco) {
                    this.contaPadrao.pontuacaoTotal -= infoTema.preco;
                    this.contaPadrao.itensComprados.push(temaId);
                    if (infoTema.tipo === 'tema') {
                        this.setTema(temaId);
                    } else if (infoTema.tipo === 'fonte') {
                        this.alterarFonte(temaId);
                    }
                    this.atualizarInfosMenu();
                    this.renderizarLoja();
                    this.filtrarLoja();
                    this.renderInventario();
                    this.salvarDados(`usuario_${this.usuarioAtual}`, this.contaPadrao);
                    console.warn(`Sucesso! Você comprou ${this.obterNomeTema(temaId)} por ${infoTema.preco} pontos.`);
                } else {
                    console.warn("Você não possui saldo o suficiente para comprar este item.");
                }
            },

            obterEstadoDobroPontos(perfil = this.contaPadrao) {
                if (!perfil) return { fasesRestantes: 0 };
                if (!perfil.bonusDobroPontos || typeof perfil.bonusDobroPontos !== 'object') {
                    perfil.bonusDobroPontos = { fasesRestantes: 0 };
                }
                perfil.bonusDobroPontos.fasesRestantes = Math.max(0, Number(perfil.bonusDobroPontos.fasesRestantes) || 0);
                return perfil.bonusDobroPontos;
            },

            comprarDobroPontos() {
                const perfil = this.contaPadrao;
                if (!perfil) return console.warn('Você precisa estar logado para efetuar compras.');

                const bonus = this.obterEstadoDobroPontos(perfil);
                if (bonus.fasesRestantes > 0) {
                    console.warn(`O bônus já está ativo por mais ${bonus.fasesRestantes} fase(s).`);
                    this.atualizarCardDobroPontos();
                    return;
                }

                const preco = 200;
                if ((perfil.pontuacaoTotal || 0) < preco) {
                    console.warn('Você não possui saldo o suficiente para comprar este item.');
                    return;
                }

                perfil.pontuacaoTotal -= preco;
                perfil.bonusDobroPontos = { fasesRestantes: 3 };
                this.salvarDados(`usuario_${this.usuarioAtual}`, perfil);
                this.atualizarInfosMenu();
                this.atualizarCardDobroPontos();
            },

            obterDicasCompradas(perfil = this.contaPadrao) {
                if (!perfil) return 0;
                perfil.dicasCompradas = Math.max(0, Number(perfil.dicasCompradas) || 0);
                return perfil.dicasCompradas;
            },

            comprarPacoteDicas() {
                const perfil = this.contaPadrao;
                if (!perfil) return console.warn('Você precisa estar logado para efetuar compras.');

                const preco = 150;
                if ((perfil.pontuacaoTotal || 0) < preco) {
                    console.warn('Você não possui saldo o suficiente para comprar este item.');
                    return;
                }

                perfil.pontuacaoTotal -= preco;
                perfil.dicasCompradas = this.obterDicasCompradas(perfil) + 3;
                this.salvarDados(`usuario_${this.usuarioAtual}`, perfil);
                this.atualizarInfosMenu();
                this.atualizarCardPacoteDicas();
                this.atualizarBotaoDica();
            },

            atualizarCardPacoteDicas() {
                const status = document.getElementById('pacote-dicas-status');
                if (status) status.textContent = `${this.obterDicasCompradas()} dica(s) comprada(s)`;
            },

            atualizarBotaoDica() {
                const botao = document.getElementById('btn-dica');
                if (!botao) return;

                const dicasUsadas = this.gameState.dicasUsadas || 0;
                const dicasRestantes = Math.max(0, 3 - dicasUsadas);
                const dicasCompradas = this.obterDicasCompradas();
                const podeUsar = dicasRestantes > 0 && (dicasCompradas > 0 || this.contaPadrao?.pontuacaoTotal >= this.gameState.CUSTO_DICA);
                const faseFinal = this.gameState.nivelAtual === 14;

                botao.textContent = faseFinal ? '💡 Dicas indisponíveis' : `💡 Dica (${dicasRestantes} restante${dicasRestantes === 1 ? '' : 's'})`;
                botao.disabled = faseFinal || !podeUsar;
                botao.style.opacity = botao.disabled ? '0.5' : '1';
                botao.title = faseFinal ? 'Dicas não disponíveis no desafio final!' : `Você pode usar mais ${dicasRestantes} dica(s) nesta fase.`;
            },

            atualizarCardDobroPontos() {
                const card = document.getElementById('bonus-dobro-pontos-card');
                const botao = document.getElementById('btn-comprar-dobro-pontos');
                const status = document.getElementById('bonus-dobro-pontos-status');
                if (!card || !botao || !status) return;

                const bonus = this.obterEstadoDobroPontos(this.contaPadrao);
                const ativo = bonus.fasesRestantes > 0;
                status.textContent = ativo ? `Ativo por mais ${bonus.fasesRestantes} fase(s)` : 'Disponível';
                botao.textContent = ativo ? 'Bônus ativo' : 'Comprar por 200 pontos';
                botao.disabled = ativo;
                botao.style.opacity = ativo ? '0.55' : '1';
                botao.style.cursor = ativo ? 'not-allowed' : 'pointer';
            },

            renderizarLoja() {
                const perfil = this.contaPadrao || this.obterPerfilPadrao();
                const pontos = perfil.pontuacaoTotal || 0;
                const ownedContainer = document.getElementById('shop-owned-items');
                const shopContainer = document.getElementById('shop-items-container');

                if (document.getElementById('shop-user-points')) {
                    document.getElementById('shop-user-points').textContent = pontos;
                }

                const itensComprados = perfil.itensComprados || ["light-1"];

                document.querySelectorAll('#shop-screen [data-cosmetic-id]').forEach(cartao => {
                    cartao.dataset.comprado = String(itensComprados.includes(cartao.dataset.cosmeticId));
                });

                if (ownedContainer) {
                    if (itensComprados.length === 0) {
                        ownedContainer.innerHTML = '<span class="shop-owned-item">Nenhum item adquirido</span>';
                    } else {
                        ownedContainer.innerHTML = itensComprados.map(item => `<span class="shop-owned-item">${this.obterNomeTema(item)}</span>`).join('');
                    }
                }

                if (shopContainer) {
                    const itensDisponiveis = this.temasDisponiveis.filter(item => !itensComprados.includes(item.id));
                    shopContainer.innerHTML = itensDisponiveis.length
                        ? itensDisponiveis.map(t => {
                        const label = t.preco === 0 ? 'Grátis' : `Comprar por ${t.preco} pts`;
                        const status = `<div class="shop-item-status">${t.preco} pts</div>`;
                        return `
                            <div class="shop-item-card">
                                <div>
                                    <h3>${this.obterNomeTema(t.id)}</h3>
                                    <p>ID: ${t.id}</p>
                                </div>
                                ${status}
                                <button class="shop-item-button" onclick="app.comprarTemaNaLoja('${t.id}')">${label}</button>
                            </div>
                        `;
                    }).join('')
                        : '<p class="shop-empty-msg">Todos os cosméticos já estão no seu inventário.</p>';
                }
                this.atualizarCardDobroPontos();
                this.atualizarCardPacoteDicas();
            },

            obterNomeTema(temaId) {
                const mapa = {
                    'light-1': 'Tema Claro 1',
                    'light-2': 'Tema Claro 2',
                    'light-3': 'Tema Claro 3',
                    'light-4': 'Tema Claro 4',
                    'light-5': 'Tema Claro 5',
                    'light-6': 'Tema Claro 6',
                    'light-7': 'Tema Claro 7',
                    'dark-1': 'Tema Escuro 1',
                    'dark-2': 'Tema Escuro 2',
                    'dark-3': 'Tema Escuro 3',
                    'dark-4': 'Tema Escuro 4',
                    'dark-5': 'Tema Escuro 5',
                    'dark-6': 'Tema Escuro 6',
                    'dark-7': 'Tema Escuro 7',
                    'inter': 'Fonte Inter',
                    'special': 'Fonte Special Elite',
                    'lobster': 'Fonte Lobster',
                    'times': 'Fonte Times New Roman',
                    'double': 'Fonte Mono Spaced',
                    'serif-bold': 'Fonte Serif Bold'
                };
                return mapa[temaId] || temaId;
            },

            obterPreviewTema(temaId) {
                const estilos = {
                    'light-1': 'background: linear-gradient(135deg,#FAF3DD,#C8D5B9);',
                    'light-2': 'background: linear-gradient(135deg,#DEE5E5,#9DC5BB);',
                    'light-3': 'background: linear-gradient(135deg,#C5EFCB,#AC8887);',
                    'light-4': 'background: linear-gradient(135deg,#D6F599,#436436);',
                    'light-5': 'background: linear-gradient(135deg,#FAF3DD,#60435F);',
                    'light-6': 'background: linear-gradient(135deg,#F19953,#2660A4);',
                    'light-7': 'background: linear-gradient(135deg,#EDF7B5,#22031F);',
                    'dark-1': 'background: linear-gradient(135deg,#222,#ffff2c);',
                    'dark-2': 'background: linear-gradient(135deg,#37392E,#F15152);',
                    'dark-3': 'background: linear-gradient(135deg,#6A041D,#B2FFA9);',
                    'dark-4': 'background: linear-gradient(135deg,#462255,#62A87C);',
                    'dark-5': 'background: linear-gradient(135deg,#011627,#EF2D56);',
                    'dark-6': 'background: linear-gradient(135deg,#183A37,#F7F0F0);',
                    'dark-7': 'background: linear-gradient(135deg,#334139,#C52184);'
                };
                return estilos[temaId] || 'background: var(--cor-principal);';
            },

            obterItemPorId(itemId) {
                return this.temasDisponiveis.find(item => item.id === itemId) || null;
            },

            itemEstaComprado(itemId) {
                if (!this.contaPadrao || !Array.isArray(this.contaPadrao.itensComprados)) return false;
                return this.contaPadrao.itensComprados.includes(itemId);
            },

            abrirRanking() {
    const rankingScreen = document.getElementById('ranking-screen');

    if (!rankingScreen) return;

    // Fecha outras telas antes de abrir o ranking
    const telas = [
        'main-menu',
        'levels-screen',
        'config-screen',
        'stats-screen',
        'stats-panel'
    ];

    telas.forEach(id => {
        const elemento = document.getElementById(id);

        if (elemento) {
            elemento.style.display = 'none';
        }
    });

    rankingScreen.style.display = 'block';

    this.renderizarRanking();
},

fecharRanking() {
    const rankingScreen = document.getElementById('ranking-screen');

    if (rankingScreen) {
        rankingScreen.style.display = 'none';
    }

    const mainMenu = document.getElementById('main-menu');

    if (mainMenu) {
        mainMenu.style.display = 'block';
    }
},
obterRanking() {
    const jogadores = [];

    if (!this.isLocalStorageAvailable()) {
        return jogadores;
    }

    for (let i = 0; i < localStorage.length; i++) {

        const chave = localStorage.key(i);

        if (!chave || !chave.startsWith('usuario_')) {
            continue;
        }

        const nome = chave.replace('usuario_', '').trim();

        if (!nome) {
            continue;
        }

        const perfil = this.carregarDados(chave, null);

        if (!perfil) {
            continue;
        }

        jogadores.push({
            nome: perfil.nome || nome,
            pontuacaoTotal: Number(perfil.pontuacaoTotal) || 0,
            nivelMaximo: Number(perfil.nivelMaximo) || 1
        });
    }

    return jogadores.sort(
        (a, b) => b.pontuacaoTotal - a.pontuacaoTotal
    );
},
renderizarRanking() {
    const lista = document.getElementById('ranking-list');

    if (!lista) return;

    const ranking = this.obterRanking();

    const usuarioAtual =
        this.usuarioAtual ||
        this.usuario ||
        this.contaPadrao?.nome ||
        null;

    const usuario = ranking.find(
        jogador => jogador.nome === usuarioAtual
    );

    const nomeAtual = document.getElementById('ranking-current-user');
    const pontosAtual = document.getElementById('ranking-current-points');

    if (nomeAtual) {
        nomeAtual.textContent = usuario?.nome || usuarioAtual || '-';
    }

    if (pontosAtual) {
        pontosAtual.textContent =
            (usuario?.pontuacaoTotal || 0).toLocaleString('pt-BR');
    }

    if (!ranking.length) {
        lista.innerHTML = `
            <div class="ranking-empty">
                Nenhum jogador encontrado.
            </div>
        `;

        return;
    }

    lista.innerHTML = ranking
        .map((jogador, index) => {

            const posicao = index + 1;

            const isCurrentUser =
                jogador.nome === usuarioAtual;

            let medalha = `${posicao}º`;

            if (posicao === 1) medalha = '🥇';
            if (posicao === 2) medalha = '🥈';
            if (posicao === 3) medalha = '🥉';

            return `
                <div class="ranking-item ${isCurrentUser ? 'current-user' : ''}">

                    <div class="ranking-position">
                        ${medalha}
                    </div>

                    <div class="ranking-player">
                        <span class="ranking-player-name">
                            ${this.escaparHTML(jogador.nome)}
                        </span>

                        <span class="ranking-player-level">
                            Fase ${jogador.nivelMaximo}
                        </span>
                    </div>

                    <div class="ranking-points">
                        ${jogador.pontuacaoTotal.toLocaleString('pt-BR')} pts
                    </div>

                </div>
            `;
        })
        .join('');
},
escaparHTML(texto) {
    const div = document.createElement('div');
    div.textContent = texto ?? '';
    return div.innerHTML;
},

            abrirConfig() {
                this.atualizarAvatares();
                this.atualizarInterfaceDificuldade();
                const dashboardUsername = document.getElementById('dash-username');
                if (dashboardUsername) {
                    dashboardUsername.textContent = this.usuarioAtual || this.usuario || 'Usuário';
                }
                const profileNameInput = document.getElementById('profile-name-input');
                if (profileNameInput) profileNameInput.value = this.usuarioAtual || this.usuario || '';
                const profileNameStatus = document.getElementById('profile-name-status');
                if (profileNameStatus) profileNameStatus.textContent = '';
                const profileImageStatus = document.getElementById('profile-image-status');
                if (profileImageStatus) profileImageStatus.textContent = '';
                const dashboardPoints = document.getElementById('dash-points');
                if (dashboardPoints) {
                    dashboardPoints.textContent = this.contaPadrao?.pontuacaoTotal || 0;
                }
                const dashboardLevel = document.getElementById('dash-level');
                if (dashboardLevel) {
                    dashboardLevel.textContent = this.contaPadrao?.nivelMaximo || 1;
                }
                const playlistSelect = document.getElementById('playlist-select');
                if (playlistSelect) {
                    this.playlistSelecionada = localStorage.getItem('playlistSelecionada') || 'lofi';
                    playlistSelect.value = this.playlistSelecionada;
                }
                this.atualizarControlesPlaylist();
                const avatarInput = document.getElementById('avatar-url-input');
                if (avatarInput) {
                    const savedAvatar = this.contaPadrao?.avatarUrl || '';
                    avatarInput.value = savedAvatar.startsWith('data:image/') ? '' : savedAvatar;
                }
                document.getElementById('config-screen').style.display = 'block';
                document.getElementById('modal-overlay').style.display = 'block';
                const atual = document.body.getAttribute('data-theme') || 'light-1';
                document.querySelectorAll('.theme-swatch').forEach(el => {
                    el.classList.toggle('active', el.getAttribute('data-theme-value') === atual);
                });
                const modal = document.getElementById('config-modal');
                if (modal) modal.style.display = 'block';
            },

            fecharConfig() {
                const avatarInput = document.getElementById('avatar-url-input');
                if (avatarInput && this.contaPadrao && this.usuarioAtual) {
                    const avatarAtual = this.contaPadrao.avatarUrl || '';
                    const novaUrl = avatarInput.value.trim();
                    if (novaUrl || !avatarAtual.startsWith('data:image/')) {
                        this.contaPadrao.avatarUrl = novaUrl;
                    }
                    this.salvarDados(`usuario_${this.usuarioAtual}`, this.contaPadrao);
                    this.atualizarAvatares();
                }
                const configScreen = document.getElementById('config-screen');
                if (configScreen) configScreen.style.display = 'none';
                const overlay = document.getElementById('modal-overlay');
                if (overlay) overlay.style.display = 'none';
                const mainMenu = document.getElementById('main-menu');
            },

            abrirInventario() {
                this.ocultarTodasAsTelas();

    const inventario = document.getElementById('inventory-screen');

    if (inventario) {
        inventario.style.display = 'block';
    }
                const inventoryScreen = document.getElementById('inventory-screen');
                if (!inventoryScreen) return;
                inventoryScreen.style.display = 'block';
                document.getElementById('modal-overlay').style.display = 'block';
                this.renderInventario();
            },

            fecharInventario() {
    const inventario = document.getElementById('inventory-screen');
    const overlay = document.getElementById('modal-overlay');
    const menu = document.getElementById('main-menu');

    if (inventario) {
        inventario.style.display = 'none';
    }

    if (overlay) {
        overlay.style.display = 'none';
    }

    if (menu) {
        menu.style.display = 'block';
    }
},

            renderInventario() {
                const perfil = this.contaPadrao || this.obterPerfilPadrao();
                const container = document.getElementById('inventory-item-list');
                if (!container) return;

                const itensComprados = perfil.itensComprados || [];
                const temaAtual = document.body.getAttribute('data-theme') || perfil.temaCurrent || 'light-1';
                const fonteAtual = this.fonteSelecionada || localStorage.getItem('fonte') || 'inter';
                const tipoFiltro = this.filtroInventario || 'claros';
                const itens = itensComprados
                    .map(id => this.obterItemPorId(id))
                    .filter(item => item && (
                        tipoFiltro === 'fontes' ? item.tipo === 'fonte' :
                        tipoFiltro === 'escuros' ? item.id.startsWith('dark-') :
                        tipoFiltro === 'claros' ? item.id.startsWith('light-') : true
                    ));

                container.innerHTML = itens.length ? itens.map(item => {
                    const ativo = item.tipo === 'tema' ? item.id === temaAtual : item.id === fonteAtual;
                    const preview = item.tipo === 'tema'
                        ? `<div class="inventory-preview inventory-theme-preview" style="${this.obterPreviewTema(item.id)}"></div>`
                        : `<div class="inventory-preview inventory-font-preview" style="font-family: ${this.obterFonteCSS(item.id)}">Aa</div>`;
                    return `
                        <article class="inventory-item-card ${ativo ? 'active' : ''}">
                            <div class="inventory-item-content">
                                <div class="inventory-item-title">${this.obterNomeTema(item.id)}</div>
                                <p class="inventory-item-description">${this.obterDescricaoInventario(item.id)}</p>
                                <button class="inventory-item-button" onclick="app.usarItemInventario('${item.id}')">${ativo ? 'Aplicado' : 'Aplicar'}</button>
                            </div>
                            ${preview}
                        </article>
                    `;
                }).join('') : '<div class="inventory-empty">Nenhum item adquirido nesta categoria.</div>';

                document.querySelectorAll('.inventory-filter-button').forEach(botao => {
                    botao.classList.toggle('active', botao.dataset.filter === tipoFiltro);
                });
            },

            selecionarFiltroInventario(filtro) {
                this.filtroInventario = filtro;
                this.renderInventario();
            },

            obterDescricaoInventario(itemId) {
                const descricoes = {
                    'light-1': 'Tema claro padrão, limpo e equilibrado para estudar.',
                    'light-2': 'Tema claro suave com uma paleta moderna e delicada.',
                    'light-3': 'Tema claro orgânico para uma experiência tranquila.',
                    'light-4': 'Tema claro energético com detalhes em verde-lima.',
                    'light-5': 'Tema claro de contraste equilibrado e elegante.',
                    'light-6': 'Tema claro refrescante com detalhes em azul e laranja.',
                    'light-7': 'Tema claro sofisticado com realces roxo-escuros.',
                    'dark-1': 'Tema escuro premium com detalhes verdes marcantes.',
                    'dark-2': 'Tema escuro asfalto com realces em vermelho vibrante.',
                    'dark-3': 'Tema escuro cibernético com paleta neon.',
                    'dark-4': 'Tema escuro imersivo em tons profundos de roxo e azul.',
                    'dark-5': 'Tema escuro futurista com detalhes em ciano.',
                    'dark-6': 'Tema escuro aconchegante em tons terrosos e floresta.',
                    'dark-7': 'Tema escuro premium com realces magenta e dourados.',
                    inter: 'Fonte sem serifa equilibrada para leitura confortável.',
                    special: 'Fonte com personalidade inspirada em anotações de laboratório.',
                    lobster: 'Fonte descontraída para dar um toque autoral à interface.',
                    times: 'Fonte serifada clássica com aparência acadêmica.',
                    double: 'Fonte diferenciada para uma identidade visual marcante.',
                    'serif-bold': 'Fonte serifada em negrito para títulos de destaque.'
                };
                return descricoes[itemId] || 'Item visual adquirido para personalizar sua experiência.';
            },

            obterFonteCSS(itemId) {
                const fontes = {
                    inter: 'Inter, sans-serif',
                    special: 'Special Elite, serif',
                    lobster: 'Lobster, cursive',
                    times: 'Times New Roman, serif',
                    double: 'JetBrains Mono, monospace',
                    'serif-bold': 'Georgia, serif'
                };
                return fontes[itemId] || 'Inter, sans-serif';
            },

            usarItemInventario(itemId) {
                const item = this.obterItemPorId(itemId);
                if (item?.tipo === 'fonte') {
                    this.alterarFonte(itemId);
                } else {
                    this.setTema(itemId);
                }
                this.atualizarInfosMenu();
                this.renderInventario();
            },

            abrirEstatisticas() {
                const statsPanel = document.getElementById('stats-panel');
                if (!statsPanel) return;
                
                statsPanel.style.display = 'block';
                document.getElementById('modal-overlay').style.display = 'block';
                
                // Atualizar informações do usuário
                const nomeUsuario = this.usuarioAtual || localStorage.getItem('nomeUsuario') || 'Usuário';
                const avatar = nomeUsuario.charAt(0).toUpperCase();
                const pontos = this.gameState.pontuacao || 0;
                const nivel = this.gameState.nivelAtual || 1;
                
                document.getElementById('stats-avatar').textContent = avatar;
                document.getElementById('stats-username').textContent = nomeUsuario;
                document.getElementById('stats-points').textContent = pontos;
                document.getElementById('stats-level').textContent = nivel;
                
                // Atualizar estatísticas
                const historico = this.carregarDados('historico_' + this.usuarioAtual, []);
                const totalFases = historico.length;
                const fasesCompletas = historico.filter(h => h.acertos >= 3).length;
                const mediaAcertos = totalFases > 0 
                    ? Math.round((historico.reduce((sum, h) => sum + h.acertos, 0) / (totalFases * 5)) * 100)
                    : 0;
                
                document.getElementById('stats-media-acertos').textContent = mediaAcertos + '%';
                document.getElementById('stats-fases-completas').textContent = fasesCompletas;
                document.getElementById('stats-tempo-total').textContent = '0h 0m'; // Placeholder
                document.getElementById('stats-dicas-usadas').textContent = this.gameState.dicasUsadas || 0;
                document.getElementById('stats-auxiliares-usados').textContent = '0'; // Placeholder
                
                // Contar badges
                const perfil = this.carregarDados('usuario_' + this.usuarioAtual, this.obterPerfilPadrao());
                document.getElementById('stats-badges').textContent = (perfil.badges || []).length;
                
                // Últimas 5 fases
                const ultimasFases = historico.slice(-5).reverse();
                const containerUltimas = document.getElementById('stats-ultimas-fases');
                containerUltimas.innerHTML = '';
                
                if (ultimasFases.length === 0) {
                    containerUltimas.innerHTML = '<div style="text-align: center; color: var(--cor-texto-secundario); padding: 20px;">Nenhuma fase completada ainda</div>';
                } else {
                    ultimasFases.forEach(h => {
                        const taxaAcerto = Math.round((h.acertos / 5) * 100);
                        const statusEmoji = taxaAcerto >= 60 ? '✅' : taxaAcerto >= 40 ? '⚠️' : '❌';
                        const div = document.createElement('div');
                        div.style.cssText = 'background: var(--glass-bg); border: 1px solid var(--glass-border); border-radius: 12px; padding: 12px; display: flex; justify-content: space-between; align-items: center;';
                        div.innerHTML = `
                            <span style="color: var(--cor-texto-secundario);">Fase ${h.fase} ${statusEmoji}</span>
                            <span style="font-weight: 600; color: var(--cor-principal);">${taxaAcerto}% (${h.acertos}/5)</span>
                        `;
                        containerUltimas.appendChild(div);
                    });
                }
            },

            fecharEstatisticas() {
                const statsPanel = document.getElementById('stats-panel');
                if (statsPanel) statsPanel.style.display = 'none';
                const overlay = document.getElementById('modal-overlay');
                if (overlay) overlay.style.display = 'none';
            },

            playlistSelecionada: null,
            playlistFaixas: {
                lofi: [
                    'alex-morgan-chillhop-jazz-coffee-shop.mp3',
                    'alex-morgan-lofi-chill-vlog-beats.mp3',
                    'alex-morgan-lofi-hip-hop-funky-midnight-club.mp3',
                    'alex-morgan-lofi-midnight-club.mp3',
                    'alex-morgan-lofi-sunny-cafe.mp3',
                    'apalonbeats.mp3',
                    'kulakovka-lofi-relax.mp3',
                    'sub_clair-lofi-background.mp3',
                    'the_mountain-lofi-beats.mp3'
                ],
                rock: [
                    'alex-morgan-rock-pop-background-music-energy-583243.mp3',
                    'alex-morgan-surf-rock-591326.mp3',
                    'alexgrohl-motivation-epic-rock-111444.mp3',
                    'bombinsound-action-rock-rock-music-514148.mp3',
                    'jonasblakewood-rock-energetic-583373.mp3',
                    'monume-rock-576976.mp3',
                    'monume-rock-rock-music-576973.mp3',
                    'the_mountain-rock-rock-music-576586.mp3'
                ],
                pop: [
                    'easy_eva-pop-friends-like-us-564013.mp3',
                    'gr0za-pop-pop-music-573373.mp3',
                    'gr0za-pop-pop-music-577843.mp3',
                    'jonasblakewood-pop-retro-583368.mp3',
                    'kulakovka-pop-278471.mp3',
                    'the_mountain-pop-pop-music-576583.mp3',
                    'the_mountain-pop-upbeat-upbeat-pop-576584.mp3',
                    'vibemode-pop-barcelona-545899.mp3'
                ]
            },
            faixaPlaylistAtual: 0,
            musicaPlaylist: null,
            intervaloPlayer: null,

            escolherPlaylistDashboard(playlist) {
                const playlistsDisponiveis = ['lofi', 'rock', 'pop'];
                if (!playlistsDisponiveis.includes(playlist)) return;

                this.playlistSelecionada = playlist;
                this.faixaPlaylistAtual = 0;
                localStorage.setItem('playlistSelecionada', playlist);
                this.tocarFaixaPlaylist();
                this.atualizarControlesPlaylist();
            },

            tocarFaixaPlaylist() {
                const faixas = this.playlistFaixas[this.playlistSelecionada];
                if (!faixas?.length || typeof Howl === 'undefined') return;

                if (this.musicaPlaylist) this.musicaPlaylist.unload();

                this.musicaPlaylist = new Howl({
                    src: [`sounds/${this.playlistSelecionada}/${faixas[this.faixaPlaylistAtual]}`],
                    volume: 0.45,
                    onload: () => this.atualizarControlesPlaylist(),
                    onend: () => this.proximaFaixa()
                });
                this.musicaPlaylist.play();
                if (!this.intervaloPlayer) {
                    this.intervaloPlayer = setInterval(() => this.atualizarControlesPlaylist(), 250);
                }
                this.atualizarControlesPlaylist();
            },

            alternarPausaPlaylist() {
                if (!this.musicaPlaylist) {
                    this.playlistSelecionada = localStorage.getItem('playlistSelecionada') || 'lofi';
                    this.tocarFaixaPlaylist();
                    return;
                }

                if (this.musicaPlaylist.playing()) {
                    this.musicaPlaylist.pause();
                } else {
                    this.musicaPlaylist.play();
                }
                this.atualizarControlesPlaylist();
            },

            faixaAnterior() {
                const faixas = this.playlistFaixas[this.playlistSelecionada];
                if (!faixas?.length) return;

                this.faixaPlaylistAtual = (this.faixaPlaylistAtual - 1 + faixas.length) % faixas.length;
                this.tocarFaixaPlaylist();
            },

            proximaFaixa() {
                const faixas = this.playlistFaixas[this.playlistSelecionada];
                if (!faixas?.length) return;

                this.faixaPlaylistAtual = (this.faixaPlaylistAtual + 1) % faixas.length;
                this.tocarFaixaPlaylist();
            },

            atualizarControlesPlaylist() {
                const faixas = this.playlistFaixas[this.playlistSelecionada];
                const faixaAtual = faixas?.[this.faixaPlaylistAtual]; // No change
                const trackTitle = document.getElementById('playlist-track-title');
                const trackArtist = document.getElementById('playlist-track-artist');
                const playPause = document.getElementById('playlist-play-pause');
                const progress = document.getElementById('playlist-progress');
                const currentTime = document.getElementById('playlist-current-time');
                const duration = document.getElementById('playlist-duration');
                const player = document.getElementById('music-player');

                if (trackTitle) {
                    const titulo = faixaAtual ? this.obterTituloFaixa(faixaAtual) : 'Nenhuma música selecionada';
                    const expandido = player?.classList.contains('music-player-expanded')
                        || player?.matches(':hover, :focus-within');
                    trackTitle.textContent = expandido ? titulo : titulo.split(/\s+/)[0];
                    trackTitle.title = titulo;
                }
                if (trackArtist) {
                    trackArtist.textContent = faixaAtual ? this.obterAutorFaixa(faixaAtual) : 'Escolha uma playlist no dashboard';
                }
                if (playPause) {
                    const tocando = this.musicaPlaylist?.playing();
                    playPause.innerHTML = tocando ? '&#10074;&#10074;' : '&#9654;';
                    playPause.setAttribute('aria-label', tocando ? 'Pausar música' : 'Reproduzir música');
                    playPause.setAttribute('title', tocando ? 'Pausar música' : 'Reproduzir música');
                }
                if (this.musicaPlaylist) {
                    const faixaDuracao = this.musicaPlaylist.duration() || 0;
                    const posicao = this.musicaPlaylist.seek() || 0;
                    if (progress && faixaDuracao) progress.value = (posicao / faixaDuracao) * 100;
                    if (currentTime) currentTime.textContent = this.formatarTempo(posicao);
                    if (duration) duration.textContent = this.formatarTempo(faixaDuracao);
                }
            },

            obterTituloFaixa(arquivo) {
                const partes = arquivo.replace(/\.mp3$/i, '').split('-');
                const inicioTitulo = partes[0] === 'alex' && partes[1] === 'morgan' ? 2 : 1;
                return partes.slice(inicioTitulo).join(' ').replace(/_/g, ' ');
            },

            obterAutorFaixa(arquivo) {
                const partes = arquivo.replace(/\.mp3$/i, '').split('-');
                const autor = (partes[0] === 'alex' && partes[1] === 'morgan'
                    ? partes.slice(0, 2)
                    : partes.slice(0, 1)).join(' ').replace(/_/g, ' ');
                return autor.replace(/\b\w/g, letra => letra.toUpperCase());
            },

            formatarTempo(segundos) {
                const total = Math.max(0, Math.floor(Number(segundos) || 0));
                return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
            },

            ajustarProgressoPlaylist(valor) {
                const duracao = this.musicaPlaylist?.duration() || 0;
                if (duracao) this.musicaPlaylist.seek((Number(valor) / 100) * duracao);
            },
            obterTituloFaixa(arquivo) {
                const partes = arquivo.replace(/\.mp3$/i, '').split('-');
                const inicioTitulo = partes[0] === 'alex' && partes[1] === 'morgan' ? 2 : 1;
                return partes.slice(inicioTitulo).join(' ').replace(/[-_]+/g, ' ');
            },

            obterAutorFaixa(arquivo) {
                const partes = arquivo.replace(/\.mp3$/i, '').split('-');
                const autor = (partes[0] === 'alex' && partes[1] === 'morgan'
                    ? partes.slice(0, 2)
                    : partes.slice(0, 1)).join(' ').replace(/[_]+/g, ' ');
                return autor.replace(/\b\w/g, letra => letra.toUpperCase());
            },

            formatarTempo(segundos) {
                const total = Math.max(0, Math.floor(Number(segundos) || 0));
                return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
            },

            selecionarPlaylist(playlist, element) {
                // Remover seleção anterior
                document.querySelectorAll('.playlist-card').forEach(card => {
                    card.classList.remove('selecionado');
                });
                
                // Adicionar seleção ao card clicado
                element.classList.add('selecionado');
                this.playlistSelecionada = playlist;
                
                // Ativar botão de confirmar
                const btnConfirmar = document.getElementById('btn-confirmar-playlist');
                if (btnConfirmar) {
                    btnConfirmar.style.opacity = '1';
                    btnConfirmar.style.pointerEvents = 'auto';
                }
            },

            confirmarPlaylist() {
                if (!this.playlistSelecionada) return;
                
                // Salvar playlist selecionada
                localStorage.setItem('playlistSelecionada', this.playlistSelecionada);
                
                // Fechar modal
                this.fecharEstatisticas();
                
                // Opcional: Mostrar confirmação
                console.log('Playlist selecionada:', this.playlistSelecionada);
            },

            alterarTamanhoFonte(tamanho) {
                if (this.usuarioAtual && this.contaPadrao) {
                    this.contaPadrao.tamanhoFonte = tamanho;
                    this.salvarDados(`usuario_${this.usuarioAtual}`, this.contaPadrao);
                }
                const tamanhos = { 'pequeno': 0.9, 'medio': 1, 'grande': 1.2 };
                if (tamanhos[tamanho]) {
                    document.documentElement.style.fontSize = (16 * tamanhos[tamanho]) + 'px';
                }
                this.tamanhoFonte = tamanho;
                localStorage.setItem('tamanhoFonte', tamanho);
            },

            aplicarTamanhoFonte(tamanho) {
                let escala = 1;
                if (tamanho === 'pequeno') escala = 0.85;
                if (tamanho === 'medio') escala = 1;
                if (tamanho === 'grande') escala = 1.25;
                document.documentElement.style.setProperty('--tamanho-fonte', escala);
            
                
                document.documentElement.style.setProperty('--tamanho-fonte', escala);
                
                const style = getComputedStyle(document.documentElement);
                const corBorda = style.getPropertyValue('--borda-card').trim();
                const bgInput = style.getPropertyValue('--bg-input').trim();
                const corPrincipal = style.getPropertyValue('--cor-principal').trim();
                const bgCard = style.getPropertyValue('--bg-card').trim();
                
                document.querySelectorAll('.size-btn').forEach(btn => {
                    btn.style.borderColor = corBorda;
                    btn.style.background = bgInput;
                    btn.style.color = 'inherit';
                });
                
                const btnAtual = Array.from(document.querySelectorAll('.size-btn')).find(btn => {
                    if (tamanho === 'pequeno' && btn.textContent.includes('Pequeno')) return true;
                    if (tamanho === 'medio' && btn.textContent.includes('Médio')) return true;
                    if (tamanho === 'grande' && btn.textContent.includes('Grande')) return true;
                    return false;
                });
                if (btnAtual) {
                    btnAtual.style.borderColor = corPrincipal;
                    btnAtual.style.background = bgCard;
                }
            },

            elementosQuimicos: [
                { numero: 1, simbolo: 'H', nome: 'Hidrogênio', massaAtomica: 1.008, tipo: 'nao-metais', coluna: 1, linha: 1 },
                { numero: 2, simbolo: 'He', nome: 'Hélio', massaAtomica: 4.003, tipo: 'gases-nobres', coluna: 18, linha: 1 },
                { numero: 3, simbolo: 'Li', nome: 'Lítio', massaAtomica: 6.941, tipo: 'alcalinos', coluna: 1, linha: 2 },
                { numero: 4, simbolo: 'Be', nome: 'Berílio', massaAtomica: 9.012, tipo: 'alcalino-terrosos', coluna: 2, linha: 2 },
                { numero: 5, simbolo: 'B', nome: 'Boro', massaAtomica: 10.811, tipo: 'semi-metais', coluna: 13, linha: 2 },
                { numero: 6, simbolo: 'C', nome: 'Carbono', massaAtomica: 12.011, tipo: 'nao-metais', coluna: 14, linha: 2 },
                { numero: 7, simbolo: 'N', nome: 'Nitrogênio', massaAtomica: 14.007, tipo: 'nao-metais', coluna: 15, linha: 2 },
                { numero: 8, simbolo: 'O', nome: 'Oxigênio', massaAtomica: 15.999, tipo: 'nao-metais', coluna: 16, linha: 2 },
                { numero: 9, simbolo: 'F', nome: 'Flúor', massaAtomica: 18.998, tipo: 'halogenios', coluna: 17, linha: 2 },
                { numero: 10, simbolo: 'Ne', nome: 'Neônio', massaAtomica: 20.180, tipo: 'gases-nobres', coluna: 18, linha: 2 },
                { numero: 11, simbolo: 'Na', nome: 'Sódio', massaAtomica: 22.990, tipo: 'alcalinos', coluna: 1, linha: 3 },
                { numero: 12, simbolo: 'Mg', nome: 'Magnésio', massaAtomica: 24.305, tipo: 'alcalino-terrosos', coluna: 2, linha: 3 },
                { numero: 13, simbolo: 'Al', nome: 'Alumínio', massaAtomica: 26.982, tipo: 'metais', coluna: 13, linha: 3 },
                { numero: 14, simbolo: 'Si', nome: 'Silício', massaAtomica: 28.086, tipo: 'semi-metais', coluna: 14, linha: 3 },
                { numero: 15, simbolo: 'P', nome: 'Fósforo', massaAtomica: 30.974, tipo: 'nao-metais', coluna: 15, linha: 3 },
                { numero: 16, simbolo: 'S', nome: 'Enxofre', massaAtomica: 32.065, tipo: 'nao-metais', coluna: 16, linha: 3 },
                { numero: 17, simbolo: 'Cl', nome: 'Cloro', massaAtomica: 35.453, tipo: 'halogenios', coluna: 17, linha: 3 },
                { numero: 18, simbolo: 'Ar', nome: 'Argônio', massaAtomica: 39.948, tipo: 'gases-nobres', coluna: 18, linha: 3 },
                { numero: 19, simbolo: 'K', nome: 'Potássio', massaAtomica: 39.098, tipo: 'alcalinos', coluna: 1, linha: 4 },
                { numero: 20, simbolo: 'Ca', nome: 'Cálcio', massaAtomica: 40.078, tipo: 'alcalino-terrosos', coluna: 2, linha: 4 },
                { numero: 21, simbolo: 'Sc', nome: 'Escândio', massaAtomica: 44.956, tipo: 'metais-transicao', coluna: 3, linha: 4 },
                { numero: 22, simbolo: 'Ti', nome: 'Titânio', massaAtomica: 47.867, tipo: 'metais-transicao', coluna: 4, linha: 4 },
                { numero: 23, simbolo: 'V', nome: 'Vanádio', massaAtomica: 50.942, tipo: 'metais-transicao', coluna: 5, linha: 4 },
                { numero: 24, simbolo: 'Cr', nome: 'Cromo', massaAtomica: 51.996, tipo: 'metais-transicao', coluna: 6, linha: 4 },
                { numero: 25, simbolo: 'Mn', nome: 'Manganês', massaAtomica: 54.938, tipo: 'metais-transicao', coluna: 7, linha: 4 },
                { numero: 26, simbolo: 'Fe', nome: 'Ferro', massaAtomica: 55.845, tipo: 'metais-transicao', coluna: 8, linha: 4 },
                { numero: 27, simbolo: 'Co', nome: 'Cobalto', massaAtomica: 58.933, tipo: 'metais-transicao', coluna: 9, linha: 4 },
                { numero: 28, simbolo: 'Ni', nome: 'Níquel', massaAtomica: 58.693, tipo: 'metais-transicao', coluna: 10, linha: 4 },
                { numero: 29, simbolo: 'Cu', nome: 'Cobre', massaAtomica: 63.546, tipo: 'metais-transicao', coluna: 11, linha: 4 },
                { numero: 30, simbolo: 'Zn', nome: 'Zinco', massaAtomica: 65.380, tipo: 'metais-transicao', coluna: 12, linha: 4 },
                { numero: 31, simbolo: 'Ga', nome: 'Gálio', massaAtomica: 69.723, tipo: 'metais', coluna: 13, linha: 4 },
                { numero: 32, simbolo: 'Ge', nome: 'Germânio', massaAtomica: 72.640, tipo: 'semi-metais', coluna: 14, linha: 4 },
                { numero: 33, simbolo: 'As', nome: 'Arsênio', massaAtomica: 74.922, tipo: 'semi-metais', coluna: 15, linha: 4 },
                { numero: 34, simbolo: 'Se', nome: 'Selênio', massaAtomica: 78.960, tipo: 'nao-metais', coluna: 16, linha: 4 },
                { numero: 35, simbolo: 'Br', nome: 'Bromo', massaAtomica: 79.904, tipo: 'halogenios', coluna: 17, linha: 4 },
                { numero: 36, simbolo: 'Kr', nome: 'Criptônio', massaAtomica: 83.798, tipo: 'gases-nobres', coluna: 18, linha: 4 },
                { numero: 37, simbolo: 'Rb', nome: 'Rubídio', massaAtomica: 85.468, tipo: 'alcalinos', coluna: 1, linha: 5 },
                { numero: 38, simbolo: 'Sr', nome: 'Estrôncio', massaAtomica: 87.620, tipo: 'alcalino-terrosos', coluna: 2, linha: 5 },
                { numero: 39, simbolo: 'Y', nome: 'Ítrio', massaAtomica: 88.906, tipo: 'metais-transicao', coluna: 3, linha: 5 },
                { numero: 40, simbolo: 'Zr', nome: 'Zircônio', massaAtomica: 91.224, tipo: 'metais-transicao', coluna: 4, linha: 5 },
                { numero: 41, simbolo: 'Nb', nome: 'Nióbio', massaAtomica: 92.906, tipo: 'metais-transicao', coluna: 5, linha: 5 },
                { numero: 42, simbolo: 'Mo', nome: 'Molibdênio', massaAtomica: 95.950, tipo: 'metais-transicao', coluna: 6, linha: 5 },
                { numero: 43, simbolo: 'Tc', nome: 'Tecnécio', massaAtomica: 98, tipo: 'metais-transicao', coluna: 7, linha: 5 },
                { numero: 44, simbolo: 'Ru', nome: 'Rutênio', massaAtomica: 101.070, tipo: 'metais-transicao', coluna: 8, linha: 5 },
                { numero: 45, simbolo: 'Rh', nome: 'Ródio', massaAtomica: 102.906, tipo: 'metais-transicao', coluna: 9, linha: 5 },
                { numero: 46, simbolo: 'Pd', nome: 'Paládio', massaAtomica: 106.420, tipo: 'metais-transicao', coluna: 10, linha: 5 },
                { numero: 47, simbolo: 'Ag', nome: 'Prata', massaAtomica: 107.868, tipo: 'metais-transicao', coluna: 11, linha: 5 },
                { numero: 48, simbolo: 'Cd', nome: 'Cádmio', massaAtomica: 112.411, tipo: 'metais-transicao', coluna: 12, linha: 5 },
                { numero: 49, simbolo: 'In', nome: 'Índio', massaAtomica: 114.818, tipo: 'metais', coluna: 13, linha: 5 },
                { numero: 50, simbolo: 'Sn', nome: 'Estanho', massaAtomica: 118.710, tipo: 'metais', coluna: 14, linha: 5 },
                { numero: 51, simbolo: 'Sb', nome: 'Antimônio', massaAtomica: 121.760, tipo: 'semi-metais', coluna: 15, linha: 5 },
                { numero: 52, simbolo: 'Te', nome: 'Telúrio', massaAtomica: 127.600, tipo: 'nao-metais', coluna: 16, linha: 5 },
                { numero: 53, simbolo: 'I', nome: 'Iodo', massaAtomica: 126.904, tipo: 'halogenios', coluna: 17, linha: 5 },
                { numero: 54, simbolo: 'Xe', nome: 'Xenônio', massaAtomica: 131.293, tipo: 'gases-nobres', coluna: 18, linha: 5 },
                { numero: 55, simbolo: 'Cs', nome: 'Césio', massaAtomica: 132.906, tipo: 'alcalinos', coluna: 1, linha: 6 },
                { numero: 56, simbolo: 'Ba', nome: 'Bário', massaAtomica: 137.327, tipo: 'alcalino-terrosos', coluna: 2, linha: 6 },
                { numero: 57, simbolo: 'La', nome: 'Lantânio', massaAtomica: 138.906, tipo: 'lantanideos', coluna: 3, linha: 6 },
                { numero: 72, simbolo: 'Hf', nome: 'Háfnio', massaAtomica: 178.492, tipo: 'metais-transicao', coluna: 4, linha: 6 },
                { numero: 73, simbolo: 'Ta', nome: 'Tântalio', massaAtomica: 180.948, tipo: 'metais-transicao', coluna: 5, linha: 6 },
                { numero: 74, simbolo: 'W', nome: 'Tungstênio', massaAtomica: 183.840, tipo: 'metais-transicao', coluna: 6, linha: 6 },
                { numero: 75, simbolo: 'Re', nome: 'Rênio', massaAtomica: 186.207, tipo: 'metais-transicao', coluna: 7, linha: 6 },
                { numero: 76, simbolo: 'Os', nome: 'Ósmio', massaAtomica: 190.230, tipo: 'metais-transicao', coluna: 8, linha: 6 },
                { numero: 77, simbolo: 'Ir', nome: 'Irídio', massaAtomica: 192.217, tipo: 'metais-transicao', coluna: 9, linha: 6 },
                { numero: 78, simbolo: 'Pt', nome: 'Platina', massaAtomica: 195.084, tipo: 'metais-transicao', coluna: 10, linha: 6 },
                { numero: 79, simbolo: 'Au', nome: 'Ouro', massaAtomica: 196.967, tipo: 'metais-transicao', coluna: 11, linha: 6 },
                { numero: 80, simbolo: 'Hg', nome: 'Mercúrio', massaAtomica: 200.592, tipo: 'metais-transicao', coluna: 12, linha: 6 },
                { numero: 81, simbolo: 'Tl', nome: 'Tálio', massaAtomica: 204.383, tipo: 'metais', coluna: 13, linha: 6 },
                { numero: 82, simbolo: 'Pb', nome: 'Chumbo', massaAtomica: 207.200, tipo: 'metais', coluna: 14, linha: 6 },
                { numero: 83, simbolo: 'Bi', nome: 'Bismuto', massaAtomica: 208.980, tipo: 'metais', coluna: 15, linha: 6 },
                { numero: 84, simbolo: 'Po', nome: 'Polônio', massaAtomica: 209, tipo: 'nao-metais', coluna: 16, linha: 6 },
                { numero: 85, simbolo: 'At', nome: 'Astato', massaAtomica: 210, tipo: 'halogenios', coluna: 17, linha: 6 },
                { numero: 86, simbolo: 'Rn', nome: 'Radônio', massaAtomica: 222, tipo: 'gases-nobres', coluna: 18, linha: 6 },
                { numero: 87, simbolo: 'Fr', nome: 'Frâncio', massaAtomica: 223, tipo: 'alcalinos', coluna: 1, linha: 7 },
                { numero: 88, simbolo: 'Ra', nome: 'Rádio', massaAtomica: 226, tipo: 'alcalino-terrosos', coluna: 2, linha: 7 },
                { numero: 89, simbolo: 'Ac', nome: 'Actínio', massaAtomica: 227, tipo: 'actinideos', coluna: 3, linha: 7 },
                { numero: 104, simbolo: 'Rf', nome: 'Rutherfórdio', massaAtomica: 267, tipo: 'metais-transicao', coluna: 4, linha: 7 },
                { numero: 105, simbolo: 'Db', nome: 'Dúbnio', massaAtomica: 268, tipo: 'metais-transicao', coluna: 5, linha: 7 },
                { numero: 106, simbolo: 'Sg', nome: 'Seabórgio', massaAtomica: 271, tipo: 'metais-transicao', coluna: 6, linha: 7 },
                { numero: 107, simbolo: 'Bh', nome: 'Bório', massaAtomica: 272, tipo: 'metais-transicao', coluna: 7, linha: 7 },
                { numero: 108, simbolo: 'Hs', nome: 'Hássio', massaAtomica: 270, tipo: 'metais-transicao', coluna: 8, linha: 7 },
                { numero: 109, simbolo: 'Mt', nome: 'Meitnério', massaAtomica: 278, tipo: 'metais-transicao', coluna: 9, linha: 7 },
                { numero: 110, simbolo: 'Ds', nome: 'Darmstádio', massaAtomica: 281, tipo: 'metais-transicao', coluna: 10, linha: 7 },
                { numero: 111, simbolo: 'Rg', nome: 'Roentgênio', massaAtomica: 280, tipo: 'metais-transicao', coluna: 11, linha: 7 },
                { numero: 112, simbolo: 'Cn', nome: 'Copernício', massaAtomica: 285, tipo: 'metais-transicao', coluna: 12, linha: 7 },
                { numero: 113, simbolo: 'Nh', nome: 'Nipônio', massaAtomica: 284, tipo: 'metais', coluna: 13, linha: 7 },
                { numero: 114, simbolo: 'Fl', nome: 'Fleróvio', massaAtomica: 289, tipo: 'metais', coluna: 14, linha: 7 },
                { numero: 115, simbolo: 'Mc', nome: 'Moscóvio', massaAtomica: 288, tipo: 'metais', coluna: 15, linha: 7 },
                { numero: 116, simbolo: 'Lv', nome: 'Livermório', massaAtomica: 293, tipo: 'metais', coluna: 16, linha: 7 },
                { numero: 117, simbolo: 'Ts', nome: 'Tennessino', massaAtomica: 294, tipo: 'halogenios', coluna: 17, linha: 7 },
                { numero: 118, simbolo: 'Og', nome: 'Oganessônio', massaAtomica: 294, tipo: 'gases-nobres', coluna: 18, linha: 7 },
                // Lantanídeos (série separada)
                { numero: 58, simbolo: 'Ce', nome: 'Cério', massaAtomica: 140.116, tipo: 'lantanideos', serieEspecial: true, posicao: 1 },
                { numero: 59, simbolo: 'Pr', nome: 'Praseodímio', massaAtomica: 140.908, tipo: 'lantanideos', serieEspecial: true, posicao: 2 },
                { numero: 60, simbolo: 'Nd', nome: 'Neodímio', massaAtomica: 144.242, tipo: 'lantanideos', serieEspecial: true, posicao: 3 },
                { numero: 61, simbolo: 'Pm', nome: 'Promécio', massaAtomica: 145, tipo: 'lantanideos', serieEspecial: true, posicao: 4 },
                { numero: 62, simbolo: 'Sm', nome: 'Samário', massaAtomica: 150.360, tipo: 'lantanideos', serieEspecial: true, posicao: 5 },
                { numero: 63, simbolo: 'Eu', nome: 'Európio', massaAtomica: 151.964, tipo: 'lantanideos', serieEspecial: true, posicao: 6 },
                { numero: 64, simbolo: 'Gd', nome: 'Gadolínio', massaAtomica: 157.250, tipo: 'lantanideos', serieEspecial: true, posicao: 7 },
                { numero: 65, simbolo: 'Tb', nome: 'Térbio', massaAtomica: 158.925, tipo: 'lantanideos', serieEspecial: true, posicao: 8 },
                { numero: 66, simbolo: 'Dy', nome: 'Disprósio', massaAtomica: 162.500, tipo: 'lantanideos', serieEspecial: true, posicao: 9 },
                { numero: 67, simbolo: 'Ho', nome: 'Hólmio', massaAtomica: 164.930, tipo: 'lantanideos', serieEspecial: true, posicao: 10 },
                { numero: 68, simbolo: 'Er', nome: 'Érbio', massaAtomica: 167.259, tipo: 'lantanideos', serieEspecial: true, posicao: 11 },
                { numero: 69, simbolo: 'Tm', nome: 'Túlio', massaAtomica: 168.934, tipo: 'lantanideos', serieEspecial: true, posicao: 12 },
                { numero: 70, simbolo: 'Yb', nome: 'Itérbio', massaAtomica: 173.054, tipo: 'lantanideos', serieEspecial: true, posicao: 13 },
                { numero: 71, simbolo: 'Lu', nome: 'Lutécio', massaAtomica: 174.967, tipo: 'lantanideos', serieEspecial: true, posicao: 14 },
                // Actinídeos (série separada)
                { numero: 90, simbolo: 'Th', nome: 'Tório', massaAtomica: 232.038, tipo: 'actinideos', serieEspecial: true, posicao: 1 },
                { numero: 91, simbolo: 'Pa', nome: 'Protactínio', massaAtomica: 231.036, tipo: 'actinideos', serieEspecial: true, posicao: 2 },
                { numero: 92, simbolo: 'U', nome: 'Urânio', massaAtomica: 238.029, tipo: 'actinideos', serieEspecial: true, posicao: 3 },
                { numero: 93, simbolo: 'Np', nome: 'Netúnio', massaAtomica: 237, tipo: 'actinideos', serieEspecial: true, posicao: 4 },
                { numero: 94, simbolo: 'Pu', nome: 'Plutônio', massaAtomica: 244, tipo: 'actinideos', serieEspecial: true, posicao: 5 },
                { numero: 95, simbolo: 'Am', nome: 'Amerício', massaAtomica: 243, tipo: 'actinideos', serieEspecial: true, posicao: 6 },
                { numero: 96, simbolo: 'Cm', nome: 'Cúrio', massaAtomica: 247, tipo: 'actinideos', serieEspecial: true, posicao: 7 },
                { numero: 97, simbolo: 'Bk', nome: 'Berquélio', massaAtomica: 247, tipo: 'actinideos', serieEspecial: true, posicao: 8 },
                { numero: 98, simbolo: 'Cf', nome: 'Califórnio', massaAtomica: 251, tipo: 'actinideos', serieEspecial: true, posicao: 9 },
                { numero: 99, simbolo: 'Es', nome: 'Einstênio', massaAtomica: 252, tipo: 'actinideos', serieEspecial: true, posicao: 10 },
                { numero: 100, simbolo: 'Fm', nome: 'Férmio', massaAtomica: 257, tipo: 'actinideos', serieEspecial: true, posicao: 11 },
                { numero: 101, simbolo: 'Md', nome: 'Mendelévio', massaAtomica: 258, tipo: 'actinideos', serieEspecial: true, posicao: 12 },
                { numero: 102, simbolo: 'No', nome: 'Nobélio', massaAtomica: 259, tipo: 'actinideos', serieEspecial: true, posicao: 13 },
                { numero: 103, simbolo: 'Lr', nome: 'Laurêncio', massaAtomica: 262, tipo: 'actinideos', serieEspecial: true, posicao: 14 }
            ],

            eletronegatividades: {
                1: 2.20, 2: null, 3: 0.98, 4: 1.57, 5: 2.04, 6: 2.55, 7: 3.04, 8: 3.44, 9: 3.98, 10: null,
                11: 0.93, 12: 1.31, 13: 1.61, 14: 1.90, 15: 2.19, 16: 2.58, 17: 3.16, 18: null,
                19: 0.82, 20: 1.00, 21: 1.36, 22: 1.54, 23: 1.63, 24: 1.66, 25: 1.55, 26: 1.83, 27: 1.88, 28: 1.91, 29: 1.90, 30: 1.65, 31: 1.81, 32: 2.01, 33: 2.18, 34: 2.55, 35: 2.96, 36: null,
                37: 0.82, 38: 0.95, 39: 1.22, 40: 1.33, 41: 1.60, 42: 2.16, 43: 1.90, 44: 2.20, 45: 2.28, 46: 2.20, 47: 1.93, 48: 1.69, 49: 1.78, 50: 1.96, 51: 2.05, 52: 2.10, 53: 2.66, 54: null,
                55: 0.79, 56: 0.89, 57: 1.10, 58: 1.12, 59: 1.13, 60: 1.14, 61: 1.13, 62: 1.17, 63: 1.20, 64: 1.20, 65: 1.10, 66: 1.22, 67: 1.23, 68: 1.24, 69: 1.25, 70: 1.10, 71: 1.27,
                72: 1.30, 73: 1.50, 74: 2.36, 75: 1.90, 76: 2.20, 77: 2.20, 78: 2.28, 79: 2.54, 80: 2.00, 81: 1.62, 82: 2.33, 83: 2.02, 84: 2.00, 85: 2.20, 86: null,
                87: 0.70, 88: 0.90, 89: 1.10, 104: 1.30, 105: 1.30, 106: 1.30, 107: 1.30, 108: 1.30, 109: 1.30, 110: 1.30, 111: 1.30, 112: 1.30, 113: 1.30, 114: 1.30, 115: 1.30, 116: 1.30, 117: 1.30, 118: 1.30,
                90: 1.30, 91: 1.20, 92: 1.38, 93: 1.36, 94: 1.28, 95: 1.30, 96: 1.30, 97: 1.30, 98: 1.30, 99: 1.30, 100: 1.30, 101: 1.30, 102: 1.30, 103: 1.30
            },

            abrirTabelaPeriodica() {
                document.getElementById('main-menu').style.display = 'none';
                document.getElementById('modal-overlay').style.display = 'block';
                document.getElementById('periodic-table-screen').style.display = 'block';
                const primeiroBtn = document.querySelector('.periodic-menu-btn');
                this.mostrarTabelaPeriodicaView('tabela', primeiroBtn);
            },

            abrirMinigames() {
                this.origemMinigames = 'tabela';
                document.getElementById('periodic-table-screen').style.display = 'none';
                document.getElementById('minigame-screen').style.display = 'block';
                document.getElementById('modal-overlay').style.display = 'block';
                this.atualizarDesbloqueiosMinigames();
                this.voltarSeletorMinigames();
            },

            moduloConcluido(numeroModulo) {
                const modulo = this.curriculo[numeroModulo - 1];
                const fasesJogaveis = modulo?.fases.filter(fase => Number.isInteger(fase.id) && fase.id !== 14) || [];
                const historico = Array.isArray(this.contaPadrao?.historico) ? this.contaPadrao.historico : [];
                return fasesJogaveis.length > 0 && fasesJogaveis.every(fase =>
                    historico.some(registro => registro.fase === fase.id && registro.acertos >= 3)
                );
            },

            atualizarDesbloqueiosMinigames() {
                const desbloqueios = {
                    periodic: this.moduloConcluido(2),
                    balance: this.moduloConcluido(3)
                };
                document.querySelectorAll('[data-minigame]').forEach(botao => {
                    const tipo = botao.dataset.minigame;
                    if (!(tipo in desbloqueios)) return;
                    botao.disabled = !desbloqueios[tipo];
                    botao.setAttribute('aria-disabled', String(!desbloqueios[tipo]));
                    const aviso = botao.querySelector('.minigame-choice-reward');
                    if (aviso) {
                        aviso.textContent = desbloqueios[tipo]
                            ? aviso.dataset.recompensa
                            : `🔒 Conclua o Módulo ${tipo === 'periodic' ? 2 : 3}`;
                    }
                });
            },

            renderizarMinigamesRoadmap() {
                const container = document.getElementById('roadmap-minigame-list');
                if (!container) return;
                const jogos = [
                    { id: 'misturas', titulo: 'Laboratório de misturas', modulo: 1, descricao: 'Atenda pedidos e pratique proporções e soluções.', acao: 'misturas' },
                    { id: 'periodic', titulo: 'Padrão periódico', modulo: 2, descricao: 'Relacione elementos e tendências periódicas.', acao: 'periodic' },
                    { id: 'balance', titulo: 'Balanceador de equações', modulo: 3, descricao: 'Ajuste equações e conserve os átomos.', acao: 'balance' }
                ];

                container.replaceChildren(...jogos.map(jogo => {
                    const desbloqueado = this.moduloConcluido(jogo.modulo);
                    const botao = document.createElement('button');
                    botao.type = 'button';
                    botao.className = 'roadmap-minigame-card';
                    botao.disabled = !desbloqueado;
                    botao.setAttribute('aria-label', desbloqueado
                        ? `Abrir ${jogo.titulo}`
                        : `${jogo.titulo}, bloqueado até concluir o Módulo ${jogo.modulo}`);
                    botao.addEventListener('click', () => this.abrirMinijogoRoadmap(jogo.acao));

                    const titulo = document.createElement('span');
                    titulo.className = 'roadmap-minigame-title';
                    titulo.textContent = `${desbloqueado ? '🎮' : '🔒'} ${jogo.titulo}`;
                    const descricao = document.createElement('span');
                    descricao.className = 'roadmap-minigame-status';
                    descricao.textContent = desbloqueado
                        ? jogo.descricao
                        : `Disponível após concluir o Módulo ${jogo.modulo}`;
                    botao.append(titulo, descricao);
                    return botao;
                }));
            },

            abrirMinijogoRoadmap(tipo) {
                const modulos = { misturas: 1, periodic: 2, balance: 3 };
                const numeroModulo = modulos[tipo];
                if (!numeroModulo || !this.moduloConcluido(numeroModulo)) {
                    console.warn('Este minijogo ainda está bloqueado.');
                    this.renderizarMinigamesRoadmap();
                    return;
                }

                this.origemMinigames = 'roadmap';
                document.getElementById('levels-screen').style.display = 'none';
                document.getElementById('periodic-table-screen').style.display = 'none';
                document.getElementById('minigame-screen').style.display = 'block';
                document.getElementById('modal-overlay').style.display = 'block';
                this.voltarSeletorMinigames();
                if (tipo === 'misturas') this.selecionarMinigame('mixing');
                else this.selecionarMinigame(tipo);
            },

            selecionarMinigame(tipo) {
                if (tipo === 'mixing' && !this.moduloConcluido(1)) {
                    console.warn('Conclua o Módulo 1 para liberar o laboratório de misturas.');
                    return;
                }
                if (tipo === 'periodic' && !this.moduloConcluido(2)) {
                    console.warn('Conclua o Módulo 2 para liberar este minijogo.');
                    return;
                }
                if (tipo === 'balance' && !this.moduloConcluido(3)) {
                    console.warn('Conclua o Módulo 3 para liberar este minijogo.');
                    return;
                }
                document.getElementById('minigame-selector').style.display = 'none';
                document.getElementById('mixing-game-view').style.display = tipo === 'mixing' ? 'block' : 'none';
                document.getElementById('memory-game-view').style.display = tipo === 'memory' ? 'block' : 'none';
                document.getElementById('periodic-game-view').style.display = tipo === 'periodic' ? 'block' : 'none';
                document.getElementById('balance-game-view').style.display = tipo === 'balance' ? 'block' : 'none';
                if (tipo === 'memory') this.iniciarMemoryMatch(this.memoryMatch.dificuldade);
                if (tipo === 'periodic') this.iniciarGraficoPeriodico(this.periodicGraph.dificuldade);
                if (tipo === 'balance') this.iniciarBalanceador(this.equationBalance.dificuldade);
                if (tipo === 'mixing') this.iniciarMinijogoMisturas();
            },

            voltarSeletorMinigames() {
                this.pararTimerMemoryMatch();
                this.pararTimerBalanceador();
                document.getElementById('mixing-game-view').style.display = 'none';
                document.getElementById('minigame-selector').style.display = 'block';
                document.getElementById('memory-game-view').style.display = 'none';
                document.getElementById('periodic-game-view').style.display = 'none';
                document.getElementById('balance-game-view').style.display = 'none';
                this.atualizarDesbloqueiosMinigames();
            },

            fecharMinigameAtivo() {
                if (this.origemMinigames === 'roadmap') {
                    this.fecharMinigames();
                    return;
                }
                this.voltarSeletorMinigames();
            },

            fecharMinigames() {
                this.pararTimerMemoryMatch();
                this.pararTimerBalanceador();
                document.getElementById('minigame-screen').style.display = 'none';
                document.getElementById('modal-overlay').style.display = 'none';
                if (this.origemMinigames === 'roadmap') {
                    this.abrirPanorama();
                } else {
                    document.getElementById('periodic-table-screen').style.display = 'block';
                }
            },

            iniciarMinijogoMisturas() {
                const estado = this.minijogoMisturas;
                if (!Object.keys(estado.estoques).length) {
                    componentesMisturas.forEach(componente => {
                        estado.estoques[componente.id] = componente.estoqueInicial;
                    });
                }
                this.devolverBancadaAoEstoque(estado);
                estado.bancada = {};
                estado.misturado = false;
                estado.feedback = 'Escolha um pedido e adicione os componentes à bancada.';
                const disponiveis = this.obterReceitasMisturasDisponiveis();
                if (!disponiveis.length) {
                    estado.pedido = null;
                } else if (!disponiveis.some(receita => receita.id === estado.pedido?.id)) {
                    estado.pedido = disponiveis[0];
                }
                // DECISÃO: não há cronômetro por pedido; o foco é comparar proporções sem pressão de tempo.
                this.renderizarMinijogoMisturas();
            },

            obterReceitasMisturasDisponiveis() {
                const nivelMaximo = Number(this.contaPadrao?.nivelMaximo || 1);
                return receitasMisturas.filter(receita => receita.fase <= nivelMaximo);
            },

            selecionarReceitaMisturas(id) {
                const receita = this.obterReceitasMisturasDisponiveis().find(item => item.id === id);
                if (!receita) {
                    console.warn('A receita solicitada ainda não está liberada.');
                    return;
                }
                this.minijogoMisturas.pedido = receita;
                this.minijogoMisturas.misturado = false;
                this.minijogoMisturas.feedback = `Novo pedido: ${receita.nome}.`;
                this.renderizarMinijogoMisturas();
            },

            adicionarComponenteBancada(id) {
                const componente = componentesMisturas.find(item => item.id === id);
                const estado = this.minijogoMisturas;
                if (!componente || estado.estoques[id] <= 0) return;
                estado.estoques[id]--;
                estado.bancada[id] = (estado.bancada[id] || 0) + 1;
                estado.misturado = false;
                estado.feedback = `${componente.nome} adicionado à bancada.`;
                this.renderizarMinijogoMisturas();
            },

            devolverBancadaAoEstoque(estado = this.minijogoMisturas) {
                Object.entries(estado.bancada).forEach(([id, quantidade]) => {
                    estado.estoques[id] = (estado.estoques[id] || 0) + quantidade;
                });
            },

            misturarBancada() {
                const estado = this.minijogoMisturas;
                if (!Object.values(estado.bancada).some(quantidade => quantidade > 0)) {
                    estado.feedback = 'Bancada vazia. Adicione componentes antes de misturar.';
                } else if (!estado.pedido) {
                    estado.feedback = 'Selecione uma receita antes de misturar.';
                } else {
                    estado.misturado = true;
                    estado.feedback = 'Mistura pronta para ser entregue ao cliente.';
                }
                this.renderizarMinijogoMisturas();
            },

            limparBancada() {
                const estado = this.minijogoMisturas;
                this.devolverBancadaAoEstoque(estado);
                estado.bancada = {};
                estado.misturado = false;
                estado.feedback = 'Bancada limpa; todos os componentes voltaram ao estoque.';
                this.renderizarMinijogoMisturas();
            },

            entregarPedidoMisturas() {
                const estado = this.minijogoMisturas;
                if (!estado.pedido || !estado.misturado) {
                    estado.feedback = 'Misture os componentes e selecione um pedido antes de entregar.';
                    this.renderizarMinijogoMisturas();
                    return;
                }

                const resultado = validarMistura(estado.bancada, estado.pedido);
                const pontos = pontuarEntrega(resultado);
                estado.pontuacao += pontos;
                this.adicionarPontosMinijogo(pontos);

                if (resultado.mensagem === 'Bancada vazia') {
                    estado.feedback = resultado.mensagem;
                } else if (resultado.ok) {
                    estado.feedback = `Cliente satisfeito! +${pontos} pontos. ${estado.pedido.explicacao}`;
                } else {
                    const detalhes = resultado.erros.map(erro => {
                        const nome = componentesMisturas.find(item => item.id === erro.id)?.nome || erro.id;
                        return `${nome}: ${erro.real.toFixed(1)}% (esperado ${erro.alvo.toFixed(1)}%)`;
                    });
                    estado.feedback = `Proporções fora da tolerância: ${detalhes.join('; ')}. +${pontos} pontos. ${estado.pedido.explicacao}`;
                    // DECISÃO: uma entrega incorreta devolve toda a mistura ao estoque para incentivar a experimentação.
                    this.devolverBancadaAoEstoque(estado);
                }

                estado.bancada = {};
                estado.misturado = false;
                const disponiveis = this.obterReceitasMisturasDisponiveis();
                const atual = disponiveis.findIndex(receita => receita.id === estado.pedido.id);
                if (disponiveis.length) {
                    // DECISÃO: os pedidos avançam em sequência, mas o jogador pode escolher outra receita liberada.
                    const proxima = disponiveis[(atual + 1) % disponiveis.length];
                    estado.pedido = proxima;
                }
                this.renderizarMinijogoMisturas();
            },

            adicionarPontosMinijogo(pontos) {
                if (!this.contaPadrao) {
                    console.error('Não foi possível salvar a pontuação do minijogo sem um perfil carregado.');
                    return;
                }
                this.contaPadrao.pontuacaoTotal = (Number(this.contaPadrao.pontuacaoTotal) || 0) + pontos;
                this.salvarDados(`usuario_${this.usuarioAtual}`, this.contaPadrao);
                const totalPontos = document.getElementById('total-points');
                const pontosDashboard = document.getElementById('dash-points');
                if (totalPontos) totalPontos.textContent = this.contaPadrao.pontuacaoTotal;
                if (pontosDashboard) pontosDashboard.textContent = this.contaPadrao.pontuacaoTotal;
            },

            renderizarMinijogoMisturas() {
                const estado = this.minijogoMisturas;
                const pedidoNome = document.getElementById('mixing-order-name');
                const pedidoDescricao = document.getElementById('mixing-order-description');
                if (pedidoNome) pedidoNome.textContent = estado.pedido
                    ? `Cliente: prepare ${estado.pedido.nome}.`
                    : 'Não há receitas liberadas para este perfil.';
                if (pedidoDescricao) pedidoDescricao.textContent = estado.pedido?.explicacao || '';

                const inventario = document.getElementById('mixing-inventory-list');
                if (inventario) inventario.replaceChildren(...componentesMisturas.map(componente => {
                    const item = document.createElement('div');
                    item.className = 'mixing-item';
                    const detalhes = document.createElement('span');
                    detalhes.className = 'mixing-item-details';
                    const nome = document.createElement('span');
                    nome.textContent = componente.nome;
                    const estoque = document.createElement('small');
                    const unidade = componente.tipo === 'sólido' ? '1 g' : '1 mL';
                    estoque.textContent = `${estado.estoques[componente.id] || 0} porções de ${unidade} · ${componente.tipo}`;
                    detalhes.append(nome, estoque);
                    const adicionar = document.createElement('button');
                    adicionar.type = 'button';
                    adicionar.className = 'mixing-add-button';
                    adicionar.textContent = '+';
                    adicionar.disabled = (estado.estoques[componente.id] || 0) <= 0;
                    adicionar.setAttribute('aria-label', `Adicionar uma porção de ${componente.nome}`);
                    adicionar.addEventListener('click', () => this.adicionarComponenteBancada(componente.id));
                    item.append(detalhes, adicionar);
                    return item;
                }));

                const total = Object.values(estado.bancada).reduce((soma, quantidade) => soma + quantidade, 0);
                const bancada = document.getElementById('mixing-bench-content');
                if (bancada) {
                    if (total === 0) {
                        const vazio = document.createElement('p');
                        vazio.className = 'mixing-bench-empty';
                        vazio.textContent = 'Béquer vazio.';
                        bancada.replaceChildren(vazio);
                    } else {
                        bancada.replaceChildren(...componentesMisturas
                            .filter(componente => estado.bancada[componente.id])
                            .map(componente => {
                                const linha = document.createElement('p');
                                const quantidade = estado.bancada[componente.id];
                                const unidade = componente.tipo === 'sólido' ? 'g' : 'mL';
                                linha.textContent = `${componente.nome}: ${quantidade} ${unidade} · ${(quantidade / total * 100).toFixed(1)}%`;
                                return linha;
                            }));
                    }
                }

                const receitas = this.obterReceitasMisturasDisponiveis();
                const listaReceitas = document.getElementById('mixing-recipes-list');
                if (listaReceitas) listaReceitas.replaceChildren(...receitas.map(receita => {
                    const botao = document.createElement('button');
                    botao.type = 'button';
                    botao.className = `mixing-recipe${estado.pedido?.id === receita.id ? ' selected' : ''}`;
                    botao.setAttribute('aria-pressed', String(estado.pedido?.id === receita.id));
                    const nome = document.createElement('span');
                    nome.textContent = `▸ ${receita.nome}`;
                    const fase = document.createElement('small');
                    fase.textContent = `Fase ${receita.fase}`;
                    botao.append(nome, fase);
                    botao.addEventListener('click', () => this.selecionarReceitaMisturas(receita.id));
                    return botao;
                }));

                const feedback = document.getElementById('mixing-feedback');
                if (feedback) feedback.textContent = estado.feedback;
                const pontos = document.getElementById('mixing-game-score');
                if (pontos) pontos.textContent = estado.pontuacao;
                const entrega = document.getElementById('mixing-deliver-button');
                if (entrega) entrega.disabled = !estado.misturado || !estado.pedido || total === 0;
            },

            iniciarMemoryMatch(dificuldade = 'facil', botao = null) {
                const quantidades = { facil: 8, medio: 12, dificil: 20 };
                const quantidade = quantidades[dificuldade] || quantidades.facil;
                const elementos = this.elementosQuimicos.filter(elemento => !elemento.serieEspecial).slice(0, 40);
                const selecionados = elementos.sort(() => Math.random() - 0.5).slice(0, quantidade);
                const cartas = selecionados.flatMap(elemento => [
                    { id: `${elemento.numero}-simbolo`, par: elemento.numero, tipo: 'simbolo', valor: elemento.simbolo },
                    { id: `${elemento.numero}-nome`, par: elemento.numero, tipo: 'nome', valor: elemento.nome }
                ]).sort(() => Math.random() - 0.5);

                this.pararTimerMemoryMatch();
                this.memoryMatch = { dificuldade, cartas, abertas: [], pares: 0, erros: 0, pontuacao: 0, inicio: Date.now(), timer: null, bloqueado: false };
                document.querySelectorAll('[data-memory-difficulty]').forEach(item => item.classList.toggle('active', item.dataset.memoryDifficulty === dificuldade));
                if (botao) botao.classList.add('active');
                document.getElementById('memory-pairs').textContent = `0/${quantidade}`;
                document.getElementById('memory-score').textContent = '0';
                document.getElementById('memory-timer').textContent = '00:00';
                document.getElementById('memory-feedback').textContent = 'Encontre os pares símbolo ↔ nome.';
                document.getElementById('memory-board').classList.remove('memory-finished');
                this.renderizarMemoryMatch();
                this.memoryMatch.timer = setInterval(() => {
                    const segundos = Math.floor((Date.now() - this.memoryMatch.inicio) / 1000);
                    document.getElementById('memory-timer').textContent = `${String(Math.floor(segundos / 60)).padStart(2, '0')}:${String(segundos % 60).padStart(2, '0')}`;
                }, 1000);
            },

            obterEquacoesBalanceador() {
                return {
                    facil: [
                        { reagentes: ['H2', 'O2'], produtos: ['H2O'], solucao: [2, 1, 2] },
                        { reagentes: ['N2', 'H2'], produtos: ['NH3'], solucao: [1, 3, 2] }
                    ],
                    medio: [
                        { reagentes: ['Fe', 'O2'], produtos: ['Fe2O3'], solucao: [4, 3, 2] },
                        { reagentes: ['NaOH', 'HCl'], produtos: ['NaCl', 'H2O'], solucao: [1, 1, 1, 1] }
                    ],
                    dificil: [
                        { reagentes: ['C3H8', 'O2'], produtos: ['CO2', 'H2O'], solucao: [1, 5, 3, 4] },
                        { reagentes: ['Al', 'HCl'], produtos: ['AlCl3', 'H2'], solucao: [2, 6, 2, 3] }
                    ]
                };
            },

            iniciarBalanceador(dificuldade = 'facil', botao = null) {
                const perfil = this.contaPadrao || this.obterPerfilPadrao();
                const desbloqueios = Array.isArray(perfil.balanceadorDesbloqueios) ? perfil.balanceadorDesbloqueios : ['facil'];
                if (!desbloqueios.includes(dificuldade)) {
                    const feedback = document.getElementById('balance-feedback');
                    if (feedback) feedback.textContent = 'Conclua a dificuldade anterior para desbloquear este nível.';
                    return;
                }

                const opcoes = this.obterEquacoesBalanceador()[dificuldade];
                const equacao = opcoes[Math.floor(Math.random() * opcoes.length)];
                this.pararTimerBalanceador();
                this.equationBalance = { dificuldade, equacao, coeficientes: equacao.solucao.map(() => 1), inicio: Date.now(), tentativas: 0, pontuacao: 0, finalizado: false, timer: null };
                document.querySelectorAll('[data-balance-difficulty]').forEach(item => {
                    const desbloqueado = desbloqueios.includes(item.dataset.balanceDifficulty);
                    item.disabled = !desbloqueado;
                    item.classList.toggle('active', item.dataset.balanceDifficulty === dificuldade);
                    item.querySelector('.equation-unlock')?.remove();
                    if (!desbloqueado) {
                        const aviso = document.createElement('small');
                        aviso.className = 'equation-unlock';
                        aviso.textContent = '🔒 bloqueado';
                        item.appendChild(aviso);
                    }
                });
                if (botao) botao.classList.add('active');
                document.getElementById('balance-score').textContent = '0';
                document.getElementById('balance-attempts').textContent = '0';
                document.getElementById('balance-timer').textContent = '00:00';
                document.getElementById('balance-feedback').className = 'memory-feedback';
                document.getElementById('balance-feedback').textContent = 'Ajuste os coeficientes para começar.';
                this.renderizarBalanceador();
                this.equationBalance.timer = setInterval(() => {
                    const segundos = Math.floor((Date.now() - this.equationBalance.inicio) / 1000);
                    document.getElementById('balance-timer').textContent = `${String(Math.floor(segundos / 60)).padStart(2, '0')}:${String(segundos % 60).padStart(2, '0')}`;
                }, 1000);
            },

            renderizarBalanceador() {
                const jogo = this.equationBalance;
                const renderizarTermos = (formulas, offset = 0) => formulas.map((formula, index) => `<span class="equation-term"><span class="equation-stepper"><button type="button" onclick="app.alterarCoeficiente(${index + offset}, 1)" aria-label="Aumentar coeficiente">+</button><input class="equation-coefficient" data-coefficient-index="${index + offset}" type="number" min="1" max="99" value="${jogo.coeficientes[index + offset]}" oninput="app.atualizarBalanceamento()" aria-label="Coeficiente de ${formula}"><button type="button" onclick="app.alterarCoeficiente(${index + offset}, -1)" aria-label="Diminuir coeficiente">−</button></span><span>${formula}</span></span>`).join('<span class="equation-operator">+</span>');
                document.getElementById('equation-builder').innerHTML = `${renderizarTermos(jogo.equacao.reagentes)}<span class="equation-operator">→</span>${renderizarTermos(jogo.equacao.produtos, jogo.equacao.reagentes.length)}`;
            },

            alterarCoeficiente(index, delta) {
                const input = document.querySelector(`[data-coefficient-index="${index}"]`);
                if (!input || this.equationBalance.finalizado) return;
                input.value = Math.max(1, Math.min(99, Number(input.value || 1) + delta));
                this.atualizarBalanceamento();
            },

            contarAtomos(formula) {
                const atomos = {};
                const partes = formula.match(/[A-Z][a-z]?\d*/g) || [];
                partes.forEach(parte => {
                    const elemento = parte.match(/^[A-Z][a-z]?/)[0];
                    const quantidade = Number(parte.slice(elemento.length)) || 1;
                    atomos[elemento] = (atomos[elemento] || 0) + quantidade;
                });
                return atomos;
            },

            atualizarBalanceamento() {
                const jogo = this.equationBalance;
                if (!jogo.equacao || jogo.finalizado) return;
                jogo.coeficientes = Array.from(document.querySelectorAll('[data-coefficient-index]')).map(input => Math.max(1, Number(input.value) || 1));
                const reagentes = jogo.equacao.reagentes;
                const produtos = jogo.equacao.produtos;
                const totaisReagentes = {};
                const totaisProdutos = {};
                const acumular = (destino, formula, coeficiente) => Object.entries(this.contarAtomos(formula)).forEach(([elemento, quantidade]) => {
                    destino[elemento] = (destino[elemento] || 0) + quantidade * coeficiente;
                });
                reagentes.forEach((formula, index) => acumular(totaisReagentes, formula, jogo.coeficientes[index]));
                produtos.forEach((formula, index) => acumular(totaisProdutos, formula, jogo.coeficientes[index + reagentes.length]));
                const elementos = new Set([...Object.keys(totaisReagentes), ...Object.keys(totaisProdutos)]);
                const correto = [...elementos].every(elemento => totaisReagentes[elemento] === totaisProdutos[elemento]);
                document.querySelectorAll('[data-coefficient-index]').forEach((input, index) => {
                    input.classList.toggle('equation-coefficient-correct', correto && Number(input.value) === jogo.equacao.solucao[index]);
                    input.classList.toggle('equation-coefficient-wrong', !correto || Number(input.value) !== jogo.equacao.solucao[index]);
                });
                jogo.tentativas++;
                document.getElementById('balance-attempts').textContent = jogo.tentativas;
                const feedback = document.getElementById('balance-feedback');
                if (correto) {
                    feedback.className = 'memory-feedback feedback-good';
                    feedback.textContent = 'Equação balanceada corretamente!';
                    this.finalizarBalanceador();
                } else {
                    feedback.className = 'memory-feedback feedback-bad';
                    feedback.textContent = 'Ainda não está equilibrada. Confira os átomos em vermelho.';
                }
            },

            finalizarBalanceador() {
                const jogo = this.equationBalance;
                if (jogo.finalizado) return;
                jogo.finalizado = true;
                this.pararTimerBalanceador();
                const perfil = this.contaPadrao || this.obterPerfilPadrao();
                const segundos = Math.floor((Date.now() - jogo.inicio) / 1000);
                const bonusPrimeiraTentativa = jogo.tentativas === 1 ? 120 : 0;
                const total = reduzirPontos(Math.max(100, 220 + bonusPrimeiraTentativa - segundos * 3 - Math.max(0, jogo.tentativas - 1) * 10));
                jogo.pontuacao = total;
                perfil.pontuacaoTotal = (perfil.pontuacaoTotal || 0) + total;
                perfil.balanceadorDesbloqueios = Array.isArray(perfil.balanceadorDesbloqueios) ? perfil.balanceadorDesbloqueios : ['facil'];
                const proximo = jogo.dificuldade === 'facil' ? 'medio' : jogo.dificuldade === 'medio' ? 'dificil' : null;
                if (proximo && !perfil.balanceadorDesbloqueios.includes(proximo)) perfil.balanceadorDesbloqueios.push(proximo);
                perfil.badges = Array.isArray(perfil.badges) ? perfil.badges : [];
                let badgeNova = false;
                if (!perfil.badges.some(badge => badge.nome === 'Mestre do Balanceamento')) {
                    const pontosBadge = reduzirPontos(150);
                    perfil.badges.push({ nome: 'Mestre do Balanceamento', icone: '🎯', descricao: 'Balanceie uma equação química corretamente.', pontos: pontosBadge });
                    perfil.pontuacaoTotal += pontosBadge;
                    badgeNova = true;
                }
                if (this.usuarioAtual) this.salvarDados(`usuario_${this.usuarioAtual}`, perfil);
                document.getElementById('balance-score').textContent = total;
                document.getElementById('total-points').textContent = perfil.pontuacaoTotal;
                document.querySelectorAll('#equation-builder input, #equation-builder button').forEach(controle => { controle.disabled = true; });
                document.getElementById('balance-feedback').innerHTML = `🏆 Correto! +${total} pts${bonusPrimeiraTentativa ? ' (bônus de primeira tentativa)' : ''}. ${badgeNova ? 'Badge Mestre do Balanceamento desbloqueada!' : 'Próxima dificuldade desbloqueada.'}`;
            },

            pararTimerBalanceador() {
                if (this.equationBalance?.timer) clearInterval(this.equationBalance.timer);
                if (this.equationBalance) this.equationBalance.timer = null;
            },

            obterDesafiosPeriodicos() {
                return [
                    {
                        nome: 'Eletronegatividade',
                        descricao: 'A tendência aumenta para a direita e para cima na tabela.',
                        elementos: [
                            { numero: 3, simbolo: 'Li', nome: 'Lítio', x: 22, y: 25 },
                            { numero: 6, simbolo: 'C', nome: 'Carbono', x: 50, y: 48 },
                            { numero: 8, simbolo: 'O', nome: 'Oxigênio', x: 70, y: 68 },
                            { numero: 9, simbolo: 'F', nome: 'Flúor', x: 84, y: 84 },
                            { numero: 11, simbolo: 'Na', nome: 'Sódio', x: 28, y: 18 },
                            { numero: 17, simbolo: 'Cl', nome: 'Cloro', x: 78, y: 58 },
                            { numero: 19, simbolo: 'K', nome: 'Potássio', x: 18, y: 10 },
                            { numero: 35, simbolo: 'Br', nome: 'Bromo', x: 73, y: 42 }
                        ]
                    },
                    {
                        nome: 'Raio atômico',
                        descricao: 'O raio aumenta para a esquerda e para baixo na tabela.',
                        elementos: [
                            { numero: 3, simbolo: 'Li', nome: 'Lítio', x: 50, y: 58 },
                            { numero: 9, simbolo: 'F', nome: 'Flúor', x: 84, y: 20 },
                            { numero: 11, simbolo: 'Na', nome: 'Sódio', x: 38, y: 48 },
                            { numero: 17, simbolo: 'Cl', nome: 'Cloro', x: 78, y: 30 },
                            { numero: 19, simbolo: 'K', nome: 'Potássio', x: 22, y: 78 },
                            { numero: 35, simbolo: 'Br', nome: 'Bromo', x: 73, y: 45 },
                            { numero: 37, simbolo: 'Rb', nome: 'Rubídio', x: 16, y: 86 },
                            { numero: 53, simbolo: 'I', nome: 'Iodo', x: 68, y: 54 }
                        ]
                    },
                    {
                        nome: 'Energia de ionização',
                        descricao: 'A tendência geral aumenta para a direita e para cima.',
                        elementos: [
                            { numero: 11, simbolo: 'Na', nome: 'Sódio', x: 24, y: 24 },
                            { numero: 12, simbolo: 'Mg', nome: 'Magnésio', x: 36, y: 38 },
                            { numero: 13, simbolo: 'Al', nome: 'Alumínio', x: 48, y: 43 },
                            { numero: 16, simbolo: 'S', nome: 'Enxofre', x: 68, y: 63 },
                            { numero: 17, simbolo: 'Cl', nome: 'Cloro', x: 78, y: 70 },
                            { numero: 18, simbolo: 'Ar', nome: 'Argônio', x: 87, y: 78 },
                            { numero: 19, simbolo: 'K', nome: 'Potássio', x: 17, y: 12 },
                            { numero: 10, simbolo: 'Ne', nome: 'Neônio', x: 86, y: 86 }
                        ]
                    }
                ];
            },

            iniciarGraficoPeriodico(dificuldade = 'facil', botao = null) {
                const quantidades = { facil: 4, medio: 6, dificil: 8 };
                const quantidade = quantidades[dificuldade] || quantidades.facil;
                const desafios = this.obterDesafiosPeriodicos();
                const desafio = desafios[Math.floor(Math.random() * desafios.length)];
                const elementos = desafio.elementos.slice(0, quantidade).sort(() => Math.random() - 0.5);
                this.periodicGraph = { dificuldade, propriedade: desafio.nome, elementos, colocados: 0, tentativas: 0, pontuacao: 0, finalizado: false };
                document.querySelectorAll('[data-difficulty]').forEach(item => item.classList.toggle('active', item.dataset.difficulty === dificuldade));
                if (botao) botao.classList.add('active');
                document.getElementById('periodic-property-title').textContent = desafio.nome;
                document.getElementById('periodic-property-description').textContent = desafio.descricao;
                document.getElementById('periodic-score').textContent = '0';
                document.getElementById('periodic-accuracy').textContent = '0%';
                document.getElementById('periodic-progress').textContent = `0/${quantidade}`;
                document.getElementById('periodic-feedback').className = 'memory-feedback';
                document.getElementById('periodic-feedback').textContent = 'Arraste um elemento para o gráfico para começar.';
                this.renderizarGraficoPeriodico();
            },

            renderizarGraficoPeriodico() {
                const plot = document.getElementById('periodic-plot');
                const elements = document.getElementById('periodic-elements');
                const jogo = this.periodicGraph;
                plot.innerHTML = jogo.elementos.map(elemento => `<div class="periodic-target" data-target="${elemento.numero}" style="left:${elemento.x}%; bottom:${elemento.y}%" aria-label="Alvo de ${elemento.nome}">${elemento.simbolo}</div>`).join('');
                elements.innerHTML = jogo.elementos.map(elemento => `<button class="periodic-element-token" data-element="${elemento.numero}" aria-label="Arrastar ${elemento.nome}" title="${elemento.nome}">${elemento.simbolo}</button>`).join('');
                elements.querySelectorAll('.periodic-element-token').forEach(token => this.prepararElementoArrastavel(token));
            },

            prepararElementoArrastavel(token) {
                let arrastando = false;
                const mover = evento => {
                    if (!arrastando) return;
                    const plot = document.getElementById('periodic-plot');
                    const rect = plot.getBoundingClientRect();
                    const x = Math.max(3, Math.min(97, ((evento.clientX - rect.left) / rect.width) * 100));
                    const y = Math.max(4, Math.min(96, ((rect.bottom - evento.clientY) / rect.height) * 100));
                    token.style.left = `${x}%`;
                    token.style.bottom = `${y}%`;
                    token.style.position = 'absolute';
                    token.parentElement === document.getElementById('periodic-elements') && document.getElementById('periodic-plot').appendChild(token);
                };
                token.addEventListener('pointerdown', evento => {
                    if (token.classList.contains('correct')) return;
                    arrastando = true;
                    token.setPointerCapture(evento.pointerId);
                    mover(evento);
                });
                token.addEventListener('pointermove', mover);
                token.addEventListener('pointerup', evento => {
                    if (!arrastando) return;
                    arrastando = false;
                    this.avaliarPosicaoPeriodica(token);
                    token.releasePointerCapture(evento.pointerId);
                });
            },

            avaliarPosicaoPeriodica(token) {
                const jogo = this.periodicGraph;
                const elemento = jogo.elementos.find(item => String(item.numero) === token.dataset.element);
                if (!elemento || jogo.finalizado) return;
                const plot = document.getElementById('periodic-plot');
                const rect = plot.getBoundingClientRect();
                const x = parseFloat(token.style.left);
                const y = parseFloat(token.style.bottom);
                const distancia = Math.sqrt(((x - elemento.x) / 100 * rect.width) ** 2 + ((y - elemento.y) / 100 * rect.height) ** 2);
                const limite = Math.min(rect.width, rect.height) * 0.16;
                jogo.tentativas++;
                if (distancia <= limite) {
                    const precisao = Math.max(0, Math.round(100 - (distancia / limite) * 50));
                    const pontos = reduzirPontos(Math.round(40 + precisao * 1.2));
                    jogo.pontuacao += pontos;
                    jogo.colocados++;
                    token.classList.add('correct');
                    token.style.left = `${elemento.x}%`;
                    token.style.bottom = `${elemento.y}%`;
                    const alvo = plot.querySelector(`[data-target="${elemento.numero}"]`);
                    if (alvo) alvo.classList.add('occupied');
                    const feedback = document.getElementById('periodic-feedback');
                    feedback.className = 'memory-feedback feedback-good';
                    feedback.textContent = `Boa leitura do padrão! +${pontos} pts (${precisao}% de precisão).`;
                } else {
                    token.classList.add('incorrect');
                    const feedback = document.getElementById('periodic-feedback');
                    feedback.className = `memory-feedback ${distancia <= limite * 1.8 ? 'feedback-near' : 'feedback-bad'}`;
                    feedback.textContent = distancia <= limite * 1.8 ? 'Está perto. Observe a direção da tendência e tente novamente.' : 'Ainda distante. Pense no sentido da tendência periódica.';
                    setTimeout(() => token.classList.remove('incorrect'), 350);
                }
                document.getElementById('periodic-score').textContent = jogo.pontuacao;
                document.getElementById('periodic-progress').textContent = `${jogo.colocados}/${jogo.elementos.length}`;
                document.getElementById('periodic-accuracy').textContent = `${Math.round((jogo.colocados / jogo.tentativas) * 100)}%`;
                if (jogo.colocados === jogo.elementos.length) this.finalizarGraficoPeriodico();
            },

            finalizarGraficoPeriodico() {
                const jogo = this.periodicGraph;
                if (jogo.finalizado) return;
                jogo.finalizado = true;
                const perfil = this.contaPadrao || this.obterPerfilPadrao();
                const precisao = Math.round((jogo.colocados / Math.max(1, jogo.tentativas)) * 100);
                const data = new Date().toLocaleDateString('pt-BR') + ' às ' + new Date().toLocaleTimeString('pt-BR').substring(0, 5);
                const bonus = reduzirPontos(jogo.dificuldade === 'dificil' ? 100 : jogo.dificuldade === 'medio' ? 50 : 0);
                const total = jogo.pontuacao + bonus;
                perfil.pontuacaoTotal = (perfil.pontuacaoTotal || 0) + total;
                registrarDesempenhoGrafico(perfil, { data, propriedade: jogo.propriedade, dificuldade: jogo.dificuldade, precisao, pontos: total });
                perfil.badges = Array.isArray(perfil.badges) ? perfil.badges : [];
                let badgeNova = false;
                if (!perfil.badges.some(badge => badge.nome === 'Padrão Periódico')) {
                    const pontosBadge = reduzirPontos(150);
                    perfil.badges.push({ nome: 'Padrão Periódico', icone: '📈', descricao: 'Complete uma rodada do gráfico de propriedades periódicas.', pontos: pontosBadge });
                    perfil.pontuacaoTotal += pontosBadge;
                    badgeNova = true;
                }
                if (this.usuarioAtual) this.salvarDados(`usuario_${this.usuarioAtual}`, perfil);
                document.getElementById('total-points').textContent = perfil.pontuacaoTotal;
                const feedback = document.getElementById('periodic-feedback');
                feedback.className = 'memory-feedback feedback-good';
                feedback.innerHTML = `🏆 Rodada concluída! +${total} pts${bonus ? ` (${bonus} de dificuldade)` : ''}. ${badgeNova ? 'Badge Padrão Periódico desbloqueada!' : 'Excelente leitura de tendência.'}`;
            },

            pararTimerMemoryMatch() {
                if (this.memoryMatch?.timer) clearInterval(this.memoryMatch.timer);
                if (this.memoryMatch) this.memoryMatch.timer = null;
            },

            renderizarMemoryMatch() {
                const board = document.getElementById('memory-board');
                board.innerHTML = this.memoryMatch.cartas.map(carta => `
                    <button class="memory-card" data-card-id="${carta.id}" onclick="app.selecionarCartaMemory('${carta.id}')" aria-label="Carta fechada">
                        <span class="memory-card-back">⚛</span><span class="memory-card-face">${carta.valor}</span>
                    </button>
                `).join('');
            },

            selecionarCartaMemory(id) {
                const jogo = this.memoryMatch;
                if (jogo.bloqueado || jogo.abertas.some(carta => carta.id === id)) return;
                const carta = jogo.cartas.find(item => item.id === id);
                const elemento = document.querySelector(`[data-card-id="${id}"]`);
                if (!carta || !elemento || elemento.classList.contains('matched')) return;
                elemento.classList.add('revealed');
                jogo.abertas.push(carta);
                if (jogo.abertas.length < 2) return;

                const [primeira, segunda] = jogo.abertas;
                if (primeira.par === segunda.par && primeira.tipo !== segunda.tipo) {
                    const pontos = reduzirPontos(100 + Math.max(0, 40 - jogo.erros * 5));
                    jogo.pontuacao += pontos;
                    jogo.pares++;
                    document.querySelectorAll(`[data-card-id="${primeira.id}"], [data-card-id="${segunda.id}"]`).forEach(card => card.classList.add('matched'));
                    document.getElementById('memory-score').textContent = jogo.pontuacao;
                    document.getElementById('memory-pairs').textContent = `${jogo.pares}/${jogo.cartas.length / 2}`;
                    jogo.abertas = [];
                    if (jogo.pares === jogo.cartas.length / 2) this.finalizarMemoryMatch();
                } else {
                    jogo.erros++;
                    jogo.bloqueado = true;
                    document.getElementById('memory-feedback').textContent = 'Quase! Essas cartas não formam um par.';
                    setTimeout(() => {
                        document.querySelectorAll(`[data-card-id="${primeira.id}"], [data-card-id="${segunda.id}"]`).forEach(card => card.classList.remove('revealed'));
                        jogo.abertas = [];
                        jogo.bloqueado = false;
                    }, 700);
                }
            },

            finalizarMemoryMatch() {
                this.pararTimerMemoryMatch();
                const jogo = this.memoryMatch;
                const segundos = Math.floor((Date.now() - jogo.inicio) / 1000);
                const bonus = reduzirPontos(Math.max(0, 300 - segundos * 3));
                const total = jogo.pontuacao + bonus;
                const perfil = this.contaPadrao || this.obterPerfilPadrao();
                perfil.pontuacaoTotal = (perfil.pontuacaoTotal || 0) + total;
                perfil.elementosDesbloqueados = Array.isArray(perfil.elementosDesbloqueados) ? perfil.elementosDesbloqueados : [];
                const elementoNovo = this.elementosQuimicos.find(elemento => !perfil.elementosDesbloqueados.includes(elemento.numero));
                if (elementoNovo) perfil.elementosDesbloqueados.push(elementoNovo.numero);
                let badgeNova = false;
                perfil.badges = Array.isArray(perfil.badges) ? perfil.badges : [];
                if (jogo.erros === 0 && !perfil.badges.some(badge => badge.nome === 'Memória Atômica')) {
                    const pontosBadge = reduzirPontos(150);
                    perfil.badges.push({ nome: 'Memória Atômica', icone: '🧠', descricao: 'Complete o Memory Match sem erros.', pontos: pontosBadge });
                    perfil.pontuacaoTotal += pontosBadge;
                    badgeNova = true;
                }
                if (this.usuarioAtual) this.salvarDados(`usuario_${this.usuarioAtual}`, perfil);
                const totalPoints = document.getElementById('total-points');
                if (totalPoints) totalPoints.textContent = perfil.pontuacaoTotal;
                document.getElementById('memory-feedback').innerHTML = `🏆 Vitória! +${total} pts (${bonus} de velocidade). ${badgeNova ? 'Badge Memória Atômica desbloqueada!' : 'Elemento desbloqueado para sua coleção.'}`;
                document.getElementById('memory-board').classList.add('memory-finished');
            },

            abrirLoja() {
                 this.ocultarTodasAsTelas();

    const loja = document.getElementById('shop-screen');

    if (loja) {
        loja.style.display = 'block';
    }
                document.getElementById('main-menu').style.display = 'none';
                document.getElementById('modal-overlay').style.display = 'block';
                document.getElementById('shop-screen').style.display = 'flex';
                this.categoriaLojaSelecionada = 'todos';
                const busca = document.getElementById('shop-search-input');
                if (busca) busca.value = '';
                document.querySelectorAll('.shop-cat-btn').forEach(botao => {
                    botao.classList.toggle('active', botao.dataset.cat === 'todos');
                });
                this.renderizarLoja();
                this.filtrarLoja();
            },

            selecionarCategoriaLoja(categoria, botao) {
                this.categoriaLojaSelecionada = categoria || 'todos';
                document.querySelectorAll('.shop-cat-btn').forEach(item => {
                    item.classList.toggle('active', item === botao || item.dataset.cat === this.categoriaLojaSelecionada);
                });
                this.filtrarLoja();
            },

            filtrarLoja() {
                const busca = document.getElementById('shop-search-input');
                const termo = (busca?.value || '').trim().toLocaleLowerCase();
                const categoria = this.categoriaLojaSelecionada || 'todos';
                let encontrados = 0;

                document.querySelectorAll('#shop-screen .shop-section').forEach(secao => {
                    let cardsVisiveisNaSecao = 0;
                    secao.querySelectorAll('.shop-card').forEach(card => {
                        const tags = (card.dataset.tags || '').toLocaleLowerCase().split(/\s+/);
                        const conteudo = card.textContent.toLocaleLowerCase();
                        const comprado = card.dataset.comprado === 'true';
                        const correspondeCategoria = categoria === 'todos' || tags.includes(categoria);
                        const correspondeBusca = !termo || conteudo.includes(termo);
                        const visivel = !comprado && correspondeCategoria && correspondeBusca;

                        card.style.display = visivel ? '' : 'none';
                        if (visivel) cardsVisiveisNaSecao++;
                    });
                    secao.classList.toggle('is-empty', cardsVisiveisNaSecao === 0);
                    encontrados += cardsVisiveisNaSecao;
                });

                const mensagemVazia = document.getElementById('shop-empty-msg');
                if (mensagemVazia) mensagemVazia.style.display = encontrados ? 'none' : 'block';
                return encontrados;
            },

            fecharLoja() {
                document.getElementById('shop-screen').style.display = 'none';
                document.getElementById('modal-overlay').style.display = 'none';
                document.getElementById('main-menu').style.display = 'block';
            },
            

            atualizarPerfil() {
                const perfil = this.contaPadrao || this.obterPerfilPadrao();
                const badgesListEl = document.getElementById('badges-list');
                const historyListEl = document.getElementById('history-list');
                const chartCanvas = document.getElementById('desempenho-chart');
                const minigameChartCanvas = document.getElementById('graficos-minigame-chart');
                if (!badgesListEl || !historyListEl || !chartCanvas) return;

                const badges = Array.isArray(perfil.badges) ? perfil.badges : [];
                const ordemBadges = this.obterCatalogoBadges().map(b => b.nome);
                const orderedBadges = badges.slice().sort((a, b) => {
                    const idxA = ordemBadges.indexOf(a.nome);
                    const idxB = ordemBadges.indexOf(b.nome);
                    return (idxA === -1 ? 999 : idxA) - (idxB === -1 ? 999 : idxB);
                });
                badgesListEl.innerHTML = '';
                if (orderedBadges.length === 0) {
                    badgesListEl.innerHTML = `<div style="color: var(--cor-texto-secundario); width:100%; text-align:center; padding:18px; background: var(--bg-card); border:1px solid var(--borda-card); border-radius: 16px;">Nenhuma conquista desbloqueada ainda. Complete fases para ganhar badges.</div>`;
                } else {
                    orderedBadges.forEach(badge => {
                        const badgeMeta = this.obterBadgeMeta(badge.nome);
                        const badgeEl = document.createElement('div');
                        badgeEl.className = 'badge-item';
                        badgeEl.dataset.tooltip = `${badge.descricao || badgeMeta.descricao || ''}${badgeMeta.pontos ? ` — +${badgeMeta.pontos} pts` : ''}`;
                        badgeEl.innerHTML = `<span>${badge.icone || badgeMeta.icone || '🏅'}</span><span>${badge.nome}</span>`;
                        badgesListEl.appendChild(badgeEl);
                    });
                }

                historyListEl.innerHTML = '';
                const historico = Array.isArray(perfil.historico) ? perfil.historico : [];
                if (historico.length === 0) {
                    historyListEl.innerHTML = `<tr><td colspan="4" style="text-align:center; color: var(--cor-texto-secundario); padding: 18px;">Nenhum histórico de desempenho encontrado.</td></tr>`;
                } else {
                    historico.slice().reverse().forEach(reg => {
                        const totalPerguntas = this.questoes['nivel' + reg.fase]?.length || (reg.fase === 14 ? 10 : 5);
                        const percentual = totalPerguntas ? Math.round((reg.acertos / totalPerguntas) * 100) : 0;
                        const linha = document.createElement('tr');
                        linha.innerHTML = `
                            <td>${reg.data || '-'}</td>
                            <td>Fase ${reg.fase}</td>
                            <td>${reg.acertos}/${totalPerguntas} (${percentual}%)</td>
                            <td>${reg.pontos || 0}</td>
                        `;
                        historyListEl.appendChild(linha);
                    });
                }

                const performanceLabels = this.curriculo.flatMap(modulo => modulo.fases.map(fase => fase.tag));
                const performanceData = this.curriculo.flatMap(modulo =>
                    modulo.fases.map(fase => {
                        const registros = historico.filter(item => item.fase === fase.id);
                        if (!registros.length) return 0;
                        const totalAcertos = registros.reduce((sum, item) => sum + item.acertos, 0);
                        const totalPerguntas = registros.reduce((sum, item) => sum + (this.questoes['nivel' + fase.id]?.length || (fase.id === 14 ? 10 : 5)), 0);
                        return totalPerguntas ? Math.round((totalAcertos / totalPerguntas) * 100) : 0;
                    })
                );

                if (this.desempenhoChart) {
                    this.desempenhoChart.destroy();
                }
                this.desempenhoChart = new Chart(chartCanvas.getContext('2d'), {
                    type: 'bar',
                    data: {
                        labels: performanceLabels,
                        datasets: [{
                            label: 'Taxa de acerto (%)',
                            data: performanceData,
                            backgroundColor: performanceData.map(value => value >= 60 ? 'rgba(79, 70, 229, 0.8)' : 'rgba(249, 115, 22, 0.85)'),
                            borderColor: 'rgba(79, 70, 229, 1)',
                            borderWidth: 1,
                        }]
                    },
                    options: {
                        responsive: true,
                        maintainAspectRatio: false,
                        scales: {
                            y: {
                                beginAtZero: true,
                                max: 100,
                                ticks: { color: 'var(--cor-texto)' },
                                grid: { color: 'rgba(148, 163, 184, 0.25)' }
                            },
                            x: {
                                ticks: { color: 'var(--cor-texto)' },
                                grid: { display: false }
                            }
                        },
                        plugins: {
                            legend: { labels: { color: 'var(--cor-texto)' } },
                            tooltip: { backgroundColor: 'rgba(15, 23, 42, 0.95)', titleColor: '#fff', bodyColor: '#fff' }
                        }
                    }
                });

                if (minigameChartCanvas) {
                    if (this.graficosMinigameChart) this.graficosMinigameChart.destroy();
                    const resumo = resumirDesempenhoGrafico(perfil);
                    this.graficosMinigameChart = new Chart(minigameChartCanvas.getContext('2d'), {
                        type: 'line',
                        data: {
                            labels: resumo.labels.length ? resumo.labels : ['Sem rodadas'],
                            datasets: [
                                { label: 'Precisão (%)', data: resumo.precisao.length ? resumo.precisao : [0], borderColor: '#06b6d4', backgroundColor: 'rgba(6, 182, 212, .18)', fill: true, tension: .3 },
                                { label: 'Pontos', data: resumo.pontos.length ? resumo.pontos : [0], borderColor: '#f97316', backgroundColor: 'rgba(249, 115, 22, .12)', fill: false, tension: .3 }
                            ]
                        },
                        options: {
                            responsive: true,
                            maintainAspectRatio: false,
                            scales: {
                                y: { beginAtZero: true, ticks: { color: 'var(--cor-texto)' }, grid: { color: 'rgba(148, 163, 184, .25)' } },
                                x: { ticks: { color: 'var(--cor-texto)' }, grid: { display: false } }
                            },
                            plugins: { legend: { labels: { color: 'var(--cor-texto)' } } }
                        }
                    });
                }
            },

            abrirPerfil() {
                document.getElementById('main-menu').style.display = 'none';
                document.getElementById('modal-overlay').style.display = 'block';
                document.getElementById('profile-screen').style.display = 'block';
                this.atualizarPerfil();
            },

            fecharPerfil() {
                document.getElementById('profile-screen').style.display = 'none';
                document.getElementById('modal-overlay').style.display = 'none';
                this.carregarMenuPrincipal();
            },

            mostrarTabelaPeriodicaView(view, botao) {
                // Atualizar botões de menu
                document.querySelectorAll('.periodic-menu-btn').forEach(btn => btn.classList.remove('active'));
                if (botao) botao.classList.add('active');

                // Esconder todas as views
                document.getElementById('tabela-view').style.display = 'none';
                document.getElementById('organica-view').style.display = 'none';
                document.getElementById('misturas-view').style.display = 'none';
                document.getElementById('eletronegatividade-view').style.display = 'none';
                document.getElementById('graficos-view').style.display = 'none';
                document.getElementById('gabaritos-view').style.display = 'none';
                document.getElementById('element-info').classList.remove('show');

                // Mostrar view selecionada
                if (view === 'tabela') {
                    document.getElementById('tabela-view').style.display = 'block';
                    document.getElementById('periodic-content-header').textContent = '⚗️ Tabela Periódica Interativa (118 Elementos)';
                    this.renderizarTabelaPeriodica();
                } else if (view === 'organica') {
                    document.getElementById('organica-view').style.display = 'block';
                    document.getElementById('periodic-content-header').textContent = '🔗 Química Orgânica';
                    this.renderizarOrganica();
                } else if (view === 'misturas') {
                    document.getElementById('misturas-view').style.display = 'block';
                    document.getElementById('periodic-content-header').textContent = '⚗️ Misturas';
                } else if (view === 'eletronegatividade') {
                    document.getElementById('eletronegatividade-view').style.display = 'block';
                    document.getElementById('periodic-content-header').textContent = '⚡ Eletronegatividade';
                    this.renderizarEletronegatividade();
                } else if (view === 'graficos') {
                    document.getElementById('graficos-view').style.display = 'block';
                    document.getElementById('periodic-content-header').textContent = '📈 Gráficos';
                    this.renderizarGraficosEstudo();
                } else if (view === 'gabaritos') {
                    document.getElementById('gabaritos-view').style.display = 'block';
                    document.getElementById('periodic-content-header').textContent = '📝 Gabaritos e Explicações';
                    this.renderizarGabaritos();
                }
            },
            //vai logo commit

            faseComGabaritoLiberado(faseId, dificuldade = this.obterDificuldadeSelecionada()) {
                const perfil = this.contaPadrao;
                if (!perfil || !Array.isArray(perfil.historico)) return false;

                const perguntas = this.obterPerguntasNivel(faseId, dificuldade);
                if (!perguntas?.length) return false;
                return faseLiberaGabarito(perfil.historico, faseId, dificuldade, perguntas.length);
            },

            renderizarGabaritos() {
                const container = document.getElementById('lista-gabaritos-container');
                container.innerHTML = '';

                let html = `<p style="color: var(--cor-texto-secundario); margin-bottom: 18px; font-size: 0.95rem;">Os gabaritos são liberados ao atingir pelo menos 80% de acerto na fase e dificuldade selecionadas. Cada dificuldade é liberada separadamente.</p>`;
                this.curriculo.forEach(modulo => {
                    html += `<h4 style="color: var(--cor-principal); margin-top: 25px; border-bottom: 2px solid var(--borda-card); padding-bottom: 5px;">${modulo.titulo}</h4>`;
                    
                    modulo.fases.forEach(fase => {
                        const dificuldade = fase.id === 14 ? 'final' : this.obterDificuldadeSelecionada();
                        const perguntas = this.obterPerguntasNivel(fase.id, dificuldade);
                        const liberado = this.faseComGabaritoLiberado(fase.id, dificuldade);
                        const totalPerguntas = perguntas?.length || (fase.id === 14 ? 10 : 5);
                        const nomeDificuldade = fase.id === 14
                            ? ''
                            : ` (${{
                                facil: 'Fácil',
                                medio: 'Médio',
                                dificil: 'Difícil',
                                vestibular: 'Vestibular'
                            }[dificuldade]})`;

                        if (perguntas && perguntas.length > 0) {
                            if (liberado) {
                                html += `<details style="margin: 12px 0; background: var(--bg-card); padding: 12px; border-radius: 8px; border: 1px solid var(--borda-card); cursor: pointer; transition: all 0.3s;">
                                    <summary style="font-weight: bold; color: var(--cor-texto); font-size: 1.1rem; outline: none;">Fase ${this.escaparHTML(fase.tag)} - ${this.escaparHTML(fase.nome)}${nomeDificuldade}</summary>
                                    <div style="margin-top: 15px; font-size: 0.95rem;">`;

                                perguntas.forEach((q, idx) => {
                                    const respostaCorretaText = this.escaparHTML(q.opcoes[q.resposta]);
                                    html += `<div style="margin-bottom: 15px; padding-bottom: 15px; border-bottom: 1px dashed var(--borda-card);">
                                        <p style="color: var(--cor-texto); margin-bottom: 8px;"><strong>${idx + 1}.</strong> ${this.escaparHTML(q.pergunta)}</p>
                                        <p style="color: #00c850; margin-bottom: 5px; font-weight: bold;">R: ${respostaCorretaText}</p>
                                        <p style="font-style: italic; color: var(--cor-texto-secundario); line-height: 1.4;"><strong>Explicação:</strong> ${this.escaparHTML(q.explicacao)}</p>
                                    </div>`;
                                });

                                html += `</div></details>`;
                            } else {
                                html += `<div style="margin: 12px 0; background: var(--bg-card); padding: 16px; border-radius: 8px; border: 1px dashed var(--borda-card); color: var(--cor-texto);">
                                    <div style="font-weight: bold; font-size: 1.05rem; margin-bottom: 8px;">Fase ${this.escaparHTML(fase.tag)} - ${this.escaparHTML(fase.nome)}${nomeDificuldade} <span style="color: #cc0040;">🔒</span></div>
                                    <p style="margin: 0; color: var(--cor-texto-secundario);">Atinga pelo menos 80% de acerto nesta fase e dificuldade (${totalPerguntas} perguntas) para liberar o gabarito.</p>
                                </div>`;
                            }
                        }
                    });
                });

                container.innerHTML = html;
            },

            renderizarOrganica() {
                const container = document.getElementById('grid-organica');
                if (container.children.length > 0) return;

                const moleculas = [
                    { nome: 'Metano', formula: 'CH₄', tipo: 'Alcano', imagem: 'assets/metano.jpg' },
                    { nome: 'Etano', formula: 'C₂H₆', tipo: 'Alcano', imagem: 'assets/etano.png' },
                    { nome: 'Propano', formula: 'C₃H₈', tipo: 'Alcano', imagem: 'assets/propano.jpg' },
                    { nome: 'Butano', formula: 'C₄H₁₀', tipo: 'Alcano', imagem: 'assets/butano.jpg' },
                    { nome: 'Pentano', formula: 'C₅H₁₂', tipo: 'Alcano', imagem: 'assets/pentano.png' },
                    { nome: 'Hexano', formula: 'C₆H₁₄', tipo: 'Alcano', imagem: 'assets/hexano.jpg' }
                ];

                let html = '';
                moleculas.forEach(mol => {
                    html += `<div class="card-molecula">
                        <span class="tipo-badge">${mol.tipo}</span>
                        <img src="${mol.imagem}" alt="${mol.nome}" class="img-molecula" style="width: 120px; height: 120px; object-fit: contain; margin: 15px 0; border-radius: 8px;">
                        <h4>${mol.nome}</h4>
                        <p class="formula">${mol.formula}</p>
                    </div>`;
                });

                container.innerHTML = html;
            },
            renderizarGraficosEstudo() {
                const canvas = document.getElementById('estudo-eletronegatividade-chart');
                if (this.graficosEstudoChart) this.graficosEstudoChart.destroy();

                const periodos = [
                    { label: '2º período', numeros: [3, 4, 5, 6, 7, 8, 9, 10], cor: '#4f46e5' },
                    { label: '3º período', numeros: [11, 12, 13, 14, 15, 16, 17, 18], cor: '#06b6d4' }
                ];
                const grupos = ['1', '2', '13', '14', '15', '16', '17', '18'];

                this.graficosEstudoChart = new Chart(canvas.getContext('2d'), {
                    type: 'line',
                    data: {
                        labels: grupos,
                        datasets: periodos.map(periodo => ({
                            label: periodo.label,
                            data: periodo.numeros.map(numero => this.eletronegatividades[numero]),
                            borderColor: periodo.cor,
                            backgroundColor: periodo.cor,
                            tension: 0.25,
                            spanGaps: false
                        }))
                    },
                    options: {
                        responsive: true,
                        maintainAspectRatio: false,
                        scales: {
                            y: {
                                beginAtZero: true,
                                title: { display: true, text: 'Eletronegatividade (Pauling)', color: 'var(--cor-texto)' },
                                ticks: { color: 'var(--cor-texto)' },
                                grid: { color: 'rgba(148, 163, 184, 0.25)' }
                            },
                            x: {
                                title: { display: true, text: 'Grupo', color: 'var(--cor-texto)' },
                                ticks: { color: 'var(--cor-texto)' },
                                grid: { display: false }
                            }
                        },
                        plugins: {
                            legend: { labels: { color: 'var(--cor-texto)' } },
                            tooltip: { backgroundColor: 'rgba(15, 23, 42, 0.95)', titleColor: '#fff', bodyColor: '#fff' }
                        }
                    }
                });
            },

            renderizarEletronegatividade() {
                const grid = document.getElementById('electro-grid');
                if (grid.children.length > 0) return;

                const obterCor = valor => {
                    if (valor === null || valor === undefined) return '';
                    if (valor >= 3.8) return 'linear-gradient(135deg, #0ea5e9 0%, #0f766e 100%)';
                    if (valor >= 3.2) return 'linear-gradient(135deg, #22c55e 0%, #15803d 100%)';
                    if (valor >= 2.6) return 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)';
                    if (valor >= 2.0) return 'linear-gradient(135deg, #fb7185 0%, #be123c 100%)';
                    return 'linear-gradient(135deg, #94a3b8 0%, #475569 100%)';
                };

                const obterTexto = valor => valor === null || valor === undefined ? '—' : valor.toFixed(2);

                this.elementosQuimicos.filter(e => !e.serieEspecial).forEach(elem => {
                    const btn = document.createElement('button');
                    btn.className = `element-btn ${elem.tipo}`;
                    btn.dataset.numero = elem.numero;
                    const valor = this.eletronegatividades[elem.numero];
                    const cor = obterCor(valor);
                    if (cor) {
                        btn.style.background = cor;
                        btn.style.color = '#fff';
                        btn.style.borderColor = 'transparent';
                    }
                    btn.style.gridColumn = elem.coluna;
                    btn.style.gridRow = elem.linha;
                    btn.innerHTML = `
                        <span class="element-num">${elem.numero}</span>
                        <span class="element-symbol">${elem.simbolo}</span>
                        <span class="element-mass">${obterTexto(valor)}</span>
                    `;
                    btn.onclick = () => this.mostrarInfoElemento(elem);
                    grid.appendChild(btn);
                });

                const lantSerieDiv = document.createElement('div');
                lantSerieDiv.className = 'lantanideos-actinideos';

                const lantLabel = document.createElement('div');
                lantLabel.style.cssText = 'grid-column: 1 / 3; font-weight: bold; font-size: 0.8rem; color: var(--cor-principal); margin-bottom: 5px;';
                lantLabel.textContent = 'LANTANÍDEOS (série 6)';
                lantSerieDiv.appendChild(lantLabel);

                this.elementosQuimicos.filter(e => e.serieEspecial && e.tipo === 'lantanideos').forEach(elem => {
                    const btn = document.createElement('button');
                    btn.className = `element-btn ${elem.tipo}`;
                    btn.dataset.numero = elem.numero;
                    const valor = this.eletronegatividades[elem.numero];
                    const cor = obterCor(valor);
                    if (cor) {
                        btn.style.background = cor;
                        btn.style.color = '#fff';
                        btn.style.borderColor = 'transparent';
                    }
                    btn.innerHTML = `
                        <span class="element-num">${elem.numero}</span>
                        <span class="element-symbol">${elem.simbolo}</span>
                        <span class="element-mass">${obterTexto(valor)}</span>
                    `;
                    btn.onclick = () => this.mostrarInfoElemento(elem);
                    lantSerieDiv.appendChild(btn);
                });

                const actLabel = document.createElement('div');
                actLabel.style.cssText = 'grid-column: 1 / 3; font-weight: bold; font-size: 0.8rem; color: var(--cor-principal); margin-top: 15px; margin-bottom: 5px;';
                actLabel.textContent = 'ACTINÍDEOS (série 7)';
                lantSerieDiv.appendChild(actLabel);

                this.elementosQuimicos.filter(e => e.serieEspecial && e.tipo === 'actinideos').forEach(elem => {
                    const btn = document.createElement('button');
                    btn.className = `element-btn ${elem.tipo}`;
                    btn.dataset.numero = elem.numero;
                    const valor = this.eletronegatividades[elem.numero];
                    const cor = obterCor(valor);
                    if (cor) {
                        btn.style.background = cor;
                        btn.style.color = '#fff';
                        btn.style.borderColor = 'transparent';
                    }
                    btn.innerHTML = `
                        <span class="element-num">${elem.numero}</span>
                        <span class="element-symbol">${elem.simbolo}</span>
                        <span class="element-mass">${obterTexto(valor)}</span>
                    `;
                    btn.onclick = () => this.mostrarInfoElemento(elem);
                    lantSerieDiv.appendChild(btn);
                });

                grid.parentElement.appendChild(lantSerieDiv);
            },
            renderizarTabelaPeriodica() {
                const grid = document.getElementById('periodic-grid');
                if (grid.children.length > 0) return; // Já foi renderizado
                
                // Renderiza apenas os elementos que não são da série especial (lantanídeos/actinídeos)
                this.elementosQuimicos.filter(e => !e.serieEspecial).forEach(elem => {
                    const btn = document.createElement('button');
                    btn.className = `element-btn ${elem.tipo}`;
                    btn.style.gridColumn = elem.coluna;
                    btn.style.gridRow = elem.linha;
                    btn.innerHTML = `
                        <span class="element-num">${elem.numero}</span>
                        <span class="element-symbol">${elem.simbolo}</span>
                        <span class="element-mass">${elem.massaAtomica.toFixed(2)}</span>
                    `;
                    btn.onclick = () => this.mostrarInfoElemento(elem);
                    grid.appendChild(btn);
                });
                
                // Renderiza lantanídeos e actinídeos em série separada
                const lantSerieDiv = document.createElement('div');
                lantSerieDiv.className = 'lantanideos-actinideos';
                
                const lantLabel = document.createElement('div');
                lantLabel.style.cssText = 'grid-column: 1 / 3; font-weight: bold; font-size: 0.8rem; color: var(--cor-principal); margin-bottom: 5px;';
                lantLabel.textContent = 'LANTANÍDEOS (série 6)';
                lantSerieDiv.appendChild(lantLabel);
                
                this.elementosQuimicos.filter(e => e.serieEspecial && e.tipo === 'lantanideos').forEach(elem => {
                    const btn = document.createElement('button');
                    btn.className = `element-btn ${elem.tipo}`;
                    btn.innerHTML = `
                        <span class="element-num">${elem.numero}</span>
                        <span class="element-symbol">${elem.simbolo}</span>
                        <span class="element-mass">${elem.massaAtomica.toFixed(2)}</span>
                    `;
                    btn.onclick = () => this.mostrarInfoElemento(elem);
                    lantSerieDiv.appendChild(btn);
                });
                
                const actLabel = document.createElement('div');
                actLabel.style.cssText = 'grid-column: 1 / 3; font-weight: bold; font-size: 0.8rem; color: var(--cor-principal); margin-top: 15px; margin-bottom: 5px;';
                actLabel.textContent = 'ACTINÍDEOS (série 7)';
                lantSerieDiv.appendChild(actLabel);
                
                this.elementosQuimicos.filter(e => e.serieEspecial && e.tipo === 'actinideos').forEach(elem => {
                    const btn = document.createElement('button');
                    btn.className = `element-btn ${elem.tipo}`;
                    btn.innerHTML = `
                        <span class="element-num">${elem.numero}</span>
                        <span class="element-symbol">${elem.simbolo}</span>
                        <span class="element-mass">${elem.massaAtomica.toFixed(2)}</span>
                    `;
                    btn.onclick = () => this.mostrarInfoElemento(elem);
                    lantSerieDiv.appendChild(btn);
                });
                
                grid.parentElement.appendChild(lantSerieDiv);
            },

            mostrarInfoElemento(elem) {
                const infoDiv = document.getElementById('element-info');
                document.querySelector('.element-info-header').innerHTML = `${elem.nome} (${elem.simbolo})`;
                
                const tipoMap = {
                    'metais': 'Metal',
                    'nao-metais': 'Não-metal',
                    'gases-nobres': 'Gás nobre',
                    'semi-metais': 'Semi-metal',
                    'halogenios': 'Halogênio',
                    'alcalinos': 'Metal alcalino',
                    'alcalino-terrosos': 'Metal alcalino-terroso',
                    'lantanideos': 'Lantanídeo',
                    'actinideos': 'Actinídeo',
                    'metais-transicao': 'Metal de transição'
                };

                const descricoes = {
                    1: 'Elemento mais leve e abundante no universo. Essencial para a vida e combustível potencial.',
                    2: 'Segundo elemento mais abundante no universo. Gás nobre usado em balões e criogenia.',
                    3: 'Metal alcalino mais leve. Usado em baterias de lítio e medicamentos psiquiátricos.',
                    4: 'Metal rígido e leve. Usado em ligas aerospaciais e na indústria aeronáutica.',
                    5: 'Semi-metal usado em vidros especiais e em detergentes. Importante em eletrônica.',
                    6: 'Base da química orgânica e da vida. Forma diamante e grafite com propriedades distintas.',
                    7: 'Principal componente do ar (78%). Essencial para síntese de proteínas e fertilizantes.',
                    8: 'Essencial para respiração aeróbica e combustão. Componente da água.',
                    9: 'Não-metal mais reativo. Usado em pasta de dente e em refrigerantes.',
                    10: 'Gás nobre usado em lâmpadas e sinais de neon. Inerte em reações químicas.',
                    11: 'Metal alcalino reativo. Componente principal do sal de cozinha (NaCl).',
                    12: 'Metal presente em clorofila das plantas e ossos humanos. Importante para músculos.',
                    13: 'Metal leve e resistente. Terceiro elemento mais abundante na Terra. Usado em construção.',
                    14: 'Semi-metal componente do vidro e areia. Base de semicondutores em eletrônica.',
                    15: 'Não-metal essencial em ossos, DNA e proteínas. Usado em fertilizantes.',
                    16: 'Não-metal amarelo combustível. Usado em vulcanização de borracha e fósforos.',
                    17: 'Gás tóxico amarelo-esverdeado. Usado como desinfetante em água potável.',
                    18: 'Gás nobre mais abundante na atmosfera. Usado em vidros isolantes.',
                    19: 'Metal alcalino muito reativo. Essencial para função de células nervosas.',
                    20: 'Metal importante em ossos, dentes e estrutura celular. Essencial para contração muscular.',
                    21: 'Metal de transição usado em ligas aeroespaciais com excelente resistência ao calor.',
                    22: 'Metal de transição resistente e leve. Usado em implantes biomédicos e aviação.',
                    23: 'Metal de transição usado em ligas de aço de alta resistência.',
                    24: 'Metal de transição brilhante. Usado em revestimento protetor (cromo).',
                    25: 'Metal de transição essencial para processos biológicos. Usado em aços especiais.',
                    26: 'Metal de transição mais importante industrialmente. Componente da hemoglobina do sangue.',
                    27: 'Metal de transição usado em ligas e catalisadores químicos.',
                    28: 'Metal de transição resistente à corrosão. Usado em aço inoxidável.',
                    29: 'Metal de transição excelente condutor. Usado em fiação elétrica e moedas.',
                    30: 'Metal de transição protetor contra corrosão. Usado em galvanização de aço.',
                    31: 'Metal semicondutor usado em eletrônica e optoeletrônica.',
                    32: 'Semi-metal semicondutor essencial em processadores de computador.',
                    33: 'Semi-metal tóxico. Historicamente usado em venenos e pesticidas.',
                    34: 'Não-metal essencial para a glândula tiroide. Usado em eletrônica.',
                    35: 'Não-metal líquido tóxico à temperatura ambiente. Usado em desinfetantes.',
                    36: 'Gás nobre usado em lâmpadas de alta pressão e isolante de vidros especiais.',
                    37: 'Metal alcalino altamente reativo. Um dos elementos mais reativos.',
                    38: 'Metal alcalino-terroso que queima com chama vermelha. Usado em pirotecnia.',
                    39: 'Metal de transição usado em ligas resistentes ao calor.',
                    40: 'Metal de transição resistente à corrosão. Usado em reatores nucleares.',
                    41: 'Metal de transição usado em superligas para turbinas de aviões.',
                    42: 'Metal de transição usado em catalisadores e lubrificantes de alta temperatura.',
                    43: 'Metal de transição radioativo. Sintetizado artificialmente, não existe na natureza.',
                    44: 'Metal de transição raro muito resistente. Usado em catalisadores.',
                    45: 'Metal de transição raro usado em catalisadores automotivos.',
                    46: 'Metal de transição nobre raro. Usado em catalisadores e joias.',
                    47: 'Metal de transição precioso. Excelente condutor de eletricidade e calor.',
                    48: 'Metal de transição tóxico. Usado em baterias recarregáveis.',
                    49: 'Metal usado em painéis solares e displays LCD.',
                    50: 'Metal usado em ligas como bronze e lata (revestimento de latas).',
                    51: 'Semi-metal tóxico. Usado em retardadores de chama e semicondutores.',
                    52: 'Não-metal raro essencial para a tiroide. Usado em células de cádmio-telúrio.',
                    53: 'Não-metal essencial para saúde. Iodo é importante para glândula tiroide.',
                    54: 'Gás nobre raro. Usado em lâmpadas de alta pressão e anestésicos.',
                    55: 'Metal alcalino extremamente reativo. Um dos elementos mais reativos e explosivos.',
                    56: 'Metal alcalino-terroso que queima com chama verde. Usado em pirotecnia.',
                    57: 'Lantanídeo usado em lâmpadas fluorescentes e ímãs permanentes.',
                    72: 'Metal de transição resistente à corrosão. Usado em reatores nucleares.',
                    73: 'Metal de transição de altíssimo ponto de fusão. Usado em filamentos de lâmpadas.',
                    74: 'Metal de transição com maior ponto de fusão. Usado em filamentos e eletródios.',
                    75: 'Metal de transição raro. Usado em superligas para motores a jato.',
                    76: 'Metal de transição mais denso. Usado em ligas de alta densidade.',
                    77: 'Metal de transição nobre raro. Usado em catalisadores e eletrodos.',
                    78: 'Metal de transição precioso raro. Usado em joias e catalisadores.',
                    79: 'Metal de transição precioso amarelo. Símbolo de riqueza e usado em eletrônica.',
                    80: 'Metal líquido à temperatura ambiente. Tóxico, usado em termômetros antigos.',
                    81: 'Metal tóxico. Usado em vidros especiais e detectores de radiação.',
                    82: 'Metal denso e tóxico. Historicamente usado em munição e vidraçado.',
                    83: 'Metal usado em cosméticos e medicamentos contra indigestão.',
                    84: 'Não-metal altamente radioativo. Raro e perigoso.',
                    85: 'Halogênio raro e radioativo. Praticamente inexistente na natureza.',
                    86: 'Gás nobre radioativo perigoso. Produto de decaimento do urânio.',
                    87: 'Metal alcalino radioativo extremamente raro. Um dos mais reativos.',
                    88: 'Metal alcalino-terroso radioativo. Mais raro que ouro.',
                    89: 'Actinídeo radioativo. Primeiro elemento da série actinídea.',
                    92: 'Actinídeo radioativo. Combustível nuclear usado em reatores.',
                    90: 'Actinídeo radioativo. Usado historicamente em mantos de lâmpadas (tóxico).',
                    91: 'Actinídeo radioativo raro. Praticamente inexistente na natureza.',
                    93: 'Actinídeo radioativo sintetizado. Primeiro elemento mais pesado que urânio.',
                    94: 'Actinídeo radioativo perigoso. Usado em armas nucleares.',
                    95: 'Actinídeo radioativo sintetizado. Usado em detectores de fumaça.',
                    96: 'Actinídeo radioativo sintetizado artificialmente.',
                    97: 'Actinídeo radioativo sintetizado. Descoberto em 1949.',
                    98: 'Actinídeo radioativo sintetizado. Extremamente raro.',
                    99: 'Actinídeo radioativo sintetizado. Muito raro e tóxico.',
                    100: 'Actinídeo radioativo sintetizado artificialmente.',
                    101: 'Actinídeo radioativo sintetizado. Homenagem a Dmitri Mendeleyev.',
                    102: 'Actinídeo radioativo sintetizado. Nomeado por Prêmio Nobel.',
                    103: 'Actinídeo radioativo sintetizado. Último actinídeo.',
                    104: 'Metal sintético radioativo. Transurânico de vida curta.',
                    105: 'Metal sintético radioativo transurânico.',
                    106: 'Metal sintético radioativo transurânico.',
                    107: 'Metal sintético radioativo transurânico.',
                    108: 'Metal sintético radioativo transurânico.',
                    109: 'Metal sintético radioativo transurânico.',
                    110: 'Metal sintético radioativo transurânico.',
                    111: 'Metal sintético radioativo transurânico.',
                    112: 'Metal sintético radioativo transurânico.',
                    113: 'Metal sintético radioativo transurânico.',
                    114: 'Metal sintético radioativo transurânico.',
                    115: 'Metal sintético radioativo transurânico.',
                    116: 'Metal sintético radioativo transurânico.',
                    117: 'Halogênio sintético radioativo transurânico.',
                    118: 'Gás nobre sintético radioativo transurânico.'
                };
                
                const eletroneg = this.eletronegatividades[elem.numero];
                document.getElementById('element-details').innerHTML = `
                    <div class="element-detail-item"><span class="element-detail-label">Número Atômico:</span> ${elem.numero}</div>
                    <div class="element-detail-item"><span class="element-detail-label">Massa Atômica:</span> ${elem.massaAtomica.toFixed(3)}</div>
                    <div class="element-detail-item"><span class="element-detail-label">Tipo:</span> ${tipoMap[elem.tipo] || elem.tipo}</div>
                    <div class="element-detail-item"><span class="element-detail-label">Eletronegatividade:</span> ${eletroneg === null || eletroneg === undefined ? 'N/A' : eletroneg.toFixed(2)}</div>
                    <div class="element-detail-item" style="margin-top: 15px; border-top: 1px solid var(--borda-card); padding-top: 10px;"><span class="element-detail-label">Descrição:</span><br><span style="margin-top: 8px; display: block;">${descricoes[elem.numero] || 'Elemento sintético radioativo.'}</span></div>
                `;
                
                infoDiv.classList.add('show');
            },

            filtrarPorClasse(classe, elemento) {
                const todosLegendItems = document.querySelectorAll('#periodic-table-screen .legend-item');
                const todosElementos = document.querySelectorAll('#periodic-table-screen .element-btn');
                const filtroAtivo = elemento.classList.contains('active');

                // Remove filtro se clicou novamente no mesmo
                if (filtroAtivo) {
                    elemento.classList.remove('active');
                    todosElementos.forEach(el => {
                        el.classList.remove('desabilitado', 'destacado');
                    });
                    todosLegendItems.forEach(item => item.classList.remove('active'));
                } else {
                    // Remover classe active de todos
                    todosLegendItems.forEach(item => item.classList.remove('active'));
                    elemento.classList.add('active');

                    // Desabilitar todos os elementos
                    todosElementos.forEach(el => {
                        el.classList.add('desabilitado');
                    });

                    // Destacar apenas os da classe selecionada
                    document.querySelectorAll('#periodic-table-screen .element-btn.' + classe).forEach(el => {
                        el.classList.remove('desabilitado');
                        el.classList.add('destacado');
                    });
                }
            },

            filtrarPorEletronegatividade(faixa, elemento) {
                const todosLegendItems = document.querySelectorAll('#eletronegatividade-view .legend-item');
                const todosElementos = document.querySelectorAll('#eletronegatividade-view .element-btn');
                const filtroAtivo = elemento.classList.contains('active');

                const pertenceFaixa = valor => {
                    if (valor === null || valor === undefined) return false;
                    if (faixa === 'mais') return valor >= 3.8;
                    if (faixa === 'alto') return valor >= 3.2 && valor < 3.8;
                    if (faixa === 'medio') return valor >= 2.6 && valor < 3.2;
                    if (faixa === 'baixo') return valor >= 2.0 && valor < 2.6;
                    if (faixa === 'menor') return valor < 2.0;
                    return false;
                };

                if (filtroAtivo) {
                    elemento.classList.remove('active');
                    todosElementos.forEach(el => {
                        el.classList.remove('desabilitado', 'destacado');
                    });
                    todosLegendItems.forEach(item => item.classList.remove('active'));
                } else {
                    todosLegendItems.forEach(item => item.classList.remove('active'));
                    elemento.classList.add('active');

                    todosElementos.forEach(el => {
                        el.classList.add('desabilitado');
                        el.classList.remove('destacado');
                    });

                    todosElementos.forEach(el => {
                        const numero = Number(el.dataset.numero);
                        const valor = this.eletronegatividades[numero];
                        if (pertenceFaixa(valor)) {
                            el.classList.remove('desabilitado');
                            el.classList.add('destacado');
                        }
                    });
                }
            },

            fecharTabelaPeriodica() {
                document.getElementById('periodic-table-screen').style.display = 'none';
                document.getElementById('modal-overlay').style.display = 'none';
                document.getElementById('main-menu').style.display = 'block';
                // Resetar filtro ao fechar
                document.querySelectorAll('.legend-item').forEach(item => item.classList.remove('active'));
                document.querySelectorAll('.element-btn').forEach(el => {
                    el.classList.remove('desabilitado', 'destacado');
                });
            },

            // ============================================
            // SELETOR DE CONCEITOS (acesso livre pela tabela periódica)
            // ============================================
            _conceitoFaseSelecionada: null,
            _conceitoAuxSelecionado: null,

            abrirSeletorConceitos() {
                this._conceitoFaseSelecionada = null;
                this._conceitoAuxSelecionado = null;

                // Fechar a tela da tabela periódica (sem mostrar o menu principal)
                document.getElementById('periodic-table-screen').style.display = 'none';

                // Montar lista de fases
                const container = document.getElementById('seletor-fases-container');
                container.innerHTML = '';
                this.curriculo.forEach(modulo => {
                    const tituloEl = document.createElement('div');
                    tituloEl.className = 'seletor-modulo-titulo';
                    tituloEl.textContent = modulo.titulo;
                    container.appendChild(tituloEl);

                    const gridEl = document.createElement('div');
                    gridEl.className = 'seletor-fases-grid';

                    modulo.fases.forEach(fase => {
                        const conceitoId = fase.conceitoId || fase.id;
                        const temConceito = this.obterConceitoNivel(conceitoId)
                            || this.conceitos['nivel' + conceitoId];
                        if (!temConceito) return;

                        const btn = document.createElement('button');
                        btn.className = 'seletor-fase-btn';
                        btn.textContent = `${fase.tag} – ${fase.nome}`;
                        btn.dataset.nivelId = conceitoId;
                        btn.dataset.nivelNome = fase.nome;
                        btn.onclick = () => this.selecionarFaseConceito(conceitoId, fase.nome, btn);
                        gridEl.appendChild(btn);
                    });

                    container.appendChild(gridEl);
                });

                // Resetar auxiliar e esconder seção
                document.getElementById('seletor-auxiliar-section').style.display = 'none';
                document.getElementById('seletor-ver-btn').style.display = 'none';
                document.querySelectorAll('.seletor-aux-btn').forEach(b => b.classList.remove('selecionado'));

                document.getElementById('modal-overlay').style.display = 'block';
                document.getElementById('seletor-conceitos-screen').style.display = 'block';
            },

            selecionarFaseConceito(nivelId, nivelNome, btnEl) {
                this._conceitoFaseSelecionada = nivelId;
                this._conceitoAuxSelecionado = null;

                // Destacar botão selecionado
                document.querySelectorAll('.seletor-fase-btn').forEach(b => b.classList.remove('selecionada'));
                btnEl.classList.add('selecionada');

                // Mostrar seleção de auxiliar
                document.getElementById('seletor-auxiliar-section').style.display = 'block';
                document.getElementById('seletor-ver-btn').style.display = 'none';
                document.querySelectorAll('.seletor-aux-btn').forEach(b => b.classList.remove('selecionado'));

                // Scroll suave até a seção de auxiliar
                document.getElementById('seletor-auxiliar-section').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            },

            selecionarAuxConceito(auxiliar) {
                if (!this._conceitoFaseSelecionada) return;
                this._conceitoAuxSelecionado = auxiliar;

                const mapa = { professor: 'saux-professor', assistente: 'saux-assistente', conselheiro: 'saux-conselheiro' };
                document.querySelectorAll('.seletor-aux-btn').forEach(b => b.classList.remove('selecionado'));
                document.getElementById(mapa[auxiliar]).classList.add('selecionado');
                document.getElementById('seletor-ver-btn').style.display = 'block';
            },

            verConceitoLivre() {
                if (!this._conceitoFaseSelecionada || !this._conceitoAuxSelecionado) return;

                const nivelConceitos = this.obterConceitoNivel(this._conceitoFaseSelecionada)
                    || this.conceitos['nivel' + this._conceitoFaseSelecionada];
                if (!nivelConceitos) return;
                const conteudo = nivelConceitos[this._conceitoAuxSelecionado];
                if (!conteudo) return;

                // Buscar nome da fase
                let nomeFase = '';
                this.curriculo.forEach(modulo => {
                    modulo.fases.forEach(fase => {
                        const conceitoId = fase.conceitoId || fase.id;
                        if (conceitoId === this._conceitoFaseSelecionada) nomeFase = `${fase.tag} – ${fase.nome}`;
                    });
                });

                const nomeAuxiliar = {
                    professor: '🧑‍🏫 Prof. Químico',
                    assistente: '🔬 Assistente Lab',
                    conselheiro: '⚛️ Cons. Atômico'
                };

                document.getElementById('conceito-livre-titulo').textContent = nomeFase;
                document.getElementById('conceito-livre-auxiliar-nome').textContent = `Explicação por: ${nomeAuxiliar[this._conceitoAuxSelecionado]}`;
                document.getElementById('conceito-livre-conteudo').innerHTML = conteudo;

                // Esconder seletor, mostrar conceito livre
                document.getElementById('seletor-conceitos-screen').style.display = 'none';
                document.getElementById('conceito-livre-box').style.display = 'block';
            },

            fecharConceitoLivre() {
                document.getElementById('conceito-livre-box').style.display = 'none';
                // Voltar ao seletor
                document.getElementById('seletor-conceitos-screen').style.display = 'block';
            },

            fecharSeletorConceitos() {
                document.getElementById('seletor-conceitos-screen').style.display = 'none';
                document.getElementById('modal-overlay').style.display = 'none';
                // Reabrir a tabela periódica
                document.getElementById('periodic-table-screen').style.display = 'block';
            },

            abrirPanorama() {
                this.ocultarTodasAsTelas();

    const panorama = document.getElementById('levels-screen');

    if (panorama) {
        panorama.style.display = 'block';
    }
                const perfil = this.contaPadrao || this.obterPerfilPadrao();
                const roadmapContent = document.getElementById('roadmap-content');
                if (roadmapContent) roadmapContent.innerHTML = '';
                const mainMenu = document.getElementById('main-menu');
                if (mainMenu) mainMenu.style.display = 'none';
                const statsScreen = document.getElementById('stats-screen');
                if (statsScreen) statsScreen.style.display = 'none';
                const overlay = document.getElementById('modal-overlay');
                if (overlay) overlay.style.display = 'none';

                this.curriculo.forEach(cap => {
                    if (roadmapContent) roadmapContent.innerHTML += `<div class="chapter-header"><h2>${cap.titulo}</h2></div>`;
                    cap.fases.forEach(fase => {
                        const temPerguntas = Number.isInteger(fase.id);
                        const isLocked = !temPerguntas || (fase.tag !== '1.1' && fase.id !== 14 && fase.ordem > perfil.nivelMaximo);
                        const nodeClass = "roadmap-node " + (isLocked
                            ? "locked"
                            : (fase.tag === '1.1'
                                ? "unlocked current"
                                : (fase.ordem === perfil.nivelMaximo ? "unlocked current" : "unlocked completed")));
                        if (roadmapContent) {
                            const atributosInteracao = isLocked
                                ? 'role="group" aria-disabled="true" tabindex="-1"'
                                : `role="button" tabindex="0" onclick="app.iniciarNivel(${fase.id}, '${fase.tag}', ${fase.ordem || 'null'})" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault(); app.iniciarNivel(${fase.id}, '${fase.tag}', ${fase.ordem || 'null'});}"`;
                            const status = temPerguntas ? '' : '<small class="roadmap-unavailable">libere concluindo a fase anterior</small>';
                            roadmapContent.innerHTML += `<div class="${nodeClass}"><div class="level-card" ${atributosInteracao}><div class="level-title">${fase.tag} - ${fase.nome}</div>${status}</div></div>`;
                        }
                    });
                });
                const levelsScreen = document.getElementById('levels-screen');
                if (levelsScreen) levelsScreen.style.display = 'block';
                this.renderizarMinigamesRoadmap();
            },

            iniciarFaseAtividade(atividadeId) {
                const atividade = this.salaAtividades.find(item => item.id === atividadeId);
                if (!atividade || atividade.tipo !== 'fase' || this.salaAtual?.ownerUid === this.firebaseUid) return;
                if (atividade.minhaConclusao || atividade.conclusoes?.some(conclusao => conclusao.uid === this.firebaseUid)) return;
                const fase = this.curriculo.flatMap(capitulo => capitulo.fases).find(item => item.id === atividade.faseId);
                if (!fase) return;

                this.atividadeEmAndamento = {
                    salaId: this.salaAtual.id,
                    atividadeId,
                    faseId: fase.id
                };
                document.getElementById('rooms-screen').style.display = 'none';
                this.iniciarNivel(fase.id, fase.tag, fase.ordem);
            },

            async voltarParaSalaAtividade() {
                const salaId = this.atividadeEmAndamento?.salaId || this.salaAtual?.id;
                if (!salaId) return;
                this.atividadeEmAndamento = null;
                this.ordemFaseAtual = null;
                this.ordemFasePendente = null;
                [
                    'levels-screen', 'stats-screen', 'conceito-box', 'question-box',
                    'game-hud', 'auxiliar-screen', 'final-warning-screen'
                ].forEach(id => {
                    const elemento = document.getElementById(id);
                    if (elemento) elemento.style.display = 'none';
                });
                document.getElementById('modal-overlay').style.display = 'none';
                document.getElementById('atividade-conclusao-feedback').style.display = 'none';
                document.getElementById('btn-result-menu').style.display = '';
                document.getElementById('btn-result-roadmap').style.display = '';
                document.getElementById('btn-result-sala').style.display = 'none';
                document.getElementById('rooms-screen').style.display = 'flex';
                try {
                    await this.abrirSala(salaId);
                } catch (error) {
                    console.error('Não foi possível retornar à sala da atividade:', error);
                    this.setStatusSala('A fase terminou, mas não foi possível retornar à sala.', true);
                }
            },

            iniciarNivel(id, tag, ordem) {
                if (!id) return console.warn('Erro: nível inválido.');
                if (id !== 14 && !this.bancoPerguntas) {
                    console.error('O banco de perguntas ainda não está disponível.');
                    return;
                }
                this.nivelPendente = id;
                this.tagPendente = tag;
                this.ordemFasePendente = Number.isInteger(ordem)
                    ? ordem
                    : this.curriculo.flatMap(capitulo => capitulo.fases).find(fase => fase.id === id)?.ordem || null;
                this.auxiliarSelecionado = null;
                
                const overlay = document.getElementById('modal-overlay');
                const finalWarningScreen = document.getElementById('final-warning-screen');
                const btnIniciarFinal = document.getElementById('btn-iniciar-final');
                const btnConfirmarAuxiliar = document.getElementById('btn-confirmar-auxiliar');
                const auxiliarScreen = document.getElementById('auxiliar-screen');

                if (id === 14) {
                    if (overlay) overlay.style.display = 'block';
                    if (finalWarningScreen) finalWarningScreen.style.display = 'block';
                    if (btnIniciarFinal) btnIniciarFinal.onclick = () => this.confirmarFinal();
                    return;
                }
                
                document.querySelectorAll('.auxiliar-card').forEach(c => c.classList.remove('selecionado'));
                if (btnConfirmarAuxiliar) btnConfirmarAuxiliar.style.display = 'none';
                if (overlay) overlay.style.display = 'block';
                if (auxiliarScreen) auxiliarScreen.style.display = 'block';
            },

            confirmarFinal() {
                if (!this.nivelPendente || !this.tagPendente) return console.warn('Erro: Nível não foi selecionado corretamente.');
                
                document.getElementById('final-warning-screen').style.display = 'none';
                document.getElementById('main-menu').style.display = 'none';
                document.getElementById('levels-screen').style.display = 'none';
                this.gameState.nivelAtual = this.nivelPendente;
                this.ordemFaseAtual = this.ordemFasePendente;
                this.gameState.acertos = 0;
                this.gameState.dicasUsadas = 0;
                this.gameState.pontuacaoAtual = 0;
                document.getElementById('nivel-tag').textContent = this.tagPendente;
                this.perguntaAtualIdx = 0;
                this.passarParaPerguntas(); // Pula direto para perguntas (sem mostrar conceito)
            },

            selecionarAuxiliar(nome) {
                const mapa = { professor: 'card-prof', assistente: 'card-lab', conselheiro: 'card-atom' };
                if (!mapa[nome]) return console.warn('Erro: Auxiliar não encontrado.');
                
                this.auxiliarSelecionado = nome;
                document.querySelectorAll('.auxiliar-card').forEach(c => c.classList.remove('selecionado'));
                document.getElementById(mapa[nome]).classList.add('selecionado');
                document.getElementById('btn-confirmar-auxiliar').style.display = 'inline-block';
            },

            confirmarAuxiliar() {
                if (!this.auxiliarSelecionado) return console.warn('Selecione um auxiliar antes de continuar.');
                if (!this.nivelPendente || !this.tagPendente) return console.warn('Erro: Nível não foi selecionado corretamente.');
                
                document.getElementById('auxiliar-screen').style.display = 'none';
                document.getElementById('main-menu').style.display = 'none';
                document.getElementById('levels-screen').style.display = 'none';
                this.gameState.nivelAtual = this.nivelPendente;
                this.ordemFaseAtual = this.ordemFasePendente;
                this.gameState.acertos = 0;
                this.gameState.dicasUsadas = 0;
                this.gameState.pontuacaoAtual = 0;
                document.getElementById('nivel-tag').textContent = this.tagPendente;
                this.perguntaAtualIdx = 0;
                this.mostrarConceito();
            },

            mostrarConceito() {
                const auxiliar = this.auxiliarSelecionado;
                const conceitoAtual = this.obterConceitoNivel(this.gameState.nivelAtual);
                const nivelConceitos = conceitoAtual || this.conceitos['nivel' + this.gameState.nivelAtual];
                if (!nivelConceitos) return this.passarParaPerguntas();
                const conteudo = nivelConceitos[auxiliar];
                if (!conteudo) return this.passarParaPerguntas();
                
                const nomeAuxiliar = {
                    professor: 'Prof. Químico',
                    assistente: 'Assistente Lab',
                    conselheiro: 'Cons. Atômico'
                };
                
                document.getElementById('conceito-auxiliar-nome').textContent = `Explicação por: ${nomeAuxiliar[auxiliar]}`;
                document.getElementById('conceito-conteudo').innerHTML = conteudo;
                this.atualizarInterfaceDificuldade();
                document.getElementById('modal-overlay').style.display = 'block';
                document.getElementById('conceito-box').style.display = 'block';
            },

            passarParaPerguntas() {
                document.getElementById('conceito-box').style.display = 'none';
                document.getElementById('game-hud').style.display = 'block';
                this.mostrarPergunta();
            },

            mostrarPergunta() {
                const lista = this.obterPerguntasNivel(this.gameState.nivelAtual);
                if (!lista || this.perguntaAtualIdx >= lista.length) return this.finalizar();
                
                const q = lista[this.perguntaAtualIdx];
                if (!q) return this.finalizar();
                
                const questionBox = document.getElementById('question-box');
                const questionTitle = document.getElementById('question-title');
                const questionText = document.getElementById('question-text');
                const feedback = document.getElementById('feedback');
                const btnProxima = document.getElementById('btn-proxima');
                const optionsList = document.getElementById('options-list');

                const nomeDificuldade = {
                    facil: 'Fácil',
                    medio: 'Médio',
                    dificil: 'Difícil',
                    vestibular: 'Vestibular'
                }[this.obterDificuldadeSelecionada()];
                const indicadorDificuldade = this.gameState.nivelAtual === 14 ? '' : ` · ${nomeDificuldade}`;
                if (questionTitle) questionTitle.textContent = `Pergunta ${this.perguntaAtualIdx + 1}/${lista.length}${indicadorDificuldade}`;
                if (questionText) questionText.textContent = q.pergunta;
                if (feedback) feedback.style.display = 'none';
                if (btnProxima) btnProxima.style.display = 'none';
                if (questionBox) questionBox.classList.remove('shake-animation');
                
                const dicaDisplay = document.getElementById('dica-display');
                dicaDisplay.classList.remove('show');
                dicaDisplay.innerHTML = '';
                
                this.atualizarBotaoDica();
                
                if (this.contaPadrao) {
                    document.getElementById('total-points-hud').textContent = this.contaPadrao.pontuacaoTotal;
                }
                if (optionsList) {
                    optionsList.replaceChildren(...q.opcoes.map((opcao, indice) => {
                        const botao = document.createElement('button');
                        botao.className = 'option-btn';
                        botao.type = 'button';
                        botao.textContent = opcao;
                        botao.addEventListener('click', () => this.checar(indice, botao));
                        return botao;
                    }));
                }
                
                const overlay = document.getElementById('modal-overlay');
                if (overlay) overlay.style.display = 'block';
                if (questionBox) questionBox.style.display = 'block';
            },

            checar(idx, btn) {
                if (!btn) return console.warn('Erro: Botão de resposta não encontrado.');
                document.querySelectorAll('.option-btn').forEach(b => {
                    b.style.pointerEvents = 'none';
                    b.disabled = true;
                });
                const q = this.obterPerguntasNivel(this.gameState.nivelAtual)?.[this.perguntaAtualIdx];
                if (!q) return console.warn('Erro: Pergunta não encontrada.');
                
                const feedback = document.getElementById('feedback');
                const box = document.getElementById('question-box');
                feedback.classList.remove('pop-animation');
                box.classList.remove('shake-animation');
                void box.offsetWidth;
                feedback.style.display = 'block';

                const acertou = idx === q.resposta;
                if (acertou) {
                    this.gameState.acertos++;
                    const bonusAtivo = this.obterEstadoDobroPontos(this.contaPadrao).fasesRestantes > 0;
                    this.gameState.pontuacaoAtual += reduzirPontos(bonusAtivo ? 100 : 50);
                    feedback.innerHTML = " Absolutamente Correto!";
                    feedback.style.color = "#008833";
                    feedback.style.background = "rgba(0, 200, 80, 0.1)";
                    btn.style.background = '#00c850';
                    btn.style.color = 'white';
                    btn.style.borderColor = '#008833';
                    this.tocarSom('acerto');
                } else {
                    feedback.textContent = " Quase lá... " + q.explicacao;
                    feedback.style.color = "#cc0040";
                    feedback.style.background = "rgba(204, 0, 64, 0.1)";
                    box.classList.add('shake-animation');
                    btn.style.background = '#cc0040';
                    btn.style.color = 'white';
                    btn.style.borderColor = '#880022';
                    const botoes = document.querySelectorAll('.option-btn');
                    if (q.resposta < botoes.length) {
                        botoes[q.resposta].style.borderColor = '#00c850';
                        botoes[q.resposta].style.borderWidth = '3px';
                    }
                    this.tocarSom('erro');
                }
                
                void feedback.offsetWidth;
                feedback.classList.add('pop-animation');
                const acertosAtual = document.getElementById('acertos-atual');
                const pontuacaoAtual = document.getElementById('pontuacao-atual');
                const btnProxima = document.getElementById('btn-proxima');
                if (acertosAtual) acertosAtual.textContent = this.gameState.acertos;
                if (pontuacaoAtual) pontuacaoAtual.textContent = this.gameState.pontuacaoAtual;
                if (btnProxima) btnProxima.style.display = 'block';
            },

            proximaPergunta() {
                const btnProxima = document.getElementById('btn-proxima');
                if (btnProxima) btnProxima.style.display = 'none';
                this.perguntaAtualIdx++;
                this.mostrarPergunta();
            },

            usarDica() {
                const perfil = this.contaPadrao;
                const dicaDisplay = document.getElementById('dica-display');
                const dicasUsadas = this.gameState.dicasUsadas || 0;
                if (dicasUsadas >= 3) {
                    dicaDisplay.innerHTML = `<strong style="color: #cc0040;">⚠️ Limite de dicas</strong> Você já usou 3 dicas nesta fase.`;
                    dicaDisplay.classList.add('show');
                    return;
                }

                const dicasCompradas = this.obterDicasCompradas(perfil);
                const usarDicaComprada = dicasCompradas > 0;
                if (!usarDicaComprada && perfil.pontuacaoTotal < this.gameState.CUSTO_DICA) {
                    dicaDisplay.innerHTML = `<strong style="color: #cc0040;">⚠️ Pontos insuficientes</strong> Você precisa de ${this.gameState.CUSTO_DICA} pontos. Você tem ${perfil.pontuacaoTotal}.`;
                    dicaDisplay.classList.add('show');
                    return;
                }

                const q = this.obterPerguntasNivel(this.gameState.nivelAtual)?.[this.perguntaAtualIdx];
                if (!q) {
                    dicaDisplay.innerHTML = `<strong style="color: #cc0040;">❌ Erro</strong> Erro ao recuperar pergunta.`;
                    dicaDisplay.classList.add('show');
                    return;
                }

                if (usarDicaComprada) {
                    perfil.dicasCompradas--;
                } else {
                    perfil.pontuacaoTotal -= this.gameState.CUSTO_DICA;
                    this.gameState.pontuacaoAtual -= this.gameState.CUSTO_DICA;
                }
                this.gameState.dicasUsadas++;

                const custoTexto = usarDicaComprada ? `Dica comprada utilizada | Restam ${perfil.dicasCompradas}` : `-${this.gameState.CUSTO_DICA} pts`;
                dicaDisplay.innerHTML = `<strong style="color: var(--cor-principal);">💡 Dica:</strong> <span style="color: var(--cor-texto);">${q.dica || "Pense melhor!"}</span><br><small style="color: var(--cor-texto-secundario);">${custoTexto} | Saldo: ${perfil.pontuacaoTotal} pts</small>`;
                dicaDisplay.classList.add('show');

                this.salvarDados(`usuario_${this.usuarioAtual}`, perfil);
                this.atualizarCardPacoteDicas();
                this.atualizarBotaoDica();

                document.getElementById('pontuacao-atual').textContent = this.gameState.pontuacaoAtual;
                document.getElementById('total-points-hud').textContent = perfil.pontuacaoTotal;
            },

            async finalizar() {
                const perfil = this.contaPadrao;
                if (!perfil.badges) perfil.badges = [];
                if (!perfil.historico) perfil.historico = [];

                const pontosGanhos = this.gameState.pontuacaoAtual;
                const bonus = this.obterEstadoDobroPontos(perfil);
                const bonusConsumido = bonus.fasesRestantes > 0;
                if (bonusConsumido) bonus.fasesRestantes--;
                const bonusExpirou = bonusConsumido && bonus.fasesRestantes === 0;
                perfil.pontuacaoTotal += pontosGanhos;
                if (this.gameState.acertos >= 3 && this.ordemFaseAtual === Number(perfil.nivelMaximo)) {
                    perfil.nivelMaximo++;
                }
                
                const data = new Date().toLocaleDateString('pt-BR') + " às " + new Date().toLocaleTimeString('pt-BR').substring(0, 5);
                perfil.historico.push({
                    fase: this.gameState.nivelAtual,
                    data: data,
                    acertos: this.gameState.acertos,
                    pontos: pontosGanhos,
                    dicasUsadas: this.gameState.dicasUsadas,
                    dificuldade: this.gameState.nivelAtual === 14 ? 'final' : this.obterDificuldadeSelecionada()
                });

                let ganhouBadge = false;
                let pontosBadgeConquista = 0;
                const checarBadge = (nome, icone, desc) => {
                    if(!perfil.badges.find(b => b.nome === nome)) {
                        const meta = this.obterBadgeMeta(nome);
                        const pontosExtras = reduzirPontos(meta.pontos || 0);
                        perfil.badges.push({ nome, icone, descricao: desc, pontos: pontosExtras });
                        if (pontosExtras) {
                            perfil.pontuacaoTotal += pontosExtras;
                            pontosBadgeConquista += pontosExtras;
                        }
                        ganhouBadge = true;
                    }
                };

                // ========== BADGES FINAIS ESPECIAIS ==========
                if(this.gameState.nivelAtual === 14 && this.gameState.acertos >= 6) {
                    checarBadge("Campeão do Breaking Game", "🎮", "Complete o desafio final com 60% ou mais de acerto!");
                }
                if(this.gameState.nivelAtual === 14 && this.gameState.acertos === 10) {
                    checarBadge("Mestre Supremo", "👨‍🎓", "Gabarite a prova final - você é um verdadeiro Doutor em Química!");
                }

                // ========== BADGES ORIGINAIS ==========
                if(this.gameState.acertos === 5) checarBadge("Perfeição Química", "🏆", "Gabarite todas as perguntas em uma única fase!");
                if(this.gameState.nivelAtual === 1 && this.gameState.acertos >= 3) checarBadge("Primeiros Passos", "👶", "Conclua a sua primeira fase com pontuação mínima.");
                if(this.gameState.dicasUsadas === 0 && this.gameState.acertos >= 3) checarBadge("Independente", "💪", "Complete uma fase sem usar nenhuma dica!");
                if(perfil.pontuacaoTotal >= 125) checarBadge("Mente Brilhante", "⭐", "Acumule um total de 125 pontos em sua jornada.");

                // ========== 10 NOVAS BADGES POR DIFICULDADE ==========
                if (this.moduloConcluido(2)) {
                    checarBadge("Mestre da Química Básica", "📚", "Conclua as fases jogáveis do Módulo 2: Química básica.");
                }
                if (this.moduloConcluido(3)) {
                    checarBadge("Sábio Físico-Químico", "🔬", "Conclua as fases jogáveis do Módulo 3: Físico-química.");
                }
                if (this.moduloConcluido(4)) {
                    checarBadge("Gênio da Química Orgânica", "🧪", "Conclua as fases jogáveis do Módulo 4: Química orgânica.");
                }
                
                // Consecutivas com boas notas
                if(this.gameState.acertos >= 4 && this.gameState.nivelAtual >= 5) checarBadge("Aprendiz Consistente", "📈", "Complete 5 fases seguidas com 4 ou mais acertos!");
                
                // Alto desempenho geral
                if(perfil.pontuacaoTotal >= 250) checarBadge("Lenda Viva", "👑", "Acumule um total de 250 pontos em sua jornada!");
                
                // Economia máxima de dicas
                const totalDicasUsadas = perfil.historico.reduce((sum, h) => sum + h.dicasUsadas, 0);
                if(totalDicasUsadas === 0 && perfil.nivelMaximo >= 5) checarBadge("Inteligência Pura", "🧠", "Complete 5 fases sem usar nenhuma dica!");
                
                // Rápido aprendizado
                if(this.gameState.nivelAtual >= 3 && this.gameState.acertos >= 3) checarBadge("Rápido Aprendiz", "⚡", "Avance para a 3ª fase com pontuação mínima!");
                
                // Superação de desafios
                if(this.gameState.nivelAtual >= 10 && this.gameState.acertos >= 3) checarBadge("Vencedor de Desafios", "🎯", "Complete a 10ª fase (Cinética Química)!");
                
                // Perfeição em nível alto
                if(this.gameState.acertos === 5 && this.gameState.nivelAtual >= 10) checarBadge("Químico Impecável", "✨", "Gabarite uma fase a partir do Módulo 2!");
                
                // Jornada Épica
                if(perfil.historico.length >= 10 && perfil.pontuacaoTotal >= 75) checarBadge("Jornada Épica", "🚀", "Complete 10 fases com desempenho consistente!");

                if (this.usuarioAtual) this.salvarDados(`usuario_${this.usuarioAtual}`, perfil);
                
                document.getElementById('conceito-box').style.display = 'none';
                document.getElementById('question-box').style.display = 'none';
                document.getElementById('modal-overlay').style.display = 'none';
                document.getElementById('game-hud').style.display = 'none';
                document.getElementById('final-score').textContent = pontosGanhos;
                
                // Ajustar porcentagem de acerto conforme o número de perguntas
                const totalPerguntas = this.gameState.nivelAtual === 14 ? 10 : 5;
                document.getElementById('acerto-pct').textContent = Math.round((this.gameState.acertos / totalPerguntas) * 100) + '%';

                const emAtividadeDeSala = Boolean(this.atividadeEmAndamento);
                const atividadeRegistrada = emAtividadeDeSala
                    ? await this.registrarConclusaoFaseAtividade(this.gameState.acertos, totalPerguntas)
                    : false;
                const feedbackAtividade = document.getElementById('atividade-conclusao-feedback');
                feedbackAtividade.style.display = emAtividadeDeSala ? 'block' : 'none';
                feedbackAtividade.textContent = emAtividadeDeSala
                    ? atividadeRegistrada
                        ? 'Conclusão registrada para o professor.'
                        : 'Não foi possível registrar a conclusão. Avise o professor.'
                    : '';
                document.getElementById('btn-result-menu').style.display = emAtividadeDeSala ? 'none' : '';
                document.getElementById('btn-result-roadmap').style.display = emAtividadeDeSala ? 'none' : '';
                document.getElementById('btn-result-sala').style.display = emAtividadeDeSala ? 'inline-block' : 'none';
                
                // Mensagem especial se completou o jogo (nível 14 com 60%+)
                const resultTitle = document.getElementById('result-title');
                if (this.gameState.nivelAtual === 14) {
                    if (this.gameState.acertos >= 6) {
                        resultTitle.textContent = '🎓 JOGO COMPLETO! Você venceu o Breaking Game!';
                        resultTitle.style.color = '#00c850';
                    } else {
                        resultTitle.textContent = '⚠️ Desafio Final - Pontuação Insuficiente';
                        resultTitle.style.color = '#ffc107';
                    }
                } else {
                    resultTitle.textContent = '🏆 Fase Concluída!';
                    resultTitle.style.color = '';
                }
                
                const avisoBadge = document.getElementById('badge-alert');
                if (avisoBadge) {
                    if (ganhouBadge) {
                        avisoBadge.textContent = pontosBadgeConquista > 0 ? `🎉 Nova badge desbloqueada! +${pontosBadgeConquista} pts` : '🎉 Nova badge desbloqueada! Verifique seu perfil.';
                        avisoBadge.style.display = 'block';
                    } else {
                        avisoBadge.style.display = 'none';
                    }
                }

                const avisoBonus = document.getElementById('bonus-alert');
                if (avisoBonus) {
                    if (bonusExpirou) {
                        avisoBonus.textContent = '⚡ Seu bônus de dobro de pontos acabou. Compre outro na loja para continuar dobrando seus pontos.';
                        avisoBonus.style.display = 'block';
                    } else if (bonusConsumido) {
                        avisoBonus.textContent = `⚡ Bônus de dobro de pontos ativo por mais ${bonus.fasesRestantes} fase(s).`;
                        avisoBonus.style.display = 'block';
                    } else {
                        avisoBonus.style.display = 'none';
                    }
                }

                if (ganhouBadge) this.tocarSom('conquista');
                const venceuFase = this.gameState.nivelAtual === 14 ? this.gameState.acertos >= 6 : this.gameState.acertos >= 3;
                this.tocarSom(venceuFase ? 'vitoria' : 'derrota');
                document.getElementById('total-points-hud').textContent = perfil.pontuacaoTotal;

                document.getElementById('stats-screen').style.display = 'block';
            },

            fecharAuxiliarVoltarMapa() {
                if (this.atividadeEmAndamento) {
                    this.voltarParaSalaAtividade();
                    return;
                }
                document.getElementById('auxiliar-screen').style.display = 'none';
                document.getElementById('modal-overlay').style.display = 'none';
                this.auxiliarSelecionado = null;
                this.nivelPendente = null;
                this.tagPendente = null;
                this.ordemFasePendente = null;
                this.ordemFaseAtual = null;
                this.abrirPanorama();
            },

            fecharConceitoVoltarMapa() {
                if (this.atividadeEmAndamento) {
                    this.voltarParaSalaAtividade();
                    return;
                }
                document.getElementById('conceito-box').style.display = 'none';
                document.getElementById('modal-overlay').style.display = 'none';
                this.ordemFasePendente = null;
                this.ordemFaseAtual = null;
                this.abrirPanorama();
            },

            fecharDesafioFinalVoltarPanorama() {
                if (this.atividadeEmAndamento) {
                    this.voltarParaSalaAtividade();
                    return;
                }
                const finalWarningScreen = document.getElementById('final-warning-screen');
                const overlay = document.getElementById('modal-overlay');
                if (finalWarningScreen) finalWarningScreen.style.display = 'none';
                if (overlay) overlay.style.display = 'none';
                this.auxiliarSelecionado = null;
                this.nivelPendente = null;
                this.tagPendente = null;
                this.ordemFasePendente = null;
                this.ordemFaseAtual = null;
                this.abrirPanorama();
            },

            confirmarVoltarMapa() {
                if (confirm('Deseja sair da fase? Seu progresso nesta rodada será perdido.')) {
                    if (this.atividadeEmAndamento) {
                        this.voltarParaSalaAtividade();
                        return;
                    }
                    document.getElementById('question-box').style.display = 'none';
                    document.getElementById('modal-overlay').style.display = 'none';
                    document.getElementById('game-hud').style.display = 'none';
                    this.gameState.nivelAtual = null;
                    this.gameState.acertos = 0;
                    this.gameState.pontuacaoAtual = 0;
                    this.perguntaAtualIdx = 0;
                    this.ordemFasePendente = null;
                    this.ordemFaseAtual = null;
                    this.abrirPanorama();
                }
            },

            voltarAoMenu() { 
                this.ocultarTodasAsTelas();

    const menu = document.getElementById('main-menu');

    if (menu) {
        menu.style.display = 'block';
    }
                // Esconde as diversas telas de sobreposição e janelas específicas
                document.getElementById('levels-screen').style.display = 'none';
                document.getElementById('modal-overlay').style.display = 'none';
                document.getElementById('profile-screen').style.display = 'none';
                document.getElementById('final-warning-screen').style.display = 'none';
                
                // Garante que a tela da loja (shop-screen) seja ocultada/ajustada
                const shopScreen = document.getElementById('shop-screen');
                if (shopScreen) shopScreen.style.display = 'none';
                
                // Chama a função que recarrega/exibe o menu principal
                this.carregarMenuPrincipal(); 
                // Fecha a tela de resultados
    const resultsScreen = document.getElementById('stats-screen');

    if (resultsScreen) {
        resultsScreen.style.display = 'none';
    }

    // Fecha outras telas que possam estar abertas
    const rankingScreen = document.getElementById('ranking-screen');

    if (rankingScreen) {
        rankingScreen.style.display = 'none';
    }

    // Abre o menu principal
    const mainMenu = document.getElementById('main-menu');

    if (mainMenu) {
        mainMenu.style.display = 'block';
    }
            },

            trocarUsuario() { 
                if (this.usuarioAtual) {
                    this.salvarDados(`usuario_${this.usuarioAtual}`, this.contaPadrao);
                }
                location.reload(); 
            },

            alterarFonte(idFonte) {
                const item = this.obterItemPorId(idFonte);
                if (item && item.tipo === 'tema') {
                    console.warn('Use setTema para itens de tema.');
                    return;
                }
                if (item && !this.itemEstaComprado(idFonte)) {
                    console.warn('Você precisa comprar essa fonte na loja antes de usar.');
                    return;
                }
                document.body.setAttribute('data-font', idFonte);
                this.fonteSelecionada = idFonte;
                localStorage.setItem('fonte', idFonte);
                document.querySelectorAll('.font-btn').forEach(btn => {
                    btn.classList.remove('active');
                });
                document.querySelectorAll('#inventory-screen .inventory-item-card').forEach(card => {
                    card.classList.toggle('active', card.querySelector('.inventory-item-title')?.textContent === this.obterNomeTema(idFonte));
                });
                if (typeof this.renderInventario === 'function') {
                    this.renderInventario();
                }
            },

            carregarFonteSalva() {
                const fonteSalva = localStorage.getItem('fonte') || 'inter';
                this.alterarFonte(fonteSalva);
            }
        };

        if (typeof window !== 'undefined') {
            window.app = app;
            window.App = app;
        }
        if (typeof globalThis !== 'undefined') {
            globalThis.app = app;
        }

        app.inicializarSons();
        app.carregarConfiguracoesSalvas();

// --- ADIÇÃO PARA CARREGAMENTO E ACESSIBILIDADE VIA TECLADO ---
window.addEventListener('DOMContentLoaded', () => {
    app.observarVisibilidadeMenu();
    app.observarVisibilidadeLogo();
    app.observarVisibilidadePlayer();
    app.carregarPreferenciasAcessibilidade();
    observarSessaoInicial(usuarioFirebase => {
        if (usuarioFirebase) {
            app.carregarContaFirebase(usuarioFirebase).catch(error => {
                console.error('Não foi possível restaurar a sessão Firebase:', error);
                const status = document.getElementById('login-status');
                if (status) status.textContent = 'Não foi possível carregar sua conta. Verifique a conexão com o Firestore.';
            });
        }
    });
    // Carregar configurações salvas (tema, fonte, tamanho)
    if (app.carregarConfiguracoesSalvas) {
        app.carregarConfiguracoesSalvas();
    }

    // Modal overlay deve fechar ao clicar fora
    const overlay = document.getElementById('modal-overlay');
    if (overlay) {
        overlay.addEventListener('click', () => {
            app.fecharTudoComOverlay();
        });
    }
    const progress = document.getElementById('playlist-progress');
    if (progress) progress.addEventListener('input', event => app.ajustarProgressoPlaylist(event.target.value));
});

document.addEventListener('DOMContentLoaded', () => {
    const overlay = document.getElementById('modal-overlay');
    if (overlay) {
        overlay.addEventListener('click', () => {
            app.fecharTudoComOverlay();
        });
    }
});

document.addEventListener('keydown', (event) => {
    const focusableElements = 'button, [href], input, select, textarea, [tabindex]:not([tabindex=\"-1\"])';
    const elements = Array.from(document.querySelectorAll(focusableElements)).filter(el => {
        return !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
    });

    const currentIdx = elements.indexOf(document.activeElement);
    let nextIdx = -1;

    if (currentIdx === -1 && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
        elements[0]?.focus();
        return;
    }
    switch (event.key) {
        case 'ArrowDown':
        case 'ArrowRight':
            event.preventDefault();
            nextIdx = (currentIdx + 1) % elements.length;
            break;
        case 'ArrowUp':
        case 'ArrowLeft':
            event.preventDefault();
            nextIdx = (currentIdx - 1 + elements.length) % elements.length;
            break;
    }

    if (nextIdx !== -1) {
        elements[nextIdx]?.focus();
    }
});