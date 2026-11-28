/*
 * 메인 화면(index.html)에 회원가입·소셜 로그인·계정 설정 진입점을 붙인다.
 * app.js 는 건드리지 않고, index.html 의 표시용 자리(data-auth-extra, data-account-link)만 채운다.
 *
 *   data-auth-extra="student|professor"   로그인 폼 아래 소셜 로그인 버튼 + (학생) 회원가입 링크
 *   data-account-link="student|professor" 클릭하면 /account 로 이동 (로그인 안 됐으면 /login)
 */
(() => {
  const A = window.UniVoiceAuth;
  if (!A) return;

  /** QR 링크(/join?token=...)로 들어온 학생이 로그인 후 같은 수업으로 돌아오게 현재 경로를 넘긴다. */
  function currentPath() {
    return `${location.pathname}${location.search}`;
  }

  function nextFor(role) {
    return role === "professor" ? "/professor" : currentPath();
  }

  async function fillAuthExtra(container) {
    const role = A.normalizeRole(container.dataset.authExtra);
    const t = A.translator(A.languageFor(role));
    container.classList.add("auth-extra");
    container.innerHTML = "";

    const providers = (await A.enabledProviders()).filter((p) => p.enabled);
    if (providers.length) {
      const divider = document.createElement("div");
      divider.className = "auth-divider";
      const label = document.createElement("span");
      label.textContent = t("or");
      divider.append(label);
      const list = document.createElement("div");
      list.className = "social-list";
      providers.forEach(({ provider }) => {
        list.append(
          A.socialButton(provider, t(`social.continue.${provider}`), () => {
            A.rememberNext(nextFor(role));
            location.href = A.socialStartUrl(provider, role);
          }),
        );
      });
      container.append(divider, list);
    }

    const link = document.createElement("a");
    link.className = "btn btn-ghost btn-block";
    if (role === "student") {
      link.textContent = t("login.toSignup");
      link.href = `/login?role=student&mode=signup&next=${encodeURIComponent(nextFor(role))}`;
    } else {
      link.textContent = t("login.professorNote");
      link.href = "/login?role=professor";
      link.classList.add("auth-extra-note");
    }
    container.append(link);
  }

  document.querySelectorAll("[data-auth-extra]").forEach((container) => {
    fillAuthExtra(container).catch(() => undefined);
  });

  document.querySelectorAll("[data-account-link]").forEach((el) => {
    const role = A.normalizeRole(el.dataset.accountLink);
    el.disabled = false;
    el.removeAttribute("title");
    el.addEventListener("click", (event) => {
      event.preventDefault();
      const account = `/account?role=${role}`;
      location.href = A.getToken(role)
        ? account
        : `/login?role=${role}&next=${encodeURIComponent(account)}`;
    });
  });
})();
