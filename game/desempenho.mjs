function obterAnoDoHistorico(historico) {
    const ultimoRegistro = historico.at(-1);
    const data = ultimoRegistro?.data;
    if (typeof data !== 'string') return null;

    const dataBrasileira = data.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
    if (dataBrasileira) return Number(dataBrasileira[3]);

    const dataIso = data.match(/^(\d{4})-\d{2}-\d{2}\b/);
    return dataIso ? Number(dataIso[1]) : null;
}

export function verificarViradaAnoDesempenho(perfil, agora = new Date()) {
    if (!perfil || typeof perfil !== 'object' || !(agora instanceof Date) || Number.isNaN(agora.getTime())) {
        return { limpo: false, atualizado: false };
    }

    const anoAtual = agora.getFullYear();
    const historico = Array.isArray(perfil.historico) ? perfil.historico : [];
    const anoSalvo = Number(perfil.anoHistoricoDesempenho);
    const anoReferencia = Number.isInteger(anoSalvo)
        ? anoSalvo
        : obterAnoDoHistorico(historico);
    const limpo = anoReferencia !== null && anoReferencia < anoAtual;
    const atualizado = perfil.anoHistoricoDesempenho !== anoAtual || limpo;

    if (limpo) perfil.historico = [];
    perfil.anoHistoricoDesempenho = anoAtual;

    return { limpo, atualizado };
}
