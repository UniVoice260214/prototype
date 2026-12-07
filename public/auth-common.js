/*
 * 로그인(/login)·계정(/account) 화면과 메인 화면의 로그인 링크(account-links.js)가 함께 쓰는 도구.
 * app.js 와는 sessionStorage 키만 공유한다:
 *   univoice.accessToken  — 교수자/관리자 JWT (app.js 교수 화면이 읽음)
 *   univoice.studentToken — 학생 JWT (app.js 학생 화면이 읽음)
 */
(() => {
  const TOKEN_KEYS = { student: "univoice.studentToken", professor: "univoice.accessToken" };
  const NEXT_KEY = "univoice.authNext";

  const MESSAGES = {
    ko: {
      "brand.sub.student": "실시간 강의 번역",
      "brand.sub.professor": "교수자용 실시간 강의 도구",
      "tab.student": "학생",
      "tab.professor": "교수자·관리자",
      "login.title.student": "학생 로그인",
      "login.title.professor": "교수자 로그인",
      "login.submit": "로그인",
      "login.busy": "로그인 중...",
      "login.toSignup": "계정이 없나요? 회원가입",
      "login.professorNote": "교수자 계정은 관리자가 발급합니다. 소셜 로그인은 로그인 후 '계정 설정'에서 먼저 연결해야 사용할 수 있어요.",
      "signup.title": "학생 회원가입",
      "signup.desc": "가입하면 수업 기록과 선호 언어가 저장됩니다. QR 입장은 가입 없이도 할 수 있어요.",
      "signup.name": "이름",
      "signup.passwordConfirm": "비밀번호 확인",
      "signup.locale": "선호 번역 언어",
      "signup.localeNone": "나중에 선택",
      "signup.submit": "가입하기",
      "signup.busy": "가입 중...",
      "signup.toLogin": "이미 계정이 있나요? 로그인",
      "field.email": "이메일",
      "field.password": "비밀번호",
      "field.passwordHint": "8자 이상",
      "or": "또는",
      "social.continue.google": "Google로 계속하기",
      "social.continue.naver": "네이버로 계속하기",
      "social.signupHint": "소셜 계정으로 처음 로그인하면 학생 계정이 자동으로 만들어집니다.",
      "oauth.finishing": "로그인을 마무리하는 중입니다...",
      "back": "돌아가기",
      "err.passwordMismatch": "비밀번호가 서로 다릅니다.",
      "err.network": "서버에 연결하지 못했습니다. 잠시 후 다시 시도해주세요.",
      "err.invalidCredentials": "이메일 또는 비밀번호가 올바르지 않습니다.",
      "err.emailTaken": "이미 가입된 이메일입니다.",
      "oauthErr.provider_disabled": "이 소셜 로그인은 아직 설정되지 않았습니다.",
      "oauthErr.invalid_state": "로그인 요청이 만료되었거나 다른 브라우저에서 시작되었습니다. 다시 시도해주세요.",
      "oauthErr.access_denied": "소셜 로그인이 취소되었습니다.",
      "oauthErr.provider_error": "소셜 로그인 제공자와 통신하지 못했습니다. 잠시 후 다시 시도해주세요.",
      "oauthErr.email_required": "소셜 계정의 이메일 제공에 동의해야 가입할 수 있습니다.",
      "oauthErr.email_unverified": "이메일 인증이 완료된 소셜 계정만 사용할 수 있습니다.",
      "oauthErr.email_exists": "이미 이 이메일로 가입된 계정이 있습니다. 이메일로 로그인한 뒤 '계정 설정'에서 소셜 계정을 연결해주세요.",
      "oauthErr.not_linked": "이 소셜 계정에 연결된 교수자 계정이 없습니다. 이메일로 로그인한 뒤 '계정 설정'에서 먼저 연결해주세요.",
      "oauthErr.already_linked": "이 소셜 계정은 이미 다른 UniVoice 계정에 연결되어 있습니다.",
      "oauthErr.provider_already_linked": "이 제공자의 다른 계정이 이미 연결되어 있습니다. 기존 연결을 해제한 뒤 다시 시도해주세요.",
      "oauthErr.account_not_found": "계정을 찾을 수 없습니다. 다시 로그인해주세요.",
      "oauthErr.server_error": "일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요.",
      "oauthErr.reauth_required": "보안을 위해 다시 로그인해주세요. 로그인하면 계정 설정으로 돌아갑니다.",
      "account.adminNoSocial": "관리자 계정은 보안을 위해 소셜 로그인을 연결할 수 없습니다.",
      "account.title": "계정 설정",
      "account.profile": "프로필",
      "account.role.student": "학생",
      "account.role.professor": "교수자",
      "account.role.admin": "관리자",
      "account.saveProfile": "프로필 저장",
      "account.saved": "저장했습니다.",
      "account.linked": "연결된 로그인",
      "account.linkedDesc": "연결해 두면 다음부터 이메일·비밀번호 없이 로그인할 수 있어요.",
      "account.connect": "연결하기",
      "account.disconnect": "연결 해제",
      "account.notConnected": "연결 안 됨",
      "account.connectedAt": "연결됨",
      "account.disabledProvider": "서버에 설정되지 않음",
      "account.noProviders": "현재 사용할 수 있는 소셜 로그인이 없습니다.",
      "account.linkedOk": "{provider} 계정을 연결했습니다.",
      "account.unlinkConfirm": "{provider} 연결을 해제할까요?",
      "account.unlinked": "연결을 해제했습니다.",
      "account.unlinkLast": "비밀번호가 없는 계정은 마지막 로그인 수단을 해제할 수 없습니다. 먼저 비밀번호를 설정해주세요.",
      "account.password": "비밀번호",
      "account.passwordNone": "이 계정은 소셜 로그인 전용입니다. 비밀번호를 설정하면 이메일로도 로그인할 수 있어요.",
      "account.currentPassword": "현재 비밀번호",
      "account.newPassword": "새 비밀번호",
      "account.newPasswordConfirm": "새 비밀번호 확인",
      "account.changePassword": "비밀번호 변경",
      "account.setPassword": "비밀번호 설정",
      "account.passwordChanged": "비밀번호를 저장했습니다.",
      "account.wrongPassword": "현재 비밀번호가 올바르지 않습니다.",
      "account.logout": "로그아웃",
    },
    en: {
      "brand.sub.student": "Live lecture translation",
      "brand.sub.professor": "Live lecture tool for professors",
      "tab.student": "Student",
      "tab.professor": "Professor / Admin",
      "login.title.student": "Student login",
      "login.title.professor": "Professor login",
      "login.submit": "Log in",
      "login.busy": "Logging in...",
      "login.toSignup": "No account yet? Sign up",
      "login.professorNote": "Professor accounts are issued by an administrator. To use social login, link it first under Account settings after logging in.",
      "signup.title": "Create a student account",
      "signup.desc": "An account keeps your class history and preferred language. You can still join by QR without one.",
      "signup.name": "Name",
      "signup.passwordConfirm": "Confirm password",
      "signup.locale": "Preferred translation language",
      "signup.localeNone": "Choose later",
      "signup.submit": "Sign up",
      "signup.busy": "Signing up...",
      "signup.toLogin": "Already have an account? Log in",
      "field.email": "Email",
      "field.password": "Password",
      "field.passwordHint": "At least 8 characters",
      "or": "or",
      "social.continue.google": "Continue with Google",
      "social.continue.naver": "Continue with Naver",
      "social.signupHint": "Your first social login creates a student account automatically.",
      "oauth.finishing": "Finishing login...",
      "back": "Back",
      "err.passwordMismatch": "The passwords don't match.",
      "err.network": "Couldn't reach the server. Please try again shortly.",
      "err.invalidCredentials": "Incorrect email or password.",
      "err.emailTaken": "This email is already registered.",
      "oauthErr.provider_disabled": "This social login isn't set up yet.",
      "oauthErr.invalid_state": "The login request expired or was started in another browser. Please try again.",
      "oauthErr.access_denied": "Social login was cancelled.",
      "oauthErr.provider_error": "Couldn't talk to the login provider. Please try again shortly.",
      "oauthErr.email_required": "Please allow access to your email address to sign up.",
      "oauthErr.email_unverified": "Only social accounts with a verified email can be used.",
      "oauthErr.email_exists": "An account with this email already exists. Log in with your email, then link the social account under Account settings.",
      "oauthErr.not_linked": "No professor account is linked to this social account. Log in with your email and link it under Account settings first.",
      "oauthErr.already_linked": "This social account is already linked to another UniVoice account.",
      "oauthErr.provider_already_linked": "Another account from this provider is already linked. Unlink it first and try again.",
      "oauthErr.account_not_found": "Account not found. Please log in again.",
      "oauthErr.server_error": "Something went wrong. Please try again shortly.",
      "oauthErr.reauth_required": "For your security, please log in again. You'll return to Account settings afterwards.",
      "account.adminNoSocial": "Admin accounts can't link social logins, for security.",
      "account.title": "Account settings",
      "account.profile": "Profile",
      "account.role.student": "Student",
      "account.role.professor": "Professor",
      "account.role.admin": "Admin",
      "account.saveProfile": "Save profile",
      "account.saved": "Saved.",
      "account.linked": "Linked logins",
      "account.linkedDesc": "Once linked, you can log in without your email and password.",
      "account.connect": "Link",
      "account.disconnect": "Unlink",
      "account.notConnected": "Not linked",
      "account.connectedAt": "Linked",
      "account.disabledProvider": "Not configured on this server",
      "account.noProviders": "No social login is available right now.",
      "account.linkedOk": "Linked your {provider} account.",
      "account.unlinkConfirm": "Unlink {provider}?",
      "account.unlinked": "Unlinked.",
      "account.unlinkLast": "An account without a password can't remove its last login method. Set a password first.",
      "account.password": "Password",
      "account.passwordNone": "This account uses social login only. Set a password to also log in with your email.",
      "account.currentPassword": "Current password",
      "account.newPassword": "New password",
      "account.newPasswordConfirm": "Confirm new password",
      "account.changePassword": "Change password",
      "account.setPassword": "Set password",
      "account.passwordChanged": "Password saved.",
      "account.wrongPassword": "Your current password is incorrect.",
      "account.logout": "Log out",
    },
  };

  const PROVIDER_LABELS = { google: "Google", naver: "NAVER" };

  /** 학생 번역 언어 (서버 SUPPORTED_TARGET_LOCALES 와 같은 목록). */
  const STUDENT_LOCALES = [
    { code: "en-US", label: "English" },
    { code: "zh-CN", label: "简体中文" },
    { code: "zh-TW", label: "繁體中文" },
    { code: "vi-VN", label: "Tiếng Việt" },
    { code: "mn-MN", label: "Монгол" },
    { code: "ja-JP", label: "日本語" },
    { code: "uk-UA", label: "Українська" },
  ];

  function normalizeRole(value) {
    return value === "professor" || value === "admin" ? "professor" : "student";
  }

  /** 교수자 화면은 한국어 고정(기존 UI 와 동일), 학생 화면은 브라우저 언어가 한국어면 한국어, 아니면 영어. */
  function languageFor(role) {
    if (role === "professor") return "ko";
    const langs = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language];
    return langs.some((lang) => String(lang || "").toLowerCase().startsWith("ko")) ? "ko" : "en";
  }

  function translator(lang) {
    return (key, vars) => {
      let text = MESSAGES[lang]?.[key] ?? MESSAGES.ko[key] ?? key;
      if (vars) for (const [name, value] of Object.entries(vars)) text = text.replace(`{${name}}`, value);
      return text;
    };
  }

  function getToken(role) {
    return sessionStorage.getItem(TOKEN_KEYS[role]) || "";
  }

  function setToken(role, token) {
    sessionStorage.setItem(TOKEN_KEYS[role], token);
  }

  function clearToken(role) {
    sessionStorage.removeItem(TOKEN_KEYS[role]);
  }

  /**
   * 같은 사이트 안의 경로만 허용한다 (오픈 리다이렉트 방지).
   * 접두사만 보면 "/%09/evil.com"(탭) 처럼 브라우저가 탭·개행을 지운 뒤 "//evil.com" 이 되는 값을
   * 놓치므로, 제어문자·역슬래시를 거부하고 실제 URL 로 해석해 origin 을 비교한다.
   */
  function safeNext(value) {
    if (typeof value !== "string" || !value.startsWith("/") || /[\u0000-\u001f\u007f\\]/.test(value)) {
      return "";
    }
    try {
      const url = new URL(value, location.origin);
      return url.origin === location.origin ? `${url.pathname}${url.search}${url.hash}` : "";
    } catch {
      return "";
    }
  }

  function defaultHome(role) {
    return role === "professor" ? "/professor" : "/student";
  }

  /** 소셜 로그인처럼 다른 사이트를 다녀오는 동안 돌아갈 곳을 기억한다. */
  function rememberNext(next) {
    const safe = safeNext(next);
    if (safe) sessionStorage.setItem(NEXT_KEY, safe);
    else sessionStorage.removeItem(NEXT_KEY);
  }

  function takeNext() {
    const value = safeNext(sessionStorage.getItem(NEXT_KEY) || "");
    sessionStorage.removeItem(NEXT_KEY);
    return value;
  }

  async function api(path, { token, method = "GET", body } = {}) {
    const headers = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (token) headers.Authorization = `Bearer ${token}`;
    let response;
    try {
      response = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      const error = new Error("network");
      error.status = 0;
      throw error;
    }
    if (response.status === 204) return null;
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (!response.ok) {
      const message = Array.isArray(data?.message) ? data.message.join(", ") : data?.message || response.statusText;
      const error = new Error(message);
      error.status = response.status;
      throw error;
    }
    return data;
  }

  let providerCache = null;
  /** 서버에 설정된 소셜 로그인 제공자. 실패하면 빈 목록. */
  function enabledProviders() {
    if (!providerCache) {
      providerCache = api("/auth/oauth/providers")
        .then((list) => (Array.isArray(list) ? list : []))
        .catch(() => []);
    }
    return providerCache;
  }

  function socialStartUrl(provider, role) {
    return `/auth/oauth/${encodeURIComponent(provider)}/start?role=${role}`;
  }

  /** Google·네이버 브랜드 표기에 맞춘 로그인 버튼. */
  function socialButton(provider, label, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `btn btn-block btn-social btn-social-${provider}`;
    const icon = document.createElement("span");
    icon.className = "btn-social-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.innerHTML = provider === "google"
      ? '<svg viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>'
      : '<svg viewBox="0 0 20 20"><path fill="#fff" d="M13.56 10.7 6.17 0H0v20h6.44V9.3L13.83 20H20V0h-6.44z"/></svg>';
    const text = document.createElement("span");
    text.textContent = label;
    button.append(icon, text);
    button.addEventListener("click", onClick);
    return button;
  }

  function formatDate(value, lang) {
    try {
      return new Date(value).toLocaleDateString(lang === "ko" ? "ko-KR" : "en-US");
    } catch {
      return "";
    }
  }

  window.UniVoiceAuth = {
    MESSAGES,
    PROVIDER_LABELS,
    STUDENT_LOCALES,
    normalizeRole,
    languageFor,
    translator,
    getToken,
    setToken,
    clearToken,
    safeNext,
    defaultHome,
    rememberNext,
    takeNext,
    api,
    enabledProviders,
    socialStartUrl,
    socialButton,
    formatDate,
  };
})();
