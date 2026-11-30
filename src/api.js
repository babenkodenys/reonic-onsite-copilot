// Standalone Portfolio Mock API & In-Browser SSE Client for Reonic Live On-Site App.
// Replaces network calls with deterministic in-browser state (localStorage + engine/decide, rules, guidance).

import { mockBackend } from "./mockBackend.ts";

function safeStorageGet(key) {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeStorageSet(key, value) {
  try {
    if (typeof localStorage === "undefined") return;
    if (value) localStorage.setItem(key, String(value));
    else localStorage.removeItem(key);
  } catch {
    // Ignore restricted storage errors
  }
}

function readConfig() {
  if (typeof window === "undefined") {
    return { base: "", user: "anna", visitId: "", newVisit: false, embed: false };
  }
  const q = new URLSearchParams(window.location.search);
  const injected = window.__REONIC_ONSITE__ || {};
  const base = String(q.get("api") ?? injected.base ?? "").replace(/\/+$/, "");
  const user =
    q.get("user") ||
    injected.user ||
    safeStorageGet("reonic_onsite_user") ||
    safeStorageGet("userId") ||
    "anna";
  const visitId = q.get("visit") || injected.visitId || "";
  const rawNew = q.get("new");
  const newVisit = q.has("new")
    ? rawNew !== "0" && rawNew !== "false"
    : Boolean(injected.newVisit);
  const rawEmbed = (q.get("embed") || "").trim().toLowerCase();
  const embed = Boolean(
    injected.embed === true || rawEmbed === "1" || rawEmbed === "true",
  );
  return { base, user, visitId, newVisit, embed };
}

export const INITIAL_CONFIG = readConfig();

export function getSessionToken() {
  return safeStorageGet("sessionToken") || "";
}

export function setSessionToken(token) {
  safeStorageSet("sessionToken", token ? String(token).trim() : "");
}

export class ApiError extends Error {
  constructor(status, body, fallbackMessage) {
    const msg =
      body?.error?.message ||
      body?.message ||
      fallbackMessage ||
      `HTTP ${status}`;
    super(msg);
    this.name = "ApiError";
    this.status = status;
    this.code = body?.error?.code || body?.code || "";
    this.body = body;
  }
}

export function resetPortfolioDemo() {
  mockBackend.resetDemo();
  setSessionToken("");
  try {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.removeItem("reonic_hackathon_notice_dismissed");
    }
  } catch {
    // ignore storage errors
  }
  if (typeof window !== "undefined") {
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("visit");
      url.searchParams.delete("new");
      window.location.href = url.pathname + url.search;
    } catch {
      window.location.reload();
    }
  }
}

export function exportVisitMarkdown(visitId) {
  const md = mockBackend.exportVisitMarkdown(visitId);
  const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `site-visit-${String(visitId).slice(0, 18)}.md`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function createOnsiteApi(getUserFn) {
  function resolveUser() {
    if (typeof getUserFn === "function") return getUserFn() || "anna";
    if (typeof getUserFn === "string" && getUserFn) return getUserFn;
    return INITIAL_CONFIG.user || "anna";
  }

  return {
    getAuthStatus: async () => mockBackend.getAuthStatus(),

    getMe: async () => mockBackend.getMe(resolveUser()),

    start2fa: async ({ userId } = {}) => mockBackend.start2fa(userId || resolveUser()),

    verify2fa: async ({ code } = {}) => mockBackend.verify2fa(resolveUser(), code),

    logout: async () => ({ ok: true }),

    listVisits: async (limit = 40) => mockBackend.listVisits(limit),

    createVisit: async (payload = {}) => mockBackend.createVisit(payload, resolveUser()),

    updateVisit: async (visitId, payload = {}) => mockBackend.updateVisit(visitId, payload),

    getLiveVisit: async (visitId) => mockBackend.getLiveVisit(visitId),

    getVisit: async (visitId) => mockBackend.getVisit(visitId),

    appendSegments: async (visitId, segments, opts = {}) =>
      mockBackend.appendSegments(visitId, segments, opts),

    uploadPhotos: async (visitId, files) => {
      const list = Array.isArray(files)
        ? files
        : files && typeof files.length === "number"
          ? Array.from(files)
          : files
            ? [files]
            : [];
      return mockBackend.uploadPhotos(visitId, list);
    },

    deletePhoto: async (visitId, photoId) => mockBackend.deletePhoto(visitId, photoId),

    fetchPhotoBlobUrl: async (visitId, filename) =>
      mockBackend.fetchPhotoBlobUrl(visitId, filename),

    uploadVoiceNote: async (visitId, fileOrBlob, filename, transcriptText) =>
      mockBackend.uploadVoiceNote(
        visitId,
        filename || fileOrBlob?.name || `voice_note_${Date.now()}.wav`,
        transcriptText || "",
        resolveUser(),
      ),

    postMessageNote: async (visitId, { text, sender, sourceType = "note", subject } = {}) =>
      mockBackend.postMessageNote(visitId, { text, sender, sourceType, subject }, resolveUser()),

    transcribeAudio: async (_blob, _filename, language) =>
      mockBackend.transcribeAudio(language),

    patchItem: async (visitId, itemId, { value, note, resolveFlagIds } = {}) =>
      mockBackend.patchItem(visitId, itemId, { value, note, resolveFlagIds }),

    resolveFlag: async (visitId, flagId, note) =>
      mockBackend.resolveFlag(visitId, flagId, note),

    reopenFlag: async (visitId, flagId) => mockBackend.reopenFlag(visitId, flagId),

    saveSignatures: async (visitId, signatures) =>
      mockBackend.saveSignatures(visitId, signatures, resolveUser()),

    deleteSignature: async (visitId, itemId) =>
      mockBackend.deleteSignature(visitId, itemId),

    createUploadLink: async (visitId, payload = {}) =>
      mockBackend.createUploadLink(visitId, payload),

    listUploadLinks: async (visitId) => mockBackend.listUploadLinks(visitId),

    revokeUploadLink: async (visitId, tokenId) =>
      mockBackend.revokeUploadLink(visitId, tokenId),

    requestMissingInfo: async (visitId, payload = {}) =>
      mockBackend.createUploadLink(visitId, payload),

    retryFailedJobs: async (visitId) => mockBackend.retryFailedJobs(visitId),

    research: async (query) => mockBackend.research(query),

    subscribeLiveEvents: (visitId, handlers = {}) =>
      mockBackend.subscribeLiveEvents(visitId, handlers),
  };
}
