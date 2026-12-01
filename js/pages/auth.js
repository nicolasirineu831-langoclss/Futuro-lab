import { el, card, pageHead, field, textInput, notice, emptyState, toast, sectionTitle, tag } from '../ui.js';
import { getSession, backendEnabled, signIn, signUp, checkTeacherCode, signOut, requestPasswordReset, setNewPassword, friendlyError, reloadSession } from '../services/backend.js';
import { updateMyName } from '../services/online.js';
import { validateEmail, validatePassword, validateName } from '../services/validate.js';

export const ROLE_LABEL = { student: 'Estudante', teacher: 'Professor', admin: 'Administrador' };

function setError(input, errorEl, message) {
  errorEl.textContent = message;
  input.setAttribute('aria-invalid', 'true');
  input.focus();
}

// Desativa o botão durante a ação, para evitar envios duplicados.
async function busy(button, fn) {
  if (button.disabled) return;
  const label = button.textContent;
  button.disabled = true;
  button.textContent = 'Aguarde...';
  try {
    return await fn();
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

function backendOff(ctx) {
  return emptyState({
    title: 'Conta online não configurada.',
    text: 'Esta função precisa do serviço de conta. Quem publica o site deve configurar as chaves em js/config.js (veja o README).',
    action: { label: 'Voltar ao início', href: '#/' },
  });
}

function errorLine() {
  return el('p', { class: 'field-error', role: 'alert', 'aria-live': 'assertive' });
}

function renderAccess(outlet, ctx, initialMode) {
  ctx.setTitle(initialMode === 'signup' ? 'Criar conta' : 'Entrar');
  if (!backendEnabled) return outlet.append(backendOff(ctx));
  if (getSession().user) return ctx.navigate('/');

  let mode = initialMode; // 'login' | 'signup'
  let role = 'student'; // 'student' | 'teacher'

  const name = textInput({ id: 'access-name', autocomplete: 'name', maxlength: '40' });
  const email = textInput({ id: 'access-email', type: 'email', autocomplete: 'email', inputmode: 'email' });
  const password = textInput({ id: 'access-password', type: 'password' });
  const confirm = textInput({ id: 'access-confirm', type: 'password', autocomplete: 'new-password' });
  const code = textInput({ id: 'access-code', type: 'password', autocomplete: 'off' });
  const nameField = field('Nome completo', name, 'Como você quer aparecer na plataforma.');
  const confirmField = field('Confirmar senha', confirm);
  const codeField = field('Código de professor(a)', code, 'Peça o código à administração.');
  const passField = field('Senha', password);
  const hint = el('p', { class: 'muted' });
  const error = errorLine();
  const button = el('button', { class: 'btn btn-primary', type: 'submit' }, 'Entrar');

  const roleBtns = {
    student: el('button', { type: 'button', onclick: () => { role = 'student'; sync(); } }, 'Sou estudante'),
    teacher: el('button', { type: 'button', onclick: () => { role = 'teacher'; sync(); } }, 'Sou professor(a)'),
  };
  const modeBtns = {
    login: el('button', { type: 'button', onclick: () => { mode = 'login'; sync(); } }, 'Entrar'),
    signup: el('button', { type: 'button', onclick: () => { mode = 'signup'; sync(); } }, 'Criar conta'),
  };

  function sync() {
    const mark = (btns, current) => {
      for (const [key, btn] of Object.entries(btns)) {
        const on = key === current;
        btn.className = `btn ${on ? 'btn-primary' : 'btn-ghost'}`;
        btn.setAttribute('aria-pressed', String(on));
      }
    };
    mark(roleBtns, role);
    mark(modeBtns, mode);
    const signup = mode === 'signup';
    nameField.style.display = signup ? '' : 'none';
    confirmField.style.display = signup ? '' : 'none';
    codeField.style.display = signup && role === 'teacher' ? '' : 'none';
    password.setAttribute('autocomplete', signup ? 'new-password' : 'current-password');
    button.textContent = signup ? `Criar conta de ${role === 'teacher' ? 'professor(a)' : 'estudante'}` : `Entrar como ${role === 'teacher' ? 'professor(a)' : 'estudante'}`;
    hint.textContent = signup
      ? role === 'teacher'
        ? 'Para criar conta de professor(a) você precisa do código fornecido pela administração.'
        : 'Ao se cadastrar, você entra como estudante.'
      : 'Use o e-mail e a senha da sua conta.';
    error.textContent = '';
  }

  const form = el(
    'form',
    {
      class: 'stack-form',
      novalidate: true,
      onsubmit: async (event) => {
        event.preventDefault();
        error.textContent = '';
        const signup = mode === 'signup';
        let cleanName = '';
        if (signup) {
          const nameCheck = validateName(name.value);
          if (!nameCheck.ok) return setError(name, error, nameCheck.message);
          cleanName = nameCheck.value;
        }
        const emailProblem = validateEmail(email.value);
        if (emailProblem) return setError(email, error, emailProblem);
        if (signup) {
          const passProblem = validatePassword(password.value);
          if (passProblem) return setError(password, error, passProblem);
          if (password.value !== confirm.value) return setError(confirm, error, 'As senhas não coincidem.');
          if (role === 'teacher' && code.value.trim().length < 6) return setError(code, error, 'Informe o código de professor(a).');
        } else if (!password.value) {
          return setError(password, error, 'Informe sua senha.');
        }

        await busy(button, async () => {
          try {
            if (!signup) {
              await signIn(email.value.trim(), password.value);
              await reloadSession();
              const actual = getSession().profile?.role;
              const teacherSide = actual === 'teacher' || actual === 'admin';
              if (actual && role === 'teacher' && !teacherSide) {
                await signOut();
                error.textContent = 'Esta conta é de estudante. Toque em "Sou estudante" para entrar.';
                return;
              }
              if (actual && role === 'student' && teacherSide) {
                await signOut();
                error.textContent = 'Esta conta é de professor(a). Toque em "Sou professor(a)" para entrar.';
                return;
              }
              toast('Bem-vindo(a)!');
              ctx.navigate('/');
              return;
            }
            if (role === 'teacher' && !(await checkTeacherCode(code.value.trim()))) {
              return setError(code, error, 'Código de professor(a) inválido.');
            }
            const { needsConfirmation } = await signUp({
              email: email.value.trim(),
              password: password.value,
              name: cleanName,
              role,
              teacherCode: code.value.trim(),
            });
            form.replaceWith(
              notice(
                'success',
                needsConfirmation
                  ? 'Conta criada. Enviamos um link de confirmação para o seu e-mail. Confirme e depois entre na sua conta.'
                  : 'Conta criada com sucesso. Você já está conectado.',
                'tick',
              ),
            );
            if (!needsConfirmation) setTimeout(() => ctx.navigate('/'), 800);
          } catch (err) {
            error.textContent = friendlyError(err);
          }
        });
      },
    },
    field('Você é', el('div', { class: 'cta-row', role: 'group', 'aria-label': 'Tipo de conta' }, roleBtns.student, roleBtns.teacher)),
    nameField,
    field('E-mail', email),
    passField,
    confirmField,
    codeField,
    error,
    button,
  );

  sync();
  outlet.append(
    pageHead('Conta', 'Acesso', 'Entre ou crie sua conta como estudante ou professor(a).'),
    card('s-6', el('div', { class: 'cta-row', role: 'group', 'aria-label': 'Entrar ou criar conta' }, modeBtns.login, modeBtns.signup), hint, form),
    el('p', { class: 'muted' }, el('a', { href: '#/esqueci-senha' }, 'Esqueci minha senha')),
  );
}

export function renderLogin(outlet, ctx) {
  return renderAccess(outlet, ctx, 'login');
}

export function renderSignup(outlet, ctx) {
  return renderAccess(outlet, ctx, 'signup');
}

export function renderForgot(outlet, ctx) {
  ctx.setTitle('Recuperar senha');
  if (!backendEnabled) return outlet.append(backendOff(ctx));

  const email = textInput({ id: 'forgot-email', type: 'email', autocomplete: 'email', inputmode: 'email' });
  const error = errorLine();
  const button = el('button', { class: 'btn btn-primary', type: 'submit' }, 'Enviar link');

  const form = el(
    'form',
    {
      class: 'stack-form',
      novalidate: true,
      onsubmit: async (event) => {
        event.preventDefault();
        error.textContent = '';
        const problem = validateEmail(email.value);
        if (problem) return setError(email, error, problem);
        await busy(button, async () => {
          try {
            await requestPasswordReset(email.value.trim());
            form.replaceWith(notice('success', 'Se este e-mail estiver cadastrado, o link foi enviado. Confira também a caixa de spam.', 'info'));
          } catch (err) {
            error.textContent = friendlyError(err);
          }
        });
      },
    },
    field('E-mail da conta', email),
    error,
    button,
  );

  outlet.append(
    pageHead('Conta', 'Recuperar senha', 'Informe o e-mail da conta. Se ele existir, enviaremos um link para criar uma nova senha.'),
    card('s-6', form),
  );
}

export function renderReset(outlet, ctx) {
  ctx.setTitle('Nova senha');
  if (!backendEnabled) return outlet.append(backendOff(ctx));
  if (!getSession().user) {
    return outlet.append(
      emptyState({
        title: 'Link inválido ou expirado.',
        text: 'Solicite um novo link de recuperação de senha.',
        action: { label: 'Solicitar novo link', href: '#/esqueci-senha' },
      }),
    );
  }

  const password = textInput({ id: 'reset-password', type: 'password', autocomplete: 'new-password' });
  const confirm = textInput({ id: 'reset-confirm', type: 'password', autocomplete: 'new-password' });
  const error = errorLine();
  const button = el('button', { class: 'btn btn-primary', type: 'submit' }, 'Salvar nova senha');

  outlet.append(
    pageHead('Conta', 'Definir nova senha'),
    card(
      's-6',
      el(
        'form',
        {
          class: 'stack-form',
          novalidate: true,
          onsubmit: async (event) => {
            event.preventDefault();
            error.textContent = '';
            const problem = validatePassword(password.value);
            if (problem) return setError(password, error, problem);
            if (password.value !== confirm.value) return setError(confirm, error, 'As senhas não coincidem.');
            await busy(button, async () => {
              try {
                await setNewPassword(password.value);
                toast('Senha alterada com sucesso.');
                ctx.navigate('/');
              } catch (err) {
                error.textContent = friendlyError(err);
              }
            });
          },
        },
        field('Nova senha', password, 'Mínimo de 8 caracteres, com letras e números.'),
        field('Confirmar nova senha', confirm),
        error,
        button,
      ),
    ),
  );
}

// Cartão de conta exibido no perfil: dados, edição do nome e saída.
export function renderAccountCard(parent) {
  const s = getSession();
  if (!backendEnabled) {
    parent.append(card('s-12', sectionTitle('Conta online'), notice('info', 'Conta online não configurada neste site. Os dados ficam apenas neste navegador.', 'info')));
    return;
  }
  if (!s.user) {
    parent.append(
      card(
        's-12',
        sectionTitle('Conta online'),
        el('p', { class: 'muted' }, 'Entre ou crie uma conta para salvar seu progresso e acessar cursos online.'),
        el('div', { class: 'cta-row' }, el('a', { class: 'btn btn-primary', href: '#/entrar' }, 'Entrar'), el('a', { class: 'btn btn-ghost', href: '#/cadastro' }, 'Criar conta')),
      ),
    );
    return;
  }

  const roleName = ROLE_LABEL[s.profile?.role] ?? 'Estudante';
  const nameInput = textInput({ id: 'account-name', maxlength: '40', value: s.profile?.full_name ?? '' });
  const error = errorLine();
  const saveBtn = el('button', { class: 'btn btn-primary', type: 'submit' }, 'Salvar nome');

  const logout = el('button', {
    class: 'btn btn-ghost btn-danger',
    type: 'button',
    onclick: async () => {
      if (!window.confirm('Encerrar a sessão neste aparelho?')) return;
      try {
        await signOut();
      } catch (err) {
        console.warn('FuturoLab: saída com erro, limpando sessão local.', err);
        try {
          Object.keys(localStorage).filter((k) => k.startsWith('sb-')).forEach((k) => localStorage.removeItem(k));
        } catch {
          /* armazenamento bloqueado */
        }
      }
      location.hash = '#/entrar';
      location.reload();
    },
  }, 'Sair da conta');

  parent.append(
    card(
      's-12',
      sectionTitle('Conta online', tag(roleName, 'primary')),
      el('p', { class: 'muted' }, `E-mail: ${s.user.email ?? '—'}`),
      el(
        'form',
        {
          class: 'stack-form',
          novalidate: true,
          onsubmit: async (event) => {
            event.preventDefault();
            error.textContent = '';
            const check = validateName(nameInput.value);
            if (!check.ok) return setError(nameInput, error, check.message);
            await busy(saveBtn, async () => {
              try {
                await updateMyName(check.value);
                await reloadSession();
                toast('Nome atualizado.');
              } catch (err) {
                error.textContent = friendlyError(err);
              }
            });
          },
        },
        field('Nome de exibição', nameInput),
        error,
        saveBtn,
      ),
      el('div', { class: 'cta-row' }, logout),
    ),
  );
}
