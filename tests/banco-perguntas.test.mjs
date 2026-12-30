import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseQuestoesModulos } from '../banco-perguntas.mjs';

const arquivosModulos = [
    new URL('../modulos/questoes_quimica_modulo_1_breaking_game.md', import.meta.url),
    new URL('../modulos/questoes_quimica_modulo_2_breaking_game.md', import.meta.url)
];

test('usa o gabarito de cada fase e dificuldade dos módulos 1 e 2', () => {
    for (const arquivo of arquivosModulos) {
        const markdown = readFileSync(arquivo, 'utf8');
        const modulos = parseQuestoesModulos(markdown);
        let topicoAtual;
        let dificuldadeAtual;

        for (const linha of markdown.split(/\r?\n/)) {
            const topico = linha.match(/^## ([0-9]+\.[0-9]+)/);
            if (topico) {
                topicoAtual = topico[1];
                continue;
            }

            const dificuldade = linha.match(/^### (.+)$/);
            if (dificuldade) {
                dificuldadeAtual = dificuldade[1]
                    .normalize('NFD')
                    .replace(/[\u0300-\u036f]/g, '')
                    .toLowerCase();
                continue;
            }

            const gabarito = linha.match(/^\*\*Gabarito:\*\*\s*(.+)$/i);
            if (!gabarito) continue;

            const respostasEsperadas = Object.fromEntries(
                [...gabarito[1].matchAll(/(\d+)\s*-\s*([A-D])/gi)]
                    .map(([, numero, letra]) => [Number(numero), 'ABCD'.indexOf(letra.toUpperCase())])
            );
            const questoes = modulos[topicoAtual][dificuldadeAtual];

            assert.equal(questoes.length, Object.keys(respostasEsperadas).length, `${topicoAtual} ${dificuldadeAtual}`);
            questoes.forEach(questao => {
                assert.equal(
                    questao.resposta,
                    respostasEsperadas[questao.numero],
                    `${topicoAtual} ${dificuldadeAtual}, questão ${questao.numero}`
                );
            });
        }
    }
});

test('informa erro quando uma resposta do gabarito está ausente', () => {
    const markdown = `## 1.1 Tópico
### Fácil
**1.** Pergunta?
A) opção A
B) opção B
C) opção C
D) opção D

**Gabarito:** 2-B`;

    assert.throws(parseQuestoesModulos.bind(null, markdown), /Gabarito inválido ou ausente/);
});
