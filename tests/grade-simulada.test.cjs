// Grade simulada no formato documentado (docs/importacao-de-planilhas.md): passa pelo leitor de
// planilhas da tela e pelo fechamento, e compara cada aula com um cálculo independente, feito
// direto das linhas da planilha. Requer `npm run build`.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const XLSX = require('xlsx');
const { RelatorioService } = require('../dist/services/RelatorioService');
const { GradeHorario } = require('../dist/models/GradeHorario');

const MANHA = ['07:00-07:50','07:50-08:40','09:00-09:50','09:50-10:40','10:50-11:40','11:40-12:30'];
const TARDE = ['13:30-14:20','14:20-15:10','15:20-16:10','16:10-17:00'];
const DIAS = { 'segunda-feira':'2026-12-14', 'terça-feira':'2026-12-15', 'quarta-feira':'2026-12-16', 'quinta-feira':'2026-12-17', 'sexta-feira':'2026-12-18' };
const ENTRADAS = ['07:50','08:40','09:50','10:40','11:40','13:30','14:20','15:20','16:10'];
const SAIDAS = [...ENTRADAS, '17:00'];

// Horários de cada turma por dia: só manhã, só tarde, integral, tarde em alguns dias e turmas de
// sigla parecida com grades diferentes.
const TURMAS = {
  'EConInf-1PMA': () => MANHA,
  'ETecInf-1PMA': dia => dia === 'segunda-feira' ? [...MANHA, ...TARDE] : TARDE,
  'EConAdm-2PMB': () => [...MANHA, ...TARDE],
  'EConQui-3PMC': dia => ['segunda-feira','quarta-feira'].includes(dia) ? [...MANHA, ...TARDE] : MANHA,
  'EConPub-1PTA': () => TARDE,
  'EConACli-2PMD': dia => dia === 'segunda-feira' ? MANHA.slice(1) : MANHA
};
const linhas = Object.entries(TURMAS).flatMap(([TURMA, horarios], t) => Object.keys(DIAS).flatMap((dia, d) =>
  horarios(dia).map((HORAINICIALFINAL, h) => ({
    // Colunas fora de ordem e aulas duplas (a mesma disciplina em dois horários seguidos).
    SEMANA_EXTENSO: dia, HORAINICIALFINAL, DISCIPLINA: `M${t}${d}${Math.floor(h / 2)}`, TURMA, NOME_DESCIPLINA: `Disciplina ${t}${d}${h}`
  }))));

async function importar(formato) {
  global.window = { XLSX };
  const js = await import(pathToFileURL(path.join(__dirname, '../src/public/js/ImportadorCsv.js')));
  const aba = XLSX.utils.json_to_sheet([...linhas].reverse());
  const dados = formato === 'xlsx'
    ? XLSX.write({ SheetNames:['Grade'], Sheets:{ Grade: aba } }, { type:'buffer', bookType:'xlsx' })
    : Buffer.from(XLSX.utils.sheet_to_csv(aba, { FS:';' }), 'utf8');
  const texto = await js.lerArquivoPlanilha({ name:`grade.${formato}`, arrayBuffer: async () => new Uint8Array(dados).buffer });
  const { linhas: lidas, ausentes } = js.prepararImportacao(texto, js.ESQUEMAS_IMPORTACAO.gradeHorarios,
    ['turma','horaInicio','horaFim','dia','cod','disciplina'], js.normalizarLinhaGradeHorario);
  assert.deepEqual(ausentes, []);
  return lidas.map(({ __linha, ...campos }) => Object.assign(new GradeHorario(), campos));
}

// Movimentos possíveis num dia: uma entrada, uma saída, entrada e depois saída, saída e depois volta.
const cenarios = [
  ...ENTRADAS.map(e => [['entrada', e]]),
  ...SAIDAS.map(s => [['saida', s]]),
  ...ENTRADAS.flatMap(e => SAIDAS.filter(s => s > e).map(s => [['entrada', e], ['saida', s]])),
  ...SAIDAS.flatMap(s => ENTRADAS.filter(e => e > s).map(e => [['saida', s], ['entrada', e]]))
];
// Cálculo independente: trechos do dia em que o aluno esteve fora, por arquivo.
function esperado(movs, chamada, inicio) {
  const [[tipo, hora], segundo] = movs;
  // Dado contraditório (falta na chamada de quem saiu e voltou): a regra atual põe em atrasados as
  // aulas anteriores à volta que vêm da chamada. A falta em si conta de qualquer forma.
  if (chamada && tipo === 'saida' && segundo && inicio < hora) return 'atrasados';
  if (tipo === 'entrada') {
    if (inicio < hora) return 'atrasados';
    return segundo && inicio >= segundo[1] ? 'antecipados' : null;
  }
  if (inicio < hora) return chamada ? 'chamada' : null;
  return segundo && inicio >= segundo[1] ? null : 'antecipados';
}

for (const formato of ['xlsx', 'csv']) {
  test(`grade simulada (${formato}): faltas batem com a planilha em todas as turmas, dias e horários`, async () => {
    const grades = await importar(formato);
    assert.equal(grades.length, linhas.length);
    let conferidas = 0;
    for (const [dia, iso] of Object.entries(DIAS)) {
      const data = new Date(`${iso}T00:00:00Z`);
      const casos = Object.keys(TURMAS).flatMap(turma => cenarios.flatMap(movs => [true, false, null].map(chamada => ({ turma, movs, chamada }))))
        .map((caso, i) => ({ ...caso, matricula: String(10000000 + i) }));
      const alunos = casos.map(c => ({ idAluno:c.matricula, matricula:c.matricula, alunoNome:c.matricula, turma:c.turma, paiEmail:'', turmaInicioEm:new Date('2026-01-01T12:00:00Z'), historicoTurmas:[] }));
      const registros = casos.filter(c => c.chamada !== null).map(c => ({ idRegistro:c.matricula, matricula:c.matricula, alunoNome:c.matricula, turma:c.turma, codDisciplina:'GERAL', falta:c.chamada, situacao:'Normal', dia:data, ano:2026, auditoria:{ criadoEm:data, alteradoEm:null } }));
      const movimentos = casos.flatMap(c => c.movs.map(([tipo, horario]) => ({ matricula:c.matricula, nomeAluno:c.matricula, tipo, horario, data, motivo:'atraso' })));
      const f = await new RelatorioService(
        { findAll: async () => alunos, findAllDeleted: async () => [] },
        { findFaltasParaFechamento: async () => registros.filter(r => r.falta), findDoDia: async () => registros },
        { findAll: async () => movimentos }, { findAll: async () => grades }, {}, {}, { findAll: async () => [] }, { findAll: async () => [] }
      ).fechamentoDia(data);
      assert.deepEqual(f.turmasSemGrade, []);
      const previsto = { atrasados: [], antecipados: [], dia: [], geral: [] };
      for (const c of casos) {
        const aulas = linhas.filter(l => l.TURMA === c.turma && l.SEMANA_EXTENSO === dia)
          .map(l => ({ inicio: l.HORAINICIALFINAL.slice(0, 5), cod: l.DISCIPLINA }));
        const perdidas = aulas.map(a => ({ chave:`${c.matricula}|${a.inicio}|${a.cod}`, causa: esperado(c.movs, c.chamada, a.inicio) })).filter(p => p.causa);
        for (const { chave, causa } of perdidas) {
          previsto.geral.push(chave);
          if (previsto[causa]) previsto[causa].push(chave);
          if (perdidas.length === aulas.length) previsto.dia.push(chave);
        }
      }
      const obtido = { atrasados: f.aulasAtrasados, antecipados: f.aulasAntecipados, dia: f.aulasFaltasDia, geral: f.aulasGeral };
      for (const arquivo of Object.keys(previsto)) {
        assert.deepEqual(obtido[arquivo].map(l => `${l.matricula}|${l.horarioInicio}|${l.codDisciplina}`).sort(), previsto[arquivo].sort(), `${dia} ${arquivo}`);
      }
      conferidas += casos.length;
    }
    assert.equal(conferidas, Object.keys(DIAS).length * Object.keys(TURMAS).length * cenarios.length * 3);
  });
}
