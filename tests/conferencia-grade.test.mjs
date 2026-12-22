import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avisosDoFechamento, conferirGrade } from '../src/public/js/ConferenciaGrade.mjs';

const MANHA = ['07:00-07:50','07:50-08:40','09:00-09:50','09:50-10:40','10:50-11:40','11:40-12:30'];
const TARDE = ['13:30-14:20','14:20-15:10','15:20-16:10','16:10-17:00'];
const DIAS = ['segunda-feira','Terça-feira','quarta','quinta-feira','sexta-feira'];
const aulas = (turma, dias, horarios) => dias.flatMap(dia => horarios.map(h => ({ turma, dia, horaInicio: h.slice(0, 5), horaFim: h.slice(6) })));
const dia = (conferencia, turma, nome) => conferencia.turmas.find(t => t.turma === turma).dias.find(d => d.dia === nome);

test('grade completa não gera pendência e mostra em que dias há aula à tarde', () => {
  const c = conferirGrade([...aulas('1A', DIAS, MANHA), ...aulas('1B', DIAS, MANHA), ...aulas('1B', ['segunda'], TARDE)]);
  assert.ok(c.turmas.every(t => !t.pendente));
  assert.deepEqual(c.turmas.map(t => t.dias.filter(d => d.temTarde).map(d => d.dia)), [[], ['segunda']]);
});

test('aula das 07:00 que não veio na planilha é apontada, na conferência e no fechamento do dia', () => {
  const grades = [...aulas('1A', DIAS, MANHA).filter(a => !(a.dia === 'segunda-feira' && a.horaInicio === '07:00')), ...aulas('1B', DIAS, MANHA)];
  assert.deepEqual(dia(conferirGrade(grades), '1A', 'segunda').vazios, ['07:00']);
  assert.deepEqual(avisosDoFechamento(grades, ['1A', '1B'], '2026-12-14'), ['1A (segunda): sem aula às 07:00']);
  assert.deepEqual(avisosDoFechamento(grades, ['1A'], '2026-12-15'), []);
  assert.deepEqual(avisosDoFechamento(grades, ['1B'], '2026-12-14'), []);
});

test('horário que a turma nunca tem é apontado quando a maioria das turmas o usa', () => {
  const grades = [...aulas('1A', DIAS, MANHA.slice(1)), ...aulas('1B', DIAS, MANHA), ...aulas('1C', DIAS, MANHA)];
  assert.deepEqual(dia(conferirGrade(grades), '1A', 'quinta').vazios, ['07:00']);
});

test('aula longa cobre o horário do meio e turno sem aula não vira horário vazio', () => {
  const grades = [...aulas('1A', DIAS, ['07:00-08:40', ...MANHA.slice(2)]), ...aulas('1B', DIAS, [...MANHA, ...TARDE]), ...aulas('1C', DIAS, [...MANHA, ...TARDE])];
  const c = conferirGrade(grades);
  assert.ok(c.turmas.every(t => !t.pendente));
});

test('dia letivo sem nenhuma aula e turma de alunos sem grade são apontados', () => {
  const c = conferirGrade([...aulas('ETecInf-1A', DIAS.slice(1), MANHA)], ['EConInf-1A', 'EConQui-2B', 'EConQui-2B', '']);
  assert.equal(c.turmas[0].pendente, true);
  assert.deepEqual(dia(c, 'ETecInf-1A', 'segunda').aulas, []);
  assert.deepEqual(c.semGrade, ['EConQui-2B']);
  // Duas turmas de sigla parecida: não dá para saber qual vale, como no fechamento.
  assert.deepEqual(conferirGrade([...aulas('ETecInf-1A', DIAS, MANHA), ...aulas('Inf-1A', DIAS, MANHA)], ['EConInf-1A']).semGrade, ['EConInf-1A']);
});
