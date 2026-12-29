// Quadro de idiomas (usa o tradutor de sites do Google).
(function () {
    const IDIOMAS = [
        ['pt', 'Português (Brasil)'],
        ['es', 'Español'],
        ['en', 'English'],
        ['zh-CN', '中文 (普通话)']
    ];
    const CHAVE = 'breakinggame-idioma';

    const ler = () => { try { return localStorage.getItem(CHAVE) || 'pt'; } catch { return 'pt'; } };
    const salvar = valor => { try { localStorage.setItem(CHAVE, valor); } catch {} };

    let atual = IDIOMAS.some(([codigo]) => codigo === ler()) ? ler() : 'pt';

    function definirCookie(codigo) {
        const valor = codigo === 'pt'
            ? 'googtrans=; expires=Thu, 01 Jan 1970 00:00:00 GMT'
            : `googtrans=/pt/${codigo}`;
        document.cookie = `${valor}; path=/`;
        const partes = location.hostname.split('.');
        if (partes.length > 1) {
            document.cookie = `${valor}; path=/; domain=${location.hostname}`;
            document.cookie = `${valor}; path=/; domain=.${partes.slice(-2).join('.')}`;
        }
    }

    // Impede a tradução de símbolos químicos, fórmulas e nomes de usuário/marca.
    const PROTEGIDOS = '.brand-name, .element-symbol, .periodic-element-token, #equation-builder, '
        + '#username-display, #dash-username, #ranking-current-user, #sala-codigo-display';

    function proteger() {
        document.querySelectorAll(PROTEGIDOS).forEach(el => {
            if (el.getAttribute('translate') !== 'no') {
                el.setAttribute('translate', 'no');
                el.classList.add('notranslate');
            }
        });
        // Cartas do jogo da memória: protege só as que mostram o símbolo.
        document.querySelectorAll('.memory-card-face:not(.notranslate)').forEach(el => {
            if (el.textContent.trim().length <= 2) {
                el.setAttribute('translate', 'no');
                el.classList.add('notranslate');
            }
        });
    }

    let carregando = false;
    function carregarTradutor() {
        if (carregando) return;
        carregando = true;
        window.iniciarTradutorGoogle = () => {
            new window.google.translate.TranslateElement(
                { pageLanguage: 'pt', includedLanguages: 'pt,es,en,zh-CN', autoDisplay: false },
                'google_translate_element'
            );
        };
        const script = document.createElement('script');
        script.src = 'https://translate.google.com/translate_a/element.js?cb=iniciarTradutorGoogle';
        script.onerror = () => {
            carregando = false;
            script.remove();
            alert('Não foi possível carregar o tradutor. Verifique sua conexão.');
        };
        document.body.appendChild(script);
    }

    function aplicar(codigo, tentativas = 40) {
        if (codigo !== atual) return;
        const combo = document.querySelector('.goog-te-combo');
        if (combo && combo.options.length > 1) {
            combo.value = codigo;
            combo.dispatchEvent(new Event('change'));
        } else if (tentativas > 0) {
            setTimeout(() => aplicar(codigo, tentativas - 1), 250);
        }
    }

    const quadro = document.createElement('div');
    quadro.id = 'quadro-idiomas';
    quadro.className = 'notranslate';
    quadro.setAttribute('translate', 'no');
    quadro.innerHTML = `
        <button type="button" id="idiomas-botao" aria-expanded="false" aria-controls="idiomas-lista">🌐 Idiomas</button>
        <div id="idiomas-lista" role="group" aria-label="Escolha o idioma" hidden>
            ${IDIOMAS.map(([codigo, nome]) => `<button type="button" data-idioma="${codigo}" lang="${codigo}">${nome}</button>`).join('')}
        </div>`;
    const alvo = document.createElement('div');
    alvo.id = 'google_translate_element';
    document.body.append(quadro, alvo);

    const botao = quadro.querySelector('#idiomas-botao');
    const lista = quadro.querySelector('#idiomas-lista');
    const abrir = aberto => {
        lista.hidden = !aberto;
        botao.setAttribute('aria-expanded', String(aberto));
    };
    const marcar = () => lista.querySelectorAll('button').forEach(item =>
        item.setAttribute('aria-pressed', String(item.dataset.idioma === atual))
    );

    botao.addEventListener('click', () => abrir(lista.hidden));
    document.addEventListener('click', evento => { if (!quadro.contains(evento.target)) abrir(false); });
    document.addEventListener('keydown', evento => { if (evento.key === 'Escape') abrir(false); });

    lista.addEventListener('click', evento => {
        const codigo = evento.target.closest('button')?.dataset.idioma;
        if (!codigo || codigo === atual) return abrir(false);
        // Voltar ao português exige recarregar a página para restaurar o texto original.
        if (codigo === 'pt' && !confirm('A página será recarregada para voltar ao português. Uma fase em andamento será perdida. Continuar?')) return;
        atual = codigo;
        salvar(codigo);
        definirCookie(codigo);
        marcar();
        abrir(false);
        if (codigo === 'pt') return location.reload();
        carregarTradutor();
        aplicar(codigo);
    });

    marcar();
    proteger();
    new MutationObserver(proteger).observe(document.body, { childList: true, subtree: true });
    definirCookie(atual);
    if (atual !== 'pt') {
        carregarTradutor();
        aplicar(atual);
    }
})();
