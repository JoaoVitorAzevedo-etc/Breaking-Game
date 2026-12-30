import test from 'node:test';
import assert from 'node:assert/strict';
import { faseLiberaGabarito } from '../game/gabaritos.mjs';

test('libera com 80% exatos e mantém bloqueado abaixo do mínimo', () => {
    const historico = [{ fase: 5, dificuldade: 'facil', acertos: 4 }];

    assert.equal(faseLiberaGabarito(historico, 5, 'facil', 5), true);
    assert.equal(faseLiberaGabarito([{ ...historico[0], acertos: 3 }], 5, 'facil', 5), false);
});

test('exige o resultado na mesma fase e dificuldade selecionadas', () => {
    const historico = [
        { fase: 5, dificuldade: 'facil', acertos: 5 },
        { fase: 1, dificuldade: 'medio', acertos: 5 }
    ];

    assert.equal(faseLiberaGabarito(historico, 5, 'medio', 5), false);
    assert.equal(faseLiberaGabarito(historico, 1, 'medio', 5), true);
});

test('trata o desafio final como dificuldade própria', () => {
    const historico = [{ fase: 14, dificuldade: 'final', acertos: 8 }];

    assert.equal(faseLiberaGabarito(historico, 14, 'facil', 10), true);
    assert.equal(faseLiberaGabarito([{ ...historico[0], acertos: 7 }], 14, 'facil', 10), false);
});
