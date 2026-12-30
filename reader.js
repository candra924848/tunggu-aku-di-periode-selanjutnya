(() => {
  const TOKEN_KEY = "tadps_auth_token";
  const FONT_KEY = "tadps_reader_font";
  const LAST_CHAPTER_KEY = "tadps_last_chapter";

  const storage = (() => {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  })();

  const state = {
    token: storage ? storage.getItem(TOKEN_KEY) || "" : "",
    config: { adminConfigured: false, adminEmail: "candra924848@gmail.com" },
    session: { authenticated: false, role: null, reader: null, email: "", name: "" },
    chapters: [],
    adminRequests: [],
    adminCounts: { total: 0, pending: 0, approved: 0, rejected: 0 },
    adminChapters: [],
    activeTab: "request", // "request" | "code" | "author"
    adminSection: "requests", // "requests" | "chapters"
    requestFilter: "all", // "all" | "pending" | "approved" | "rejected"
    editingChapter: null,
    addingChapter: false,
    confirmDeleteRequestId: null,
    confirmDeleteChapterNum: null,
    notice: null, // { type: "ok" | "err" | "info", text: string }
    busy: false,
    readerFontPx: (() => {
      const saved = storage ? Number(storage.getItem(FONT_KEY)) : 0;
      return saved >= 16 && saved <= 28 ? saved : 20;
    })(),
    openChapter: null, // { number, title, summary, content, isPublished }
    openChapterBusy: false,
    openChapterError: null,
  };

  function setToken(token) {
    state.token = token || "";
    if (!storage) return;
    try {
      if (state.token) storage.setItem(TOKEN_KEY, state.token);
      else storage.removeItem(TOKEN_KEY);
    } catch {
      // ignore storage errors
    }
  }

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [key, val] of Object.entries(attrs)) {
        if (val === null || val === undefined || val === false) continue;
        if (key === "class") node.className = String(val);
        else if (key === "text") node.textContent = String(val);
        else if (key === "dataset" && typeof val === "object") {
          for (const [dk, dv] of Object.entries(val)) node.dataset[dk] = String(dv);
        } else if (key.startsWith("on") && typeof val === "function") {
          node.addEventListener(key.slice(2).toLowerCase(), val);
        } else if (val === true) {
          node.setAttribute(key, "");
        } else {
          node.setAttribute(key, String(val));
        }
      }
    }
    for (const child of children) {
      if (child === null || child === undefined || child === false) continue;
      if (Array.isArray(child)) {
        for (const item of child) {
          if (item !== null && item !== undefined && item !== false) {
            node.appendChild(typeof item === "string" ? document.createTextNode(item) : item);
          }
        }
      } else {
        node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
      }
    }
    return node;
  }

  async function api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    if (state.token) {
      headers.Authorization = `Bearer ${state.token}`;
    }
    const res = await fetch(path, {
      ...options,
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    let data = {};
    try {
      data = await res.json();
    } catch {
      data = {};
    }
    if (!res.ok) {
      const err = new Error(data.error || `Terjadi kesalahan (${res.status}).`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function formatDate(iso) {
    if (!iso) return "—";
    try {
      return new Intl.DateTimeFormat("id-ID", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(iso));
    } catch {
      return iso;
    }
  }

  function statusLabel(status) {
    if (status === "approved") return "Disetujui";
    if (status === "rejected") return "Ditolak";
    return "Menunggu";
  }

  function setNotice(type, text) {
    state.notice = text ? { type, text } : null;
  }

  async function loadInitial() {
    try {
      const [cfg, me, ch] = await Promise.all([
        api("/api/config"),
        api("/api/auth/me"),
        api("/api/chapters"),
      ]);
      state.config = cfg;
      state.session = me;
      state.chapters = ch.chapters || [];
      if (!me.authenticated && state.token) {
        setToken("");
      }
      if (me.authenticated && me.role === "admin") {
        await loadAdminData();
      }
    } catch (err) {
      setNotice("err", err.message || "Gagal memuat status akses pembaca.");
    }
    render();
    decorateRoadmapLinks();
  }

  async function refreshSession() {
    try {
      const [me, ch] = await Promise.all([api("/api/auth/me"), api("/api/chapters")]);
      state.session = me;
      state.chapters = ch.chapters || [];
      if (me.authenticated && me.role === "reader") {
        if (me.reader.status === "approved") {
          setNotice("ok", "Akses Anda telah disetujui. Selamat membaca!");
        } else if (me.reader.status === "rejected") {
          setNotice("err", "Permintaan akses belum disetujui oleh penulis.");
        } else {
          setNotice("info", "Permintaan Anda masih menunggu persetujuan penulis.");
        }
      } else if (me.authenticated && me.role === "admin") {
        await loadAdminData();
      } else {
        setToken("");
      }
    } catch (err) {
      setNotice("err", err.message);
    }
    render();
    decorateRoadmapLinks();
  }

  async function loadAdminData() {
    const [reqData, chData] = await Promise.all([
      api("/api/admin/requests"),
      api("/api/admin/chapters"),
    ]);
    state.adminRequests = reqData.requests || [];
    state.adminCounts = reqData.counts || { total: 0, pending: 0, approved: 0, rejected: 0 };
    state.adminChapters = chData.chapters || [];
    state.chapters = state.adminChapters.map(({ content: _c, ...rest }) => rest);
  }

  async function openChapter(number) {
    state.openChapter = { number, title: "Memuat...", summary: "", content: "", isPublished: true };
    state.openChapterBusy = true;
    state.openChapterError = null;
    renderModal();
    document.body.classList.add("reader-modal-open");

    try {
      const data = await api(`/api/chapters/${number}`);
      state.openChapter = data.chapter;
      state.openChapterError = null;
      if (storage) {
        try {
          storage.setItem(LAST_CHAPTER_KEY, String(number));
        } catch {
          // ignore
        }
      }
    } catch (err) {
      state.openChapterError = err.message || "Gagal memuat bab.";
    } finally {
      state.openChapterBusy = false;
      renderModal();
    }
  }

  function closeChapter() {
    state.openChapter = null;
    state.openChapterError = null;
    state.openChapterBusy = false;
    document.body.classList.remove("reader-modal-open");
    renderModal();
  }

  function scrollToBaca(tab) {
    if (tab && !state.session.authenticated) {
      state.activeTab = tab;
      setNotice(null);
      render();
    }
    const target = document.getElementById("baca");
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  async function handleRequestSubmit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = form.elements.name.value.trim();
    const email = form.elements.email.value.trim();
    const note = form.elements.note.value.trim();

    state.busy = true;
    setNotice(null);
    render();
    try {
      const data = await api("/api/auth/request", {
        method: "POST",
        body: { name, email, note },
      });
      setToken(data.token);
      state.session = { authenticated: true, role: "reader", reader: data.reader };
      setNotice("ok", "Permintaan akses berhasil dikirim. Silakan tunggu persetujuan penulis.");
    } catch (err) {
      setNotice("err", err.message);
    } finally {
      state.busy = false;
      render();
    }
  }

  async function handleCodeLogin(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const email = form.elements.email.value.trim();
    const accessCode = form.elements.accessCode.value.trim();

    state.busy = true;
    setNotice(null);
    render();
    try {
      const data = await api("/api/auth/reader-login", {
        method: "POST",
        body: { email, accessCode },
      });
      setToken(data.token);
      state.session = { authenticated: true, role: "reader", reader: data.reader };
      const ch = await api("/api/chapters");
      state.chapters = ch.chapters || [];
      setNotice("ok", "Berhasil masuk. Selamat membaca!");
    } catch (err) {
      setNotice("err", err.message);
    } finally {
      state.busy = false;
      render();
      decorateRoadmapLinks();
    }
  }

  async function handleAdminSetup(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const email = form.elements.email.value.trim();
    const password = form.elements.password.value;
    const confirmPassword = form.elements.confirmPassword.value;

    if (password !== confirmPassword) {
      setNotice("err", "Konfirmasi kata sandi tidak cocok.");
      render();
      return;
    }

    state.busy = true;
    setNotice(null);
    render();
    try {
      const data = await api("/api/auth/admin-setup", {
        method: "POST",
        body: { email, password },
      });
      setToken(data.token);
      state.config.adminConfigured = true;
      state.session = { authenticated: true, role: "admin", email: data.email, name: data.name };
      await loadAdminData();
      setNotice("ok", "Kata sandi penulis berhasil diatur. Anda masuk ke Panel Penulis.");
    } catch (err) {
      setNotice("err", err.message);
    } finally {
      state.busy = false;
      render();
      decorateRoadmapLinks();
    }
  }

  async function handleAdminLogin(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const email = form.elements.email.value.trim();
    const password = form.elements.password.value;

    state.busy = true;
    setNotice(null);
    render();
    try {
      const data = await api("/api/auth/admin-login", {
        method: "POST",
        body: { email, password },
      });
      setToken(data.token);
      state.session = { authenticated: true, role: "admin", email: data.email, name: data.name };
      await loadAdminData();
      setNotice("ok", "Berhasil masuk ke Panel Penulis.");
    } catch (err) {
      setNotice("err", err.message);
    } finally {
      state.busy = false;
      render();
      decorateRoadmapLinks();
    }
  }

  async function handleLogout() {
    state.busy = true;
    render();
    try {
      await api("/api/auth/logout", { method: "POST" });
    } catch {
      // clear local token even if server session expired
    }
    setToken("");
    state.session = { authenticated: false, role: null, reader: null, email: "", name: "" };
    state.adminRequests = [];
    state.adminChapters = [];
    state.editingChapter = null;
    state.addingChapter = false;
    state.confirmDeleteRequestId = null;
    state.confirmDeleteChapterNum = null;
    state.activeTab = "request";
    setNotice("info", "Anda telah keluar.");
    state.busy = false;
    try {
      const ch = await api("/api/chapters");
      state.chapters = ch.chapters || [];
    } catch {
      // ignore
    }
    render();
    decorateRoadmapLinks();
  }

  async function updateRequestStatus(id, status) {
    state.busy = true;
    setNotice(null);
    render();
    try {
      await api(`/api/admin/requests/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: { status },
      });
      await loadAdminData();
      const label = status === "approved" ? "disetujui" : status === "rejected" ? "ditolak" : "dikembalikan ke menunggu";
      setNotice("ok", `Permintaan pembaca berhasil ${label}.`);
    } catch (err) {
      setNotice("err", err.message);
    } finally {
      state.busy = false;
      render();
    }
  }

  async function deleteRequest(id) {
    state.busy = true;
    setNotice(null);
    render();
    try {
      await api(`/api/admin/requests/${encodeURIComponent(id)}`, { method: "DELETE" });
      state.confirmDeleteRequestId = null;
      await loadAdminData();
      setNotice("ok", "Data permintaan pembaca telah dihapus.");
    } catch (err) {
      setNotice("err", err.message);
    } finally {
      state.busy = false;
      render();
    }
  }

  async function saveChapter(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const number = Number(form.elements.number.value);
    const title = form.elements.title.value.trim();
    const summary = form.elements.summary.value.trim();
    const content = form.elements.content.value;
    const isPublished = form.elements.isPublished.checked;

    state.busy = true;
    setNotice(null);
    render();
    try {
      await api(`/api/admin/chapters/${number}`, {
        method: "PUT",
        body: { title, summary, content, isPublished },
      });
      await loadAdminData();
      state.editingChapter = null;
      state.addingChapter = false;
      setNotice("ok", `${number === 0 ? "Prolog" : `Bab ${number}`} berhasil disimpan.`);
    } catch (err) {
      setNotice("err", err.message);
    } finally {
      state.busy = false;
      render();
      decorateRoadmapLinks();
    }
  }

  async function deleteChapter(number) {
    state.busy = true;
    setNotice(null);
    render();
    try {
      await api(`/api/admin/chapters/${number}`, { method: "DELETE" });
      state.confirmDeleteChapterNum = null;
      state.editingChapter = null;
      await loadAdminData();
      setNotice("ok", `Bab ${number} berhasil dihapus.`);
    } catch (err) {
      setNotice("err", err.message);
    } finally {
      state.busy = false;
      render();
      decorateRoadmapLinks();
    }
  }

  async function copyText(text, btn) {
    try {
      await navigator.clipboard.writeText(text);
      const original = btn.textContent;
      btn.textContent = "Tersalin";
      setTimeout(() => {
        btn.textContent = original;
      }, 1500);
    } catch {
      setNotice("info", `Kode akses: ${text}`);
      render();
    }
  }

  function decorateRoadmapLinks() {
    const list = document.querySelector("#bab .road");
    if (!list) return;
    const isApproved =
      state.session.authenticated &&
      (state.session.role === "admin" || (state.session.role === "reader" && state.session.reader?.status === "approved"));

    const items = list.querySelectorAll("li:not(.soon)");
    items.forEach((li, idx) => {
      const num = idx + 1;
      const ch = state.chapters.find((c) => c.number === num);
      const existingAction = li.querySelector(".road-action");
      if (existingAction) existingAction.remove();

      if (ch && (ch.isPublished || state.session.role === "admin")) {
        const label = isApproved ? (ch.hasContent ? "Baca →" : "Kosong") : "Minta akses";
        const btn = el("button", {
          type: "button",
          class: `road-action${isApproved && ch.hasContent ? " is-open" : ""}`,
          text: label,
          onClick: () => {
            if (isApproved) openChapter(num);
            else scrollToBaca("request");
          },
        });
        li.appendChild(btn);
      }
    });
  }

  function renderNotice() {
    if (!state.notice) return null;
    return el("div", {
      class: `reader-notice is-${state.notice.type}`,
      role: state.notice.type === "err" ? "alert" : "status",
      text: state.notice.text,
    });
  }

  function renderUnauthenticated() {
    const tabs = el(
      "div",
      { class: "reader-tabs", role: "tablist", "aria-label": "Pilihan akses baca" },
      el("button", {
        type: "button",
        role: "tab",
        "aria-selected": String(state.activeTab === "request"),
        class: `reader-tab${state.activeTab === "request" ? " is-active" : ""}`,
        text: "Ajukan Akses",
        onClick: () => {
          state.activeTab = "request";
          setNotice(null);
          render();
        },
      }),
      el("button", {
        type: "button",
        role: "tab",
        "aria-selected": String(state.activeTab === "code"),
        class: `reader-tab${state.activeTab === "code" ? " is-active" : ""}`,
        text: "Masuk Kode Akses",
        onClick: () => {
          state.activeTab = "code";
          setNotice(null);
          render();
        },
      }),
      el("button", {
        type: "button",
        role: "tab",
        "aria-selected": String(state.activeTab === "author"),
        class: `reader-tab${state.activeTab === "author" ? " is-active" : ""}`,
        text: "Panel Penulis",
        onClick: () => {
          state.activeTab = "author";
          setNotice(null);
          render();
        },
      })
    );

    let panel;
    if (state.activeTab === "request") {
      panel = el(
        "form",
        { class: "reader-form", onSubmit: handleRequestSubmit },
        el("h3", { text: "Ajukan izin baca online" }),
        el("p", {
          class: "reader-sub",
          text: "Masukkan nama dan alamat email akun Google Anda. Setelah disetujui oleh penulis, seluruh bab yang terbit dapat langsung Anda baca di sini.",
        }),
        el(
          "label",
          { class: "reader-field" },
          el("span", { text: "Nama lengkap" }),
          el("input", {
            type: "text",
            name: "name",
            required: true,
            minlength: "2",
            maxlength: "80",
            placeholder: "Contoh: Raka Pratama",
            autocomplete: "name",
          })
        ),
        el(
          "label",
          { class: "reader-field" },
          el("span", { text: "Alamat email (Gmail / akun Google)" }),
          el("input", {
            type: "email",
            name: "email",
            required: true,
            maxlength: "160",
            placeholder: "nama@gmail.com",
            autocomplete: "email",
          })
        ),
        el(
          "label",
          { class: "reader-field" },
          el("span", { text: "Catatan singkat untuk penulis (opsional)" }),
          el("textarea", {
            name: "note",
            rows: "2",
            maxlength: "300",
            placeholder: "Misal: teman kuliah, pembaca dari Instagram, dsb.",
          })
        ),
        el(
          "div",
          { class: "reader-actions" },
          el("button", {
            type: "submit",
            class: "btn-solid",
            disabled: state.busy,
            text: state.busy ? "Mengirim..." : "Ajukan Akses Baca",
          }),
          el("button", {
            type: "button",
            class: "btn-ghost",
            text: "Baca Prolog Gratis",
            onClick: () => openChapter(0),
          })
        )
      );
    } else if (state.activeTab === "code") {
      panel = el(
        "form",
        { class: "reader-form", onSubmit: handleCodeLogin },
        el("h3", { text: "Masuk dengan kode akses" }),
        el("p", {
          class: "reader-sub",
          text: "Jika permintaan Anda sudah disetujui penulis dan Anda berpindah perangkat, masukkan email serta kode akses pribadi dari penulis.",
        }),
        el(
          "label",
          { class: "reader-field" },
          el("span", { text: "Alamat email terdaftar" }),
          el("input", {
            type: "email",
            name: "email",
            required: true,
            maxlength: "160",
            placeholder: "nama@gmail.com",
            autocomplete: "email",
          })
        ),
        el(
          "label",
          { class: "reader-field" },
          el("span", { text: "Kode akses dari penulis" }),
          el("input", {
            type: "text",
            name: "accessCode",
            required: true,
            maxlength: "20",
            placeholder: "Contoh: ABC-123",
            autocomplete: "one-time-code",
          })
        ),
        el(
          "div",
          { class: "reader-actions" },
          el("button", {
            type: "submit",
            class: "btn-solid",
            disabled: state.busy,
            text: state.busy ? "Memeriksa..." : "Masuk & Baca",
          })
        )
      );
    } else {
      const configured = state.config.adminConfigured;
      panel = el(
        "form",
        {
          class: "reader-form",
          onSubmit: configured ? handleAdminLogin : handleAdminSetup,
        },
        el("h3", { text: configured ? "Masuk Panel Penulis" : "Atur kata sandi penulis" }),
        el("p", {
          class: "reader-sub",
          text: configured
            ? "Khusus penulis untuk menyetujui permintaan pembaca dan menerbitkan bab novel online."
            : `Langkah pertama: buat kata sandi penulis untuk ${state.config.adminEmail} agar hanya Anda yang dapat menyetujui pembaca dan mengelola bab.`,
        }),
        el(
          "label",
          { class: "reader-field" },
          el("span", { text: "Email penulis" }),
          el("input", {
            type: "email",
            name: "email",
            required: true,
            value: state.config.adminEmail,
            autocomplete: "username",
          })
        ),
        el(
          "label",
          { class: "reader-field" },
          el("span", { text: configured ? "Kata sandi penulis" : "Buat kata sandi (min. 8 karakter)" }),
          el("input", {
            type: "password",
            name: "password",
            required: true,
            minlength: configured ? "1" : "8",
            maxlength: "128",
            autocomplete: configured ? "current-password" : "new-password",
          })
        ),
        !configured
          ? el(
              "label",
              { class: "reader-field" },
              el("span", { text: "Ulangi kata sandi" }),
              el("input", {
                type: "password",
                name: "confirmPassword",
                required: true,
                minlength: "8",
                maxlength: "128",
                autocomplete: "new-password",
              })
            )
          : null,
        el(
          "div",
          { class: "reader-actions" },
          el("button", {
            type: "submit",
            class: "btn-solid",
            disabled: state.busy,
            text: state.busy
              ? "Memproses..."
              : configured
                ? "Masuk Panel Penulis"
                : "Simpan & Masuk",
          })
        )
      );
    }

    const note = el("p", {
      class: "reader-footnote",
      text: "Catatan: Karena integrasi login Google/Firebase belum diaktifkan, pengajuan akses menggunakan verifikasi manual penulis dengan kode akses pribadi dan tersimpan selama server aplikasi aktif.",
    });

    return el("div", { class: "reader-shell" }, tabs, renderNotice(), panel, note);
  }

  function renderChapterGrid(chapters, isAdmin) {
    if (!chapters.length) {
      return el("p", { class: "reader-empty", text: "Belum ada bab yang tersedia." });
    }
    return el(
      "div",
      { class: "chapter-grid" },
      chapters.map((ch) => {
        const readable = isAdmin || ch.number === 0 || ch.isPublished;
        const badgeText =
          ch.number === 0
            ? "Pratayang"
            : ch.isPublished
              ? ch.hasContent
                ? `${ch.wordCount} kata`
                : "Segera diisi"
              : "Draf";
        return el(
          "button",
          {
            type: "button",
            class: `chapter-tile${readable ? "" : " is-draft"}`,
            disabled: !readable,
            onClick: () => openChapter(ch.number),
          },
          el("span", { class: "chapter-num", text: ch.number === 0 ? "Prolog" : `Bab ${ch.number}` }),
          el("strong", { class: "chapter-title", text: ch.title }),
          el("span", { class: "chapter-meta", text: badgeText })
        );
      })
    );
  }

  function renderReaderSession() {
    const r = state.session.reader;
    const header = el(
      "div",
      { class: "session-bar" },
      el(
        "div",
        { class: "session-who" },
        el("strong", { text: r.name }),
        el("span", { text: r.email })
      ),
      el(
        "div",
        { class: "session-controls" },
        el("span", { class: `status-badge is-${r.status}`, text: statusLabel(r.status) }),
        el("button", {
          type: "button",
          class: "btn-mini",
          disabled: state.busy,
          text: "Periksa Status",
          onClick: refreshSession,
        }),
        el("button", {
          type: "button",
          class: "btn-mini",
          disabled: state.busy,
          text: "Keluar",
          onClick: handleLogout,
        })
      )
    );

    if (r.status === "pending") {
      return el(
        "div",
        { class: "reader-shell" },
        header,
        renderNotice(),
        el(
          "div",
          { class: "reader-status-box" },
          el("h3", { text: "Menunggu persetujuan penulis" }),
          el("p", {
            text: "Permintaan baca Anda telah diterima. Begitu penulis menyetujuinya, tekan “Periksa Status” untuk membuka seluruh bab yang sudah diterbitkan.",
          }),
          el("div", { class: "reader-actions" },
            el("button", {
              type: "button",
              class: "btn-solid",
              text: "Baca Prolog Sambil Menunggu",
              onClick: () => openChapter(0),
            })
          )
        )
      );
    }

    if (r.status === "rejected") {
      return el(
        "div",
        { class: "reader-shell" },
        header,
        renderNotice(),
        el(
          "div",
          { class: "reader-status-box" },
          el("h3", { text: "Permintaan belum disetujui" }),
          el("p", {
            text: "Saat ini penulis belum menyetujui permintaan Anda. Anda dapat mengajukan ulang dengan catatan tambahan atau menghubungi penulis secara langsung.",
          }),
          el("div", { class: "reader-actions" },
            el("button", {
              type: "button",
              class: "btn-ghost",
              text: "Ajukan Ulang",
              onClick: () => {
                handleLogout().then(() => {
                  state.activeTab = "request";
                  render();
                });
              },
            }),
            el("button", {
              type: "button",
              class: "btn-solid",
              text: "Baca Prolog Gratis",
              onClick: () => openChapter(0),
            })
          )
        )
      );
    }

    const published = state.chapters.filter((ch) => ch.number === 0 || ch.isPublished);
    const lastSaved = storage ? Number(storage.getItem(LAST_CHAPTER_KEY)) : NaN;
    const canResume = Number.isInteger(lastSaved) && published.some((c) => c.number === lastSaved && c.hasContent);

    return el(
      "div",
      { class: "reader-shell" },
      header,
      renderNotice(),
      el(
        "div",
        { class: "reader-welcome" },
        el("h3", { text: "Daftar bab tersedia" }),
        canResume
          ? el("button", {
              type: "button",
              class: "btn-solid",
              text: lastSaved === 0 ? "Lanjutkan Prolog" : `Lanjutkan Bab ${lastSaved}`,
              onClick: () => openChapter(lastSaved),
            })
          : null
      ),
      renderChapterGrid(published, false)
    );
  }

  function renderAdminRequests() {
    const counts = state.adminCounts;
    const filters = [
      { key: "all", label: `Semua (${counts.total})` },
      { key: "pending", label: `Menunggu (${counts.pending})` },
      { key: "approved", label: `Disetujui (${counts.approved})` },
      { key: "rejected", label: `Ditolak (${counts.rejected})` },
    ];

    const filtered =
      state.requestFilter === "all"
        ? state.adminRequests
        : state.adminRequests.filter((r) => r.status === state.requestFilter);

    const filterRow = el(
      "div",
      { class: "filter-row" },
      filters.map((f) =>
        el("button", {
          type: "button",
          class: `filter-chip${state.requestFilter === f.key ? " is-active" : ""}`,
          text: f.label,
          onClick: () => {
            state.requestFilter = f.key;
            render();
          },
        })
      ),
      el("button", {
        type: "button",
        class: "btn-mini filter-refresh",
        disabled: state.busy,
        text: "Muat Ulang",
        onClick: async () => {
          state.busy = true;
          render();
          try {
            await loadAdminData();
          } catch (err) {
            setNotice("err", err.message);
          } finally {
            state.busy = false;
            render();
          }
        },
      })
    );

    if (!filtered.length) {
      return el(
        "div",
        null,
        filterRow,
        el("p", {
          class: "reader-empty",
          text:
            state.requestFilter === "all"
              ? "Belum ada permintaan akses pembaca."
              : "Tidak ada permintaan pada status ini.",
        })
      );
    }

    const list = el(
      "div",
      { class: "req-list" },
      filtered.map((r) => {
        const confirming = state.confirmDeleteRequestId === r.id;
        return el(
          "article",
          { class: "req-card" },
          el(
            "div",
            { class: "req-top" },
            el(
              "div",
              null,
              el("strong", { class: "req-name", text: r.name }),
              el("div", { class: "req-email", text: r.email }),
              el("div", { class: "req-time", text: `Diajukan: ${formatDate(r.requestedAt)}` })
            ),
            el("span", { class: `status-badge is-${r.status}`, text: statusLabel(r.status) })
          ),
          r.note ? el("p", { class: "req-note", text: `“${r.note}”` }) : null,
          r.status === "approved" && r.accessCode
            ? el(
                "div",
                { class: "code-box" },
                el("span", { text: "Kode akses pembaca: " }),
                el("code", { text: r.accessCode }),
                el("button", {
                  type: "button",
                  class: "btn-mini",
                  text: "Salin",
                  onClick: (e) => copyText(r.accessCode, e.currentTarget),
                })
              )
            : null,
          el(
            "div",
            { class: "req-actions" },
            r.status !== "approved"
              ? el("button", {
                  type: "button",
                  class: "btn-approve",
                  disabled: state.busy,
                  text: "Setujui",
                  onClick: () => updateRequestStatus(r.id, "approved"),
                })
              : null,
            r.status !== "rejected"
              ? el("button", {
                  type: "button",
                  class: "btn-mini",
                  disabled: state.busy,
                  text: r.status === "approved" ? "Cabut Akses" : "Tolak",
                  onClick: () => updateRequestStatus(r.id, "rejected"),
                })
              : null,
            confirming
              ? el(
                  "span",
                  { class: "confirm-inline" },
                  el("button", {
                    type: "button",
                    class: "btn-danger",
                    disabled: state.busy,
                    text: "Yakin Hapus",
                    onClick: () => deleteRequest(r.id),
                  }),
                  el("button", {
                    type: "button",
                    class: "btn-mini",
                    text: "Batal",
                    onClick: () => {
                      state.confirmDeleteRequestId = null;
                      render();
                    },
                  })
                )
              : el("button", {
                  type: "button",
                  class: "btn-mini btn-delete-link",
                  disabled: state.busy,
                  text: "Hapus",
                  onClick: () => {
                    state.confirmDeleteRequestId = r.id;
                    render();
                  },
                })
          )
        );
      })
    );

    return el("div", null, filterRow, list);
  }

  function renderAdminChapters() {
    if (state.editingChapter !== null || state.addingChapter) {
      const nextNum = state.adminChapters.reduce((m, c) => Math.max(m, c.number), 15) + 1;
      const ch = state.addingChapter
        ? { number: nextNum, title: "", summary: "", content: "", isPublished: true }
        : state.adminChapters.find((c) => c.number === state.editingChapter);

      if (!ch) {
        state.editingChapter = null;
        state.addingChapter = false;
        return renderAdminChapters();
      }

      const confirmingDel = state.confirmDeleteChapterNum === ch.number;

      return el(
        "form",
        { class: "reader-form editor-form", onSubmit: saveChapter },
        el(
          "div",
          { class: "editor-head" },
          el("h3", {
            text: state.addingChapter
              ? "Tambah bab baru"
              : ch.number === 0
                ? "Sunting Prolog"
                : `Sunting Bab ${ch.number}`,
          }),
          el("button", {
            type: "button",
            class: "btn-mini",
            text: "← Kembali",
            onClick: () => {
              state.editingChapter = null;
              state.addingChapter = false;
              state.confirmDeleteChapterNum = null;
              render();
            },
          })
        ),
        el("input", { type: "hidden", name: "number", value: String(ch.number) }),
        el(
          "label",
          { class: "reader-field" },
          el("span", { text: "Judul bab" }),
          el("input", {
            type: "text",
            name: "title",
            required: true,
            maxlength: "140",
            value: ch.title,
            placeholder: "Masukkan judul bab",
          })
        ),
        el(
          "label",
          { class: "reader-field" },
          el("span", { text: "Ringkasan singkat (opsional)" }),
          el("input", {
            type: "text",
            name: "summary",
            maxlength: "280",
            value: ch.summary || "",
            placeholder: "Gambaran singkat bab ini",
          })
        ),
        el(
          "label",
          { class: "reader-field" },
          el("span", { text: "Isi bab (pisahkan paragraf dengan satu baris kosong)" }),
          el("textarea", {
            name: "content",
            rows: "14",
            maxlength: "200000",
            class: "editor-textarea",
            placeholder: "Tulis atau tempel naskah bab di sini...",
            text: ch.content || "",
          })
        ),
        el(
          "label",
          { class: "reader-check" },
          el("input", {
            type: "checkbox",
            name: "isPublished",
            checked: Boolean(ch.isPublished),
          }),
          el("span", { text: "Terbitkan untuk pembaca yang telah disetujui" })
        ),
        el(
          "div",
          { class: "reader-actions" },
          el("button", {
            type: "submit",
            class: "btn-solid",
            disabled: state.busy,
            text: state.busy ? "Menyimpan..." : "Simpan Bab",
          }),
          !state.addingChapter
            ? el("button", {
                type: "button",
                class: "btn-ghost",
                text: "Pratayang",
                onClick: () => openChapter(ch.number),
              })
            : null,
          !state.addingChapter && ch.number > 15
            ? confirmingDel
              ? el(
                  "span",
                  { class: "confirm-inline" },
                  el("button", {
                    type: "button",
                    class: "btn-danger",
                    disabled: state.busy,
                    text: "Yakin Hapus Bab",
                    onClick: () => deleteChapter(ch.number),
                  }),
                  el("button", {
                    type: "button",
                    class: "btn-mini",
                    text: "Batal",
                    onClick: () => {
                      state.confirmDeleteChapterNum = null;
                      render();
                    },
                  })
                )
              : el("button", {
                  type: "button",
                  class: "btn-mini btn-delete-link",
                  text: "Hapus Bab",
                  onClick: () => {
                    state.confirmDeleteChapterNum = ch.number;
                    render();
                  },
                })
            : null
        )
      );
    }

    return el(
      "div",
      null,
      el(
        "div",
        { class: "reader-welcome" },
        el("p", {
          class: "reader-sub",
          text: "Pilih bab untuk mengisi atau memperbarui naskah. Hanya pembaca yang disetujui yang dapat membuka bab terbit.",
        }),
        el("button", {
          type: "button",
          class: "btn-solid",
          text: "+ Tambah Bab",
          onClick: () => {
            state.addingChapter = true;
            state.editingChapter = null;
            render();
          },
        })
      ),
      el(
        "div",
        { class: "admin-chapter-list" },
        state.adminChapters.map((ch) =>
          el(
            "div",
            { class: "admin-chapter-row" },
            el(
              "div",
              { class: "admin-chapter-info" },
              el("span", { class: "chapter-num", text: ch.number === 0 ? "Prolog" : `Bab ${ch.number}` }),
              el("strong", { text: ch.title }),
              el("span", {
                class: `status-badge ${ch.isPublished ? "is-approved" : "is-pending"}`,
                text: ch.isPublished ? "Terbit" : "Draf",
              }),
              el("span", {
                class: "chapter-meta",
                text: ch.hasContent ? `${ch.wordCount} kata` : "Belum ada teks",
              })
            ),
            el(
              "div",
              { class: "admin-chapter-actions" },
              el("button", {
                type: "button",
                class: "btn-mini",
                text: "Baca",
                onClick: () => openChapter(ch.number),
              }),
              el("button", {
                type: "button",
                class: "btn-mini is-primary-mini",
                text: "Sunting",
                onClick: () => {
                  state.editingChapter = ch.number;
                  state.addingChapter = false;
                  render();
                },
              })
            )
          )
        )
      )
    );
  }

  function renderAdminSession() {
    const header = el(
      "div",
      { class: "session-bar" },
      el(
        "div",
        { class: "session-who" },
        el("strong", { text: state.session.name || "Penulis" }),
        el("span", { text: state.session.email })
      ),
      el(
        "div",
        { class: "session-controls" },
        el("span", { class: "status-badge is-approved", text: "Penulis / Admin" }),
        el("button", {
          type: "button",
          class: "btn-mini",
          disabled: state.busy,
          text: "Keluar",
          onClick: handleLogout,
        })
      )
    );

    const tabs = el(
      "div",
      { class: "reader-tabs", role: "tablist" },
      el("button", {
        type: "button",
        role: "tab",
        "aria-selected": String(state.adminSection === "requests"),
        class: `reader-tab${state.adminSection === "requests" ? " is-active" : ""}`,
        text: `Permintaan Akses (${state.adminCounts.pending})`,
        onClick: () => {
          state.adminSection = "requests";
          render();
        },
      }),
      el("button", {
        type: "button",
        role: "tab",
        "aria-selected": String(state.adminSection === "chapters"),
        class: `reader-tab${state.adminSection === "chapters" ? " is-active" : ""}`,
        text: "Kelola Bab Online",
        onClick: () => {
          state.adminSection = "chapters";
          render();
        },
      })
    );

    return el(
      "div",
      { class: "reader-shell is-wide" },
      header,
      tabs,
      renderNotice(),
      state.adminSection === "requests" ? renderAdminRequests() : renderAdminChapters()
    );
  }

  function renderModal() {
    const existing = document.getElementById("readerModal");
    if (existing) existing.remove();
    if (!state.openChapter) return;

    const ch = state.openChapter;
    const readableList = state.chapters
      .filter((c) => state.session.role === "admin" || c.number === 0 || c.isPublished)
      .sort((a, b) => a.number - b.number);
    const idx = readableList.findIndex((c) => c.number === ch.number);
    const prevCh = idx > 0 ? readableList[idx - 1] : null;
    const nextCh = idx >= 0 && idx < readableList.length - 1 ? readableList[idx + 1] : null;

    const paragraphs = (ch.content || "")
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter(Boolean);

    const contentNode = state.openChapterBusy
      ? el("p", { class: "reader-empty", text: "Memuat naskah..." })
      : state.openChapterError
        ? el("p", { class: "reader-notice is-err", text: state.openChapterError })
        : paragraphs.length
          ? el(
              "div",
              {
                class: `reader-prose${ch.number === 0 ? " is-prolog" : ""}`,
                style: `font-size:${state.readerFontPx}px`,
              },
              paragraphs.map((p) => el("p", { text: p }))
            )
          : el("p", {
              class: "reader-empty",
              text: "Naskah bab ini belum diisi oleh penulis.",
            });

    const modal = el(
      "div",
      {
        id: "readerModal",
        class: "reader-modal",
        role: "dialog",
        "aria-modal": "true",
        "aria-label": ch.title,
      },
      el(
        "div",
        { class: "reader-modal-bar" },
        el("button", {
          type: "button",
          class: "btn-mini",
          text: "← Tutup",
          onClick: closeChapter,
        }),
        el(
          "div",
          { class: "reader-modal-title" },
          el("span", { text: ch.number === 0 ? "Prolog" : `Bab ${ch.number}` }),
          el("strong", { text: ch.title })
        ),
        el(
          "div",
          { class: "reader-modal-tools" },
          el("button", {
            type: "button",
            class: "btn-mini",
            "aria-label": "Perkecil huruf",
            text: "A−",
            onClick: () => {
              state.readerFontPx = Math.max(16, state.readerFontPx - 2);
              if (storage) storage.setItem(FONT_KEY, String(state.readerFontPx));
              renderModal();
            },
          }),
          el("button", {
            type: "button",
            class: "btn-mini",
            "aria-label": "Perbesar huruf",
            text: "A+",
            onClick: () => {
              state.readerFontPx = Math.min(28, state.readerFontPx + 2);
              if (storage) storage.setItem(FONT_KEY, String(state.readerFontPx));
              renderModal();
            },
          })
        )
      ),
      el(
        "div",
        { class: "reader-modal-body" },
        el(
          "article",
          { class: "reader-page" },
          el("div", { class: "tag", text: ch.number === 0 ? "Prolog" : `Bab ${ch.number}` }),
          el("h2", { text: ch.title }),
          ch.summary ? el("p", { class: "reader-page-summary", text: ch.summary }) : null,
          contentNode,
          el(
            "div",
            { class: "reader-modal-nav" },
            prevCh
              ? el("button", {
                  type: "button",
                  class: "btn-ghost",
                  text: `← ${prevCh.number === 0 ? "Prolog" : `Bab ${prevCh.number}`}`,
                  onClick: () => openChapter(prevCh.number),
                })
              : el("span"),
            nextCh
              ? el("button", {
                  type: "button",
                  class: "btn-solid",
                  text: `${nextCh.number === 0 ? "Prolog" : `Bab ${nextCh.number}`} →`,
                  onClick: () => openChapter(nextCh.number),
                })
              : el("span")
          )
        )
      )
    );

    document.body.appendChild(modal);
  }

  function render() {
    const mount = document.getElementById("readerApp");
    if (!mount) return;
    mount.textContent = "";

    let view;
    if (!state.session.authenticated) {
      view = renderUnauthenticated();
    } else if (state.session.role === "admin") {
      view = renderAdminSession();
    } else {
      view = renderReaderSession();
    }
    mount.appendChild(view);

    // Sync nav button label if present
    const navAccess = document.getElementById("navAccessBtn");
    if (navAccess) {
      if (!state.session.authenticated) navAccess.textContent = "Masuk";
      else if (state.session.role === "admin") navAccess.textContent = "Panel Penulis";
      else navAccess.textContent = state.session.reader?.status === "approved" ? "Baca Online" : "Menunggu";
    }
  }

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.openChapter) {
      closeChapter();
    }
  });

  const navAccess = document.getElementById("navAccessBtn");
  if (navAccess) {
    navAccess.addEventListener("click", () => scrollToBaca("request"));
  }

  loadInitial();
})();
