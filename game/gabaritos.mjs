export function faseLiberaGabarito(historico, faseId, dificuldade, totalPerguntas) {
    if (!Array.isArray(historico) || !Number.isFinite(totalPerguntas) || totalPerguntas <= 0) return false;

    const dificuldadeRequerida = Number(faseId) === 14 ? 'final' : dificuldade;
    return historico.some(registro =>
        Number(registro.fase) === Number(faseId)
        && registro.dificuldade === dificuldadeRequerida
        && Number(registro.acertos) / totalPerguntas >= 0.8
    );
}
