/**
 * Conferência da grade de horários: o fechamento só marca falta em aula que está na grade, então
 * uma aula que não veio na planilha some dos CSVs sem erro. Aqui ficam as regras que apontam o que
 * conferir; elas não mudam a grade nem as faltas.
 */
export const DIAS_LETIVOS = ['segunda', 'terca', 'quarta', 'quinta', 'sexta'];
const NOMES_DOS_DIAS = { segunda: 'segunda', terca: 'terça', quarta: 'quarta', quinta: 'quinta', sexta: 'sexta', sabado: 'sábado', domingo: 'domingo' };
const DIAS = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];

const semAcento = valor => String(valor || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export const nomeDoDia = dia => NOMES_DOS_DIAS[dia] || dia;
/** `Terça-feira` e `terca` são o mesmo dia; a forma corrompida `Ter�a` também. */
export function normalizarDia(valor) {
  const texto = semAcento(String(valor || '').replace(/ter\uFFFDa/i, 'terça').replace(/s\uFFFDbado/i, 'sábado')).replace(/[^a-z]+/g, ' ').trim();
  return DIAS.find(dia => texto === dia || texto.startsWith(`${dia} `)) || texto;
}
/** Dia da semana de uma data `AAAA-MM-DD`, sem fuso. */
export const diaDaData = data => DIAS[new Date(`${data}T00:00:00Z`).getUTCDay()];
// As mesmas duas chaves do fechamento (RelatorioService): nome da turma e sigla legada equivalente.
const normalizarTurma = turma => semAcento(turma).replace(/[^a-z0-9]/g, '');
const siglaEquivalente = turma => normalizarTurma(turma).replace(/^(etec|econ)/, '');
const turnoDe = hora => hora < '13:00' ? 'manha' : hora < '18:00' ? 'tarde' : 'noite';

/**
 * Confere a grade ativa.
 *
 * Um horário vazio é um início de aula que falta num turno em que a turma tem aula naquele dia,
 * quando a própria turma o usa em outro dia ou quando a maioria das turmas o usa naquele turno.
 * `turmasDosAlunos` permite apontar as turmas que têm alunos e não têm grade.
 */
export function conferirGrade(grades, turmasDosAlunos = []) {
  const turmas = new Map();
  for (const aula of grades) {
    const chave = normalizarTurma(aula.turma);
    if (!turmas.has(chave)) turmas.set(chave, { turma: aula.turma, dias: new Map() });
    const { dias } = turmas.get(chave);
    const dia = normalizarDia(aula.dia);
    if (!dias.has(dia)) dias.set(dia, []);
    dias.get(dia).push({ inicio: aula.horaInicio, fim: aula.horaFim });
  }

  // Em quantos turnos de turma/dia cada horário aparece, para saber quais são os usuais da escola.
  const turnosComAula = {};
  const usos = new Map();
  for (const { dias } of turmas.values()) for (const aulas of dias.values()) {
    new Set(aulas.map(aula => turnoDe(aula.inicio))).forEach(turno => { turnosComAula[turno] = (turnosComAula[turno] || 0) + 1; });
    new Set(aulas.map(aula => aula.inicio)).forEach(inicio => usos.set(inicio, (usos.get(inicio) || 0) + 1));
  }
  const usuaisDaEscola = [...usos].filter(([inicio, total]) => total * 2 > turnosComAula[turnoDe(inicio)]).map(([inicio]) => inicio);

  const resultado = [...turmas.values()].map(({ turma, dias }) => {
    const usadosPelaTurma = [...dias.values()].flat().map(aula => aula.inicio);
    const esperados = [...new Set([...usuaisDaEscola, ...usadosPelaTurma])].sort();
    const diasConferidos = [...new Set([...DIAS_LETIVOS, ...dias.keys()])].map(dia => {
      const aulas = [...(dias.get(dia) || [])].sort((a, b) => a.inicio.localeCompare(b.inicio));
      const turnos = new Set(aulas.map(aula => turnoDe(aula.inicio)));
      const vazios = esperados.filter(inicio => turnos.has(turnoDe(inicio)) &&
        !aulas.some(aula => aula.inicio <= inicio && inicio < aula.fim));
      return { dia, aulas, vazios, temTarde: turnos.has('tarde') };
    });
    return {
      turma,
      dias: diasConferidos,
      pendente: diasConferidos.some(({ aulas, vazios }) => !aulas.length || vazios.length)
    };
  }).sort((a, b) => Number(b.pendente) - Number(a.pendente) || a.turma.localeCompare(b.turma, 'pt-BR', { numeric: true }));

  const semGrade = [...new Set(turmasDosAlunos.filter(Boolean))]
    .filter(turma => !encontrarTurma(resultado, turma))
    .sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));
  return { turmas: resultado, semGrade };
}

/** Turma da grade que o fechamento usa para um aluno: a de mesmo nome ou a única de sigla equivalente. */
function encontrarTurma(turmas, turma) {
  const exata = turmas.find(item => normalizarTurma(item.turma) === normalizarTurma(turma));
  if (exata) return exata;
  const equivalentes = turmas.filter(item => siglaEquivalente(item.turma) === siglaEquivalente(turma));
  return equivalentes.length === 1 ? equivalentes[0] : undefined;
}

/** Avisos das turmas de um fechamento: horários vazios no dia, que podem esconder faltas nos CSVs. */
export function avisosDoFechamento(grades, turmasDoDia, data) {
  const { turmas } = conferirGrade(grades);
  const dia = diaDaData(data);
  const encontradas = new Set(turmasDoDia.filter(Boolean).map(turma => encontrarTurma(turmas, turma)).filter(Boolean));
  return [...encontradas].flatMap(({ turma, dias }) => {
    const vazios = dias.find(item => item.dia === dia)?.vazios || [];
    return vazios.length ? [`${turma} (${nomeDoDia(dia)}): sem aula às ${vazios.join(', ')}`] : [];
  });
}
