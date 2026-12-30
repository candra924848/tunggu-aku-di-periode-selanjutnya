import express from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "candra924848@gmail.com").trim().toLowerCase();

const indexHtmlPath = path.join(__dirname, "index.html");
const readerJsPath = path.join(__dirname, "reader.js");
const dataDir = path.join(__dirname, "data");
const storePath = path.join(dataDir, "store.json");

const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const VALID_STATUSES = new Set(["pending", "approved", "rejected"]);

const PROLOG_TEXT = [
  "Bunga flamboyan berguguran di halaman sekolah, merah dan basah di atas paving yang baru disiram hujan. Dua anak laki-laki berdiri berdampingan di bawah pohonnya. Yang satu memegang ijazah dengan kedua tangan, punggung tegak, seperti memegang piala. Yang lain menjepitnya dengan satu tangan, seperti memegang daftar belanjaan, dan tawanya pecah sebelum kamera sempat berbunyi.",
  "“Kita lulus bareng lagi nanti,” katanya sambil menyeka sudut mata dengan punggung tangan. Tak ada yang mencatat kalimat itu. Tak ada yang menggarisbawahinya. Sehelai kelopak jatuh di bahu salah satu dari mereka, dan tak ada yang mengusirnya.",
  "Bertahun-tahun kemudian, di sebuah kamar sempit di sebelah dapur, jempolnya berhenti di atas satu tombol. Lampu belajar berkedip seperti napas yang hampir habis. Di langit-langit, bercak lembap membentuk sesuatu yang mirip awan. Ia menatapnya sebentar, menekan tombol itu, lalu menarik selimut sampai ke dagu. “Iseng doang,” gumamnya. “Toh nggak bakal lolos.”",
  "Sesudah malam itu ada cangkir-cangkir kotor yang tak habis-habis dicuci, dus-dus yang diangkat sampai punggung melengkung, dan jaket hijau yang memudar di pundak. Telapak tangannya mengeras. Di bawah kukunya, hitam oli tak mau pergi. Di dasar kepalanya, tiga nama bersemayam seperti tiga batu di dasar sungai, tak bergeser meski airnya terus mengalir. Dan di suatu tempat, selembar ijazah masih menunggu untuk dipegang lebih tinggi.",
].join("\n\n");

const INITIAL_CHAPTERS = [
  { number: 0, title: "Prolog — Janji yang Tak Tertulis", summary: "Pratayang pembuka novel.", content: PROLOG_TEXT, isPublished: true, updatedAt: new Date().toISOString() },
  { number: 1, title: "Iseng yang Kebablasan", summary: "", content: "", isPublished: false, updatedAt: null },
  { number: 2, title: "Dari Cafe ke Gudang", summary: "", content: "", isPublished: false, updatedAt: null },
  { number: 3, title: "Awal Mula Roda Dua", summary: "", content: "", isPublished: false, updatedAt: null },
  { number: 4, title: "Jalan Pintas", summary: "", content: "", isPublished: false, updatedAt: null },
  { number: 5, title: "Lena", summary: "", content: "", isPublished: false, updatedAt: null },
  { number: 6, title: "Telepon Tengah Malam", summary: "", content: "", isPublished: false, updatedAt: null },
  { number: 7, title: "Es Teh dan Nasihat Adik Sepupu", summary: "", content: "", isPublished: false, updatedAt: null },
  { number: 8, title: "Foto Berempat", summary: "", content: "", isPublished: false, updatedAt: null },
  { number: 9, title: "Debu di Dalam Helm", summary: "", content: "", isPublished: false, updatedAt: null },
  { number: 10, title: "Helm Pecah, Sandal Rusak", summary: "", content: "", isPublished: false, updatedAt: null },
  { number: 11, title: "Lama Tak Bersua", summary: "", content: "", isPublished: false, updatedAt: null },
  { number: 12, title: "Yasa dan Ijazah SMA", summary: "", content: "", isPublished: false, updatedAt: null },
  { number: 13, title: "Sidang Lebih Dulu", summary: "", content: "", isPublished: false, updatedAt: null },
  { number: 14, title: "Undangan yang Tak Terjawab", summary: "", content: "", isPublished: false, updatedAt: null },
  { number: 15, title: "Kangen", summary: "", content: "", isPublished: false, updatedAt: null },
];

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return { salt, hash: derived };
}

function verifyPassword(password, record) {
  if (!record || typeof record.salt !== "string" || typeof record.hash !== "string") {
    return false;
  }
  const derived = crypto.scryptSync(password, record.salt, 64);
  const stored = Buffer.from(record.hash, "hex");
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

function generateAccessCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(6);
  let code = "";
  for (let i = 0; i < 6; i += 1) {
    code += alphabet[bytes[i] % alphabet.length];
  }
  return `${code.slice(0, 3)}-${code.slice(3)}`;
}

function generateToken() {
  return crypto.randomBytes(32).toString("hex");
}

function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function createDefaultStore() {
  const envPass = typeof process.env.ADMIN_PASSCODE === "string" ? process.env.ADMIN_PASSCODE.trim() : "";
  return {
    admin: envPass.length >= 8 ? { email: ADMIN_EMAIL, ...hashPassword(envPass), updatedAt: new Date().toISOString() } : null,
    requests: [],
    sessions: [],
    chapters: INITIAL_CHAPTERS,
  };
}

function loadStore() {
  try {
    if (!fs.existsSync(storePath)) {
      const initial = createDefaultStore();
      saveStore(initial);
      return initial;
    }
    const raw = fs.readFileSync(storePath, "utf8");
    const parsed = JSON.parse(raw);
    const store = {
      admin: parsed.admin ?? null,
      requests: Array.isArray(parsed.requests) ? parsed.requests : [],
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      chapters: Array.isArray(parsed.chapters) && parsed.chapters.length > 0 ? parsed.chapters : INITIAL_CHAPTERS,
    };
    if (!store.admin) {
      const envPass = typeof process.env.ADMIN_PASSCODE === "string" ? process.env.ADMIN_PASSCODE.trim() : "";
      if (envPass.length >= 8) {
        store.admin = { email: ADMIN_EMAIL, ...hashPassword(envPass), updatedAt: new Date().toISOString() };
        saveStore(store);
      }
    }
    return store;
  } catch {
    return createDefaultStore();
  }
}

function saveStore(store) {
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const tmpPath = `${storePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), "utf8");
  fs.renameSync(tmpPath, storePath);
}

const store = loadStore();

// Simple in-memory rate limiting for auth endpoints
const authAttempts = new Map();
function checkRateLimit(key, maxAttempts = 12, windowMs = 60_000) {
  const now = Date.now();
  const entry = authAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    authAttempts.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxAttempts) return false;
  entry.count += 1;
  return true;
}

function pruneSessions() {
  const now = Date.now();
  const before = store.sessions.length;
  store.sessions = store.sessions.filter((s) => typeof s.expiresAt === "number" && s.expiresAt > now);
  if (store.sessions.length !== before) {
    saveStore(store);
  }
}

function issueSession({ role, email, requestId = null }) {
  pruneSessions();
  const token = generateToken();
  store.sessions.push({
    tokenHash: hashToken(token),
    role,
    email,
    requestId,
    createdAt: Date.now(),
    expiresAt: Date.now() + SESSION_TTL_MS,
  });
  saveStore(store);
  return token;
}

function getAuthSession(req) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  if (!token) return null;
  const tHash = hashToken(token);
  const now = Date.now();
  const session = store.sessions.find((s) => s.tokenHash === tHash && s.expiresAt > now);
  if (!session) return null;

  if (session.role === "admin") {
    return { role: "admin", email: ADMIN_EMAIL, tokenHash: tHash };
  }

  const request = store.requests.find((r) => r.id === session.requestId);
  if (!request) return null;
  return { role: "reader", email: request.email, request, tokenHash: tHash };
}

function requireAdmin(req, res, next) {
  const session = getAuthSession(req);
  if (!session || session.role !== "admin") {
    return res.status(403).json({ error: "Akses khusus penulis." });
  }
  req.authSession = session;
  return next();
}

function sanitizeReader(r) {
  return {
    id: r.id,
    name: r.name,
    email: r.email,
    note: r.note || "",
    status: r.status,
    requestedAt: r.requestedAt,
    decidedAt: r.decidedAt || null,
  };
}

function sanitizeAdminRequest(r) {
  return {
    ...sanitizeReader(r),
    accessCode: r.accessCode || null,
  };
}

function chapterSummary(ch) {
  const trimmed = (ch.content || "").trim();
  const wordCount = trimmed ? trimmed.split(/\s+/).length : 0;
  return {
    number: ch.number,
    title: ch.title,
    summary: ch.summary || "",
    isPublished: Boolean(ch.isPublished),
    hasContent: trimmed.length > 0,
    wordCount,
    updatedAt: ch.updatedAt || null,
  };
}

function normalizeString(value, maxLen) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLen);
}

app.disable("x-powered-by");
app.use(express.json({ limit: "512kb" }));

// Public metadata
app.get("/api/config", (_req, res) => {
  res.json({
    adminConfigured: Boolean(store.admin),
    adminEmail: ADMIN_EMAIL,
  });
});

// Check current session
app.get("/api/auth/me", (req, res) => {
  const session = getAuthSession(req);
  if (!session) {
    return res.json({ authenticated: false });
  }
  if (session.role === "admin") {
    return res.json({
      authenticated: true,
      role: "admin",
      email: ADMIN_EMAIL,
      name: "Chandra Purna Irawan",
    });
  }
  return res.json({
    authenticated: true,
    role: "reader",
    reader: sanitizeReader(session.request),
  });
});

// Reader requests online reading access
app.post("/api/auth/request", (req, res) => {
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  if (!checkRateLimit(`req:${ip}`, 15, 60_000)) {
    return res.status(429).json({ error: "Terlalu banyak percobaan. Silakan tunggu sebentar." });
  }

  const name = normalizeString(req.body?.name, 80);
  const email = normalizeString(req.body?.email, 160).toLowerCase();
  const note = normalizeString(req.body?.note, 300);

  if (name.length < 2) {
    return res.status(400).json({ error: "Mohon isi nama lengkap (minimal 2 karakter)." });
  }
  if (!EMAIL_RE.test(email)) {
    return res.status(400).json({ error: "Format alamat email tidak valid." });
  }
  if (email === ADMIN_EMAIL) {
    return res.status(400).json({ error: "Email ini terdaftar sebagai penulis. Gunakan tab Panel Penulis untuk masuk." });
  }

  const existing = store.requests.find((r) => r.email === email);
  if (existing) {
    if (existing.status === "approved") {
      return res.status(409).json({
        error: "Email ini sudah disetujui. Silakan masuk menggunakan email dan kode akses dari penulis.",
      });
    }
    if (existing.status === "pending") {
      return res.status(409).json({
        error: "Permintaan untuk email ini sedang menunggu persetujuan penulis.",
      });
    }
    // Rejected users may update their note and resubmit
    existing.name = name;
    existing.note = note;
    existing.status = "pending";
    existing.requestedAt = new Date().toISOString();
    existing.decidedAt = null;
    existing.accessCode = null;
    store.sessions = store.sessions.filter((s) => s.requestId !== existing.id);
    const token = issueSession({ role: "reader", email: existing.email, requestId: existing.id });
    return res.status(200).json({
      token,
      reader: sanitizeReader(existing),
    });
  }

  const record = {
    id: crypto.randomUUID(),
    name,
    email,
    note,
    status: "pending",
    accessCode: null,
    requestedAt: new Date().toISOString(),
    decidedAt: null,
  };
  store.requests.unshift(record);
  const token = issueSession({ role: "reader", email: record.email, requestId: record.id });
  return res.status(201).json({
    token,
    reader: sanitizeReader(record),
  });
});

// Returning approved reader sign-in with email + author-issued access code
app.post("/api/auth/reader-login", (req, res) => {
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  if (!checkRateLimit(`rlogin:${ip}`, 15, 60_000)) {
    return res.status(429).json({ error: "Terlalu banyak percobaan. Silakan tunggu sebentar." });
  }

  const email = normalizeString(req.body?.email, 160).toLowerCase();
  const code = normalizeString(req.body?.accessCode, 20).toUpperCase().replace(/\s+/g, "");

  if (!EMAIL_RE.test(email) || !code) {
    return res.status(400).json({ error: "Mohon isi email dan kode akses dari penulis." });
  }

  const record = store.requests.find((r) => r.email === email && r.status === "approved");
  if (!record || !record.accessCode) {
    return res.status(401).json({ error: "Email atau kode akses tidak cocok, atau akses belum disetujui." });
  }

  const normalizedStored = record.accessCode.toUpperCase().replace(/\s+/g, "");
  const a = Buffer.from(code);
  const b = Buffer.from(normalizedStored);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: "Email atau kode akses tidak cocok." });
  }

  const token = issueSession({ role: "reader", email: record.email, requestId: record.id });
  return res.json({
    token,
    reader: sanitizeReader(record),
  });
});

// One-time author passcode setup
app.post("/api/auth/admin-setup", (req, res) => {
  if (store.admin) {
    return res.status(409).json({ error: "Kata sandi penulis sudah diatur." });
  }
  const email = normalizeString(req.body?.email, 160).toLowerCase();
  const password = typeof req.body?.password === "string" ? req.body.password : "";

  if (email !== ADMIN_EMAIL) {
    return res.status(403).json({ error: `Hanya email penulis (${ADMIN_EMAIL}) yang dapat mengatur akses admin.` });
  }
  if (password.length < 8 || password.length > 128) {
    return res.status(400).json({ error: "Kata sandi penulis harus minimal 8 karakter." });
  }

  store.admin = {
    email: ADMIN_EMAIL,
    ...hashPassword(password),
    updatedAt: new Date().toISOString(),
  };
  const token = issueSession({ role: "admin", email: ADMIN_EMAIL });
  return res.status(201).json({
    token,
    role: "admin",
    email: ADMIN_EMAIL,
    name: "Chandra Purna Irawan",
  });
});

// Author login
app.post("/api/auth/admin-login", (req, res) => {
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  if (!checkRateLimit(`alogin:${ip}`, 10, 60_000)) {
    return res.status(429).json({ error: "Terlalu banyak percobaan masuk. Coba lagi nanti." });
  }

  if (!store.admin) {
    return res.status(400).json({ error: "Kata sandi penulis belum diatur." });
  }

  const email = normalizeString(req.body?.email, 160).toLowerCase();
  const password = typeof req.body?.password === "string" ? req.body.password : "";

  if (email !== ADMIN_EMAIL || !verifyPassword(password, store.admin)) {
    return res.status(401).json({ error: "Email atau kata sandi penulis salah." });
  }

  const token = issueSession({ role: "admin", email: ADMIN_EMAIL });
  return res.json({
    token,
    role: "admin",
    email: ADMIN_EMAIL,
    name: "Chandra Purna Irawan",
  });
});

// Sign out
app.post("/api/auth/logout", (req, res) => {
  const session = getAuthSession(req);
  if (session) {
    store.sessions = store.sessions.filter((s) => s.tokenHash !== session.tokenHash);
    saveStore(store);
  }
  return res.json({ ok: true });
});

// Public chapter listing (metadata only, never full text)
app.get("/api/chapters", (_req, res) => {
  const sorted = [...store.chapters].sort((a, b) => a.number - b.number);
  res.json({
    chapters: sorted.map(chapterSummary),
  });
});

// Chapter content (protected except Prolog)
app.get("/api/chapters/:number", (req, res) => {
  const num = Number(req.params.number);
  if (!Number.isInteger(num) || num < 0) {
    return res.status(400).json({ error: "Nomor bab tidak valid." });
  }

  const chapter = store.chapters.find((c) => c.number === num);
  if (!chapter) {
    return res.status(404).json({ error: "Bab tidak ditemukan." });
  }

  const session = getAuthSession(req);
  const isAdmin = Boolean(session && session.role === "admin");
  const isApprovedReader = Boolean(session && session.role === "reader" && session.request.status === "approved");

  if (num !== 0 && !isAdmin && !isApprovedReader) {
    return res.status(403).json({ error: "Akses baca memerlukan persetujuan penulis." });
  }
  if (!isAdmin && !chapter.isPublished && num !== 0) {
    return res.status(404).json({ error: "Bab ini belum diterbitkan." });
  }

  return res.json({
    chapter: {
      ...chapterSummary(chapter),
      content: chapter.content || "",
    },
  });
});

// Admin: list reader access requests
app.get("/api/admin/requests", requireAdmin, (_req, res) => {
  const counts = {
    total: store.requests.length,
    pending: 0,
    approved: 0,
    rejected: 0,
  };
  for (const r of store.requests) {
    if (r.status === "pending") counts.pending += 1;
    else if (r.status === "approved") counts.approved += 1;
    else if (r.status === "rejected") counts.rejected += 1;
  }
  res.json({
    counts,
    requests: store.requests.map(sanitizeAdminRequest),
  });
});

// Admin: approve, reject, or reset a reader request
app.patch("/api/admin/requests/:id", requireAdmin, (req, res) => {
  const id = String(req.params.id || "");
  const status = normalizeString(req.body?.status, 20);
  if (!VALID_STATUSES.has(status)) {
    return res.status(400).json({ error: "Status tidak valid." });
  }

  const record = store.requests.find((r) => r.id === id);
  if (!record) {
    return res.status(404).json({ error: "Permintaan tidak ditemukan." });
  }

  record.status = status;
  record.decidedAt = status === "pending" ? null : new Date().toISOString();
  if (status === "approved") {
    if (!record.accessCode) {
      record.accessCode = generateAccessCode();
    }
  } else {
    record.accessCode = null;
  }
  saveStore(store);

  return res.json({ request: sanitizeAdminRequest(record) });
});

// Admin: delete reader request and revoke its sessions
app.delete("/api/admin/requests/:id", requireAdmin, (req, res) => {
  const id = String(req.params.id || "");
  const idx = store.requests.findIndex((r) => r.id === id);
  if (idx === -1) {
    return res.status(404).json({ error: "Permintaan tidak ditemukan." });
  }
  store.requests.splice(idx, 1);
  store.sessions = store.sessions.filter((s) => s.requestId !== id);
  saveStore(store);
  return res.json({ ok: true });
});

// Admin: get full chapter list including drafts and content
app.get("/api/admin/chapters", requireAdmin, (_req, res) => {
  const sorted = [...store.chapters].sort((a, b) => a.number - b.number);
  res.json({
    chapters: sorted.map((ch) => ({
      ...chapterSummary(ch),
      content: ch.content || "",
    })),
  });
});

// Admin: update or create a chapter
app.put("/api/admin/chapters/:number", requireAdmin, (req, res) => {
  const num = Number(req.params.number);
  if (!Number.isInteger(num) || num < 0 || num > 500) {
    return res.status(400).json({ error: "Nomor bab tidak valid." });
  }

  const title = normalizeString(req.body?.title, 140);
  const summary = normalizeString(req.body?.summary, 280);
  const content = typeof req.body?.content === "string" ? req.body.content.slice(0, 200_000) : "";
  const isPublished = Boolean(req.body?.isPublished);

  if (title.length < 1) {
    return res.status(400).json({ error: "Judul bab wajib diisi." });
  }

  let chapter = store.chapters.find((c) => c.number === num);
  if (!chapter) {
    chapter = {
      number: num,
      title,
      summary,
      content,
      isPublished,
      updatedAt: new Date().toISOString(),
    };
    store.chapters.push(chapter);
  } else {
    chapter.title = title;
    chapter.summary = summary;
    chapter.content = content;
    chapter.isPublished = isPublished;
    chapter.updatedAt = new Date().toISOString();
  }
  saveStore(store);

  return res.json({
    chapter: {
      ...chapterSummary(chapter),
      content: chapter.content,
    },
  });
});

// Admin: delete custom chapter (>15)
app.delete("/api/admin/chapters/:number", requireAdmin, (req, res) => {
  const num = Number(req.params.number);
  if (!Number.isInteger(num) || num <= 15) {
    return res.status(400).json({ error: "Bab utama (Prolog–15) tidak dapat dihapus, cukup ubah status ke draf." });
  }
  const idx = store.chapters.findIndex((c) => c.number === num);
  if (idx === -1) {
    return res.status(404).json({ error: "Bab tidak ditemukan." });
  }
  store.chapters.splice(idx, 1);
  saveStore(store);
  return res.json({ ok: true });
});

// Explicit static file allowlist so data/store.json and server.js are never exposed
app.get("/reader.js", (_req, res) => {
  res.type("application/javascript; charset=utf-8").sendFile(readerJsPath);
});

app.get("/", (_req, res) => {
  res.sendFile(indexHtmlPath);
});

app.get("/index.html", (_req, res) => {
  res.sendFile(indexHtmlPath);
});

app.use((req, res) => {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({ error: "Endpoint tidak ditemukan." });
  }
  if (req.method === "GET" || req.method === "HEAD") {
    return res.sendFile(indexHtmlPath);
  }
  return res.status(405).json({ error: "Method tidak diizinkan." });
});

app.listen(PORT, HOST, () => {
  console.log(`Server listening on http://${HOST}:${PORT}`);
});
