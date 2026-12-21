const { test } = require('node:test');
const assert = require('node:assert/strict');
const { RelatorioService } = require('../dist/services/RelatorioService');

const dia = new Date('2026-11-16T00:00:00Z');
const aluno = { idAluno: 'aluno1', matricula: '100', alunoNome: 'Ana', turma: '1A', paiEmail: 'pai@example.test', turmaInicioEm: new Date('2026-01-01T12:00:00Z'), historicoTurmas: [] };
const registro = (falta = false, situacao = 'Normal') => ({ idRegistro:'1', matricula:'100', alunoNome:'Ana', turma:'1A', codDisciplina:'GERAL', falta, situacao, dia, ano:2026, auditoria: { criadoEm: dia, alteradoEm: null } });
const grade = ['07:00','07:50','08:40'].map((horaInicio,i) => ({ turma:'1A', dia:'segunda-feira', horaInicio, cod:`D${i}` }));
const movimento = (tipo, horario, motivo = 'atestado') => ({ matricula:'100', nomeAluno:'Ana', tipo, horario, data:dia, motivo });
function service(registros = [], movimentos = [], abonos = [], grades = grade, dispensas = []) {
  return new RelatorioService(
    { findAll: async () => [aluno], findAllDeleted: async () => [], findByTurmaNoPeriodo: async () => [aluno] },
    { findFaltasParaFechamento: async () => registros.filter(r => r.falta && r.situacao !== "Dispensada"), findDoDia: async () => registros },
    { findAll: async () => movimentos, findNoPeriodo: async () => movimentos },
    { findAll: async () => grades }, {}, {}, { findAll: async () => dispensas }, { findAll: async () => abonos }
  );
}
test('entrada e saída geram aulas parciais sem duplicação e preservam motivo', async () => {
  const entrada = movimento('entrada','07:50');
  const saida = movimento('saida','08:40','bilhete');
  const f = await service([registro(false)], [entrada, entrada, saida], [], [...grade, grade[0]]).fechamentoDia(dia);
  assert.deepEqual(f.aulasAtrasados.map(x => x.horarioInicio), ['07:00']);
  assert.deepEqual(f.aulasAntecipados.map(x => x.horarioInicio), ['08:40']);
  assert.equal(f.aulasGeral.length, 2);
  assert.equal(f.aulasAtrasados[0].motivo, 'atestado');
  assert.equal(f.aulasAntecipados[0].motivo, 'bilhete');
  assert.equal(f.aulasFaltasDia.length, 0);
});
test('abono aprovado cobre todo o dia mesmo sem chamada e inclui extremos do período', async () => {
  const abono = { matricula:'100', alunoNome:'Ana', turma:'1A', status:'Aprovado', dataInicio:dia, dataFim:dia };
  const f = await service([], [], [abono]).fechamentoDia(dia);
  assert.equal(f.aulasGeral.length, 3);
  assert.equal(f.aulasFaltasDia.length, 3);
  assert.equal(f.faltasDoDia.length, 1);
  const pendente = await service([], [], [{ ...abono, status:'Pendente' }]).fechamentoDia(dia);
  assert.equal(pendente.aulasGeral.length, 0);
});
test('faltas abonadas existentes entram no CSV e dispensas não entram', async () => {
  const f = await service([registro(true, 'Abonada')]).fechamentoDia(dia);
  assert.equal(f.aulasGeral.length, 3);
  assert.equal(f.aulasFaltasDia.length, 3);
  const d = await service([registro(true, 'Dispensada')]).fechamentoDia(dia);
  assert.equal(d.aulasGeral.length, 0);
});
test('painel e CSV classificam igual: quem chegou tarde é Atrasado, quem saiu e voltou não', async () => {
  const atrasado = service([registro(true)], [movimento('entrada','08:40')]);
  const fA = await atrasado.fechamentoDia(dia);
  assert.deepEqual(fA.aulasAtrasados.map(x => x.horarioInicio), ['07:00','07:50']);
  assert.equal((await atrasado.frequenciaPorTurma('1A', dia))[0].situacao, 'Atrasado');

  // Saiu às 07:50 e voltou às 08:40: a aula perdida é de saída (antecipados), não de atraso.
  const voltou = service([registro(false)], [movimento('saida','07:50'), movimento('entrada','08:40')]);
  const fV = await voltou.fechamentoDia(dia);
  assert.deepEqual(fV.aulasAntecipados.map(x => x.horarioInicio), ['07:50']);
  assert.equal(fV.aulasAtrasados.length, 0);
  assert.equal((await voltou.frequenciaPorTurma('1A', dia))[0].situacao, 'Ausente');

  const presente = service([registro(false)]);
  assert.equal((await presente.frequenciaPorTurma('1A', dia))[0].situacao, 'Presente');
  assert.equal((await presente.fechamentoDia(dia)).aulasGeral.length, 0);
});

test('turmas sem grade são sinalizadas em vez de gerar arquivo incompleto', async () => {
  const f = await service([registro(true)], [], [], []).fechamentoDia(dia);
  assert.deepEqual(f.turmasSemGrade, ['1A']);
});

test('abono aprovado prevalece no fechamento sobre dispensa de disciplina', async () => {
  const abono = { matricula:'100', alunoNome:'Ana', turma:'1A', status:'Aprovado', dataInicio:dia, dataFim:dia };
  const dispensa = { idAluno:'aluno1', cod:'D0', dia, dataFim:dia };
  const semAbono = await service([registro(true)], [], [], grade, [dispensa]).fechamentoDia(dia);
  assert.equal(semAbono.aulasGeral.length, 2);
  const abonado = await service([registro(true)], [], [abono], grade, [dispensa]).fechamentoDia(dia);
  assert.equal(abonado.aulasGeral.length, 3);
  assert.equal(abonado.aulasFaltasDia.length, 3);
});

// Grade de uma manhã inteira: as entradas e saídas da tela usam os horários de início das aulas.
const manha = ['07:00','07:50','08:40','09:50','10:40','11:30'].map((horaInicio,i) => ({ turma:'1A', dia:'segunda-feira', horaInicio, cod:`M${i}` }));
const horarios = linhas => linhas.map(x => x.horarioInicio);

test('quem chegou às 09:50 falta em todas as aulas anteriores, mesmo com entrada anterior gravada', async () => {
  const sozinha = await service([registro(true)], [movimento('entrada','09:50')], [], manha).fechamentoDia(dia);
  assert.deepEqual(horarios(sozinha.aulasAtrasados), ['07:00','07:50','08:40']);

  // Relato de 13/12/2026: entrada gravada às 07:50 (horário padrão da tela) e depois às 09:50.
  for (const anterior of ['07:50','08:40']) {
    const s = service([registro(true)], [movimento('entrada',anterior,'atraso'), movimento('entrada','09:50','bilhete')], [], manha);
    const f = await s.fechamentoDia(dia);
    assert.deepEqual(horarios(f.aulasAtrasados), ['07:00','07:50','08:40'], `entrada ${anterior} + 09:50`);
    assert.deepEqual(horarios(f.aulasGeral), ['07:00','07:50','08:40']);
    assert.ok(f.aulasAtrasados.every(x => x.motivo === 'bilhete'), 'o motivo vem da entrada que valeu');
    assert.equal((await s.frequenciaPorTurma('1A', dia))[0].situacao, 'Atrasado');
  }
});

test('saída antecipada conta todas as aulas a partir da saída, em qualquer ordem de gravação', async () => {
  const casos = [
    [movimento('saida','09:50')],
    [movimento('saida','09:50'), movimento('saida','10:40')],
    [movimento('saida','10:40'), movimento('saida','09:50')]
  ];
  for (const movs of casos) {
    const f = await service([registro(false)], movs, [], manha).fechamentoDia(dia);
    assert.deepEqual(horarios(f.aulasAntecipados), ['09:50','10:40','11:30']);
    assert.equal(f.aulasAtrasados.length, 0);
  }
});

test('chegou atrasado, saiu e voltou: cada trecho fora da escola conta no arquivo certo', async () => {
  const movs = [movimento('entrada','07:50'), movimento('saida','08:40'), movimento('entrada','10:40')];
  const f = await service([registro(true)], movs, [], manha).fechamentoDia(dia);
  assert.deepEqual(horarios(f.aulasAtrasados), ['07:00']);
  assert.deepEqual(horarios(f.aulasAntecipados), ['08:40','09:50']);
  assert.deepEqual(horarios(f.aulasGeral), ['07:00','08:40','09:50']);
});

function servicoDeAlertas(grades, movimentos, registros = [registro(false)]) {
  return new RelatorioService(
    { findAll: async () => [aluno] },
    // Como o banco: as faltas e, das presenças, só as das matrículas pedidas.
    { findFaltasOuDasMatriculasNoPeriodo: async (_i, _f, matriculas) => registros.filter(r => r.falta || matriculas.includes(r.matricula)) },
    { findNoPeriodo: async () => movimentos },
    { findAll: async () => grades },
    { findAll: async () => [{ cargaHorariaSemanalMinutos:100, limiteFaltas:1 }] },
    { sincronizar: async () => {} },
    { findAll: async () => [] },
    {}
  );
}
const pedagogico = { cargo: { nomeCargo: 'Processo Pedagógico' } };
const aulaDe = (cod, horaInicio) => ({ turma:'1A', dia:'segunda-feira', horaInicio, cod, disciplina:cod, cargaHorariaSemanalMinutos:100 });

test('alerta conta a falta da aula dupla quando o aluno sai no meio dela', async () => {
  const s = servicoDeAlertas([aulaDe('MAT','07:50'), aulaDe('MAT','08:40')], [movimento('saida','08:40')]);
  const { alertas } = await s.alertasFaltaBimestral(2026, 4, pedagogico);
  assert.deepEqual(alertas.map(a => [a.codDisciplina, a.totalFaltas]), [['MAT', 1]]);
});

test('alerta conta as aulas perdidas por quem foi marcado presente e tem entrada atrasada', async () => {
  const grades = [aulaDe('MAT','07:50'), aulaDe('MAT','08:40'), aulaDe('POR','09:50')];
  const s = servicoDeAlertas(grades, [movimento('entrada','09:50')]);
  const { alertas } = await s.alertasFaltaBimestral(2026, 4, pedagogico);
  assert.deepEqual(alertas.map(a => [a.codDisciplina, a.totalFaltas]), [['MAT', 1]]);
});

// Grade com os horários reais da escola: a terceira aula começa às 09:00, depois do intervalo.
const aulaNa = (turma, horaInicio, dia = 'segunda-feira') => ({ turma, dia, horaInicio, cod:`${turma}-${horaInicio}` });
const soManha = turma => ['07:00','07:50','09:00','09:50','10:50','11:40'].map(h => aulaNa(turma, h));
const manhaETarde = turma => [...soManha(turma), ...['13:30','14:20','15:20','16:10'].map(h => aulaNa(turma, h))];

test('chegada às 09:50 marca 07:00, 07:50 e 09:00, sem aula da tarde nem de outra turma', async () => {
  const f = await service([], [movimento('entrada','09:50')], [], [...soManha('1A'), ...manhaETarde('1B')]).fechamentoDia(dia);
  assert.deepEqual(horarios(f.aulasAtrasados), ['07:00','07:50','09:00']);
  assert.deepEqual(horarios(f.aulasGeral), ['07:00','07:50','09:00']);
  assert.ok(f.aulasGeral.every(x => x.codDisciplina.startsWith('1A-')));
});

function servicoDaTurma(dadosAluno, movimentos, grades) {
  const outro = { ...aluno, ...dadosAluno };
  return new RelatorioService(
    { findAll: async () => [outro], findAllDeleted: async () => [] },
    { findFaltasParaFechamento: async () => [], findDoDia: async () => [] },
    { findAll: async () => movimentos },
    { findAll: async () => grades }, {}, {}, { findAll: async () => [] }, { findAll: async () => [] }
  );
}

test('turma sem aula no dia não recebe as aulas da turma de sigla parecida', async () => {
  const grades = [aulaNa('EConInf-1A', '07:00', 'terça-feira'), ...manhaETarde('ETecInf-1A')];
  const f = await servicoDaTurma({ turma:'EConInf-1A' }, [movimento('saida','09:50')], grades).fechamentoDia(dia);
  assert.deepEqual(f.aulasGeral, []);
  assert.deepEqual(f.turmasSemGrade, ['EConInf-1A']);
});

test('sigla legada continua valendo quando há uma única turma correspondente', async () => {
  const f = await servicoDaTurma({ turma:'EConInf-1A' }, [movimento('entrada','07:50')], soManha('ETecInf-1A')).fechamentoDia(dia);
  assert.deepEqual(horarios(f.aulasAtrasados), ['07:00']);
});

test('fechamento de dia anterior à troca de turma usa a turma em que o aluno estava', async () => {
  const troca = new Date('2026-12-01T12:00:00Z');
  const dados = {
    turma:'2A', turmaInicioEm: troca,
    historicoTurmas: [{ turma:'1A', inicioEm: new Date('2026-01-01T12:00:00Z'), fimEm: troca, disponivelAte: new Date('2027-12-01T12:00:00Z') }]
  };
  const f = await servicoDaTurma(dados, [movimento('saida','11:40')], [...soManha('1A'), ...manhaETarde('2A')]).fechamentoDia(dia);
  assert.deepEqual(f.aulasAntecipados.map(x => x.codDisciplina), ['1A-11:40']);
  assert.equal(f.saidasAntecipadas[0].turma, '1A');
});
