(() => {
  "use strict";
  const $ = (selector) => document.querySelector(selector);
  const config = window.GLOBALTOOLS_CONFIG || {};
  const form = $("#authForm");
  const message = $("#authMessage");
  const params = new URLSearchParams(window.location.search);
  const callback = new URLSearchParams(window.location.hash.slice(1));
  // Never infer account existence from a successful signup response.
  let mode = params.get("mode") === "signup" ? "signup" : "login";
  let client = null, busy = false, recoverySession = false;
  const recoveryCallback = callback.get("type") === "recovery";
  const callbackError = callback.has("error") || params.has("error");

  const copy = {
    login: ["Acesse sua conta", "Entre para acompanhar suas operações financeiras e empresariais.", "Entrar no sistema →", "＋ Criar nova conta"],
    signup: ["Crie sua conta", "Comece a organizar as finanças da sua empresa.", "Criar minha conta →", "Já tenho uma conta"],
    forgot: ["Recuperar senha", "Informe o e-mail que você usou no cadastro.", "Enviar link de recuperação", "Voltar para entrar"],
    resend: ["Confirmar e-mail", "Informe o e-mail informado no cadastro.", "Reenviar confirmação", "Voltar para entrar"],
    recovery: ["Defina sua nova senha", "Crie uma senha com pelo menos 8 caracteres.", "Salvar nova senha", "Voltar para entrar"]
  };
  function setMessage(text, isError = false) {
    message.textContent = text;
    message.style.color = isError ? "#b42318" : "#52647f";
  }
  function field(id, name, show, required = show) {
    $(id).hidden = !show;
    form.elements[name].disabled = !show;
    form.elements[name].required = required;
  }
  function refreshMode(clearMessage = true) {
    const signup = mode === "signup", recovery = mode === "recovery";
    const pwd = signup || recovery || mode === "login";
    const labels = copy[mode];
    $("#authTitle").textContent = labels[0];
    $(".auth-subtitle").textContent = labels[1];
    $("#authSubmit").textContent = busy ? "Aguarde..." : labels[2];
    $("#toggleMode").textContent = labels[3];
    $("#toggleMode").hidden = recovery;
    $(".auth-split").hidden = recovery;
    $(".auth-help").hidden = recovery;
    $("#forgotPassword").hidden = mode === "forgot";
    $("#resendConfirmation").hidden = mode === "resend";
    field("#emailLabel", "email", !recovery);
    field("#passwordLabel", "password", pwd);
    field("#nameLabel", "fullName", signup);
    field("#confirmLabel", "confirmPassword", recovery);
    $("#passwordText").textContent = recovery ? "Nova senha" : "Senha";
    form.elements.password.autocomplete = signup || recovery ? "new-password" : "current-password";
    form.elements.password.minLength = signup || recovery ? 8 : 1;
    form.elements.password.placeholder = signup || recovery ? "Pelo menos 8 caracteres" : "Digite sua senha";
    $("#authSubmit").disabled = busy || !client || (recovery && !recoverySession);
    for (const id of ["#toggleMode", "#forgotPassword", "#resendConfirmation"]) $(id).disabled = busy;
    if (clearMessage) setMessage("");
  }
  function accountUrl() {
    const url = new URL("conta.html", window.location.href);
    url.searchParams.set("next", params.get("next") === "subscribe" ? "subscribe" : "empresas");
    return url.toString();
  }
  function goToPanel() {
    const target = params.get("next") === "subscribe" ? "dashboard.html?billing=subscribe" : "empresas.html";
    window.location.assign(new URL(target, window.location.href).toString());
  }
  function changeMode(next) {
    if (busy || recoverySession) return;
    mode = next;
    form.elements.password.value = "";
    form.elements.confirmPassword.value = "";
    refreshMode();
  }
  function showRecovery() {
    recoverySession = true;
    mode = "recovery";
    refreshMode();
  }
  $("#toggleMode").addEventListener("click", () => changeMode(mode === "login" ? "signup" : "login"));
  $("#forgotPassword").addEventListener("click", () => changeMode("forgot"));
  $("#resendConfirmation").addEventListener("click", () => changeMode("resend"));

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy || !client || !form.reportValidity()) return;
    const email = String(form.elements.email.value || "").trim();
    const password = String(form.elements.password.value || "");
    const fullName = String(form.elements.fullName.value || "").trim();
    const submittedMode = mode;
    if (submittedMode === "signup" && !fullName) {
      setMessage("Informe seu nome completo.", true); return;
    }
    if (submittedMode === "recovery" && (!recoverySession || password !== form.elements.confirmPassword.value)) {
      setMessage("As senhas precisam ser iguais. Confira e tente novamente.", true); return;
    }
    busy = true; refreshMode();
    try {
      if (submittedMode === "signup") {
        const { data, error } = await client.auth.signUp({
          email, password, options: { data: { full_name: fullName }, emailRedirectTo: accountUrl() }
        });
        if (error) throw error;
        if (data.session) { goToPanel(); return; }
        mode = "login";
        form.elements.password.value = "";
        setMessage("Se for um novo cadastro, confira seu e-mail e a pasta de spam para confirmar a conta. Se você já possui conta, entre ou recupere sua senha.");
      } else if (submittedMode === "forgot") {
        const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: accountUrl() });
        if (error) throw error;
        setMessage("Se houver uma conta com este e-mail, você receberá um link para redefinir a senha. Confira também o spam.");
      } else if (submittedMode === "resend") {
        const { error } = await client.auth.resend({ type: "signup", email, options: { emailRedirectTo: accountUrl() } });
        if (error) throw error;
        setMessage("Se houver uma confirmação pendente, um novo link poderá chegar por e-mail. Se já confirmou, entre ou recupere sua senha.");
      } else if (submittedMode === "recovery") {
        const { error } = await client.auth.updateUser({ password });
        if (error) throw error;
        recoverySession = false;
        setMessage("Senha atualizada. Abrindo seu painel...");
        goToPanel(); return;
      } else {
        const { data, error } = await client.auth.signInWithPassword({ email, password });
        if (error) throw error;
        if (data.session) { goToPanel(); return; }
        setMessage("Não foi possível iniciar sua sessão. Tente novamente.", true);
      }
    } catch (error) {
      const raw = String(error?.message || ""), code = String(error?.code || "");
      if (/rate.limit|after .* seconds|over_email_send_rate_limit/i.test(raw + " " + code)) {
        setMessage("Muitas tentativas em pouco tempo. Aguarde antes de solicitar outro e-mail.", true);
      } else if (/user already registered|already been registered|user_already_exists/i.test(raw + " " + code)) {
        mode = "login";
        form.elements.password.value = "";
        setMessage("Se você já possui uma conta, entre ou recupere sua senha.");
      } else if (/email not confirmed|email_not_confirmed/i.test(raw + " " + code)) {
        setMessage("Confirme seu e-mail antes de entrar. Use a opção Reenviar confirmação.", true);
      } else if (/invalid login credentials|invalid_credentials/i.test(raw + " " + code)) {
        setMessage("E-mail ou senha incorretos. Confira os dados ou use Esqueci minha senha.", true);
      } else if (/smtp|sending.*email|email.*send/i.test(raw)) {
        setMessage("Não foi possível enviar o e-mail agora. Tente novamente mais tarde.", true);
      } else {
        setMessage("Não foi possível concluir. Confira os dados e tente novamente.", true);
      }
    } finally {
      busy = false; refreshMode(false);
    }
  });

  if (window.supabase && config.supabaseUrl && config.supabaseAnonKey) {
    client = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey);
    client.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY" && session) showRecovery();
    });
    client.auth.getSession().then(({ data, error }) => {
      if (error || callbackError) {
        setMessage("O link de acesso pode ter expirado. Solicite outro link de confirmação ou recuperação.", true);
        return;
      }
      if (recoveryCallback && !recoverySession) {
        if (!data.session) setMessage("Link de recuperação inválido ou expirado. Solicite um novo.", true);
        return;
      }
      if (data.session && !recoverySession) goToPanel();
    }).catch(() => setMessage("Não foi possível verificar sua sessão. Atualize a página.", true));
  }
  refreshMode();
  if (!client) setMessage("Não foi possível conectar ao serviço de contas. Atualize a página.", true);
})();
