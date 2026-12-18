'use strict';
// Teste da ponte Neppo contra uma Neppo FALSA (nada real é tocado). node _teste_ponte.js
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

let oks = 0, falhas = 0;
const ok = (c, m, x) => { if (c) { oks++; console.log('  ok  ' + m); } else { falhas++; console.log('  FALHA  ' + m + (x !== undefined ? ' → ' + JSON.stringify(x).slice(0, 300) : '')); } };

const st = { salvas: [], sessDb: {}, comTeste: false, tokens: 0, envios: [], derrubar: false, paginas: [], likes: [], janelas: [], contagens: [], ignorarFiltro: false, agPag: [], hist: [], mot: 0, semOrdem: false, histFora: false };
const TEMPLATES = Array.from({ length: 60 }, (_, i) => ({ id: i + 60, elementName: 'tpl_' + (i + 60), nameSpace: 'ns', template: 'Olá ' + (i + 60), parameterCount: i + 60 === 99 ? 2 : 0 }));
TEMPLATES[50] = { id: 110, elementName: 'fixo_lara', nameSpace: 'ns-lar', template: 'Oi! Vi sua empresa no Google…', parameterCount: 0 };
const fake = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => { b += c; });
  req.on('end', () => {
    const j = (s, o) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url === '/oauth2/token') { st.tokens++; return j(200, { access_token: 'tok' + st.tokens, expires_in: 3600 }); }
    const auth = req.headers.authorization || '';
    if (st.derrubar && auth === 'Bearer tok' + st.tokens && st.tokens === 1) { st.derrubar = false; return j(401, { erro: 'outro consumidor renovou' }); }
    const c = b ? JSON.parse(b) : {};
    if (req.url === '/chatapi/1.0/api/hsm-template') { st.paginas.push(c.page); return j(200, { results: TEMPLATES.slice(c.page * 50, c.page * 50 + 50) }); }
    if (req.url === '/chatapi/1.0/api/direct-message/save') { st.envios.push(c); return j(200, { id: 900 + st.envios.length }); }
    if (req.url === '/chatapi/1.0/api/direct-message' && c.conditions[0].key === 'message') {
      // esta Neppo falsa NÃO entende o curinga %: só o texto literal casa (a ponte tem de cair no 2º modo)
      st.likes.push(c.conditions[0].value);
      if (c.conditions[0].value.includes('%')) return j(200, { results: [] });
      const todos = Array.from({ length: 63 }, (_, i) => ({ id: 3000 + i, phoneNumber: '+55 11 9' + String(80000000 + i), status: i % 3 ? 'LIDA' : 'ERRO',
        description: i % 3 ? null : '131026', sessionId: i % 5 === 0 ? 400 + i : null, sentAt: '2026-09-0' + (1 + (i % 9)) + 'T12:00:00', groupName: 'Lar Plasticos WhatsApp' }));
      return j(200, { results: todos.slice(c.page * 50, c.page * 50 + 50) });
    }
    if (req.url === '/chatapi/1.0/api/direct-message') {
      const id = Number(c.conditions[0].value);
      return j(200, { results: [{ id, status: id === 901 ? 'LIDA' : 'ERRO', description: id === 901 ? null : '131049 - not delivered', sessionId: id === 901 ? 555 : null, sentAt: '2026-10-07T10:00:00', updatedAt: '2026-10-07T10:05:00' }] });
    }
    // ---- atendentes e histórico de pausa (página Agentes pausados)
    if (req.url === '/chatapi/1.0/api/v2/agent') {
      st.agPag.push(c.page);
      const us = (i) => ({ id: 500 + i, displayName: 'AGENTE ' + i, userName: 'agente.' + i, typeUser: 'AGENT', active: i !== 3, email: 'segredo@x', password: 'segredo' });
      const todos = Array.from({ length: 53 }, (_, i) => (i === 1 ? Object.assign(us(1), { agent: { id: 1, status: 'ONLINE', paused: true } })
        : { id: i, status: i % 2 ? 'ONLINE' : 'OFFLINE', virtualAgent: i === 4, passwordAttendance: 'segredo', user: us(i) }));
      return j(200, { results: todos.slice(c.page * 50, c.page * 50 + 50) });
    }
    if (req.url === '/chatapi/1.0/api/v2/agent-hist') {
      st.hist.push({ page: c.page, sort: c.sort === true, cond: c.conditions[0] });
      if (st.histFora) return j(500, {});
      if (st.semOrdem && c.sort) return j(500, {});
      const agora = Date.now();
      // 70 eventos, um por minuto para trás; depois, coisa velha (a Neppo ignorando o filtro de data)
      const dono = (i) => [{ agent: { id: 2 } }, { agent: null, user: { id: 501 } }, { agent: { id: 500, userName: 'x', agent: { id: 0 } } }, { agent: null, updatedBy: 'Agente.8' }, { agent: null, updatedBy: 'ninguem' }][i % 5];
      st.base = st.base || agora;
      const novo = st.eventoNovo ? [{ id: 9001, agent: { id: 2 }, createdAt: new Date(agora - 3 * 3600000).toISOString().slice(0, 19), status: 'ONLINE', descriptionOfChange: 'CHANGE_STATUS', pauseReasonsId: null }] : [];
      const ev = novo.concat(Array.from({ length: 400 }, (_, i) => Object.assign(dono(i), { id: 9000 - i, createdAt: i < 70 ? new Date(st.base - i * 1000 - 3 * 3600000).toISOString().slice(0, 19) : '2024-01-01T10:00:00',
        status: 'ONLINE', descriptionOfChange: i === 0 ? 'PAUSE' : 'LOGIN', pauseReasonsId: i === 0 ? { id: 2, value: 'Almoço (1h)' } : null })));
      return j(200, { results: ev.slice(c.page * 50, c.page * 50 + 50) });
    }
    if (req.url === '/chatapi/1.0/api/v2/pause-reasons') { st.mot++; return j(200, { results: [{ id: 2, value: 'Almoço (1h)', pauseTime: 60, controlPauseTime: true, active: true }] }); }
    if (req.url === '/chatapi/1.0/api/v2/user-session/count') { st.contagens.push(c.conditions); return j(200, 120); }
    if (req.url === '/chatapi/1.0/api/v2/groups') return j(200, { results: c.page ? [] : [{ id: 4, name: 'Equipe Final', pausedTransfer: false, inactivityAction: 'TRANSFER_GROUP', inactivityGroup: 1,
      inactivityAgent: { id: 9, userName: 'priscila', email: 'segredo@x', cpf: 'segredo' }, operation: { id: 2, name: 'Op', senha: 'segredo' }, channels: ['WHATSAPP'] }] });
    if (req.url === '/chatapi/1.0/api/v2/bot') return j(200, { results: [{ id: 3, name: 'V50', botTree: 'segredo-arvore', token: 'segredo' }] });
    if (req.url === '/chatapi/1.0/api/v2/user-session/save') { st.salvas.push(c); st.sessDb[c.id] = c; return j(200, c); }
    if (req.url === '/chatapi/1.0/api/v2/user-session' && c.conditions[0].key === 'id' && st.sessDb[c.conditions[0].value]) {
      return j(200, { results: [JSON.parse(JSON.stringify(st.sessDb[c.conditions[0].value]))] });
    }
    if (req.url === '/chatapi/1.0/api/v2/user-session' && c.conditions[0].key === 'createdAt') {
      st.janelas.push({ conds: c.conditions, page: c.page, size: c.size });
      const desde = Number(c.conditions[0].value), ate = Number(c.conditions[1].value);
      // 120 sessões espalhadas na janela, em horário de Brasília SEM fuso (como a Neppo devolve)
      const brt = (ms) => new Date(ms - 3 * 3600000).toISOString().slice(0, 19);
      const todas = Array.from({ length: 120 }, (_, i) => {
        const t = st.ignorarFiltro ? Date.UTC(2023, 0, 1) + i * 3600000 : desde + Math.floor((ate - desde) * (i + 0.5) / 120);
        return { id: 7000 + i, protocol: 'WA' + String(7000 + i).padStart(11, '0'), status: i % 4 ? 'CLOSED' : 'OPEN', createdAt: brt(t),
          attendedAt: i % 3 ? brt(t + 60000) : null, closedAt: i % 4 ? brt(t + 3600000) : null,
          agent: i % 3 ? { displayName: 'Vendedor ' + (i % 5) } : null, lastAgent: i % 3 ? 'vend' + (i % 5) : 'Lar Plásticos - V16 0 DOS@botserver',
          groupConf: { name: i % 2 ? 'Equipe Revenda' : 'Equipe Final' }, channel: 'WHATSAPP', directMessageId: i === 5 ? 99 : null, onlyBot: i % 3 === 0,
          user: i === 7 ? { userName: 'whatsapp_5531999990007', name: 'Cliente Sete' } : { phone: '+55 (11) 9' + String(80000000 + i), name: 'Cliente ' + i } };
      });
      if (st.comTeste) todas.unshift(...Object.values(st.sessDb).filter((x) => x.createdAt));
      return j(200, { results: todas.slice(c.page * 50, c.page * 50 + 50) });
    }
    if (req.url === '/chatapi/1.0/api/v2/user-session') {
      const id = Number(c.conditions[0].value);
      if (id === 557) return j(200, { results: [{ id: 557, protocol: 'WA00000032176', status: 'CLOSED', agent: null, lastAgent: 'priscilla.caetano', closedAt: '2026-09-02T10:00:00', groupConf: { name: 'Lar Plasticos WhatsApp' } }] });
      return j(200, { results: id === 555 ? [{ id: 555, protocol: 'WA00000031668', status: 'OPEN', agent: { id: 9, displayName: 'Priscilla Caetano', name: 'Priscilla', userName: 'priscilla.caetano' }, lastAgent: 'priscilla.caetano', attendedAt: '2026-10-07T10:10:00', closedAt: null }] : [] });
    }
    if (req.url === '/chatapi/1.0/api/v2/messages') {
      return j(200, { results: [{ sendBy: 'system', message: 'template', createdAt: 'a' }, { sendBy: 'user', message: 'pode me tirar da lista', contentType: 'TEXT', createdAt: 'b' }, { sendBy: 'user', message: 'https://x/a.jpg', contentType: 'IMAGE', createdAt: 'c' },
        { sendBy: 'user', message: 'Não tenho interesse', contentType: 'BUTTON', createdAt: 'd' }, { sendBy: 'user', message: { text: 'Quero conhecer' }, contentType: 'INTERACTIVE', createdAt: 'e' }] });
    }
    return j(404, {});
  });
});

(async () => {
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const fp = fake.address().port;
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'ponte-'));
  fs.writeFileSync(path.join(dados, 'leads.json'), JSON.stringify([{ id: 'L1', name: 'Loja A', status: 'sent', msgId: 777 }]));
  fs.writeFileSync(path.join(dados, 'state.json'), JSON.stringify({ monthSent: 120 }));
  Object.assign(process.env, { NEPPO_BASE: `http://127.0.0.1:${fp}`, NEPPO_AUTH_URL: `http://127.0.0.1:${fp}/oauth2/token`, DATA_DIR: dados,
    NEPPO_USERNAME: 'u', NEPPO_PASSWORD: 'p', NEPPO_CUSTOMER_KEY: 'k', NEPPO_CUSTOMER_SECRET: 's', COCKPIT_KEY: 'chave-teste' });
  const { srv } = require('./ponte');
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const req = async (m, rota, corpo, chave) => {
    const r = await fetch(base + rota, { method: m, headers: { 'content-type': 'application/json', ...(chave === false ? {} : { 'x-cockpit-key': chave || 'chave-teste' }) }, body: corpo ? JSON.stringify(corpo) : undefined });
    return { s: r.status, j: await r.json() };
  };
  try {
    const h = await req('GET', '/health', null, false);
    ok(h.s === 200 && h.j.neppo === true && h.j.chave === true, '/health é público e diz se há credencial', h.j);
    ok((await req('GET', '/templates', null, false)).s === 401, 'sem a chave: 401');
    ok((await req('GET', '/templates', null, 'errada')).s === 401, 'chave errada: 401');

    const t = await req('GET', '/templates');
    ok(t.j.itens.length === 60 && st.paginas.join() === '0,1', 'templates: segue a paginação de 50 (2 páginas)', st.paginas);
    const t110 = t.j.itens.find((x) => x.id === 110);
    ok(t110 && t110.nome === 'fixo_lara' && t110.parametros === 0 && /Google/.test(t110.texto), 'o 110 (da 2ª página) aparece com nome e texto', t110);

    ok((await req('POST', '/enviar', { telefone: '123', templateId: 110 })).j.erro.includes('telefone inválido'), 'telefone inválido é recusado');
    ok(/não existe/.test((await req('POST', '/enviar', { telefone: '5511999998888', templateId: 4 })).j.erro), 'template inexistente é recusado');
    ok(/parâmetro/.test((await req('POST', '/enviar', { telefone: '5511999998888', templateId: 99 })).j.erro), 'template com parâmetro é recusado (não suportado)');
    ok(/https/.test((await req('POST', '/enviar', { telefone: '5511999998888', templateId: 110, imagem: 'http://x/a.jpg' })).j.erro), 'imagem sem https é recusada');
    st.derrubar = true;   // o próximo pedido leva 401 (outro app renovou o token)
    const e = await req('POST', '/enviar', { telefone: '5511999998888', templateId: 110, imagem: 'https://cdn.x/prospec.jpg' });
    ok(e.j.ok === true && e.j.id === 901, 'envia e devolve o id da mensagem', e.j);
    ok(st.tokens === 2 && st.envios.length === 1, '401 de token roubado: renova e tenta UMA vez (sem duplicar o envio)', { tokens: st.tokens, envios: st.envios.length });
    const env = st.envios[0];
    const info = JSON.parse(env.additionalInfo);
    ok(env.phoneNumber === '5511999998888' && env.groupName === 'Lar Plasticos WhatsApp' && env.groupConfId === 1 && env.userId === 106,
      'vai pelo grupo que entrega (Lar Plasticos WhatsApp, conf 1)', env);
    ok(info.elementName === 'fixo_lara' && info.namespace === 'ns-lar' && info.medias.HEADER[0].url === 'https://cdn.x/prospec.jpg' && info.medias.HEADER[0].extension === '.jpg',
      'template e imagem do cabeçalho vão no additionalInfo', info);

    const s = await req('POST', '/status', { ids: [901, 902, 'x; drop'] });
    ok(s.j.itens.length === 2 && s.j.itens[0].status === 'LIDA' && s.j.itens[0].sessionId === 555 && /131049/.test(s.j.itens[1].descricao),
      'status: estado, sessão (= respondeu) e motivo do erro; id não numérico é ignorado', s.j);
    const msg = await req('POST', '/mensagens', { sessionId: 555 });
    ok(msg.j.itens.length === 4 && msg.j.itens[0].texto === 'pode me tirar da lista' && msg.j.itens[1].texto === '[IMAGE]', 'mensagens: só o que o PROSPECT escreveu', msg.j);
    ok(msg.j.itens[2].texto === 'Não tenho interesse' && msg.j.itens[3].texto === 'Quero conhecer',
      'clique em botão de resposta rápida chega com o TEXTO do botão (senão quem recusou viraria negócio)', msg.j.itens.slice(2));
    ok((await req('POST', '/mensagens', { sessionId: '1 OR 1' })).s === 502, 'sessionId inválido é recusado');
    const cv = await req('POST', '/conversa', { sessionId: 555 });
    const ci = cv.j.itens || [];
    ok(cv.s === 200 && ci.length === 5 && cv.j.truncada === false, 'conversa: devolve TODAS as mensagens do protocolo (não só as do cliente)', cv.j);
    ok(ci[0].quem === 'sistema' && ci[1].quem === 'cliente' && ci[1].texto === 'pode me tirar da lista', 'conversa: diz quem falou (sistema, cliente)', ci.slice(0, 2));
    ok(ci[2].tipo === 'IMAGE' && ci[2].midia === 'https://x/a.jpg' && ci[3].texto === 'Não tenho interesse' && ci[4].texto === 'Quero conhecer',
      'conversa: imagem vem com o link; clique em botão vem com o texto', ci.slice(2));
    ok((await req('POST', '/conversa', { sessionId: '1; drop' })).s === 502, 'conversa: id inválido é recusado');
    ok((await req('POST', '/conversa', { sessionId: 555 }, false)).s === 401, 'conversa: sem a chave, 401');
    const lg = await req('GET', '/legado');
    ok(lg.j.leads.length === 1 && lg.j.leads[0].msgId === 777 && lg.j.estado.monthSent === 120, 'legado: devolve a fila e o estado da Lara antiga (só leitura)', lg.j);
    const se = await req('POST', '/sessoes', { ids: [555, 556, 'x', 557] });
    ok(se.j.itens.length === 2 && se.j.itens[0].protocolo === 'WA00000031668' && se.j.itens[0].atendente === 'Priscilla Caetano' && se.j.itens[0].status === 'OPEN',
      'sessões: protocolo, situação e quem assumiu (sessão inexistente e id inválido ignorados)', se.j);
    ok(se.j.itens[1].atendente === 'priscilla.caetano' && se.j.itens[1].encerradoEm && se.j.itens[1].grupo === 'Lar Plasticos WhatsApp',
      'atendimento encerrado sem agente: usa o último que atendeu (lastAgent)', se.j.itens[1]);
    const tb = await req('GET', '/templates/110');
    ok(tb.s === 200 && tb.j.elementName === 'fixo_lara' && tb.j.nameSpace === 'ns-lar', 'template cru (para ver o cabeçalho)', tb.j);
    ok((await req('GET', '/templates/4')).s === 502, 'template cru inexistente: erro');
    const hs = await req('GET', '/historico?texto=' + encodeURIComponent('Peguei seu contato'));
    ok(hs.j.modo === 'literal' && hs.j.itens.length === 63 && st.likes[0] === '%Peguei seu contato%' && st.likes.includes('Peguei seu contato'),
      'histórico: tenta o curinga, cai no literal e pagina (63 disparos em 2 páginas)', { modo: hs.j.modo, n: hs.j.itens.length, likes: st.likes });
    ok(hs.j.itens[0].telefone === '5511980000000' && hs.j.itens[0].sessionId === 400 && hs.j.itens[0].status === 'ERRO' && hs.j.itens[0].descricao === '131026',
      'histórico: telefone só dígitos, sessão (= respondeu), estado e motivo', hs.j.itens[0]);
    ok((await req('GET', '/historico?texto=oi')).s === 502, 'histórico: texto curto demais é recusado (não varre tudo)');
    // ---- sessões por janela (Aeroporto de Leads) ----
    const D0 = Date.UTC(2026, 8, 1, 3), D1 = Date.UTC(2026, 9, 1, 3);   // set/2026 em horário de Brasília
    const jc = await req('POST', '/sessoes-janela', { desde: D0, ate: D1, contar: true });
    ok(jc.s === 200 && jc.j.total === 120, 'janela: contar devolve o total da Neppo', jc.j);
    ok(st.contagens[0][0].operator === 'AFTER' && st.contagens[0][0].value === String(D0) && st.contagens[0][1].operator === 'BEFORE' && st.contagens[0][1].value === String(D1),
      'janela: filtra createdAt com AFTER/BEFORE em EPOCH MS (a forma que a Neppo respeita)', st.contagens[0]);
    const j0 = await req('POST', '/sessoes-janela', { desde: D0, ate: D1, pagina: 0, debug: true });
    const j2 = await req('POST', '/sessoes-janela', { desde: D0, ate: D1, pagina: 2 });
    ok(j0.j.itens.length === 50 && !j0.j.fim && j2.j.itens.length === 20 && j2.j.fim && st.janelas[1].page === 2 && st.janelas[1].size === 50,
      'janela: uma página de 50 por chamada; a última diz fim', { p0: j0.j.itens.length, p2: j2.j.itens.length, fim: j2.j.fim });
    const s0 = j0.j.itens[0], s1 = j0.j.itens[1];
    ok(s0.protocolo === 'WA00000007000' && s0.telefone === '5511980000000' && s0.nome === 'Cliente 0' && s0.grupo === 'Equipe Final' && s0.canal === 'WHATSAPP',
      'janela: protocolo, telefone só dígitos, nome, grupo e canal', s0);
    ok(s0.atendente === 'Lar Plásticos - V16 0 DOS@botserver' && s0.atendidoEm === null && s0.soBot === true && s1.atendente === 'Vendedor 1' && s1.atendidoEm,
      'janela: ninguém assumiu (só bot) × atendida por vendedor', [s0, s1]);
    ok(j0.j.itens[7].telefone === '5531999990007' && j0.j.itens[5].envioAtivo === 99, 'janela: telefone tirado do whatsapp_<número> e envio ativo marcado', [j0.j.itens[7], j0.j.itens[5]]);
    ok(j0.j.filtroIgnorado === false, 'janela: datas dentro da janela → filtro respeitado');
    ok(j0.j.campos && j0.j.campos.usuario.includes('phone') && !j2.j.campos, 'janela: debug devolve os nomes dos campos (só quando pedido)', j0.j.campos);
    st.ignorarFiltro = true;
    const ji = await req('POST', '/sessoes-janela', { desde: D0, ate: D1, pagina: 0 });
    st.ignorarFiltro = false;
    ok(ji.s === 200 && ji.j.filtroIgnorado === true, 'janela: se a Neppo IGNORAR o filtro (devolve 2023), a rota acusa em vez de passar a base inteira', ji.j.filtroIgnorado);
    ok((await req('POST', '/sessoes-janela', { desde: D1, ate: D0 })).s === 502, 'janela: desde depois de ate é recusado');
    ok((await req('POST', '/sessoes-janela', { desde: 'ontem', ate: D1 })).s === 502, 'janela: data que não é epoch é recusada');
    ok((await req('POST', '/sessoes-janela', { desde: D0 - 500 * 86400000, ate: D1 })).s === 502, 'janela: mais de 400 dias é recusada');
    ok((await req('POST', '/sessoes-janela', { desde: D0, ate: D1, pagina: -1 })).s === 502, 'janela: página negativa é recusada');
    ok((await req('POST', '/sessoes-janela', { desde: D0, ate: D1 }, false)).s === 401, 'janela: sem a chave, 401');

    // 23/11: rota de TESTE do texto livre — só o telefone liberado, nunca outro
    const envAntes = st.envios.length;
    const tx1 = await req('POST', '/teste-texto', { telefone: '5511999998888', texto: 'oi', modo: 'direct' });
    ok(tx1.j.ok === false && /fora da lista/.test(tx1.j.erro) && st.envios.length === envAntes, 'teste-texto: telefone fora da lista é recusado sem enviar', tx1.j);
    ok((await req('POST', '/teste-texto', { telefone: '5511940144886', texto: '', modo: 'direct' })).j.ok === false, 'teste-texto: texto vazio é recusado');
    ok((await req('POST', '/teste-texto', { telefone: '5511940144886', texto: 'oi', modo: 'x' })).j.ok === false, 'teste-texto: modo desconhecido é recusado');
    ok((await req('POST', '/teste-texto', { telefone: '5511940144886', texto: 'oi', modo: 'direct' }, false)).s === 401, 'teste-texto: sem a chave, 401');

    // 18/12: rota de TESTE "devolver ao robô" — só o telefone liberado; guarda o original e restaura
    const agora = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 19);
    const priscilla = { id: 9, userName: 'priscilla.caetano', displayName: 'Priscilla Caetano', email: 'segredo@x' };
    st.sessDb = {
      8001: { id: 8001, protocol: 'WA8001', status: 'OPEN', onlyBot: false, agent: priscilla, lastAgent: 'priscilla.caetano', groupConf: { id: 5, name: 'Equipe Final' }, createdAt: agora, user: { phone: '+55 (11) 94014-4886', name: 'Gabriel' } },
      8002: { id: 8002, protocol: 'WA8002', status: 'OPEN', onlyBot: true, agent: { id: 77, userName: 'Lar Plásticos - V50@botserver', password: 'segredo' }, groupConf: { id: 1, name: 'Lar Plasticos WhatsApp' }, createdAt: agora, user: { phone: '5511988887777' } },
      8003: { id: 8003, protocol: 'WA8003', status: 'OPEN', onlyBot: false, agent: priscilla, groupConf: { id: 5, name: 'Equipe Final' }, createdAt: agora, user: { phone: '5511977776666' } },
      8004: { id: 8004, protocol: 'WA8004', status: 'CLOSED', onlyBot: false, agent: priscilla, groupConf: { id: 5, name: 'Equipe Final' }, user: { phone: '5511940144886' } },
    };
    st.comTeste = true;
    const ts = (corpo, chave) => req('POST', '/teste-sessao', corpo, chave);
    ok((await ts({ acao: 'ler', telefone: '5511940144886' }, false)).s === 401, 'teste-sessao: sem a chave, 401');
    ok((await ts({ acao: 'ler', telefone: '5511977776666' })).j.erro === 'telefone fora da lista de teste', 'teste-sessao: telefone fora da lista é recusado');
    const ls = await ts({ acao: 'ler', telefone: '5511940144886' });
    ok(ls.j.ok && ls.j.itens.length === 1 && ls.j.itens[0].id === 8001 && ls.j.itens[0].atendente === 'priscilla.caetano', 'teste-sessao: ler traz só as sessões do telefone de teste', ls.j);
    const md = await ts({ acao: 'molde' });
    ok(md.j.ok && md.j.robo.userName === 'Lar Plásticos - V50@botserver' && md.j.grupo.id === 1 && !/segredo/.test(JSON.stringify(md.j)), 'teste-sessao: molde acha o robô e o grupo dele, sem senha', md.j);
    ok((await ts({ acao: 'robo', telefone: '5511940144886', sessionId: 8001 })).j.ok === false && st.salvas.length === 0, 'teste-sessao: sem variante, não salva nada');
    const outro = await ts({ acao: 'robo', telefone: '5511940144886', sessionId: 8003, variante: 'A' });
    ok(outro.j.erro === 'a sessão não é deste telefone' && st.salvas.length === 0, 'teste-sessao: sessão de OUTRO telefone é recusada sem salvar', outro.j);
    ok((await ts({ acao: 'robo', telefone: '5511940144886', sessionId: 8004, variante: 'A' })).j.erro === 'a sessão já está encerrada' && st.salvas.length === 0, 'teste-sessao: sessão encerrada é recusada');
    ok((await ts({ acao: 'robo', telefone: '5511940144886', sessionId: '1 or 1', variante: 'A' })).j.erro === 'sessionId inválido', 'teste-sessao: id inválido é recusado');
    const ra = await ts({ acao: 'robo', telefone: '5511940144886', sessionId: 8001, variante: 'A' });
    ok(ra.j.ok && st.salvas.length === 1 && st.salvas[0].id === 8001 && st.salvas[0].onlyBot === true && st.salvas[0].agent.userName === 'priscilla.caetano',
      'teste-sessao A: salva a sessão inteira só com o "só robô" ligado', st.salvas[0]);
    ok(ra.j.antes.soRobo === false && ra.j.depois.soRobo === true, 'teste-sessao A: mostra antes e depois', [ra.j.antes, ra.j.depois]);
    const arq = path.join(dados, 'teste_sessao_8001.json');
    ok(fs.existsSync(arq) && JSON.parse(fs.readFileSync(arq, 'utf8')).sessao.onlyBot === false, 'teste-sessao: guarda a sessão como estava antes');
    const rb = await ts({ acao: 'robo', telefone: '5511940144886', sessionId: 8001, variante: 'B' });
    const sb = st.salvas[1];
    ok(rb.j.ok && sb.onlyBot === true && sb.agent.userName === 'Lar Plásticos - V50@botserver' && sb.groupConf.id === 1 && sb.status === 'OPEN',
      'teste-sessao B: robô como atendente e grupo do robô', sb);
    ok(JSON.parse(fs.readFileSync(arq, 'utf8')).sessao.agent.userName === 'priscilla.caetano', 'teste-sessao: a 2ª tentativa NÃO sobrescreve o original guardado');
    const rc = await ts({ acao: 'robo', telefone: '5511940144886', sessionId: 8001, variante: 'C' });
    ok(rc.j.ok && st.salvas[2].agent === null && st.salvas[2].onlyBot === true, 'teste-sessao C: só robô e sem atendente', st.salvas[2]);
    const rs = await ts({ acao: 'restaurar', telefone: '5511940144886', sessionId: 8001 });
    const sr = st.salvas[3];
    ok(rs.j.ok && sr.onlyBot === false && sr.agent.userName === 'priscilla.caetano' && sr.groupConf.id === 5 && rs.j.depois.atendente === 'priscilla.caetano',
      'teste-sessao: restaurar salva de volta a sessão original', rs.j);
    ok(!fs.existsSync(arq) && fs.readdirSync(dados).some((f) => /^teste_sessao_8001\.restaurado-\d+\.json$/.test(f)), 'teste-sessao: depois de restaurar, o arquivo guardado é renomeado');
    ok((await ts({ acao: 'restaurar', telefone: '5511940144886', sessionId: 8001 })).j.erro === 'não há sessão guardada para restaurar' && st.salvas.length === 4,
      'teste-sessao: restaurar de novo não salva nada');
    ok((await ts({ acao: 'x', telefone: '5511940144886', sessionId: 8001 })).j.ok === false, 'teste-sessao: ação desconhecida é recusada');
    st.comTeste = false;
    const cfg = await req('GET', '/config-atendimento');
    ok(cfg.s === 200 && cfg.j.grupos[0].name === 'Equipe Final' && cfg.j.grupos[0].inactivityAction === 'TRANSFER_GROUP' && cfg.j.grupos[0].inactivityAgent.userName === 'priscila'
      && cfg.j.motivos.length === 1 && cfg.j.robos[0].name === 'V50', 'config-atendimento: grupos, motivos de pausa e robôs', cfg.j);
    ok(!/segredo/.test(JSON.stringify(cfg.j)), 'config-atendimento: sem e-mail, CPF, árvore nem token');
    ok((await req('GET', '/config-atendimento', null, false)).s === 401, 'config-atendimento: sem a chave, 401');
    st.mot = 0;

    // ---- atendentes (página Agentes pausados do Aeroporto de Oportunidades) ----
    ok((await req('GET', '/agentes', null, false)).s === 401, 'agentes: sem a chave, 401');
    const tb0 = st.tokens;
    const [a1, a2] = await Promise.all([req('GET', '/agentes'), req('GET', '/agentes')]);
    ok(a1.s === 200 && a1.j.agentes.length === 53 && st.agPag.join() === '0,1', 'agentes: pagina de 50 em 50, e dois pedidos juntos fazem UMA leitura', [a1.j.agentes && a1.j.agentes.length, st.agPag]);
    ok(a1.j.agentes[0].nome === 'AGENTE 0' && a1.j.agentes[0].status === 'OFFLINE' && a1.j.agentes[0].pausado === null, 'agentes: nome vem do usuário dentro do agente', a1.j.agentes[0]);
    ok(a1.j.agentes[1].id === 1 && a1.j.agentes[1].nome === 'AGENTE 1' && a1.j.agentes[1].pausado === true, 'agentes: formato virado (agente dentro do usuário) e o paused', a1.j.agentes[1]);
    ok(a1.j.agentes[3].ativo === false && a1.j.agentes[4].robo === true, 'agentes: inativo e robô marcados', a1.j.agentes.slice(3, 5));
    ok(!/segredo/.test(JSON.stringify(a1.j)), 'agentes: senha e e-mail do atendente NÃO saem');
    ok(a1.j.eventos.length === 70 && st.hist.length === 2 && st.hist.every((h) => h.sort), 'agentes: histórico para quando a data passa de hoje (2 páginas, não 8)', [a1.j.eventos.length, st.hist.length]);
    ok(st.hist[0].cond.operator === 'AFTER' && /^\d{13}$/.test(st.hist[0].cond.value), 'agentes: filtro de data em epoch ms', st.hist[0]);
    ok(a1.j.eventos[0].motivo === 'Almoço (1h)' && a1.j.eventos[0].mudanca === 'PAUSE' && Math.abs(a1.j.eventos[0].em - Date.now()) < 120000, 'agentes: o motivo e a hora (sem fuso = Brasília)', a1.j.eventos[0]);
    ok(a1.j.eventos.slice(0, 5).map((e) => e.agente).join() === '2,1,0,8,', 'agentes: acha o dono do evento pelo agente, pelo usuário ou pelo login; sem dono fica vazio', a1.j.eventos.slice(0, 5).map((e) => e.agente));
    ok(a1.j.campos && a1.j.campos.status === 'string' && !/Almo/.test(JSON.stringify(a1.j.campos)), 'agentes: diz o formato do evento sem dado', a1.j.campos);
    ok(a1.j.motivos.length === 1 && a1.j.motivos[0].tempo === 60 && a1.j.motivos[0].controla === true && a1.j.eventosErro === null, 'agentes: motivos de pausa', a1.j.motivos);
    await req('GET', '/agentes');
    ok(st.agPag.length === 2 && st.mot === 1 && a2.s === 200 && st.tokens === tb0, 'agentes: guarda 20 s e não pede token novo');
    const agoraReal = Date.now; let soma = 0; Date.now = () => agoraReal() + soma;
    soma = 22000; st.hist.length = 0; st.eventoNovo = true;
    const a22 = await req('GET', '/agentes');
    ok(st.hist.length === 1 && a22.j.eventos.length === 71 && a22.j.eventos[0].id === 9001, 'agentes: a 2ª leitura só busca o que é novo (1 página) e mantém o resto', [st.hist.length, a22.j.eventos.length]);
    soma = 45000; st.semOrdem = true; st.hist.length = 0;
    const a3 = await req('GET', '/agentes');
    ok(a3.j.ordenado === false && a3.j.eventos.length === 71 && !st.hist[1].sort, 'agentes: se a Neppo recusar a ordenação, lê sem ela', [a3.j.ordenado, a3.j.eventos.length]);
    soma = 70000; st.histFora = true;
    const a4 = await req('GET', '/agentes');
    ok(a4.s === 200 && a4.j.agentes.length === 53 && /500/.test(a4.j.eventosErro), 'agentes: histórico fora do ar não derruba a lista, e a resposta diz', a4.j.eventosErro);
    Date.now = agoraReal;

    ok((await req('GET', '/nada')).s === 404, 'rota inexistente: 404');
  } catch (e2) { falhas++; console.log('  ERRO  ' + e2.stack); }
  finally {
    srv.closeAllConnections(); fake.closeAllConnections();
    srv.close(); fake.close();
    console.log(`\n${oks} ok · ${falhas} falha(s)`);
    process.exitCode = falhas ? 1 : 0;
  }
})();
