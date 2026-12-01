// Conta e sessão (Supabase). Quando a configuração não existe, o site segue em modo local.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../config.js';

// Versão fixa do SDK. Atualize deliberadamente, testando antes.
const SDK_URLS = [
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm',
  'https://esm.sh/@supabase/supabase-js@2.45.4',
  'https://cdn.skypack.dev/@supabase/supabase-js@2.45.4',
];

export const backendEnabled = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

let client = null;
const session = { user: null, profile: null, ready: false, error: null };
const listeners = new Set();

export function getSession() {
  return { ...session };
}

export function getDb() {
  return client;
}

export function onSessionChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit() {
  for (const fn of listeners) fn(getSession());
}

async function fetchProfile(userId) {
  const { data, error } = await client
    .from('profiles')
    .select('id, full_name, role')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function refreshFromClient() {
  const { data } = await client.auth.getSession();
  session.user = data.session?.user ?? null;
  try {
    session.profile = session.user ? await fetchProfile(session.user.id) : null;
  } catch (error) {
    session.profile = null;
    console.warn('FuturoLab: não foi possível ler o perfil.', error);
  }
  emit();
}

async function loadSdk() {
  let last = null;
  for (const url of SDK_URLS) {
    try {
      return await import(/* @vite-ignore */ url);
    } catch (error) {
      last = error;
      console.warn('FuturoLab: SDK não carregou de', url, error);
    }
  }
  throw last;
}

async function connect() {
  const { createClient } = await loadSdk();
  client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
  });
  // Não use await nem chame o Supabase direto aqui dentro: isso trava o SDK (deadlock conhecido).
  // Por isso a atualização é adiada com setTimeout.
  client.auth.onAuthStateChange((event) => {
    if (event === 'PASSWORD_RECOVERY') {
      location.hash = '#/redefinir-senha';
    }
    setTimeout(() => refreshFromClient().catch((e) => console.warn('FuturoLab: falha ao atualizar a sessão.', e)), 0);
  });
  await refreshFromClient();
}

export async function initBackend() {
  if (!backendEnabled) {
    session.ready = true;
    return;
  }
  try {
    // Limite de 8 s: a tela nunca deve ficar em branco esperando a conta.
    await Promise.race([
      connect(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 8000)),
    ]);
  } catch (error) {
    session.error = 'Não foi possível conectar ao serviço de conta. O site segue em modo local.';
    console.warn('FuturoLab: falha ao iniciar a conta.', error);
    if (!client?.auth) client = null;
  }
  session.ready = true;
  emit();
}

// Se o SDK não carregou no início (internet instável, CDN), tenta de novo na hora da ação.
async function requireClient() {
  if (!client) {
    try {
      await connect();
      session.error = null;
    } catch (error) {
      client = null;
      console.warn('FuturoLab: falha ao reconectar.', error);
      throw new Error('SDK_LOAD_FAILED');
    }
  }
  return client;
}

function appUrl(hash) {
  return `${location.origin}${location.pathname}${hash}`;
}

// Mensagens em português para os erros mais comuns do serviço.
export function friendlyError(error) {
  if (error?.code === 'P0001') return error.message; // mensagem lançada pelo próprio banco, já em português
  if (error?.code === 'PGRST202') return 'Falta rodar o passo 6 do SQL no Supabase (código de professor).';
  if (error?.code === '42501') return 'Você não tem permissão para realizar esta ação.';
  const m = String(error?.message ?? '').toLowerCase();
  if (m.includes('invalid api key') || m.includes('apikey') || m.includes('jwt')) {
    return 'Configuração do site inválida (chave do Supabase). Avise o administrador.';
  }
  if (m.includes('database error saving new user')) return 'Erro ao criar o perfil no banco. Avise o administrador (SQL dos passos 1 a 5).';
  if (m.includes('signups not allowed') || m.includes('signup is disabled')) return 'Novos cadastros estão desativados neste site.';
  if (m.includes('invalid login')) return 'E-mail ou senha incorretos.';
  if (m.includes('already registered') || m.includes('already been registered')) return 'Já existe uma conta com este e-mail.';
  if (m.includes('email not confirmed')) return 'Confirme seu e-mail antes de entrar. Verifique sua caixa de entrada.';
  if (m.includes('password should be at least')) return 'A senha precisa ter pelo menos 8 caracteres.';
  if (m.includes('rate limit') || m.includes('too many') || m.includes('security purposes')) {
    return 'Muitas tentativas. Aguarde alguns minutos e tente novamente.';
  }
  if (m.includes('sdk_load_failed') || m.includes('serviço de conta')) {
    return 'Não foi possível carregar o componente de conta (o navegador não conseguiu baixar o SDK). Recarregue a página; se persistir, troque de rede ou navegador.';
  }
  if (m.includes('failed to fetch') || m.includes('network') || m.includes('load failed')) {
    return 'O site não conseguiu falar com o Supabase. Verifique se o projeto não está pausado e se a SUPABASE_URL está correta.';
  }
  return 'Não foi possível concluir a ação. Tente novamente.';
}

export async function checkTeacherCode(code) {
  const { data, error } = await (await requireClient()).rpc('check_teacher_code', { code: String(code ?? '') });
  if (error) throw error;
  return data === true;
}

export async function signUp({ email, password, name, role = 'student', teacherCode = '' }) {
  const teacher = role === 'teacher';
  const { data, error } = await (await requireClient()).auth.signUp({
    email,
    password,
    options: {
      data: { full_name: name, role: teacher ? 'teacher' : 'student', ...(teacher ? { teacher_code: teacherCode } : {}) },
      emailRedirectTo: appUrl('#/entrar'),
    },
  });
  if (error) throw error;
  return { needsConfirmation: !data.session };
}

export async function signIn(email, password) {
  const { error } = await (await requireClient()).auth.signInWithPassword({ email, password });
  if (error) throw error;
  await refreshFromClient();
}

export async function signOut() {
  const db = await requireClient();
  // Primeiro tenta encerrar no servidor e neste aparelho. Se o servidor recusar
  // (sessão antiga, rede), encerra só neste aparelho, que é o que importa para trocar de conta.
  try {
    const { error } = await db.auth.signOut();
    if (error) throw error;
  } catch (error) {
    console.warn('FuturoLab: saída global falhou, limpando a sessão local.', error);
    try {
      await db.auth.signOut({ scope: 'local' });
    } catch (localError) {
      console.warn('FuturoLab: saída local também falhou.', localError);
    }
  }
  // Garantia final: remove qualquer sessão salva do Supabase neste navegador.
  try {
    Object.keys(localStorage).filter((k) => k.startsWith('sb-')).forEach((k) => localStorage.removeItem(k));
  } catch {
    /* armazenamento bloqueado: nada a fazer */
  }
  session.user = null;
  session.profile = null;
  emit();
}

// Resposta idêntica para e-mails existentes e inexistentes, para não revelar quais contas existem.
export async function requestPasswordReset(email) {
  const { error } = await (await requireClient()).auth.resetPasswordForEmail(email, {
    redirectTo: appUrl('#/redefinir-senha'),
  });
  if (error && !String(error.message).toLowerCase().includes('rate limit')) throw error;
}

export async function setNewPassword(password) {
  const { error } = await (await requireClient()).auth.updateUser({ password });
  if (error) throw error;
}

// Recarrega usuário e perfil da sessão atual (ex.: depois de alterar o nome).
export async function reloadSession() {
  if (client) await refreshFromClient();
        }
