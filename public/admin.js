/*
 * /admin — 관리자 화면 셸.
 *
 * 로그인 확인(admin 토큰), 좌측 메뉴, 해시 라우팅(#professors 등)만 맡는다.
 * 실제 기능은 섹션 파일(admin-*.js)이 등록한다:
 *
 *   UniVoiceAdmin.register({
 *     id: "professors",              // URL 해시 (#professors)
 *     label: "교수 계정",             // 메뉴 이름
 *     title: "교수 계정",             // 본문 제목
 *     description: "...",            // 제목 아래 설명
 *     render(container, ctx) {...},  // 섹션을 열 때마다 호출. ctx: { api, toast, me }
 *   });
 *
 * 관리자 토큰은 교수자 화면과 같은 sessionStorage 키(univoice.accessToken)를 쓴다.
 */
(() => {
  const A = window.UniVoiceAuth;
  const $ = (id) => document.getElementById(id);
  const sections = [];
  let me = null;
  let started = false;

  function toast(message, type = "") {
    const el = $("toast");
    el.textContent = message;
    el.className = `toast show ${type}`;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { el.className = "toast"; }, 3600);
  }

  function goLogin() {
    location.replace(`/login?${new URLSearchParams({ role: "professor", next: "/admin" + location.hash })}`);
  }

  /** 관리자 토큰을 붙여 호출. 토큰이 만료되면 로그인으로 보낸다. */
  async function api(path, options = {}) {
    try {
      return await A.api(path, { ...options, token: A.getToken("professor") });
    } catch (error) {
      if (error.status === 401) {
        A.clearToken("professor");
        goLogin();
      }
      throw error;
    }
  }

  function showGate(title, text, withActions) {
    $("admin-shell").classList.add("hidden");
    $("admin-gate").classList.remove("hidden");
    $("gate-title").textContent = title;
    $("gate-text").textContent = text;
    $("gate-actions").classList.toggle("hidden", !withActions);
  }

  function renderNav(activeId) {
    const nav = $("admin-nav");
    nav.innerHTML = "";
    sections.forEach((section) => {
      const link = document.createElement("a");
      link.href = `#${section.id}`;
      link.textContent = section.label;
      if (section.id === activeId) link.setAttribute("aria-current", "page");
      nav.append(link);
    });
  }

  function openSection() {
    if (!sections.length) return;
    const id = location.hash.replace(/^#/, "");
    const section = sections.find((s) => s.id === id) || sections[0];
    renderNav(section.id);
    $("admin-section-title").textContent = section.title || section.label;
    $("admin-section-desc").textContent = section.description || "";
    document.title = `UniVoice 관리자 · ${section.label}`;
    const container = $("admin-section");
    container.innerHTML = "";
    try {
      const result = section.render(container, { api, toast, me });
      if (result && typeof result.catch === "function") {
        result.catch((error) => toast(error.message || "화면을 불러오지 못했습니다.", "error"));
      }
    } catch (error) {
      toast(error.message || "화면을 불러오지 못했습니다.", "error");
    }
  }

  async function start() {
    if (started) return;
    started = true;
    if (!A.getToken("professor")) {
      goLogin();
      return;
    }
    try {
      me = await api("/auth/me");
    } catch (error) {
      if (error.status !== 401) {
        showGate("서버에 연결하지 못했습니다", "잠시 후 새로고침해 주세요.", false);
      }
      return;
    }
    if (me.role !== "admin") {
      showGate(
        "관리자만 볼 수 있는 화면입니다",
        `${me.name}(${me.email}) 계정은 ${me.role === "professor" ? "교수자" : "학생"} 계정입니다. 관리자 계정으로 다시 로그인해 주세요.`,
        true,
      );
      return;
    }
    $("admin-gate").classList.add("hidden");
    $("admin-shell").classList.remove("hidden");
    $("admin-whoami").textContent = `${me.name} · ${me.email}`;
    openSection();
  }

  $("gate-relogin").addEventListener("click", () => {
    A.clearToken("professor");
    goLogin();
  });
  $("admin-logout").addEventListener("click", () => {
    A.clearToken("professor");
    location.replace("/login?role=professor");
  });
  window.addEventListener("hashchange", () => {
    if (me?.role === "admin") openSection();
  });

  window.UniVoiceAdmin = {
    register(section) {
      sections.push(section);
    },
  };

  // 섹션 스크립트가 모두 등록된 뒤 시작한다 (스크립트는 body 끝에서 순서대로 실행됨).
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    queueMicrotask(start);
  }
})();
