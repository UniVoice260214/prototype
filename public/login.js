/*
 * /login — 학생/교수자 로그인, 학생 회원가입, 소셜 로그인 완료 처리.
 *
 * 쿼리:
 *   role=student|professor   보여줄 탭 (기본 student)
 *   mode=signup              학생 회원가입 폼으로 시작
 *   next=/join?token=...     로그인 후 돌아갈 경로 (같은 사이트 경로만)
 *   oauth_code=...           소셜 로그인 콜백이 넘긴 1회용 코드 → 토큰으로 교환
 *   oauth_error=...          소셜 로그인 실패 사유 코드
 */
(() => {
  const A = window.UniVoiceAuth;
  const $ = (id) => document.getElementById(id);
  const query = new URLSearchParams(location.search);

  let role = A.normalizeRole(query.get("role"));
  let t = A.translator(A.languageFor(role));
  const nextFromQuery = A.safeNext(query.get("next") || "");

  function toast(message, type = "") {
    const el = $("toast");
    el.textContent = message;
    el.className = `toast show ${type}`;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { el.className = "toast"; }, 3600);
  }

  function showAlert(message) {
    const el = $("auth-alert");
    el.textContent = message;
    el.classList.toggle("hidden", !message);
    if (message) el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  function applyTexts() {
    document.documentElement.lang = A.languageFor(role);
    document.querySelectorAll("[data-t]").forEach((el) => { el.textContent = t(el.dataset.t); });
    document.querySelectorAll("[data-t-placeholder]").forEach((el) => { el.placeholder = t(el.dataset.tPlaceholder); });
    $("brand-sub").textContent = t(`brand.sub.${role}`);
    $("tab-student").textContent = t("tab.student");
    $("tab-professor").textContent = t("tab.professor");
    $("login-title").textContent = t(`login.title.${role}`);
    $("login-email").placeholder = role === "professor" ? "professor@univ.ac.kr" : "student@univ.ac.kr";
    document.title = `UniVoice · ${t(`login.title.${role}`)}`;

    const locale = $("signup-locale");
    const current = locale.value;
    locale.innerHTML = "";
    locale.append(new Option(t("signup.localeNone"), ""));
    A.STUDENT_LOCALES.forEach((item) => locale.append(new Option(item.label, item.code)));
    locale.value = current;
  }

  function destination() {
    return nextFromQuery || A.defaultHome(role);
  }

  function setRole(next) {
    role = A.normalizeRole(next);
    t = A.translator(A.languageFor(role));
    ["student", "professor"].forEach((name) => {
      const tab = $(`tab-${name}`);
      tab.classList.toggle("active", name === role);
      tab.setAttribute("aria-selected", String(name === role));
    });
    $("professor-note").classList.toggle("hidden", role !== "professor");
    $("to-signup").classList.toggle("hidden", role !== "student");
    $("back-link").href = destination();
    if (role === "professor") showView("login");
    applyTexts();
    renderSocial();
    const url = new URL(location.href);
    url.searchParams.set("role", role);
    history.replaceState({}, "", url);
  }

  function showView(view) {
    $("login-view").classList.toggle("hidden", view !== "login");
    $("signup-view").classList.toggle("hidden", view !== "signup");
  }

  async function renderSocial() {
    const providers = (await A.enabledProviders()).filter((p) => p.enabled);
    document.querySelectorAll("[data-social-block]").forEach((block) => {
      const list = block.querySelector("[data-social-list]");
      list.innerHTML = "";
      providers.forEach(({ provider }) => {
        list.append(
          A.socialButton(provider, t(`social.continue.${provider}`), () => {
            A.rememberNext(destination());
            location.href = A.socialStartUrl(provider, role);
          }),
        );
      });
      block.classList.toggle("hidden", providers.length === 0);
    });
  }

  function setBusy(form, busy, labelKey) {
    const button = form.querySelector("button[type=submit]");
    button.disabled = busy;
    button.textContent = t(busy ? labelKey : button.dataset.t);
  }

  function errorText(error, fallbackKey) {
    if (error.status === 0) return t("err.network");
    if (error.status === 401) return t("err.invalidCredentials");
    if (error.status === 409) return t("err.emailTaken");
    return error.message || t(fallbackKey);
  }

  function finishLogin(result) {
    const tokenRole = result.role === "student" ? "student" : "professor";
    A.setToken(tokenRole, result.accessToken);
    // 돌아갈 곳이 따로 없으면 관리자는 관리자 화면으로 보낸다.
    if (result.role === "admin" && !nextFromQuery) return location.replace("/admin");
    location.replace(tokenRole === role ? destination() : A.defaultHome(tokenRole));
  }

  async function onLogin(event) {
    event.preventDefault();
    const form = event.currentTarget;
    showAlert("");
    setBusy(form, true, "login.busy");
    try {
      const result = await A.api(role === "professor" ? "/auth/login" : "/auth/student/login", {
        method: "POST",
        body: { email: $("login-email").value.trim(), password: $("login-password").value },
      });
      finishLogin(result);
    } catch (error) {
      showAlert(errorText(error, "err.invalidCredentials"));
      setBusy(form, false);
    }
  }

  async function onSignup(event) {
    event.preventDefault();
    const form = event.currentTarget;
    showAlert("");
    if ($("signup-password").value !== $("signup-password2").value) {
      showAlert(t("err.passwordMismatch"));
      return;
    }
    setBusy(form, true, "signup.busy");
    try {
      const body = {
        name: $("signup-name").value.trim(),
        email: $("signup-email").value.trim(),
        password: $("signup-password").value,
      };
      if ($("signup-locale").value) body.preferredLocale = $("signup-locale").value;
      finishLogin(await A.api("/auth/student/signup", { method: "POST", body }));
    } catch (error) {
      showAlert(errorText(error, "err.network"));
      setBusy(form, false);
    }
  }

  /** 소셜 로그인 콜백에서 돌아온 경우: 1회용 코드를 토큰으로 바꾸고 원래 화면으로 보낸다. */
  async function completeOAuth(code) {
    $("login-view").classList.add("hidden");
    $("oauth-finishing").classList.remove("hidden");
    $("oauth-finishing-text").textContent = t("oauth.finishing");
    // 주소창·방문 기록에 코드가 남지 않게 즉시 지운다.
    history.replaceState({}, "", `/login?role=${role}`);
    const next = A.takeNext();
    try {
      const result = await A.api("/auth/oauth/exchange", { method: "POST", body: { code } });
      const tokenRole = result.role === "student" ? "student" : "professor";
      A.setToken(tokenRole, result.accessToken);
      location.replace(next || A.defaultHome(tokenRole));
    } catch {
      $("oauth-finishing").classList.add("hidden");
      showView("login");
      showAlert(t("oauthErr.invalid_state"));
    }
  }

  $("tab-student").addEventListener("click", () => setRole("student"));
  $("tab-professor").addEventListener("click", () => setRole("professor"));
  $("to-signup").addEventListener("click", () => { showAlert(""); showView("signup"); });
  $("to-login").addEventListener("click", () => { showAlert(""); showView("login"); });
  $("login-form").addEventListener("submit", onLogin);
  $("signup-form").addEventListener("submit", onSignup);

  setRole(role);
  if (role === "student" && query.get("mode") === "signup") showView("signup");

  const oauthError = query.get("oauth_error");
  if (oauthError) {
    const key = `oauthErr.${oauthError}`;
    showAlert(A.MESSAGES.ko[key] ? t(key) : t("oauthErr.server_error"));
    // 이메일 중복이면 바로 이메일 로그인을 할 수 있게 로그인 폼을 보여준다.
    showView("login");
  }
  const oauthCode = query.get("oauth_code");
  if (oauthCode) completeOAuth(oauthCode);
})();
