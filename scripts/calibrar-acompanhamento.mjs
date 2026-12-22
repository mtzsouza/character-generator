// Reproduces the calibration table in the README: 12 weekly sessions per
// scenario, PHQ-9 at the start and at the end, change split by source.
//   node scripts/calibrar-acompanhamento.mjs [sorteios]
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const N = await import(root + 'symptomNetwork.js');
const C = await import(root + 'caseEngine.js');
const facets = ['N','E','O','A','C'].flatMap(d=>[1,2,3,4,5,6].map(i=>d+i));
const mk=(n,o,f,h='Nenhuma')=>({personality:Object.fromEntries(facets.map(x=>[x,x[0]==='N'?n:o])),functional:Object.fromEntries(['COG','MOB','SELF','REL','LIFE','SOC'].map(k=>[k,f])),hereditaryPsychopathologyTendencies:h,personalityDomains:{N:n,E:o,O:o,A:o,C:o},occupation:'Vendedor'});
const profiles = { media: mk(5,5,5), vulneravel: mk(6.5,4,4,'Transtornos depressivos'), grave: mk(8.5,2.5,2.5,'Transtornos depressivos') };
const scenarios = {
  boa:      { turns: 14, kinds: i => i%2 ? 'validacao_empatica' : 'questionamento_socratico', rapport: 80, task: true },
  alianca_fraca: { turns: 14, kinds: i => i%2 ? 'validacao_empatica' : 'questionamento_socratico', rapport: 30, task: true },
  so_tempo: { turns: 0, rapport: 50, task: false },
  prejudicial: { turns: 14, kinds: i => i%3 ? 'exploracao' : 'invalidacao', rapport: 25, task: false }
};
const SESSIONS = 12, SEEDS = Number(process.argv[2]) || 100;
for(const [pname, pt] of Object.entries(profiles)){
  const line = [];
  for(const [sname, sc] of Object.entries(scenarios)){
    let red = 0, phq0 = 0, phqEnd = 0, resp = 0, att = {sessao:0,tarefa:0,eventos:0,tempoEAcaso:0};
    for(let seed = 1; seed <= SEEDS; seed++){
      const { network, state } = N.createNetwork(pt);
      let cur = { activations: state.activations, learned: {} }; let ongoing = [];
      const j0 = N.jointActivation(cur.activations);
      phq0 += C.scoreMeasures(cur.activations, C.mulberry32(seed)).phq9.total;
      for(let s = 0; s < SESSIONS; s++){
        let st = { activations: cur.activations, shift: {}, learned: cur.learned };
        for(let t = 0; t < sc.turns; t++) st = N.advance(network, st, N.interventionInputs({ intervention: sc.kinds(t), targets: [] }, st.activations, sc.rapport));
        const task = sc.task ? { combinada: true, descricao: 'x', alvos: ['humor_deprimido','anedonia'], dificuldade: 'facil' } : null;
        const r = C.advanceCase({ patient: pt, network, sessionStart: cur, sessionEnd: st, rapportEnd: sc.rapport, task, days: 7, seed: seed*100+s, ongoing });
        for(const k in att) att[k] += r.attribution[k];
        cur = r.nextState; ongoing = r.ongoingNext;
        if(s === SESSIONS-1) phqEnd += r.measures.phq9.total;
      }
      const j1 = N.jointActivation(cur.activations);
      red += (j0 - j1) / j0; if((j0-j1)/j0 >= 0.5) resp++;
    }
    const n = SEEDS;
    line.push(`${sname.padEnd(14)} queda ${(100*red/n).toFixed(0).padStart(3)}%  resposta≥50% ${(100*resp/n).toFixed(0).padStart(3)}%  PHQ-9 ${(phq0/n).toFixed(1)}→${(phqEnd/n).toFixed(1)}  | sessão ${(att.sessao/n).toFixed(2)} tarefa ${(att.tarefa/n).toFixed(2)} eventos ${(att.eventos/n).toFixed(2)} tempo ${(att.tempoEAcaso/n).toFixed(2)}`);
  }
  console.log(`\n== ${pname}\n` + line.join('\n'));
}
