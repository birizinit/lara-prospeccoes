/* Ponte Neppo — o pedaço da Lara que PRECISA de IP brasileiro (Fly, região gru).
 * Desde 07/10/2026 a Lara do Google Maps mora no portal Lara (Railway): captura, fila, ritmo,
 * proteções, CRM e indicadores ficam lá. Aqui só sobrou o que a Neppo exige: falar com ela
 * de um IP do Brasil. Node puro, sem dependências.
 *
 * Rotas (todas com header x-cockpit-key = COCKPIT_KEY, menos /health):
 *   GET  /health              → { ok, neppo }
 *   GET  /templates           → templates HSM (paginado, a API corta em 50)
 *   POST /enviar              → { telefone, templateId, imagem?, grupoNome?, grupoConfId? } → { ok, id } | { ok:false, erro }
 *   POST /status              → { ids: [..] } → [{ id, status, descricao, sessionId, enviadoEm, atualizadoEm }]
 *   POST /mensagens           → { sessionId } → [{ em, de, texto }]  (o que o PROSPECT escreveu)
 *   POST /sessoes             → { ids: [..] } → [{ id, protocolo, status, atendente, atendidoEm, encerradoEm }]
 *   GET  /templates/:id       → o template cru da Neppo (ver cabeçalho de mídia)
 *   GET  /legado              → a fila/histórico da Lara antiga (volume /data), só leitura
 *   GET  /historico?texto=    → disparos da Neppo cujo texto contém `texto` (quem já recebeu), só leitura
 *   POST /sessoes-janela      → { desde, ate (epoch ms), pagina, contar?, debug? } → protocolos criados na janela, 50 por
 *                               página, com telefone, atendente e grupo (Aeroporto de Leads do cockpit), só leitura
 *   GET  /agentes             → { agentes, eventos, motivos } — status de cada atendente e o histórico de entrada/pausa/saída
 *                               de hoje (página "Agentes pausados" do Aeroporto de Oportunidades), só leitura, cache 20 s
 *   POST /conversa            → { sessionId } → a conversa inteira do protocolo (cliente, atendente, bot), só leitura
 *   GET  /config-atendimento  → grupos (inatividade, transferência na pausa), motivos de pausa e robôs, só leitura
 *   POST /teste-sessao        → TESTE (só PONTE_TESTE_FONES): ler / molde / robo (devolve ao robô) / restaurar uma sessão
 *
 * ⚠️ A Neppo emite UM token por credencial: outro consumidor que peça token invalida o nosso.
 * No 401 descarta o cache e tenta UMA vez (lição de 01/09 — a Lara ficava 1 h muda).
 * ⚠️ Envio NÃO tem nova tentativa aqui: timeout não quer dizer que não saiu.
 */
'use strict';
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

// .env local (no Fly os segredos já vêm do ambiente)
try {
  for (const l of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = l.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
} catch (_) { /* sem .env */ }

const PORT = Number(process.env.PORT) || 8080;
const DATA_DIR = process.env.DATA_DIR || __dirname;
const NEPPO = (process.env.NEPPO_BASE || 'https://api.neppo.com.br').replace(/\/+$/, '');
const NEPPO_AUTH = process.env.NEPPO_AUTH_URL || 'https://api-auth.neppo.com.br/oauth2/token';
const TLS_ESTRITO = process.env.NEPPO_STRICT_TLS === '1';
// grupo que ENTREGA (o ENTRADAS e o Sistemas travam em PROCESSANDO — HISTORICO §1.3)
const PADRAO = { canal: 'WHATSAPP', grupoNome: 'Lar Plasticos WhatsApp', grupoConfId: 1, userId: 106, criadoPor: 'felipe_admin' };

function pedir(urlStr, { metodo = 'GET', headers = {}, corpo = null, timeout = 60000 } = {}) {
  return new Promise((ok, erro) => {
    const u = new URL(urlStr);
    const lib = u.protocol === 'http:' ? http : https;
    const dados = corpo == null ? null : (typeof corpo === 'string' ? corpo : JSON.stringify(corpo));
    const h = { ...headers };
    if (dados) h['Content-Length'] = Buffer.byteLength(dados);
    const r = lib.request({ method: metodo, hostname: u.hostname, port: u.port || (u.protocol === 'http:' ? 80 : 443),
      path: u.pathname + u.search, headers: h, rejectUnauthorized: TLS_ESTRITO }, (res) => {
      let b = '';
      res.on('data', (c) => { b += c; });
      res.on('end', () => { let j = null; try { j = JSON.parse(b); } catch (_) { /* não é JSON */ } ok({ status: res.statusCode, json: j, texto: b }); });
    });
    r.on('error', erro);
    r.setTimeout(timeout, () => r.destroy(new Error('timeout')));
    if (dados) r.write(dados);
    r.end();
  });
}

// ---------- Neppo ----------
let tok = { valor: null, expira: 0 };
const configurado = () => Boolean(process.env.NEPPO_USERNAME && process.env.NEPPO_PASSWORD &&
  process.env.NEPPO_CUSTOMER_KEY && process.env.NEPPO_CUSTOMER_SECRET);

async function token() {
  if (tok.valor && Date.now() < tok.expira) return tok.valor;
  const basic = Buffer.from(`${process.env.NEPPO_CUSTOMER_KEY}:${process.env.NEPPO_CUSTOMER_SECRET}`).toString('base64');
  const corpo = `grant_type=password&username=${encodeURIComponent(process.env.NEPPO_USERNAME)}&password=${encodeURIComponent(process.env.NEPPO_PASSWORD)}`;
  const r = await pedir(NEPPO_AUTH, { metodo: 'POST', corpo, headers: { Authorization: 'Basic ' + basic, 'Content-Type': 'application/x-www-form-urlencoded' } });
  if (!r.json || !r.json.access_token) throw new Error(`login na Neppo falhou (HTTP ${r.status})`);
  tok = { valor: r.json.access_token, expira: Date.now() + (Number(r.json.expires_in || 3600) - 120) * 1000 };
  return tok.valor;
}

async function neppo(rota, corpo) {
  const bater = async () => pedir(NEPPO + rota, { metodo: 'POST', corpo, headers: { Authorization: 'Bearer ' + (await token()), 'Content-Type': 'application/json' } });
  let r = await bater();
  if (r.status === 401) { tok = { valor: null, expira: 0 }; r = await bater(); }
  return r;
}

let cacheTpl = { em: 0, lista: null };
async function templates(forcar) {
  if (!forcar && cacheTpl.lista && Date.now() - cacheTpl.em < 10 * 60000) return cacheTpl.lista;
  const lista = [];
  // ⚠️ a API corta em 50 por página e IGNORA size maior → paginar, senão o 110 some
  for (let pg = 0; pg < 20; pg++) {
    const r = await neppo('/chatapi/1.0/api/hsm-template', { conditions: [], page: pg, size: 50 });
    if (r.status >= 300) throw new Error(`templates: HTTP ${r.status}`);
    const parte = (r.json && r.json.results) || [];
    lista.push(...parte);
    if (parte.length < 50) break;
  }
  cacheTpl = { em: Date.now(), lista };
  return lista;
}

const resumoTpl = (t) => ({ id: t.id, nome: t.elementName || t.name || '', namespace: t.nameSpace || null,
  texto: t.template || t.description || '', parametros: Number(t.parameterCount || 0),
  ativo: t.active !== false && t.status !== 'INACTIVE' && t.deleted !== true, idioma: t.language || t.languageCode || null,
  categoria: t.category || null });

async function enviar(c) {
  const fone = String(c.telefone || '').replace(/\D/g, '');
  if (!/^55\d{10,11}$/.test(fone)) return { ok: false, erro: 'telefone inválido (55 + DDD + número)' };
  const t = (await templates()).find((x) => Number(x.id) === Number(c.templateId));
  if (!t) return { ok: false, erro: `template ${c.templateId} não existe na Neppo` };
  if (Number(t.parameterCount || 0) > 0) return { ok: false, erro: `o template ${t.elementName} pede ${t.parameterCount} parâmetro(s) — não suportado` };
  const img = String(c.imagem || '').trim();
  if (img && !/^https:\/\//.test(img)) return { ok: false, erro: 'a imagem do cabeçalho tem de ser https' };
  // template com HEADER de mídia não entrega sem a imagem — e a API aceita mesmo assim (falha muda)
  const ext = img ? ((img.match(/\.[a-z0-9]+(?=$|\?)/i) || ['.jpg'])[0]).toLowerCase() : '.jpg';
  const additionalInfo = JSON.stringify({ namespace: t.nameSpace, elementName: t.elementName, parameters: {},
    medias: img ? { HEADER: [{ url: img, extension: ext }] } : {}, openSession: false });
  const r = await neppo('/chatapi/1.0/api/direct-message/save', {
    phoneNumber: fone, channel: PADRAO.canal, message: t.template || t.description || '',
    groupName: c.grupoNome || PADRAO.grupoNome, additionalInfo, status: 'PROCESSANDO',
    createdBy: PADRAO.criadoPor, userId: PADRAO.userId, senderUserId: null,
    groupConfId: Number(c.grupoConfId || PADRAO.grupoConfId), generatedSession: 0,
  });
  if (r.status >= 200 && r.status < 300 && r.json && r.json.id) return { ok: true, id: r.json.id };
  return { ok: false, erro: `Neppo HTTP ${r.status} ${String(r.texto || '').slice(0, 200)}` };
}

/** TESTE (23/11/2026, pedido do Gabriel): a Neppo entrega TEXTO LIVRE pelo número oficial dentro da janela de 24 h?
 *  Só para os telefones de PONTE_TESTE_FONES (padrão: o do Gabriel). Devolve a resposta crua da Neppo.
 *  modo 'direct' = direct-message/save sem template · modo 'sessao' = messages/save dentro do protocolo aberto. */
async function testeTexto(c) {
  const fone = String(c.telefone || '').replace(/\D/g, '');
  const liberados = String(process.env.PONTE_TESTE_FONES || '5511940144886').split(',').map((x) => x.replace(/\D/g, '')).filter(Boolean);
  if (!liberados.includes(fone)) return { ok: false, erro: 'telefone fora da lista de teste' };
  const texto = String(c.texto || '').trim();
  if (!texto || texto.length > 500) return { ok: false, erro: 'texto vazio ou maior que 500' };
  if (c.modo === 'direct') {
    const r = await neppo('/chatapi/1.0/api/direct-message/save', {
      phoneNumber: fone, channel: PADRAO.canal, message: texto, groupName: PADRAO.grupoNome,
      additionalInfo: JSON.stringify({ openSession: false }), status: 'PROCESSANDO', createdBy: PADRAO.criadoPor,
      userId: PADRAO.userId, senderUserId: null, groupConfId: PADRAO.grupoConfId, generatedSession: 0 });
    return { ok: r.status >= 200 && r.status < 300, http: r.status, id: (r.json && r.json.id) || null, corpo: String(r.texto || '').slice(0, 600) };
  }
  if (c.modo === 'sessao') {
    if (!/^\d+$/.test(String(c.sessionId || ''))) return { ok: false, erro: 'sessionId inválido' };
    const rs = await neppo('/chatapi/1.0/api/v2/user-session', { conditions: [{ key: 'id', value: String(c.sessionId), operator: 'EQNUM', logic: 'AND' }], page: 0, size: 2 });
    const s = ((rs.json && rs.json.results) || [])[0];
    if (!s) return { ok: false, erro: 'sessão não encontrada' };
    if (!String(foneDe(s.user) || '').endsWith(fone.slice(-8))) return { ok: false, erro: 'a sessão não é deste telefone' };
    const u = s.user && typeof s.user === 'object' ? s.user : {};
    const r = await neppo('/chatapi/1.0/api/v2/messages/save', {
      session: { id: s.id }, message: texto, contentType: 'TEXT', sendBy: 'bot',
      toUser: u.userName || ('whatsapp_' + fone) });
    return { ok: r.status >= 200 && r.status < 300, http: r.status, sessao: { id: s.id, protocolo: s.protocol || null, status: s.status || null },
      corpo: String(r.texto || '').slice(0, 600) };
  }
  return { ok: false, erro: "modo: 'direct' ou 'sessao'" };
}

async function status(ids) {
  const out = [];
  for (const id of (Array.isArray(ids) ? ids : []).slice(0, 40)) {
    if (!/^\d+$/.test(String(id))) continue;
    // ⚠️ filtrar por template não funciona; por id, só com EQNUM (EQ dá 500)
    const r = await neppo('/chatapi/1.0/api/direct-message',
      { conditions: [{ key: 'id', value: String(id), operator: 'EQNUM', logic: 'AND' }], page: 0, size: 2 });
    if (r.status >= 300) throw new Error(`status: HTTP ${r.status}`);
    const m = ((r.json && r.json.results) || [])[0];
    if (m) out.push({ id: m.id, status: m.status || null, descricao: m.description || null, sessionId: m.sessionId || null,
      enviadoEm: m.sentAt || null, atualizadoEm: m.updatedAt || null });
  }
  return out;
}

async function mensagens(sessionId) {
  if (!/^\d+$/.test(String(sessionId))) throw new Error('sessionId inválido');
  const r = await neppo('/chatapi/1.0/api/v2/messages', { conditions: [{ key: 'session.id', value: String(sessionId), operator: 'EQNUM', logic: 'AND' }],
    sort: true, sortColumn: 'createdAt', direction: 'ASC', page: 0, size: 50 });
  if (r.status >= 300) throw new Error(`mensagens: HTTP ${r.status}`);
  return ((r.json && r.json.results) || []).filter((m) => m.sendBy === 'user')
    .map((m) => ({ em: m.createdAt || null, tipo: m.contentType || 'TEXT', texto: textoMsg(m) }));
}

/** O que o prospect escreveu. ⚠️ Clique em botão de resposta rápida ("Não tenho interesse") pode chegar com
 *  tipo BUTTON/INTERACTIVE — o TEXTO do botão tem de passar, senão quem recusou vira negócio no Ploomes. */
const TIPO_BOTAO = /BUTTON|INTERACTIVE|QUICK|REPLY|TEMPLATE/i;
function textoMsg(m) {
  let t = m.message;
  if (t && typeof t === 'object') t = t.text || t.title || t.payload || t.body || JSON.stringify(t);
  t = String(t || '');
  if (!m.contentType || m.contentType === 'TEXT' || TIPO_BOTAO.test(m.contentType)) return t;
  return `[${m.contentType}]`;
}

/** Sessões (o atendimento que nasce quando o prospect RESPONDE): protocolo e quem assumiu. Só leitura.
 *  ⚠️ `IN` com vários valores falha em silêncio na Neppo → uma consulta por id (teto 60). */
/* 18/12/2026: TESTE — devolver ao robô uma conversa que está com um atendente (a ideia: atendente pausou,
 * a IA segura o lead). A Neppo não tem rota oficial para isso; o candidato é o user-session/save com o
 * "só robô" (onlyBot). SÓ o telefone de PONTE_TESTE_FONES; guarda a sessão como estava antes de mexer.
 * POST /teste-sessao
 *   { acao:'ler', telefone }                              → as sessões do telefone nos últimos 3 dias
 *   { acao:'molde' }                                      → o atendente-robô e o grupo de uma conversa com o robô agora
 *   { acao:'robo', telefone, sessionId, variante }        → A: só liga o onlyBot · B: onlyBot + robô como atendente + grupo do
 *                                                           robô · C: onlyBot + sem atendente
 *   { acao:'restaurar', telefone, sessionId }             → salva de volta a sessão guardada
 */
const SEGREDO = /^(password|passwordAttendance|email|cpf|birthDate|phone|usingMFA|bsuid)$/;
const semSegredo = (o) => (o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).filter(([k]) => !SEGREDO.test(k))) : o);
const resumoSessao = (s) => {
  const ag = s.agent && typeof s.agent === 'object' ? (s.agent.userName || s.agent.displayName || s.agent.name) : null;
  return { id: s.id, protocolo: s.protocol || s.customProtocol || null, status: s.status || null, soRobo: s.onlyBot === true,
    atendente: ag, ultimoAtendente: typeof s.lastAgent === 'string' ? s.lastAgent : null,
    grupo: (s.groupConf && s.groupConf.name) || null, grupoId: (s.groupConf && s.groupConf.id) || null,
    criadoEm: s.createdAt || null, atendidoEm: s.attendedAt || null, atualizadoEm: s.updatedAt || null,
    atualizadoPor: s.updatedBy || null, encerradoEm: s.closedAt || null };
};
const fonesTeste = () => String(process.env.PONTE_TESTE_FONES || '5511940144886').split(',').map((x) => x.replace(/\D/g, '')).filter(Boolean);
const arqGuardado = (id) => path.join(DATA_DIR, `teste_sessao_${id}.json`);

async function sessaoPorId(id) {
  const r = await neppo('/chatapi/1.0/api/v2/user-session', { conditions: [{ key: 'id', value: String(id), operator: 'EQNUM', logic: 'AND' }], page: 0, size: 2 });
  if (r.status >= 300) throw new Error(`sessão: HTTP ${r.status}`);
  return ((r.json && r.json.results) || [])[0] || null;
}

async function sessoesRecentes(horas, maxPaginas) {
  const ate = Date.now() + 3600000, desde = ate - horas * 3600000;
  const conditions = [{ key: 'createdAt', value: String(desde), operator: 'AFTER', logic: 'AND' },
    { key: 'createdAt', value: String(ate), operator: 'BEFORE', logic: 'AND' }];
  const todas = [];
  for (let pg = 0; pg < maxPaginas; pg++) {
    const r = await neppo('/chatapi/1.0/api/v2/user-session', { conditions, page: pg, size: 50 });
    if (r.status >= 300) throw new Error(`sessões recentes: HTTP ${r.status}`);
    const parte = (r.json && r.json.results) || [];
    todas.push(...parte);
    if (parte.length < 50) break;
  }
  return todas;
}

// a conversa que está com o robô agora: o "atendente" é o usuário do robô (…@botserver)
async function moldeRobo() {
  const lista = (await sessoesRecentes(12, 10)).filter((s) => s.status === 'OPEN' && s.onlyBot === true &&
    s.agent && typeof s.agent === 'object' && /@botserver$/.test(String(s.agent.userName || '')) && s.groupConf);
  lista.sort((a, b) => (isoBr(b.createdAt) || 0) - (isoBr(a.createdAt) || 0));
  const s = lista[0];
  return s ? { agent: s.agent, groupConf: s.groupConf, sessaoModelo: s.id } : null;
}

async function testeSessao(c) {
  const acao = String(c.acao || '');
  if (acao === 'molde') {
    const m = await moldeRobo();
    if (!m) return { ok: false, erro: 'nenhuma conversa com o robô aberta nas últimas 12 horas' };
    return { ok: true, robo: semSegredo(m.agent), grupo: { id: m.groupConf.id, name: m.groupConf.name }, sessaoModelo: m.sessaoModelo };
  }
  const fone = String(c.telefone || '').replace(/\D/g, '');
  if (!fonesTeste().includes(fone)) return { ok: false, erro: 'telefone fora da lista de teste' };
  const doTelefone = (s) => String(foneDe(s && s.user) || '').endsWith(fone.slice(-8));
  if (acao === 'ler') {
    const minhas = (await sessoesRecentes(72, 30)).filter(doTelefone);
    return { ok: true, itens: minhas.map(resumoSessao) };
  }
  if (!/^\d+$/.test(String(c.sessionId || ''))) return { ok: false, erro: 'sessionId inválido' };
  const id = String(c.sessionId);
  const s = await sessaoPorId(id);
  if (!s) return { ok: false, erro: 'sessão não encontrada' };
  if (!doTelefone(s)) return { ok: false, erro: 'a sessão não é deste telefone' };

  if (acao === 'robo') {
    const variante = String(c.variante || '').toUpperCase();
    if (!['A', 'B', 'C'].includes(variante)) return { ok: false, erro: "variante: 'A', 'B' ou 'C'" };
    if (s.status === 'CLOSED') return { ok: false, erro: 'a sessão já está encerrada' };
    // guarda UMA vez: a 2ª tentativa não pode sobrescrever o original com um estado já mexido
    if (!fs.existsSync(arqGuardado(id))) fs.writeFileSync(arqGuardado(id), JSON.stringify({ guardadoEm: new Date().toISOString(), sessao: s }));
    const novo = JSON.parse(JSON.stringify(s));
    novo.onlyBot = true;
    if (variante === 'B') {
      const m = await moldeRobo();
      if (!m) return { ok: false, erro: 'sem conversa com o robô para copiar o atendente-robô e o grupo' };
      novo.agent = m.agent; novo.groupConf = m.groupConf; novo.status = 'OPEN';
    }
    if (variante === 'C') novo.agent = null;
    const r = await neppo('/chatapi/1.0/api/v2/user-session/save', novo);
    const depois = await sessaoPorId(id);
    return { ok: r.status >= 200 && r.status < 300, http: r.status, variante, antes: resumoSessao(s),
      depois: depois ? resumoSessao(depois) : null, corpo: String(r.texto || '').slice(0, 600) };
  }
  if (acao === 'restaurar') {
    let g;
    try { g = JSON.parse(fs.readFileSync(arqGuardado(id), 'utf8')); } catch (_) { return { ok: false, erro: 'não há sessão guardada para restaurar' }; }
    const r = await neppo('/chatapi/1.0/api/v2/user-session/save', g.sessao);
    const depois = await sessaoPorId(id);
    const ok = r.status >= 200 && r.status < 300;
    if (ok) fs.renameSync(arqGuardado(id), arqGuardado(id).replace(/\.json$/, `.restaurado-${Date.now()}.json`));
    return { ok, http: r.status, guardadoEm: g.guardadoEm, antes: resumoSessao(s), depois: depois ? resumoSessao(depois) : null,
      corpo: String(r.texto || '').slice(0, 600) };
  }
  return { ok: false, erro: "acao: 'ler', 'molde', 'robo' ou 'restaurar'" };
}

/* 18/12/2026: a configuração de atendimento da Neppo (grupos, motivos de pausa, robôs), SÓ LEITURA, sem dado pessoal:
 * o usuário dentro do grupo (atendente padrão, final, de inatividade) sai só com id/login/tipo. Para ver se a Neppo
 * tem jeito oficial de tirar a conversa do atendente que pausou. */
const pessoaCurta = (u) => (u && typeof u === 'object' ? { id: u.id, userName: u.userName || null, typeUser: u.typeUser || null } : u);
async function listarTudo(rota, maxPaginas) {
  const out = [];
  for (let pg = 0; pg < maxPaginas; pg++) {
    const r = await neppo(rota, { conditions: [], page: pg, size: 50 });
    if (r.status >= 300) throw new Error(`${rota}: HTTP ${r.status}`);
    const parte = (r.json && r.json.results) || [];
    out.push(...parte);
    if (parte.length < 50) break;
  }
  return out;
}
async function configAtendimento() {
  const grupos = (await listarTudo('/chatapi/1.0/api/v2/groups', 10)).map((g) => {
    const o = {};
    for (const [k, v] of Object.entries(g)) {
      if (['defaultAgent', 'finalAgent', 'inactivityAgent', 'updatedBy', 'createdBy'].includes(k)) o[k] = pessoaCurta(v);
      else if (v && typeof v === 'object' && !Array.isArray(v)) o[k] = { id: v.id, name: v.name || v.value || null };
      else o[k] = v;
    }
    return o;
  });
  let motivos = null, robos = null, erros = {};
  try { motivos = await listarTudo('/chatapi/1.0/api/v2/pause-reasons', 4); } catch (e) { erros.motivos = e.message; }
  try {
    robos = (await listarTudo('/chatapi/1.0/api/v2/bot', 4)).map((b) => Object.fromEntries(Object.entries(b)
      .filter(([k]) => !/tree|survey|password|token/i.test(k)).map(([k, v]) => [k, v && typeof v === 'object' ? (Array.isArray(v) ? v.length : pessoaCurta(v)) : v])));
  } catch (e) { erros.robos = e.message; }
  return { grupos, motivos, robos, erros };
}

async function sessoes(ids) {
  const out = [];
  for (const id of (Array.isArray(ids) ? ids : []).slice(0, 60)) {
    if (!/^\d+$/.test(String(id))) continue;
    const r = await neppo('/chatapi/1.0/api/v2/user-session', { conditions: [{ key: 'id', value: String(id), operator: 'EQNUM', logic: 'AND' }], page: 0, size: 2 });
    if (r.status >= 300) throw new Error(`sessões: HTTP ${r.status}`);
    const s = ((r.json && r.json.results) || [])[0];
    if (!s) continue;
    // agent = objeto User (displayName/name/userName); lastAgent = texto (o login de quem atendeu por último)
    const ag = s.agent && typeof s.agent === 'object' ? (s.agent.displayName || s.agent.name || s.agent.userName) : null;
    const ult = typeof s.lastAgent === 'string' && s.lastAgent.trim() ? s.lastAgent.trim() : null;
    out.push({ id: s.id, protocolo: s.protocol || s.customProtocol || null, status: s.status || null,
      atendente: ag || ult || null, atendidoEm: s.attendedAt || null, encerradoEm: s.closedAt || null,
      grupo: (s.groupConf && s.groupConf.name) || null });
  }
  return out;
}

/** O template como a Neppo devolve (para ver se tem cabeçalho de mídia). Só leitura. */
async function templateBruto(id) {
  const t = (await templates(true)).find((x) => Number(x.id) === Number(id));
  if (!t) throw new Error(`template ${id} não existe`);
  return t;
}

/** Histórico de DISPAROS da Neppo cujo texto contém `texto` (ex.: "Peguei seu contato" = os templates de
 *  prospecção). Só leitura. Serve para não mandar de novo para quem já recebeu quando o volume da Lara
 *  antiga se perdeu. ⚠️ Filtrar por template não funciona na Neppo — por isso o filtro é pelo texto. */
async function historico(texto, maxPaginas) {
  const t = String(texto || '').trim();
  if (t.length < 6) throw new Error('texto curto demais para filtrar');
  const ler = async (valor) => {
    const out = [];
    for (let pg = 0; pg < Math.min(Number(maxPaginas) || 40, 80); pg++) {
      const r = await neppo('/chatapi/1.0/api/direct-message', { conditions: [{ key: 'message', value: valor, operator: 'LIKE', logic: 'AND' }], page: pg, size: 50 });
      if (r.status >= 300) throw new Error(`histórico: HTTP ${r.status}`);
      const parte = (r.json && r.json.results) || [];
      out.push(...parte);
      if (parte.length < 50) break;
    }
    return out;
  };
  let itens = await ler(`%${t}%`);
  let modo = 'curinga';
  if (!itens.length) { itens = await ler(t); modo = 'literal'; }
  return { modo, itens: itens.map((m) => ({ id: m.id, telefone: String(m.phoneNumber || '').replace(/\D/g, ''), status: m.status || null,
    descricao: m.description || null, sessionId: m.sessionId || null, enviadoEm: m.sentAt || m.createdAt || null, grupo: m.groupName || null })) };
}

/** A conversa INTEIRA de um protocolo (cliente, atendente, bot e sistema), em ordem. Só leitura.
 *  É o "abrir a conversa" do Aeroporto de Leads: prova do que foi (ou não foi) respondido.
 *  Até 8 páginas de 50 (400 mensagens); mídia volta com o link https da Neppo. */
async function conversa(sessionId) {
  if (!/^\d+$/.test(String(sessionId))) throw new Error('sessionId inválido');
  const out = [];
  let truncada = false;
  for (let pg = 0; pg < 8; pg++) {
    const r = await neppo('/chatapi/1.0/api/v2/messages', { conditions: [{ key: 'session.id', value: String(sessionId), operator: 'EQNUM', logic: 'AND' }],
      sort: true, sortColumn: 'createdAt', direction: 'ASC', page: pg, size: 50 });
    if (r.status >= 300) throw new Error(`conversa: HTTP ${r.status}`);
    const parte = (r.json && r.json.results) || [];
    out.push(...parte);
    if (parte.length < 50) break;
    if (pg === 7) truncada = true;
  }
  const quem = (m) => {
    if (m.sendBy === 'user') return 'cliente';
    if (m.sendBy === 'bot' || /@botserver/i.test(String(m.fromUser || ''))) return 'bot';
    if (m.sendBy === 'system') return 'sistema';
    const a = m.agent && typeof m.agent === 'object' ? (m.agent.displayName || m.agent.name) : null;
    return a || String(m.fromUser || 'atendente');
  };
  return { truncada, itens: out.map((m) => {
    const midia = m.contentType && m.contentType !== 'TEXT' && typeof m.message === 'string' && /^https:\/\//.test(m.message) ? m.message : null;
    return { em: m.createdAt || null, de: m.sendBy || null, quem: quem(m), tipo: m.contentType || 'TEXT',
      texto: midia ? (m.caption || '') : textoMsg(m), midia };
  }) };
}

/** Sessões (protocolos) CRIADAS numa janela — para o Aeroporto de Leads cruzar telefone × Ploomes. Só leitura.
 *  Uma página por chamada (a Neppo corta em 50); quem chama pagina. `contar` devolve só o total.
 *  ⚠️ AFTER/BEFORE só filtram com EPOCH EM MS — e, se a Neppo ignorar o filtro, ela devolve a base inteira
 *  sem erro. Por isso a rota confere as datas que voltaram e marca `filtroIgnorado` (quem chama aborta). */
const SP_MS = 3 * 3600000;
const isoBr = (s) => { const t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(String(s)) ? s : String(s) + '-03:00'); return Number.isNaN(t) ? null : t; };
function foneDe(u) {
  if (!u || typeof u !== 'object') return null;
  for (const k of ['phone', 'mobilePhone', 'cellPhone', 'whatsapp', 'phoneNumber']) {
    const d = String(u[k] || '').replace(/\D/g, '');
    if (d.length >= 10) return d;
  }
  for (const k of ['userName', 'username', 'login', 'externalId', 'identifier']) {
    const m = String(u[k] || '').match(/(\d{10,13})/);
    if (m) return m[1];
  }
  return null;
}
async function sessoesJanela(c) {
  const desde = Number(c.desde), ate = Number(c.ate), pagina = Number(c.pagina || 0);
  if (!Number.isInteger(desde) || !Number.isInteger(ate) || desde <= 0 || ate <= desde) throw new Error('janela inválida (desde/ate em epoch ms)');
  if (ate - desde > 400 * 86400000) throw new Error('janela longa demais (máx 400 dias)');
  if (!Number.isInteger(pagina) || pagina < 0 || pagina > 2000) throw new Error('página inválida');
  const conditions = [{ key: 'createdAt', value: String(desde), operator: 'AFTER', logic: 'AND' },
    { key: 'createdAt', value: String(ate), operator: 'BEFORE', logic: 'AND' }];
  if (c.contar) {
    const r = await neppo('/chatapi/1.0/api/v2/user-session/count', { conditions });
    if (r.status >= 300) throw new Error(`contagem: HTTP ${r.status}`);
    const n = typeof r.json === 'number' ? r.json : Number(String(r.texto || '').trim());
    if (!Number.isFinite(n)) throw new Error('contagem: resposta não numérica');
    return { total: n };
  }
  const r = await neppo('/chatapi/1.0/api/v2/user-session', { conditions, page: pagina, size: 50 });
  if (r.status >= 300) throw new Error(`sessões da janela: HTTP ${r.status}`);
  const lista = (r.json && r.json.results) || [];
  // folga de 2 dias nas pontas: a Neppo guarda horário de Brasília sem fuso e o epoch é UTC
  const fora = lista.filter((s) => { const t = isoBr(s.createdAt); return t != null && (t < desde - 2 * 86400000 - SP_MS || t > ate + 2 * 86400000); }).length;
  const itens = lista.map((s) => {
    const ag = s.agent && typeof s.agent === 'object' ? (s.agent.displayName || s.agent.name || s.agent.userName) : null;
    const ult = typeof s.lastAgent === 'string' && s.lastAgent.trim() ? s.lastAgent.trim() : null;
    const u = s.user && typeof s.user === 'object' ? s.user : {};
    return { id: s.id, protocolo: s.protocol || s.customProtocol || null, status: s.status || null,
      criadoEm: s.createdAt || null, atendidoEm: s.attendedAt || null, encerradoEm: s.closedAt || null,
      atendente: ag || ult || null, grupo: (s.groupConf && s.groupConf.name) || null,
      canal: s.channel || u.channel || s.originUser || null, telefone: foneDe(u),
      nome: u.name || u.displayName || u.fullName || u.firstName || null,
      envioAtivo: s.directMessageId || null, soBot: s.onlyBot === true };
  });
  const out = { pagina, itens, fim: lista.length < 50, filtroIgnorado: lista.length > 0 && fora > lista.length / 2 };
  if (c.debug && lista[0]) out.campos = { sessao: Object.keys(lista[0]), usuario: Object.keys(lista[0].user || {}) };
  return out;
}

/** Atendentes: o status de agora e o que mudou hoje (entrou, pausou, voltou, saiu). Só leitura.
 *  O status sozinho pode não dizer que é pausa — o MOTIVO só vem no histórico (agent-hist.pauseReasonsId). Aqui vai o
 *  dado cru, enxuto; quem decide "está pausado" é o cockpit (agentes_neppo.js), que muda sem mexer nesta ponte.
 *  O histórico é pedido do mais novo para o mais velho e para quando passa da janela: se a Neppo ignorar o filtro de
 *  data (faz isso calada) a leitura não varre a base inteira. */
let cacheAg = { em: 0, v: null, voo: null }, cacheMot = { em: 0, v: null };
const msDe = (v) => (typeof v === 'number' ? v : (v ? isoBr(v) : null));
const lista = (r, oque) => { if (r.status >= 300 || !r.json || !Array.isArray(r.json.results)) throw new Error(`${oque}: HTTP ${r.status}`); return r.json.results; };
/** O histórico de HOJE. São ~600 eventos por dia (a cada recarga do navegador a Neppo grava LOGOUT + LOGIN), então a 1ª
 *  leitura pagina tudo e as seguintes param no último evento que já conheciam. */
let hist = { dia: null, porId: new Map() };
const campoTipos = (o, n) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, v && typeof v === 'object' ? (n ? campoTipos(v, n - 1) : 'objeto') : v === null ? 'nulo' : typeof v]));
async function lerHistorico(agentes) {
  const dia = new Date(Date.now() - SP_MS).toISOString().slice(0, 10), desde = Date.parse(dia + 'T00:00:00-03:00');
  if (hist.dia !== dia) hist = { dia, porId: new Map() };
  const porLogin = new Map(agentes.filter((x) => x.login).map((x) => [String(x.login).toLowerCase(), x.id]));
  const porUsuario = new Map(agentes.filter((x) => x.usuario).map((x) => [x.usuario, x.id])), ids = new Set(agentes.map((x) => x.id));
  // o atendente do evento: o agente; sem ele, o usuário; sem ele, o login de quem gravou
  const dono = (e) => {
    const ag = e.agent && typeof e.agent === 'object' ? e.agent : null, us = e.user || (ag && ag.user) || null;
    if (ag && ids.has(ag.id)) return ag.id;
    if (e.agentId != null && ids.has(e.agentId)) return e.agentId;
    for (const u of [us, ag]) if (u && typeof u === 'object') {
      if (u.agent && ids.has(u.agent.id)) return u.agent.id;
      if (porUsuario.has(u.id)) return porUsuario.get(u.id);
      if (porLogin.has(String(u.userName || '').toLowerCase())) return porLogin.get(String(u.userName).toLowerCase());
    }
    return porLogin.get(String(e.updatedBy || e.createdBy || '').toLowerCase()) || null;
  };
  let ordenado = true, fim = false, eventosErro = null, campos = null;
  const novos = new Map();
  const pedir = (pg) => neppo('/chatapi/1.0/api/v2/agent-hist', Object.assign({ conditions: [{ key: 'createdAt', value: String(desde), operator: 'AFTER', logic: 'AND' }], page: pg, size: 50 },
    ordenado ? { sort: true, sortColumn: 'createdAt', direction: 'DESC' } : {}));
  try {
    for (let pg = 0; pg < 40; pg++) {
      let r = await pedir(pg);
      if (pg === 0 && r.status >= 400) { ordenado = false; r = await pedir(pg); }   // sem aceitar ordenação
      const l = lista(r, 'histórico dos atendentes');
      if (pg === 0 && l[0]) campos = Object.assign(campoTipos(l[0], 1), { _gravadoPor: typeof l[0].updatedBy === 'string' ? l[0].updatedBy.slice(0, 40) : null });
      let velhos = 0, conhecidos = 0;
      for (const e of l) {
        if (e.id != null && hist.porId.has(e.id)) { conhecidos++; continue; }
        const em = msDe(e.createdAt);
        if (em == null || em < desde) { velhos++; continue; }
        const m = e.pauseReasonsId && typeof e.pauseReasonsId === 'object' ? e.pauseReasonsId : null;
        novos.set(e.id, { id: e.id, agente: dono(e), em, status: e.status || null, mudanca: e.descriptionOfChange || null,
          motivo: m ? m.value || null : null, motivoId: m ? m.id : (typeof e.pauseReasonsId === 'number' ? e.pauseReasonsId : null) });
      }
      if (l.length < 50 || (ordenado && (velhos || conhecidos)) || velhos + conhecidos === l.length) { fim = true; break; }
    }
    if (!fim) eventosErro = 'histórico longo demais: veio cortado';
    else for (const [id, e] of novos) hist.porId.set(id, e);   // só guarda leitura inteira: uma cortada deixaria um buraco para sempre
  } catch (e) { eventosErro = e.message; }
  const todos = new Map([...hist.porId, ...novos]);
  return { eventos: [...todos.values()].sort((x, y) => y.em - x.em || y.id - x.id), eventosErro, ordenado, campos };
}
async function lerAgentes() {
  const agentes = [];
  for (let pg = 0; pg < 10; pg++) {
    const l = lista(await neppo('/chatapi/1.0/api/v2/agent', { conditions: [], page: pg, size: 50 }), 'atendentes');
    for (const x of l) {
      // a Neppo ora devolve o agente com o usuário dentro, ora o usuário com o agente dentro
      const usuarioFora = x.agent && typeof x.agent === 'object';
      const ag = usuarioFora ? x.agent : x, us = usuarioFora ? x : (x.user && typeof x.user === 'object' ? x.user : {});
      agentes.push({ id: ag.id, nome: us.displayName || us.name || us.userName || null, login: us.userName || null, usuario: us.id == null ? null : us.id,
        status: ag.status || null, pausado: typeof ag.paused === 'boolean' ? ag.paused : null,
        robo: ag.virtualAgent === true || us.typeUser === 'BOT', ativo: us.active !== false, atualizadoEm: msDe(ag.updatedAt) });
    }
    if (l.length < 50) break;
  }
  const { eventos, eventosErro, ordenado, campos } = await lerHistorico(agentes);
  if (!cacheMot.v || Date.now() - cacheMot.em > 30 * 60000) {
    try {
      const l = lista(await neppo('/chatapi/1.0/api/v2/pause-reasons', { conditions: [], page: 0, size: 50 }), 'motivos de pausa');
      cacheMot = { em: Date.now(), v: l.map((m) => ({ id: m.id, nome: m.value || null, tempo: m.pauseTime == null ? null : m.pauseTime, controla: m.controlPauseTime === true, ativo: m.active !== false })) };
    } catch (_) { /* sem os motivos a tela só não mostra o limite */ }
  }
  return { em: Date.now(), agentes, eventos, eventosErro, ordenado, campos, motivos: cacheMot.v || [] };
}
function agentes() {
  if (cacheAg.v && Date.now() - cacheAg.em < 20000) return Promise.resolve(cacheAg.v);
  if (!cacheAg.voo) cacheAg.voo = lerAgentes().then((v) => { cacheAg.v = v; cacheAg.em = Date.now(); return v; }).finally(() => { cacheAg.voo = null; });
  return cacheAg.voo;
}

function legado() {
  const ler = (f, pad) => { try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), 'utf8')); } catch (_) { return pad; } };
  return { leads: ler('leads.json', []), estado: ler('state.json', {}) };
}

// ---------- HTTP ----------
function chaveOk(req) {
  const chave = process.env.COCKPIT_KEY || '';
  return Boolean(chave) && req.headers['x-cockpit-key'] === chave;
}

function corpoJson(req) {
  return new Promise((ok) => { let b = ''; req.on('data', (c) => { b += c; if (b.length > 2e5) req.destroy(); }); req.on('end', () => { try { ok(b ? JSON.parse(b) : {}); } catch (_) { ok({}); } }); });
}

const srv = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const enviarJson = (s, o) => { res.writeHead(s, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
  try {
    if (u.pathname === '/health') return enviarJson(200, { ok: true, servico: 'ponte-neppo', neppo: configurado(), chave: Boolean(process.env.COCKPIT_KEY) });
    if (!process.env.COCKPIT_KEY) return enviarJson(503, { erro: 'COCKPIT_KEY não configurada' });
    if (!chaveOk(req)) return enviarJson(401, { erro: 'chave inválida' });
    if (!configurado()) return enviarJson(503, { erro: 'credenciais da Neppo ausentes' });
    if (req.method === 'GET' && u.pathname === '/templates') {
      return enviarJson(200, { itens: (await templates(u.searchParams.get('forcar') === '1')).map(resumoTpl) });
    }
    if (req.method === 'POST' && u.pathname === '/enviar') return enviarJson(200, await enviar(await corpoJson(req)));
    if (req.method === 'POST' && u.pathname === '/teste-sessao') return enviarJson(200, await testeSessao(await corpoJson(req)));
    if (req.method === 'POST' && u.pathname === '/teste-texto') return enviarJson(200, await testeTexto(await corpoJson(req)));
    if (req.method === 'POST' && u.pathname === '/status') return enviarJson(200, { itens: await status((await corpoJson(req)).ids) });
    if (req.method === 'POST' && u.pathname === '/mensagens') return enviarJson(200, { itens: await mensagens((await corpoJson(req)).sessionId) });
    if (req.method === 'POST' && u.pathname === '/sessoes') return enviarJson(200, { itens: await sessoes((await corpoJson(req)).ids) });
    if (req.method === 'POST' && u.pathname === '/sessoes-janela') return enviarJson(200, await sessoesJanela(await corpoJson(req)));
    if (req.method === 'POST' && u.pathname === '/conversa') return enviarJson(200, await conversa((await corpoJson(req)).sessionId));
    if (req.method === 'GET' && u.pathname === '/config-atendimento') return enviarJson(200, await configAtendimento());
    if (req.method === 'GET' && u.pathname === '/agentes') return enviarJson(200, await agentes());
    let mt;
    if (req.method === 'GET' && (mt = u.pathname.match(/^\/templates\/(\d+)$/))) return enviarJson(200, await templateBruto(mt[1]));
    if (req.method === 'GET' && u.pathname === '/legado') return enviarJson(200, legado());
    if (req.method === 'GET' && u.pathname === '/historico') return enviarJson(200, await historico(u.searchParams.get('texto'), u.searchParams.get('paginas')));
    return enviarJson(404, { erro: 'rota inexistente' });
  } catch (e) {
    return enviarJson(502, { erro: e.message });
  }
});

if (require.main === module) {
  srv.listen(PORT, () => console.log(`ponte-neppo no ar :${PORT} · neppo ${configurado() ? 'ok' : 'SEM credencial'} · chave ${process.env.COCKPIT_KEY ? 'ok' : 'AUSENTE'}`));
}
module.exports = { srv };
