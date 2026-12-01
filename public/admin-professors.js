/*
 * 관리자 섹션: 교수 계정.
 *  - 교수자 계정 발급 (POST /professors/account) — 초기 비밀번호는 발급 직후 한 번만 보여 준다.
 *  - 소속 학과가 없으면 같은 화면에서 학교·학과를 추가할 수 있다.
 *  - 등록된 교수 목록 (GET /professors).
 * 서버 데이터는 모두 textContent 로 넣는다 (innerHTML 은 고정 마크업에만).
 */
(() => {
  const $in = (root, selector) => root.querySelector(selector);

  const TEMPLATE = `
    <div class="admin-grid">
      <section class="card admin-card">
        <h2>교수 계정 추가</h2>
        <p class="auth-muted">교수자는 회원가입이 없으며, 여기서 만든 이메일과 초기 비밀번호로 로그인합니다.</p>
        <div class="auth-alert hidden" data-role="alert" role="alert"></div>
        <form class="auth-form" data-role="create-form" novalidate>
          <label>이름<input name="name" type="text" maxlength="100" autocomplete="off" required placeholder="김교수" /></label>
          <label>이메일 (로그인 ID)<input name="email" type="email" maxlength="255" autocomplete="off" required placeholder="professor@univ.ac.kr" /></label>
          <label>소속 학과
            <select name="departmentId" required></select>
          </label>
          <details class="admin-inline" data-role="dept-add">
            <summary>찾는 학과가 없나요? 학교·학과 추가</summary>
            <div class="admin-inline-body">
              <label>학교
                <select data-role="school-select"></select>
              </label>
              <label data-role="new-school-field" class="hidden">새 학교 이름<input data-role="new-school" type="text" maxlength="200" placeholder="예: 고려대학교" /></label>
              <label>학과 이름<input data-role="new-dept" type="text" maxlength="200" placeholder="예: 인공지능학과" /></label>
              <button class="btn btn-secondary btn-sm" type="button" data-role="dept-add-btn">학과 추가</button>
            </div>
          </details>
          <label>초기 비밀번호
            <span class="admin-password-row">
              <input name="password" type="text" minlength="8" maxlength="72" autocomplete="new-password" spellcheck="false" required />
              <button class="btn btn-secondary btn-sm" type="button" data-role="gen-password">자동 생성</button>
            </span>
            <small class="auth-muted">8자 이상. 교수자는 로그인 후 '내 계정'에서 바꿀 수 있습니다.</small>
          </label>
          <button class="btn btn-primary btn-block" type="submit">교수 계정 만들기</button>
        </form>

        <div class="admin-result hidden" data-role="result" aria-live="polite">
          <strong data-role="result-title"></strong>
          <p class="auth-muted">초기 비밀번호는 지금만 볼 수 있습니다. 교수자에게 안전한 방법으로 전달하세요.</p>
          <dl class="admin-credentials">
            <dt>로그인 주소</dt><dd><code data-role="result-url"></code><button type="button" class="btn btn-ghost btn-sm" data-copy="result-url">복사</button></dd>
            <dt>이메일</dt><dd><code data-role="result-email"></code><button type="button" class="btn btn-ghost btn-sm" data-copy="result-email">복사</button></dd>
            <dt>초기 비밀번호</dt><dd><code data-role="result-password"></code><button type="button" class="btn btn-ghost btn-sm" data-copy="result-password">복사</button></dd>
          </dl>
          <button class="btn btn-secondary btn-sm" type="button" data-role="result-close">확인했습니다</button>
        </div>
      </section>

      <section class="card admin-card">
        <div class="admin-card-head">
          <h2>등록된 교수 <span class="auth-muted" data-role="count"></span></h2>
          <input data-role="search" type="search" placeholder="이름·이메일·학과 검색" aria-label="교수 검색" />
        </div>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead><tr><th>이름</th><th>이메일</th><th>소속</th><th>등록일</th></tr></thead>
            <tbody data-role="rows"></tbody>
          </table>
        </div>
        <p class="auth-muted hidden" data-role="empty"></p>
      </section>
    </div>`;

  /** 헷갈리는 글자(0/O, 1/l/I)를 뺀 12자. 대·소문자, 숫자, 기호를 하나 이상 포함한다. */
  function generatePassword() {
    const groups = ["ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnpqrstuvwxyz", "23456789", "!@#$%*?"];
    const all = groups.join("");
    const pick = (chars) => chars[crypto.getRandomValues(new Uint32Array(1))[0] % chars.length];
    const out = groups.map(pick);
    while (out.length < 12) out.push(pick(all));
    for (let i = out.length - 1; i > 0; i--) {
      const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out.join("");
  }

  function formatDate(value) {
    try {
      return new Date(value).toLocaleDateString("ko-KR");
    } catch {
      return "";
    }
  }

  function errorMessage(error, fallback) {
    if (error.status === 409) return "이미 등록된 이메일입니다.";
    if (error.status === 404) return "선택한 학과를 찾을 수 없습니다. 학과 목록을 다시 불러온 뒤 선택해 주세요.";
    if (error.status === 403) return "관리자 권한이 필요합니다.";
    if (error.status === 0) return "서버에 연결하지 못했습니다.";
    return error.message || fallback;
  }

  async function render(container, { api, toast }) {
    container.innerHTML = TEMPLATE;
    const form = $in(container, '[data-role="create-form"]');
    const alertBox = $in(container, '[data-role="alert"]');
    const deptSelect = form.elements.departmentId;
    const schoolSelect = $in(container, '[data-role="school-select"]');
    let schools = [];
    let departments = [];
    let professors = [];

    const showAlert = (message) => {
      alertBox.textContent = message;
      alertBox.classList.toggle("hidden", !message);
    };

    function renderDepartments(selectId) {
      const previous = selectId || deptSelect.value;
      deptSelect.innerHTML = "";
      if (!departments.length) {
        deptSelect.append(new Option("등록된 학과가 없습니다 — 아래에서 먼저 추가하세요", ""));
        $in(container, '[data-role="dept-add"]').open = true;
        return;
      }
      deptSelect.append(new Option("학과를 선택하세요", ""));
      const bySchool = new Map(schools.map((s) => [s.id, { school: s, items: [] }]));
      departments.forEach((d) => {
        if (!bySchool.has(d.schoolId)) bySchool.set(d.schoolId, { school: { name: "(학교 정보 없음)" }, items: [] });
        bySchool.get(d.schoolId).items.push(d);
      });
      [...bySchool.values()]
        .filter((group) => group.items.length)
        .sort((a, b) => a.school.name.localeCompare(b.school.name, "ko"))
        .forEach((group) => {
          const optgroup = document.createElement("optgroup");
          optgroup.label = group.school.name;
          group.items
            .sort((a, b) => a.name.localeCompare(b.name, "ko"))
            .forEach((d) => optgroup.append(new Option(d.name, d.id)));
          deptSelect.append(optgroup);
        });
      if (previous && departments.some((d) => d.id === previous)) deptSelect.value = previous;
    }

    function renderSchools() {
      const current = schoolSelect.value;
      schoolSelect.innerHTML = "";
      schools
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name, "ko"))
        .forEach((s) => schoolSelect.append(new Option(s.name, s.id)));
      schoolSelect.append(new Option("+ 새 학교 입력", "__new__"));
      if (current && [...schoolSelect.options].some((o) => o.value === current)) schoolSelect.value = current;
      else if (!schools.length) schoolSelect.value = "__new__";
      $in(container, '[data-role="new-school-field"]').classList.toggle("hidden", schoolSelect.value !== "__new__");
    }

    function renderProfessors() {
      const query = $in(container, '[data-role="search"]').value.trim().toLowerCase();
      const rows = $in(container, '[data-role="rows"]');
      rows.innerHTML = "";
      const filtered = professors.filter((p) => {
        if (!query) return true;
        const text = [p.user?.name, p.user?.email, p.department?.name, p.department?.school?.name].join(" ").toLowerCase();
        return text.includes(query);
      });
      filtered.forEach((p) => {
        const tr = document.createElement("tr");
        const affiliation = [p.department?.school?.name, p.department?.name].filter(Boolean).join(" · ");
        [p.user?.name || "-", p.user?.email || "-", affiliation || "-", formatDate(p.createdAt)].forEach((value) => {
          const td = document.createElement("td");
          td.textContent = value;
          tr.append(td);
        });
        rows.append(tr);
      });
      $in(container, '[data-role="count"]').textContent = `${professors.length}명`;
      const empty = $in(container, '[data-role="empty"]');
      empty.textContent = professors.length ? "검색 결과가 없습니다." : "아직 등록된 교수가 없습니다.";
      empty.classList.toggle("hidden", filtered.length > 0);
    }

    async function loadOrg(selectDepartmentId) {
      [schools, departments] = await Promise.all([api("/schools"), api("/departments")]);
      renderSchools();
      renderDepartments(selectDepartmentId);
    }

    async function loadProfessors() {
      professors = await api("/professors");
      renderProfessors();
    }

    schoolSelect.addEventListener("change", () => {
      $in(container, '[data-role="new-school-field"]').classList.toggle("hidden", schoolSelect.value !== "__new__");
    });

    $in(container, '[data-role="dept-add-btn"]').addEventListener("click", async (event) => {
      const button = event.currentTarget;
      const deptName = $in(container, '[data-role="new-dept"]').value.trim();
      const newSchool = $in(container, '[data-role="new-school"]').value.trim();
      const isNewSchool = schoolSelect.value === "__new__";
      showAlert("");
      if (isNewSchool && !newSchool) return showAlert("새 학교 이름을 입력하세요.");
      if (!deptName) return showAlert("학과 이름을 입력하세요.");
      const schoolId = isNewSchool ? null : schoolSelect.value;
      const duplicate = !isNewSchool && departments.some((d) => d.schoolId === schoolId && d.name === deptName);
      if (duplicate) return showAlert("이 학교에 같은 이름의 학과가 이미 있습니다.");
      button.disabled = true;
      try {
        const school = isNewSchool ? await api("/schools", { method: "POST", body: { name: newSchool } }) : { id: schoolId };
        const dept = await api("/departments", { method: "POST", body: { name: deptName, schoolId: school.id } });
        $in(container, '[data-role="new-dept"]').value = "";
        $in(container, '[data-role="new-school"]').value = "";
        await loadOrg(dept.id);
        schoolSelect.value = school.id;
        renderSchools();
        $in(container, '[data-role="dept-add"]').open = false;
        toast(`'${deptName}' 학과를 추가했습니다.`);
      } catch (error) {
        showAlert(errorMessage(error, "학과를 추가하지 못했습니다."));
      } finally {
        button.disabled = false;
      }
    });

    $in(container, '[data-role="gen-password"]').addEventListener("click", () => {
      form.elements.password.value = generatePassword();
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      showAlert("");
      const name = form.elements.name.value.trim();
      const email = form.elements.email.value.trim();
      const password = form.elements.password.value;
      const departmentId = deptSelect.value;
      if (!name) return showAlert("이름을 입력하세요.");
      if (!form.elements.email.checkValidity() || !email) return showAlert("올바른 이메일을 입력하세요.");
      if (!departmentId) return showAlert("소속 학과를 선택하세요.");
      if (password.length < 8 || password.length > 72) return showAlert("초기 비밀번호는 8~72자여야 합니다.");

      const submit = form.querySelector('button[type="submit"]');
      submit.disabled = true;
      try {
        const professor = await api("/professors/account", {
          method: "POST",
          body: { name, email, password, departmentId },
        });
        $in(container, '[data-role="result-title"]').textContent =
          `${professor.user?.name || name} 교수 계정을 만들었습니다.`;
        $in(container, '[data-role="result-url"]').textContent = `${location.origin}/professor`;
        $in(container, '[data-role="result-email"]').textContent = professor.user?.email || email.toLowerCase();
        $in(container, '[data-role="result-password"]').textContent = password;
        $in(container, '[data-role="result"]').classList.remove("hidden");
        form.reset();
        // 다음 교수를 바로 이어서 만들 수 있게 학과는 유지하고 새 비밀번호를 채운다.
        form.elements.password.value = generatePassword();
        renderDepartments(departmentId);
        await loadProfessors();
      } catch (error) {
        showAlert(errorMessage(error, "교수 계정을 만들지 못했습니다."));
      } finally {
        submit.disabled = false;
      }
    });

    container.querySelectorAll("[data-copy]").forEach((button) => {
      button.addEventListener("click", async () => {
        const text = $in(container, `[data-role="${button.dataset.copy}"]`).textContent;
        try {
          await navigator.clipboard.writeText(text);
          toast("복사했습니다.");
        } catch {
          toast("복사하지 못했습니다. 직접 선택해 복사해 주세요.", "error");
        }
      });
    });

    $in(container, '[data-role="result-close"]').addEventListener("click", () => {
      $in(container, '[data-role="result"]').classList.add("hidden");
      $in(container, '[data-role="result-password"]').textContent = "";
    });

    $in(container, '[data-role="search"]').addEventListener("input", renderProfessors);

    form.elements.password.value = generatePassword();
    await Promise.all([loadOrg(), loadProfessors()]);
  }

  window.UniVoiceAdmin.register({
    id: "professors",
    label: "교수 계정",
    title: "교수 계정",
    description: "교수자 로그인 계정을 발급하고 등록된 교수를 확인합니다.",
    render,
  });
})();
