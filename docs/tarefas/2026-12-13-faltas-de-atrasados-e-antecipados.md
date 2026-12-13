# Faltas de quem chega atrasado ou sai mais cedo

## Skills e comandos invocados

`/aura-retomar-execucao:aura` (protocolo de tarefa complexa + diagnóstico de bugs + modo loop + graphify).

## O que foi pedido, item por item

1. "Para alguns que chegam atrasado ou saem mais cedo as faltas não estão sendo contadas certo, ex: aluno chegou 9:50 e
   as faltas contaram até 7:50." → ajustar a contagem.
2. Testar possíveis erros.
3. Deixar o programa completo.

## Objetivo

Para quem chega atrasado, contam falta todas as aulas que começaram antes da chegada; para quem sai mais cedo, todas as
aulas que começam a partir da saída. Igual no painel, nos CSVs do fechamento, nos relatórios por período e nos alertas.

## Restrições

Sem regra nova de gravação de movimentações (P-019 continua: não há excluir/corrigir). Não mudar o formato dos CSVs.

## Diagnóstico

- Banco local sem dados reais: o ciclo de teste foi um roteiro sobre `RelatorioService.fechamentoDia` e
  `frequenciaPorTurma` com uma grade 07:00, 07:50, 08:40, 09:50, 10:40, 11:30.
- Uma entrada só às 09:50 já contava certo (07:00, 07:50 e 08:40).
- **Vermelho:** entrada 07:50 + entrada 09:50 no mesmo dia → só a aula das 07:00 (a que termina 7:50), exatamente o relato.
  Entrada 08:40 + 09:50 → só até 07:50. Causa: `estadoNaAula` aplica cada movimento em ordem, então a primeira entrada
  já deixava o aluno presente, e a segunda era ignorada. Essas entradas duplas acontecem porque o horário da tela começa
  em 07:50 e fica mantido de um aluno para outro, e não há como apagar um registro errado (P-019).
- **Alertas:** em aula dupla da mesma disciplina (ex.: 07:50 e 08:40), só a primeira aula era olhada; quem saía às 08:40
  perdia a segunda aula, mas a falta não contava.

## Decisão

Entradas seguidas, sem saída entre elas: vale a mais tarde (quem já estava na escola não "entra" de novo). Saídas
seguidas: vale a mais cedo (comportamento que já existia). O motivo do CSV passa a vir do movimento que valeu.
Nos alertas, a disciplina conta uma falta no dia se o aluno perdeu qualquer aula dela (continua no máximo uma).

## Checklist

- [x] Ciclo de teste vermelho no caso do relato
- [x] Testes de regressão em `tests/fechamento.test.cjs` (3 vermelhos antes, 11/11 verdes depois)
- [x] Correção em `RelatorioService.estadoNaAula`, no motivo do CSV e na contagem dos alertas
- [x] Possíveis erros: 3000 combinações aleatórias de entradas e saídas (manhã e tarde, com e sem falta na chamada)
- [x] `tsc`, build, `npm test`, integração, e2e
- [x] Documentação (`fechamento-diario.md`, `alertas-de-faltas.md`, `testes.md`) e pendências (P-019, P-022, P-023)

## Estado

Concluído em 13/12/2026.

- Alertas: além das duas correções acima, a consulta só lia as presenças de quem teve **saída**; quem foi marcado
  presente e tinha entrada atrasada ficava sem as faltas no alerta, embora o CSV as contasse. Passa a ler as presenças
  de quem teve qualquer movimentação.
- Validação: `tsc` e build sem erro; `npm test` 22/22; fechamento, CSV e abonos 13/13; integração do fechamento 3/3;
  integração da API 17/17; e2e 99/99. Roteiro aleatório (`painel = CSV`, nenhuma aula repetida, nenhuma falta depois da
  chegada final, nenhuma presença depois da saída final ou antes da chegada): 0 problemas em 3000; o código antigo dava
  274.
- Não feito: o campo Horário da tela abrir em 07:50 (P-022, precisa de decisão) e o teste com os dados reais (P-023).
