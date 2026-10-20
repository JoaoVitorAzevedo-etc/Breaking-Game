import test from 'node:test';
import assert from 'node:assert/strict';
import { reduzirPontos } from '../game/pontuacao.mjs';

test('reduz recompensas em até quatro vezes e mantém pontos inteiros', () => {
    assert.equal(reduzirPontos(100), 25);
    assert.equal(reduzirPontos(50), 13);
    assert.equal(reduzirPontos(10), 3);
    assert.equal(reduzirPontos(0), 0);
});
