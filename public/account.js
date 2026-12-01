/*
 * /account — 로그인한 계정의 소셜 연동/해제, 비밀번호 설정·변경, (학생) 프로필 수정.
 *
 * 쿼리:
 *   role=student|professor   어느 토큰으로 볼지 (교수자/관리자는 professor)
 *   linked=google|naver      연결 완료 후 콜백이 붙여 준다
 *   oauth_error=...          연결 실패 사유
 */
(() => {
  const A = window.UniVoiceAuth;
  const $ = (id) => document.getElementById(id);
  const query = new URLSearchParams(location.search);
  const role = A.normalizeRole(query.get("role"));
  const lang = A.languageFor(role);
  const t = A.translator(lang);
  const home = A.defaultHome(role);
  let me = null;

  function toast(message, type = "") {
    const el = $("toast");
    el.textContent = message;
    el.className = `toast show ${type}`;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { el.className = "toast"; }, 3600);
  }

  function showAlert(message) {
    $("auth-alert").textContent = message;
    $("auth-alert").classList.toggle("hidden", !message);
    if (message) $("auth-alert").scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  function goLogin(reason) {
    const next = `/account?role=${role}`;
    const params = new URLSearchParams({ role, next });
    if (reason) params.set("oauth_error", reason);
    location.replace(`/login?${params}`);
  }

  /**
   * 소셜 연결·비밀번호 최초 설정은 최근(10분) 로그인한 토큰만 허용된다.
   * 서버가 reauth_required 로 거절하면 다시 로그인시키고 이 화면으로 돌아온다.
   */
  function handleReauth(error) {
    if (error.status === 403 && error.message === "reauth_required") {
      A.clearToken(role);
      goLogin("reauth_required");
      return true;
    }
    return false;
  }

  async function call(path, options = {}) {
    try {
      return await A.api(path, { ...options, token: A.getToken(role) });
    } catch (error) {
      if (error.status === 401 && path === "/auth/me") {
        A.clearToken(role);
        goLogin();
      }
      throw error;
    }
  }

  function applyTexts() {
    document.documentElement.lang = lang;
    document.querySelectorAll("[data-t]").forEach((el) => { el.textContent = t(el.dataset.t); });
    document.querySelectorAll("[data-t-placeholder]").forEach((el) => { el.placeholder = t(el.dataset.tPlaceholder); });
    document.title = `UniVoice · ${t("account.title")}`;
    $("back-link").href = home;
    $("back-link").setAttribute("aria-label", t("back"));
  }

  function renderProfile() {
    $("account-email").textContent = `${me.name} · ${me.email}`;
    $("account-role").textContent = t(`account.role.${me.role}`);
    $("admin-link").classList.toggle("hidden", me.role !== "admin");
    const isStudent = me.type === "student";
    $("profile-card").classList.toggle("hidden", !isStudent);
    if (isStudent) {
      $("profile-name").value = me.name;
      const select = $("profile-locale");
      select.innerHTML = "";
      select.append(new Option(t("signup.localeNone"), ""));
      A.STUDENT_LOCALES.forEach((item) => select.append(new Option(item.label, item.code)));
      select.value = me.preferredLocale || "";
    }

    $("password-none").classList.toggle("hidden", me.hasPassword);
    $("current-password-field").classList.toggle("hidden", !me.hasPassword);
    $("current-password").required = me.hasPassword;
    $("password-submit").textContent = t(me.hasPassword ? "account.changePassword" : "account.setPassword");
  }

  async function renderLinked() {
    const providers = await A.enabledProviders();
    const list = $("linked-list");
    list.innerHTML = "";
    const linkedBy = new Map(me.linkedAccounts.map((item) => [item.provider, item]));
    // 서버에서 꺼진 제공자라도 이미 연결된 것은 보여 주고 해제할 수 있게 한다.
    const rows = providers.filter((p) => p.enabled || linkedBy.has(p.provider));
    if (me.role === "admin") {
      const note = document.createElement("li");
      note.className = "auth-muted";
      note.textContent = t("account.adminNoSocial");
      list.append(note);
      return;
    }
    if (!rows.length) {
      const empty = document.createElement("li");
      empty.className = "auth-muted";
      empty.textContent = t("account.noProviders");
      list.append(empty);
      return;
    }
    rows.forEach(({ provider, enabled }) => {
      const linked = linkedBy.get(provider);
      const item = document.createElement("li");
      item.className = "linked-row";

      const icon = A.socialButton(provider, "", () => undefined).querySelector(".btn-social-icon");
      icon.classList.add(`linked-icon`, `linked-icon-${provider}`);

      const body = document.createElement("div");
      body.className = "linked-body";
      const name = document.createElement("strong");
      name.textContent = A.PROVIDER_LABELS[provider] || provider;
      const meta = document.createElement("small");
      meta.textContent = linked
        ? `${linked.email || ""}${linked.email ? " · " : ""}${t("account.connectedAt")} ${A.formatDate(linked.linkedAt, lang)}`
        : enabled ? t("account.notConnected") : t("account.disabledProvider");
      body.append(name, meta);

      const action = document.createElement("button");
      action.type = "button";
      action.className = linked ? "btn btn-ghost btn-sm" : "btn btn-secondary btn-sm";
      action.textContent = t(linked ? "account.disconnect" : "account.connect");
      action.disabled = !linked && !enabled;
      action.addEventListener("click", () => (linked ? unlink(provider) : link(provider)));

      item.append(icon, body, action);
      list.append(item);
    });
  }

  async function link(provider) {
    showAlert("");
    try {
      const { url } = await call(`/auth/oauth/${provider}/link`, { method: "POST" });
      location.href = url;
    } catch (error) {
      if (handleReauth(error)) return;
      showAlert(error.message || t("oauthErr.server_error"));
    }
  }

  async function unlink(provider) {
    const label = A.PROVIDER_LABELS[provider] || provider;
    if (!confirm(t("account.unlinkConfirm", { provider: label }))) return;
    showAlert("");
    try {
      await call(`/auth/oauth/${provider}`, { method: "DELETE" });
      toast(t("account.unlinked"));
      await load();
    } catch (error) {
      showAlert(error.status === 400 ? t("account.unlinkLast") : error.message);
    }
  }

  async function onPassword(event) {
    event.preventDefault();
    showAlert("");
    if ($("new-password").value !== $("new-password2").value) {
      showAlert(t("err.passwordMismatch"));
      return;
    }
    const button = $("password-submit");
    button.disabled = true;
    try {
      const body = { newPassword: $("new-password").value };
      if (me.hasPassword) body.currentPassword = $("current-password").value;
      await call("/auth/password", { method: "POST", body });
      $("password-form").reset();
      toast(t("account.passwordChanged"));
      await load();
    } catch (error) {
      if (handleReauth(error)) return;
      showAlert(error.status === 401 ? t("account.wrongPassword") : error.message);
    } finally {
      button.disabled = false;
    }
  }

  async function onProfile(event) {
    event.preventDefault();
    showAlert("");
    const button = event.currentTarget.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      const body = { name: $("profile-name").value.trim() };
      if ($("profile-locale").value) body.preferredLocale = $("profile-locale").value;
      await call(`/students/${me.id}`, { method: "PATCH", body });
      toast(t("account.saved"));
      await load();
    } catch (error) {
      showAlert(error.message);
    } finally {
      button.disabled = false;
    }
  }

  async function load() {
    me = await call("/auth/me");
    renderProfile();
    await renderLinked();
  }

  applyTexts();
  if (!A.getToken(role)) {
    goLogin();
    return;
  }

  $("password-form").addEventListener("submit", onPassword);
  $("profile-form").addEventListener("submit", onProfile);
  $("logout").addEventListener("click", () => {
    A.clearToken(role);
    location.replace(home);
  });

  const linked = query.get("linked");
  const oauthError = query.get("oauth_error");
  if (linked || oauthError) history.replaceState({}, "", `/account?role=${role}`);

  load()
    .then(() => {
      if (linked) toast(t("account.linkedOk", { provider: A.PROVIDER_LABELS[linked] || linked }));
      if (oauthError) {
        const key = `oauthErr.${oauthError}`;
        showAlert(A.MESSAGES.ko[key] ? t(key) : t("oauthErr.server_error"));
      }
    })
    .catch((error) => {
      if (error.status !== 401) showAlert(error.status === 0 ? t("err.network") : error.message);
    });
})();
