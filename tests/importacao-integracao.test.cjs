// Importações com um MongoDB isolado: a grade e a turma usadas nas faltas têm de ser as da última
// planilha enviada, mesmo com duas importações ao mesmo tempo ou uma interrompida.
// Requer `npm run build` e MONGOD_BINARY.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { ObjectId } = require('mongodb');
const carregar = nome => require(`../dist/${nome}`);

const DIA = new Date('2026-12-14T00:00:00Z'); // segunda-feira
const func = { idFuncionario: new ObjectId().toHexString(), email: 'teste@example.test', cargo: { nomeCargo: 'Processo Pedagógico' } };
// Horários da escola: aulas de 50 minutos, intervalos às 08:40, 10:40 e 15:10.
const MANHA = ['07:00-07:50','07:50-08:40','09:00-09:50','09:50-10:40','10:50-11:40','11:40-12:30'];
const TARDE = ['13:30-14:20','14:20-15:10','15:20-16:10','16:10-17:00'];
let mongo, banco, db, grades, alunos, relatorios, gradeDAO;

function aulas(turma, horarios) {
  const { GradeHorario } = carregar('models/GradeHorario');
  return horarios.map((h, i) => Object.assign(new GradeHorario(), {
    turma, dia: 'segunda', horaInicio: h.slice(0, 5), horaFim: h.slice(6), cod: `D${i}`, disciplina: `Disciplina ${i}`
  }));
}
function aluno(matricula, turma) {
  const { Aluno } = carregar('models/Aluno');
  return Object.assign(new Aluno(), { matricula, turma, alunoNome: `Aluno ${matricula}`, turmaInicioEm: new Date('2026-01-01T12:00:00Z') });
}
async function horarios(tipo, horario) {
  await db.collection('movimentacao').deleteMany({});
  await db.collection('movimentacao').insertOne({ nomeAluno: 'Aluno 1', matricula: '1', data: DIA, horario, tipo, motivo: 'atraso', auditoria: { deletadoEm: null } });
  const f = await relatorios.fechamentoDia(DIA);
  assert.deepEqual(f.turmasSemGrade, []);
  return f.aulasGeral.map(x => x.horarioInicio);
}

before(async () => {
  assert.ok(process.env.MONGOD_BINARY, 'Defina MONGOD_BINARY com o caminho do mongod.');
  const porta = await new Promise(resolve => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
  mongo = spawn(process.env.MONGOD_BINARY, ['--dbpath', mkdtempSync(path.join(os.tmpdir(), 'faltas-importacao-')), '--bind_ip', '127.0.0.1', '--port', String(porta), '--quiet'], { stdio: 'ignore' });
  const { MongoDatabase } = carregar('database/MongoDatabase');
  banco = new MongoDatabase({ uri: `mongodb://127.0.0.1:${porta}`, database: 'teste_importacao' });
  db = await banco.getDb();
  const dao = nome => new (carregar(`dao/${nome}`)[nome])(banco);
  gradeDAO = dao('GradeHorarioDAO');
  grades = new (carregar('services/GradeHorarioService').GradeHorarioService)(gradeDAO);
  alunos = new (carregar('services/AlunoService').AlunoService)(dao('AlunoDAO'));
  relatorios = new (carregar('services/RelatorioService').RelatorioService)(dao('AlunoDAO'), dao('RegistroDAO'), dao('MovimentacaoDAO'), gradeDAO, {}, {}, dao('DispensaDAO'), dao('AbonoDAO'));
  await alunos.substituirImportacao([aluno('1', '1A')], func);
});
after(async () => { await (await banco?.getClient())?.close(); mongo?.kill(); });

test('duas importações ao mesmo tempo: vale a última, sem perder a aula das 07:00 nem trazer a tarde', async () => {
  await grades.substituirImportacao(aulas('1A', MANHA), func);
  // Uma planilha antiga (sem 07:00 e com tarde) ainda está sendo gravada quando a correta é enviada.
  const antiga = grades.substituirImportacao(aulas('1A', [...MANHA, ...TARDE]).slice(1), func);
  const correta = grades.substituirImportacao(aulas('1A', MANHA), func);
  await Promise.all([antiga, correta]);
  assert.deepEqual(await horarios('entrada', '09:50'), ['07:00', '07:50', '09:00']);
  assert.deepEqual(await horarios('saida', '10:40'), ['10:50', '11:40']);
});

test('importação que falha no meio não deixa a grade antiga e a nova ativas juntas', async () => {
  await grades.substituirImportacao(aulas('1A', MANHA), func);
  const colecao = db.collection('gradeHorario');
  // O banco recusa a última aula da planilha nova.
  await db.command({ collMod: 'gradeHorario', validator: { horaInicio: { $ne: '16:10' } } });
  await assert.rejects(grades.substituirImportacao(aulas('1A', [...MANHA, ...TARDE]).slice(1), func));
  await db.command({ collMod: 'gradeHorario', validator: {} });
  assert.equal(await colecao.countDocuments({ 'auditoria.deletadoEm': null }), MANHA.length);
  assert.deepEqual(await horarios('saida', '10:40'), ['10:50', '11:40']);
});

test('matrícula repetida: todas as consultas usam o cadastro mais recente e a importação arquiva a cópia', async () => {
  await grades.substituirImportacao([...aulas('1A', MANHA), ...aulas('9Z', [...MANHA, ...TARDE])], func);
  const colecao = db.collection('aluno');
  const { _id, ...atual } = await colecao.findOne({ matricula: '1' });
  const copia = { ...atual, turma: '9Z', auditoria: { ...atual.auditoria, criadoEm: new Date('2026-02-01T12:00:00Z'), alteradoEm: null } };
  await colecao.insertOne(copia);
  assert.deepEqual(await horarios('saida', '10:40'), ['10:50', '11:40']);
  assert.equal((await alunos.findByMatricula('1')).turma, '1A');
  assert.equal((await alunos.findByTurma('9Z')).length, 0);
  await alunos.substituirImportacao([aluno('1', '1A')], func);
  assert.equal(await colecao.countDocuments({ matricula: '1', 'auditoria.deletadoEm': null }), 1);
  assert.deepEqual(await horarios('saida', '10:40'), ['10:50', '11:40']);
});

test('reimportar a mesma grade mantém os ids, atualiza a disciplina e a carga semanal', async () => {
  await grades.substituirImportacao(aulas('1A', MANHA), func);
  const antes = (await gradeDAO.findAll()).map(g => g.idGradeHorario).sort();
  const nova = aulas('1A', MANHA);
  nova[0].disciplina = 'Física';
  const r = await grades.substituirImportacao(nova, func);
  assert.deepEqual(r, { criadas: 0, atualizadas: 6, arquivadas: 0 });
  const depois = await gradeDAO.findAll();
  assert.deepEqual(depois.map(g => g.idGradeHorario).sort(), antes);
  assert.equal(depois.find(g => g.horaInicio === '07:00').disciplina, 'Física');
  assert.ok(depois.every(g => g.cargaHorariaSemanalMinutos === 50));
});
