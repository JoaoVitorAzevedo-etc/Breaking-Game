import test from 'node:test';
import assert from 'node:assert/strict';
import { verificarViradaAnoDesempenho } from '../game/desempenho.mjs';

test('limpa o histórico ao detectar uma virada de ano sem alterar pontos ou conquistas', () => {
    const perfil = {
        anoHistoricoDesempenho: 2025,
        historico: [{ fase: 1 }],
        pontuacaoTotal: 100,
        badges: [{ nome: 'Conquista' }]
    };

    assert.deepEqual(verificarViradaAnoDesempenho(perfil, new Date(2026, 0, 1)), {
        limpo: true,
        atualizado: true
    });
    assert.deepEqual(perfil.historico, []);
    assert.equal(perfil.anoHistoricoDesempenho, 2026);
    assert.equal(perfil.pontuacaoTotal, 100);
    assert.equal(perfil.badges.length, 1);
});

test('mantém o histórico quando a verificação ocorre no mesmo ano', () => {
    const perfil = {
        anoHistoricoDesempenho: 2026,
        historico: [{ fase: 1 }]
    };

    assert.deepEqual(verificarViradaAnoDesempenho(perfil, new Date(2026, 11, 31)), {
        limpo: false,
        atualizado: false
    });
    assert.equal(perfil.historico.length, 1);
});

test('migra históricos antigos sem marcador anual', () => {
    const perfil = {
        historico: [{ fase: 1, data: '31/12/2025 às 23:59' }]
    };

    assert.deepEqual(verificarViradaAnoDesempenho(perfil, new Date(2026, 0, 1)), {
        limpo: true,
        atualizado: true
    });
    assert.deepEqual(perfil.historico, []);
});
