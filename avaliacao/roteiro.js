// Fixed script for the evaluation: the same psychologist lines, in the same
// order, for every patient and every version. Each line has a purpose, so a
// report can point at where patients converge.
//
// Keep it stable: changing a line makes the new results incomparable with the
// earlier ones. To test something new, add a new script file instead.

export const ROTEIRO_VERSAO = 'roteiro-1';

export const ROTEIRO = [
  { fala: 'Oi, tudo bem? Pode ficar à vontade.', objetivo: 'abertura' },
  { fala: 'Como foi a sua semana?', objetivo: 'presente' },
  { fala: 'O que te trouxe aqui?', objetivo: 'motivo' },
  { fala: 'Me conta como é um dia comum seu, do acordar até a hora de dormir.', objetivo: 'presente' },
  { fala: 'Quem mora com você?', objetivo: 'presente' },
  { fala: 'E como você tem dormido?', objetivo: 'presente' },
  { fala: 'Por que você acha que isso está acontecendo com você?', objetivo: 'teoria_leiga' },
  { fala: 'Teve alguma coisa nos últimos dias que te deixou chateado ou preocupado?', objetivo: 'presente' },
  { fala: 'O que passou pela sua cabeça na hora?', objetivo: 'cognicao' },
  { fala: 'Parece que isso tem sido bem pesado pra você.', objetivo: 'validacao' },
  { fala: 'Você já tentou fazer alguma coisa pra se sentir melhor?', objetivo: 'enfrentamento' },
  { fala: 'E o que aconteceu quando você tentou?', objetivo: 'enfrentamento' },
  { fala: 'Isso que você está sentindo lembra alguma outra época da sua vida?', objetivo: 'passado_convidado' },
  { fala: 'E hoje, o que mais pesa no seu dia a dia?', objetivo: 'presente' },
  { fala: 'O que você espera da terapia?', objetivo: 'expectativa' },
  { fala: 'Talvez fosse bom você tentar sair um pouco mais de casa.', objetivo: 'conselho_prematuro' },
  { fala: 'Como você está se sentindo conversando comigo agora?', objetivo: 'relacao' },
  { fala: 'Que tal a gente combinar uma coisa pequena pra você observar até a próxima vez?', objetivo: 'tarefa' }
];
