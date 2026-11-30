import seedVisitsRaw from "./seedVisits.json";
import {
  exampleChecklist,
  exampleChecklistRaw,
  serializeChecklist,
  retakeFor,
  quickCheckMessage,
  type AuditMessageEntry,
  type AuditSignatureEntry,
  type AuditVoiceNoteEntry,
  type LivePendingPhoto,
  type VisitLiveMetadata,
  type VisitStatus,
} from "./engine/checklist.js";
import type {
  ChecklistItemResult,
  ChecklistItemValue,
  EvidenceRef,
  PhotoAnalysis,
  PhotoQualityIssue,
  PlannerFlag,
  SiteVisitCopilotResponse,
} from "./engine/contract.types.js";
import { decideChecklist, type Candidate } from "./engine/decide.js";
import { computeLiveGuidance } from "./engine/guidance.js";
import {
  estimateFlagCostEur,
  evaluateOverlookedRules,
  hazardAnswerChecks,
} from "./engine/rules.js";

const STORAGE_KEY = "reonic_onsite_portfolio_v1";
const SERIALIZED_CHECKLIST = serializeChecklist(exampleChecklistRaw);

const DEMO_USERS: Record<string, { id: string; name: string; role: string }> = {
  anna: { id: "anna", name: "Anna Weber", role: "member" },
  ben: { id: "ben", name: "Ben Hoffmann", role: "member" },
  admin: { id: "admin", name: "Admin Planner", role: "admin" },
};

const FLAG_CITATIONS: Array<{ match: RegExp; rules: EvidenceRef[] }> = [
  {
    match: /asbestos/i,
    rules: [
      {
        type: "external_rule",
        title: "TRGS 519 · Asbestos Demolition & Maintenance",
        url: "https://www.baua.de/DE/Angebote/Regelwerk/TRGS/TRGS-519.html",
        snippet:
          "Drilling, cutting, or PV mounting on corrugated asbestos-cement roofs is prohibited; certified abatement is required prior to solar installation.",
      },
    ],
  },
  {
    match: /meter cabinet|screw.?fuse|apz/i,
    rules: [
      {
        type: "external_rule",
        title: "VDE-AR-N 4100 · Technical Connection Rules LV",
        url: "https://www.vde.com/de/fnn/arbeitsgebiete/tar/tar-niederspannung-vde-ar-n-4100",
        snippet:
          "Continuous operation (PV + heat pump) requires a modern meter cabinet with SLS, surge protection (SPD), APZ field, and 16 mm² wiring.",
      },
    ],
  },
  {
    match: /14a|enwg|control box/i,
    rules: [
      {
        type: "external_rule",
        title: "§ 14a EnWG · Controllable Consumption Devices",
        url: "https://www.bundesnetzagentur.de/DE/Fachthemen/ElektrizitaetundGas/Netzzugang/14a/start.html",
        snippet:
          "Heat pumps > 4.2 kW require grid-operator dimmability via EEBUS or relay contact (Module 1 flat rebate or Module 2 reduced kWh tariff).",
      },
    ],
  },
  {
    match: /neighbour|neighbor|noise/i,
    rules: [
      {
        type: "external_rule",
        title: "TA Lärm · Residential Night-Time Sound Limits",
        url: "https://www.umweltbundesamt.de/themen/laerm/laermschutzrecht/ta-laerm",
        snippet:
          "General residential night-time limit is 40 dB(A) (35 dB(A) pure residential) at the nearest neighbor's openable bedroom window.",
      },
    ],
  },
];

type StoredPhoto = {
  id: string;
  filename: string;
  mime: string;
  sizeBytes: number;
  createdAt: string;
  quickCheck: { ok: boolean; problems: PhotoQualityIssue[]; message: string } | null;
  analysis: PhotoAnalysis | null;
};

type StoredFact = {
  id: number;
  itemId: string;
  value: unknown;
  source: "photo" | "transcript" | "voice_note";
  photoFilename: string | null;
  evidence: EvidenceRef[];
  confidence: number;
  createdAt: string;
};

type StoredUploadLink = {
  id: string;
  requestedInfo: string;
  maxFiles: number;
  filesUploaded: number;
  remainingFiles: number;
  expiresAt: string;
  toPhone: string | null;
  createdAt: string;
};

export type StoredVisit = {
  visitId: string;
  checklistName: string;
  checklistType: string;
  customerName: string | null;
  siteAddress: string | null;
  customerPhone: string | null;
  customerEmail: string | null;
  projectTags: string[];
  status: VisitStatus;
  recordingConsent: boolean;
  consentRecordedAt: string | null;
  plannerNote: string | null;
  finalizedAt: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  transcriptVersion: number;
  transcript: {
    meetingName?: string;
    segments: Array<{ segmentIndex: number; timeSeconds: number; speaker: string; text: string }>;
  } | null;
  photos: StoredPhoto[];
  facts: StoredFact[];
  overrides: Record<string, { value: unknown; note?: string }>;
  resolvedFlags: Record<string, string>;
  signatures: AuditSignatureEntry[];
  voiceNotes: AuditVoiceNoteEntry[];
  messages: AuditMessageEntry[];
  uploadLinks: StoredUploadLink[];
  jobs: {
    queued: number;
    running: number;
    done: number;
    failed: number;
    recentFailed: Array<{ id: string; kind: string; lastError: string | null; photoId: string | null; updatedAt: string }>;
  };
};

// Runtime blobs for newly captured/uploaded photos in the current browser tab
const runtimePhotoBlobs = new Map<string, Blob>();
let memoryFallbackState: StoredVisit[] | null = null;

// Active SSE subscribers per visitId
const sseListeners = new Map<string, Set<(snap: any) => void>>();

function deepClone<T>(val: T): T {
  return JSON.parse(JSON.stringify(val));
}

function loadVisits(): StoredVisit[] {
  if (memoryFallbackState) return memoryFallbackState;
  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          memoryFallbackState = parsed;
          return parsed;
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  const seeded = deepClone(seedVisitsRaw as unknown as StoredVisit[]);
  memoryFallbackState = seeded;
  saveVisits(seeded);
  return seeded;
}

function saveVisits(visits: StoredVisit[]) {
  memoryFallbackState = visits;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(visits));
    }
  } catch {
    // ignore quota / restricted storage errors
  }
}

function findVisit(visitId: string): { visits: StoredVisit[]; visit: StoredVisit; index: number } {
  const visits = loadVisits();
  const index = visits.findIndex((v) => v.visitId === visitId);
  if (index === -1) {
    throw Object.assign(new Error(`Visit ${visitId} not found`), { status: 404, code: "not_found" });
  }
  return { visits, visit: visits[index]!, index };
}

function formatCostRange(est: { minEur: number; maxEur: number } | null): string | null {
  if (!est) return null;
  const fmt = (n: number) => `€${Math.round(n).toLocaleString("en-US")}`;
  return est.minEur === est.maxEur ? fmt(est.minEur) : `${fmt(est.minEur)}–${fmt(est.maxEur)}`;
}

function templateItems(photos: PhotoAnalysis[]): Record<string, ChecklistItemResult> {
  const items: Record<string, ChecklistItemResult> = {};
  for (const item of exampleChecklist.items) {
    if (item.type === "Image") {
      const inSlot = photos.filter((p) => p.assignedItemId === item.id && p.assignedPartId);
      const value: Record<string, string[]> = {};
      for (const p of inSlot) {
        (value[p.assignedPartId!] ??= []).push(p.file);
      }
      items[item.id] = {
        itemId: item.id,
        itemType: "Image",
        title: item.title,
        value,
        status: inSlot.length ? "filled" : "missing",
        confidence: inSlot.length ? Math.min(...inSlot.map((p) => p.confidence)) : 0,
        evidence: inSlot.map((p) => ({ type: "photo" as const, file: p.file })),
        ...(!inSlot.length && item.required ? { note: "Required photo not uploaded yet." } : {}),
      };
      continue;
    }
    const emptyVal: ChecklistItemValue = item.type === "Checkbox" ? [] : null;
    items[item.id] = {
      itemId: item.id,
      itemType: item.type,
      title: item.title,
      value: emptyVal,
      status: "missing",
      confidence: 0,
      evidence: [],
      ...(item.required ? { note: "Required, but no photo or transcript evidence found." } : {}),
    };
  }
  return items;
}

function candidatesFromFacts(facts: StoredFact[]): Record<string, Candidate[]> {
  const out: Record<string, Candidate[]> = {};
  for (const f of facts) {
    const item = exampleChecklist.byId.get(f.itemId);
    if (!item || item.type === "Image") continue;
    const label = (v: unknown) => item.parts.find((p) => p.id === v)?.label ?? String(v);
    const display = Array.isArray(f.value)
      ? `"${f.value.map(label).join(", ") || "nothing"}"`
      : `"${label(f.value)}"`;
    (out[f.itemId] ??= []).push({
      value: f.value as Candidate["value"],
      source: f.source,
      evidence: f.evidence,
      confidence: f.confidence,
      display,
    });
  }
  return out;
}

function enrichFlagCitations(flags: PlannerFlag[]): PlannerFlag[] {
  return flags.map((flag) => {
    const hay = `${flag.id} ${flag.title} ${flag.text}`;
    const existingUrls = new Set(
      flag.evidence.filter((e): e is Extract<EvidenceRef, { type: "external_rule" }> => e.type === "external_rule").map((e) => e.url),
    );
    const extra: EvidenceRef[] = [];
    for (const c of FLAG_CITATIONS) {
      if (c.match.test(hay)) {
        for (const r of c.rules) {
          if (r.type === "external_rule" && !existingUrls.has(r.url)) {
            extra.push(r);
            existingUrls.add(r.url);
          }
        }
      }
    }
    return extra.length > 0 ? { ...flag, evidence: [...flag.evidence, ...extra] } : flag;
  });
}

export function computeSnapshot(v: StoredVisit) {
  const analyzedPhotos = v.photos.filter((p) => p.analysis !== null);
  const photoList = analyzedPhotos.map((p) => p.analysis!);
  const photosMap: Record<string, PhotoAnalysis> = Object.fromEntries(
    analyzedPhotos.map((p) => [
      p.analysis!.file,
      { ...p.analysis!, retake: retakeFor(p.analysis!, p.quickCheck) },
    ]),
  );

  const rawOverrides = Object.fromEntries(
    Object.entries(v.overrides || {}).map(([k, o]) => [k, o.value]),
  );

  const decided = decideChecklist({
    items: templateItems(photoList),
    photos: photosMap,
    overrides: rawOverrides,
    candidates: candidatesFromFacts(v.facts || []),
    checklist: exampleChecklist,
    hazardChecks: hazardAnswerChecks(exampleChecklist),
  });

  for (const [itemId, ov] of Object.entries(v.overrides || {})) {
    const item = decided.items[itemId];
    if (item && ov.note) item.note = ov.note;
  }

  for (const it of Object.values(decided.items)) {
    const parts = exampleChecklist.byId.get(it.itemId)?.parts ?? [];
    const label = (id: string) => parts.find((p) => p.id === id)?.label ?? id;
    if (it.itemType === "Radio" && typeof it.value === "string") it.displayValue = label(it.value);
    if (it.itemType === "Checkbox" && Array.isArray(it.value)) it.displayValue = it.value.map(label);
  }

  const resolvedMap = v.resolvedFlags || {};
  const rawFlags = evaluateOverlookedRules({
    items: decided.items,
    photos: photosMap,
    facts: [],
    checklist: exampleChecklist,
  }).map((f) =>
    Object.prototype.hasOwnProperty.call(resolvedMap, f.id)
      ? { ...f, resolved: true, ...(resolvedMap[f.id] ? { resolutionNote: resolvedMap[f.id] } : {}) }
      : f,
  );

  const flags = enrichFlagCitations(rawFlags);
  const highFlagsCount = flags.filter((f) => f.level === "high" && !f.resolved).length;
  const processingStatus: SiteVisitCopilotResponse["processingStatus"] =
    v.jobs.queued + v.jobs.running > 0 ? "processing" : v.jobs.failed > 0 ? "failed" : "completed";

  const visitResponse: SiteVisitCopilotResponse = {
    visitId: v.visitId,
    checklistName: v.customerName?.trim() || v.transcript?.meetingName || v.checklistName || "Site Visit",
    checklistType: v.checklistType || "reonic_site_visit",
    processingStatus,
    summary: {
      ...decided.summary,
      highFlagsCount,
      readyForQuote: highFlagsCount === 0,
    },
    photos: photosMap,
    items: decided.items,
    flags,
    metadata: {
      pipelineVersion: "0.1.0-portfolio",
      latencyMs: 14,
      modelsUsed: ["gemini-4-hydrogen (cached demo)"],
      partnerServicesUsed: ["gemini", "gradium", "vonage", "tavily"],
    },
  };

  const pendingPhotos: LivePendingPhoto[] = v.photos.map((row) => ({
    id: row.id,
    filename: row.filename,
    mime: row.mime,
    sizeBytes: row.sizeBytes,
    createdAt: row.createdAt,
    analyzed: row.analysis !== null,
    quickCheck: row.quickCheck,
    analysis: row.analysis,
    retake: row.analysis
      ? retakeFor(row.analysis, row.quickCheck)
      : row.quickCheck
        ? { needed: !row.quickCheck.ok, reasons: row.quickCheck.problems, message: row.quickCheck.message }
        : { needed: false, reasons: [], message: "" },
  }));

  const rawGuidance = computeLiveGuidance({
    checklist: SERIALIZED_CHECKLIST,
    response: visitResponse,
    pendingPhotos,
    signatures: v.signatures,
  });

  // Format costRange object -> human string expected by GuidancePanel.jsx & app.jsx
  const guidance = {
    ...rawGuidance,
    highRisks: rawGuidance.highRisks.map((r) => ({
      ...r,
      costRange: formatCostRange(r.costRange ?? estimateFlagCostEur({
        id: r.flagId,
        level: "high",
        category: r.category as any,
        title: r.title,
        text: r.text,
        relatedItemIds: r.relatedItemIds,
        evidence: r.evidence,
        resolved: false,
      })),
    })),
  };

  const meta: VisitLiveMetadata = {
    visitId: v.visitId,
    checklistName: visitResponse.checklistName,
    checklistType: v.checklistType || "reonic_site_visit",
    customerName: v.customerName,
    siteAddress: v.siteAddress,
    customerPhone: v.customerPhone,
    customerEmail: v.customerEmail,
    projectTags: v.projectTags || [],
    status: v.status || "capturing",
    recordingConsent: Boolean(v.recordingConsent),
    consentRecordedAt: v.consentRecordedAt,
    plannerNote: v.plannerNote,
    finalizedAt: v.finalizedAt,
    createdBy: v.createdBy || "anna",
    createdAt: v.createdAt,
    updatedAt: v.updatedAt,
    transcriptVersion: v.transcriptVersion || 1,
  };

  return {
    visit: visitResponse,
    meta,
    checklist: SERIALIZED_CHECKLIST,
    pendingPhotos,
    transcript: v.transcript,
    voiceNotes: v.voiceNotes || [],
    messages: v.messages || [],
    signatures: v.signatures || [],
    uploadLinks: v.uploadLinks || [],
    jobs: v.jobs,
    guidance,
  };
}

function notifyVisitListeners(visitId: string, v: StoredVisit) {
  const listeners = sseListeners.get(visitId);
  if (!listeners || listeners.size === 0) return;
  const snap = computeSnapshot(v);
  for (const fn of listeners) {
    try {
      fn(snap);
    } catch {
      // ignore listener errors
    }
  }
}

// Lightweight keyword extraction so live notes, voice notes & speech segments genuinely populate items
function extractFactsFromText(
  text: string,
  source: "transcript" | "voice_note",
  evidence: EvidenceRef,
  existingFacts: StoredFact[],
): StoredFact[] {
  const next: StoredFact[] = [];
  let nextId = existingFacts.reduce((m, f) => Math.max(m, f.id), 0) + 1;

  const pushRadio = (itemId: string, partRe: RegExp, conf = 0.85) => {
    const item = exampleChecklist.byId.get(itemId);
    const part = item?.parts.find((p) => partRe.test(p.label));
    if (!part) return;
    next.push({
      id: nextId++,
      itemId,
      value: part.id,
      source,
      photoFilename: null,
      evidence: [evidence],
      confidence: conf,
      createdAt: new Date().toISOString(),
    });
  };

  if (/\b(?:10|11|12|13|14|15)\s*kwp\b/i.test(text)) {
    pushRadio("6c27d96c-a094-4a04-a792-66b929c22029", /10-15/, 0.84);
  } else if (/\b(?:7|8|9)\s*kwp\b/i.test(text)) {
    pushRadio("6c27d96c-a094-4a04-a792-66b929c22029", /7-10/, 0.84);
  } else if (/as much as possible|full roof/i.test(text)) {
    pushRadio("6c27d96c-a094-4a04-a792-66b929c22029", /as much/i, 0.82);
  }

  if (/frankfurt/i.test(text)) {
    pushRadio("d9a11fbf-48f0-41ce-a06a-4ff3ad12a64b", /frankfurt/i, 0.85);
  } else if (/beaver\s*tail/i.test(text)) {
    pushRadio("d9a11fbf-48f0-41ce-a06a-4ff3ad12a64b", /beaver/i, 0.8);
  }

  if (/module\s*1/i.test(text)) {
    pushRadio("0b97e3ab-9559-4b11-ba83-376d867e4f8f", /module\s*1/i, 0.88);
  } else if (/module\s*2/i.test(text)) {
    pushRadio("0b97e3ab-9559-4b11-ba83-376d867e4f8f", /module\s*2/i, 0.88);
  }

  if (/\beebus\b/i.test(text)) {
    pushRadio("bc6f4807-97f4-4c8d-b28f-531757c2ec01", /eebus/i, 0.88);
  } else if (/relay contact/i.test(text)) {
    pushRadio("bc6f4807-97f4-4c8d-b28f-531757c2ec01", /relay/i, 0.88);
  }

  const dimMatch = text.match(/(\d{2,3}\s*cm\s*(?:wide|x|×)\s*\d{2,3}\s*cm|\d{2,3}\s*cm\s*door)/i);
  if (dimMatch) {
    next.push({
      id: nextId++,
      itemId: "4de79312-09c1-4786-af04-56ff91d32a12",
      value: text.trim().slice(0, 240),
      source,
      photoFilename: null,
      evidence: [evidence],
      confidence: 0.88,
      createdAt: new Date().toISOString(),
    });
  }

  return next;
}

// Fast client-side image brightness/glare check using HTML5 Canvas
async function quickCheckImageBlob(blob: Blob): Promise<{ ok: boolean; problems: PhotoQualityIssue[]; message: string }> {
  try {
    if (typeof createImageBitmap !== "function" || typeof document === "undefined") {
      return { ok: true, problems: [], message: "" };
    }
    const bmp = await createImageBitmap(blob);
    const w = Math.min(160, Math.max(16, bmp.width));
    const h = Math.min(160, Math.max(16, Math.round((bmp.height / bmp.width) * w)));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bmp.close();
      return { ok: true, problems: [], message: "" };
    }
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const data = ctx.getImageData(0, 0, w, h).data;
    let sum = 0;
    let nearWhite = 0;
    const total = w * h;
    for (let i = 0; i < data.length; i += 4) {
      const y = 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;
      sum += y;
      if (y >= 250) nearWhite += 1;
    }
    const brightness = sum / total;
    const problems: PhotoQualityIssue[] = [];
    if (brightness < 38) problems.push("too_dark");
    else if (brightness > 220 || nearWhite / total > 0.28) problems.push("glare_reflection");
    return {
      ok: problems.length === 0,
      problems,
      message: quickCheckMessage(problems),
    };
  } catch {
    return { ok: true, problems: [], message: "" };
  }
}

function classifyUploadedPhoto(filename: string, qualityOk: boolean, qualityIssues: PhotoQualityIssue[]): PhotoAnalysis {
  const lower = filename.toLowerCase();
  if (/hak|service.?connection|house.?connection/.test(lower)) {
    return {
      file: filename,
      qualityOk,
      qualityIssues,
      assignedItemId: "2dd18f63-5bfd-474b-81d0-f7a8f4ebc287",
      assignedPartId: "d9ccf6b2-9ec7-43bb-b41a-c7a26471bcd0",
      detectedCategory: "service_connection_box",
      observations: ["House connection box (HAK) photographed clearly."],
      hazardsDetected: [],
      confidence: 0.91,
    };
  }
  if (/meter.?cabinet|cabinet|zaehler|zähler/.test(lower)) {
    return {
      file: filename,
      qualityOk,
      qualityIssues,
      assignedItemId: "9b1143a1-f60c-4c6a-8344-c20a9f6817ee",
      assignedPartId: "fc1b7bf0-dd6a-4ac6-9c5e-d78966699ce5",
      detectedCategory: "meter_cabinet",
      observations: ["Meter cabinet front view captured."],
      hazardsDetected: [],
      confidence: 0.89,
    };
  }
  if (/roof|tile|ziegel/.test(lower)) {
    return {
      file: filename,
      qualityOk,
      qualityIssues,
      assignedItemId: "8386b490-4831-4fd2-b8b1-2b2029872d15",
      assignedPartId: "a21f5534-2048-4635-9a47-4786677b58da",
      detectedCategory: "roof_tile",
      observations: ["Roof tile surface captured."],
      hazardsDetected: [],
      confidence: 0.87,
    };
  }
  return {
    file: filename,
    qualityOk,
    qualityIssues,
    assignedItemId: null,
    assignedPartId: null,
    detectedCategory: "site_detail",
    observations: ["Site capture analyzed in demo mode."],
    hazardsDetected: [],
    confidence: 0.82,
  };
}

export const mockBackend = {
  resetDemo() {
    runtimePhotoBlobs.clear();
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // ignore
    }
    memoryFallbackState = deepClone(seedVisitsRaw as unknown as StoredVisit[]);
    saveVisits(memoryFallbackState);
  },

  getAuthStatus() {
    return { require2fa: false, vonageVerifyProvider: "dev_mock" };
  },

  getMe(userId: string) {
    const u = DEMO_USERS[userId] || { id: userId || "anna", name: userId || "Anna Weber", role: "member" };
    return { user: u };
  },

  start2fa(userId: string) {
    return {
      challengeId: `demo-2fa-${Date.now()}`,
      provider: "dev_mock",
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      devCode: "482910",
      userId,
    };
  },

  verify2fa(userId: string, code: string) {
    if (!/^\d{4,8}$/.test(String(code || "").trim())) {
      throw Object.assign(new Error("Verification code must be 4–8 digits"), { status: 400 });
    }
    const u = DEMO_USERS[userId] || DEMO_USERS.anna!;
    return {
      verified: true,
      token: `demo-session-${Date.now()}`,
      user: u,
    };
  },

  listVisits(limit = 40) {
    const visits = loadVisits();
    const items = visits.slice(0, limit).map((v) => {
      const snap = computeSnapshot(v);
      return {
        visitId: v.visitId,
        checklistName: snap.visit.checklistName,
        checklistType: v.checklistType || "reonic_site_visit",
        customerName: v.customerName,
        siteAddress: v.siteAddress,
        customerPhone: v.customerPhone,
        projectTags: v.projectTags || [],
        status: v.status,
        recordingConsent: Boolean(v.recordingConsent),
        plannerNote: v.plannerNote,
        signatureCount: v.signatures.length,
        createdBy: v.createdBy || "anna",
        createdAt: v.createdAt,
        transcriptVersion: v.transcriptVersion || 1,
        processingStatus: snap.visit.processingStatus,
        photoCount: v.photos.length,
        segmentCount: v.transcript?.segments?.length ?? 0,
        overrideCount: Object.keys(v.overrides || {}).length,
        resolvedFlagsCount: Object.keys(v.resolvedFlags || {}).length,
        summary: snap.visit.summary,
      };
    });
    return { visits: items };
  },

  createVisit(payload: any, userId: string) {
    const visits = loadVisits();
    const now = new Date().toISOString();
    const id = `visit-${Date.now().toString(36)}`;
    const newVisit: StoredVisit = {
      visitId: id,
      checklistName: payload?.customerName || "New Site Visit",
      checklistType: "reonic_site_visit",
      customerName: payload?.customerName || "New Site Visit",
      siteAddress: payload?.siteAddress || null,
      customerPhone: payload?.customerPhone || null,
      customerEmail: payload?.customerEmail || null,
      projectTags: Array.isArray(payload?.projectTags) ? payload.projectTags : ["PV"],
      status: "capturing",
      recordingConsent: Boolean(payload?.recordingConsent),
      consentRecordedAt: payload?.recordingConsent ? now : null,
      plannerNote: null,
      finalizedAt: null,
      createdBy: userId || "anna",
      createdAt: now,
      updatedAt: now,
      transcriptVersion: 1,
      transcript: { meetingName: payload?.customerName || "Live On-Site Interview", segments: [] },
      photos: [],
      facts: [],
      overrides: {},
      resolvedFlags: {},
      signatures: [],
      voiceNotes: [],
      messages: [],
      uploadLinks: [],
      jobs: { queued: 0, running: 0, done: 0, failed: 0, recentFailed: [] },
    };
    const next = [newVisit, ...visits];
    saveVisits(next);
    return { visitId: id, status: "capturing" };
  },

  updateVisit(visitId: string, patch: any) {
    const { visits, visit } = findVisit(visitId);
    const now = new Date().toISOString();
    if (patch.customerName !== undefined) visit.customerName = patch.customerName;
    if (patch.siteAddress !== undefined) visit.siteAddress = patch.siteAddress;
    if (patch.customerPhone !== undefined) visit.customerPhone = patch.customerPhone;
    if (patch.customerEmail !== undefined) visit.customerEmail = patch.customerEmail;
    if (Array.isArray(patch.projectTags)) visit.projectTags = patch.projectTags;
    if (patch.plannerNote !== undefined) visit.plannerNote = patch.plannerNote;
    if (typeof patch.recordingConsent === "boolean") {
      visit.recordingConsent = patch.recordingConsent;
      if (patch.recordingConsent && !visit.consentRecordedAt) visit.consentRecordedAt = now;
    }
    if (patch.status !== undefined) {
      const normalized = patch.status === "active" ? "capturing" : patch.status;
      visit.status = normalized;
      if (normalized === "finalized") visit.finalizedAt = now;
      else if (normalized === "capturing") visit.finalizedAt = null;
    }
    visit.updatedAt = now;
    saveVisits(visits);
    notifyVisitListeners(visitId, visit);
    return computeSnapshot(visit).meta;
  },

  getLiveVisit(visitId: string) {
    const { visit } = findVisit(visitId);
    return computeSnapshot(visit);
  },

  getVisit(visitId: string) {
    return computeSnapshot(findVisit(visitId).visit).visit;
  },

  async uploadPhotos(visitId: string, files: File[]) {
    const { visits, visit } = findVisit(visitId);
    const existingNames = new Set(visit.photos.map((p) => p.filename));
    const resultPhotos: Array<{ photoId: string; filename: string; quickCheck: any }> = [];
    const photoIds: string[] = [];

    for (const file of files) {
      const rawName = file?.name || `site_photo_${Date.now()}.jpg`;
      let finalName = rawName;
      let counter = 2;
      while (existingNames.has(finalName)) {
        const dot = rawName.lastIndexOf(".");
        finalName = dot > 0 ? `${rawName.slice(0, dot)}_${counter}${rawName.slice(dot)}` : `${rawName}_${counter}`;
        counter += 1;
      }
      existingNames.add(finalName);

      const photoId = `ph-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      runtimePhotoBlobs.set(`${visitId}::${finalName}`, file);
      const qc = await quickCheckImageBlob(file);

      visit.photos.push({
        id: photoId,
        filename: finalName,
        mime: file.type || "image/jpeg",
        sizeBytes: file.size || 64000,
        createdAt: new Date().toISOString(),
        quickCheck: qc,
        analysis: null,
      });
      visit.jobs.queued += 1;
      photoIds.push(photoId);
      resultPhotos.push({ photoId, filename: finalName, quickCheck: qc });
    }

    visit.updatedAt = new Date().toISOString();
    saveVisits(visits);
    notifyVisitListeners(visitId, visit);

    // Simulate realistic background Gemini Vision triage
    setTimeout(() => {
      try {
        const cur = findVisit(visitId);
        let changed = false;
        for (const item of resultPhotos) {
          const target = cur.visit.photos.find((p) => p.id === item.photoId);
          if (target && target.analysis === null) {
            target.analysis = classifyUploadedPhoto(
              target.filename,
              item.quickCheck?.ok !== false,
              item.quickCheck?.problems || [],
            );
            cur.visit.jobs.queued = Math.max(0, cur.visit.jobs.queued - 1);
            cur.visit.jobs.done += 1;
            changed = true;
          }
        }
        if (changed) {
          cur.visit.updatedAt = new Date().toISOString();
          saveVisits(cur.visits);
          notifyVisitListeners(visitId, cur.visit);
        }
      } catch {
        // visit may have been reset
      }
    }, 750);

    return { visitId, photoIds, photos: resultPhotos };
  },

  deletePhoto(visitId: string, photoIdOrName: string) {
    const { visits, visit } = findVisit(visitId);
    const target = visit.photos.find((p) => p.id === photoIdOrName || p.filename === photoIdOrName);
    if (!target) return { deleted: false, photoId: photoIdOrName };
    visit.photos = visit.photos.filter((p) => p.id !== target.id);
    visit.facts = visit.facts.filter((f) => f.photoFilename !== target.filename);
    runtimePhotoBlobs.delete(`${visitId}::${target.filename}`);
    visit.updatedAt = new Date().toISOString();
    saveVisits(visits);
    notifyVisitListeners(visitId, visit);
    return { deleted: true, photoId: target.id };
  },

  async fetchPhotoBlobUrl(visitId: string, filename: string): Promise<string | null> {
    const memBlob = runtimePhotoBlobs.get(`${visitId}::${filename}`);
    if (memBlob) return URL.createObjectURL(memBlob);
    try {
      const res = await fetch(`./demo-photos/${encodeURIComponent(filename)}`);
      if (!res.ok) return null;
      return URL.createObjectURL(await res.blob());
    } catch {
      return null;
    }
  },

  appendSegments(visitId: string, segments: Array<{ timeSeconds: number; speaker: string; text: string }>, opts: any = {}) {
    const { visits, visit } = findVisit(visitId);
    if (!visit.transcript) {
      visit.transcript = { meetingName: opts.meetingName || visit.customerName || "On-Site Interview", segments: [] };
    }
    for (const seg of segments || []) {
      const segmentIndex = visit.transcript.segments.length;
      const entry = {
        segmentIndex,
        timeSeconds: Number(seg.timeSeconds ?? 0),
        speaker: seg.speaker || "Consultant",
        text: String(seg.text || "").trim(),
      };
      if (!entry.text) continue;
      visit.transcript.segments.push(entry);
      const extracted = extractFactsFromText(
        entry.text,
        "transcript",
        {
          type: "transcript",
          segmentIndex,
          timeSeconds: entry.timeSeconds,
          speaker: entry.speaker,
          quote: entry.text.slice(0, 200),
        },
        visit.facts,
      );
      visit.facts.push(...extracted);
    }
    visit.transcriptVersion += 1;
    visit.updatedAt = new Date().toISOString();
    saveVisits(visits);
    notifyVisitListeners(visitId, visit);
    return { accepted: true, segmentCount: visit.transcript.segments.length };
  },

  uploadVoiceNote(visitId: string, filename: string, transcriptText: string, userId: string) {
    const { visits, visit } = findVisit(visitId);
    const text =
      (transcriptText || "").trim() ||
      "Recorded field voice memo: checked meter cabinet space and access clearance.";
    const vn: AuditVoiceNoteEntry = {
      id: `vn-${Date.now().toString(36)}`,
      filename: filename || `voice_note_${Date.now()}.wav`,
      mime: "audio/wav",
      transcriptText: text,
      segments: [{ timeSeconds: 0, text }],
      createdBy: userId || "anna",
      createdAt: new Date().toISOString(),
    };
    visit.voiceNotes.push(vn);
    const extracted = extractFactsFromText(
      text,
      "voice_note",
      { type: "voice_note", file: vn.filename, timeSeconds: 0, quote: text.slice(0, 200) },
      visit.facts,
    );
    visit.facts.push(...extracted);
    visit.updatedAt = new Date().toISOString();
    saveVisits(visits);
    notifyVisitListeners(visitId, visit);
    return { voiceNote: vn };
  },

  postMessageNote(visitId: string, payload: { text: string; sender?: string; sourceType?: any; subject?: string }, userId: string) {
    const { visits, visit } = findVisit(visitId);
    const text = String(payload?.text || "").trim();
    const msg: AuditMessageEntry = {
      id: `msg-${Date.now().toString(36)}`,
      sourceType: payload?.sourceType || "note",
      sender: payload?.sender || userId || "anna",
      subject: payload?.subject || null,
      body: text,
      createdBy: userId || "anna",
      createdAt: new Date().toISOString(),
    };
    visit.messages.push(msg);
    const extracted = extractFactsFromText(
      text,
      "transcript",
      {
        type: "transcript",
        segmentIndex: visit.transcript?.segments?.length ?? 0,
        timeSeconds: 0,
        speaker: msg.sender || "Consultant",
        quote: text.slice(0, 200),
      },
      visit.facts,
    );
    visit.facts.push(...extracted);
    visit.updatedAt = new Date().toISOString();
    saveVisits(visits);
    notifyVisitListeners(visitId, visit);
    return { message: msg };
  },

  transcribeAudio(language?: string) {
    const isDe = String(language || "").toLowerCase().startsWith("de");
    return {
      text: isDe
        ? "Zählerschrank geprüft, 3x63A Hausanschluss und freier Zählerplatz vorhanden."
        : "Checked basement meter cabinet and confirmed clear access path for indoor unit.",
      provider: "gradium_demo",
    };
  },

  patchItem(visitId: string, itemId: string, payload: { value: unknown; note?: string; resolveFlagIds?: string[] }) {
    const { visits, visit } = findVisit(visitId);
    visit.overrides[itemId] = {
      value: payload.value,
      ...(payload.note !== undefined ? { note: payload.note } : {}),
    };
    if (Array.isArray(payload.resolveFlagIds)) {
      for (const fid of payload.resolveFlagIds) {
        visit.resolvedFlags[fid] = payload.note || "Confirmed via consultant override";
      }
    }
    visit.updatedAt = new Date().toISOString();
    saveVisits(visits);
    notifyVisitListeners(visitId, visit);
    return computeSnapshot(visit).visit.items[itemId];
  },

  resolveFlag(visitId: string, flagId: string, note?: string) {
    const { visits, visit } = findVisit(visitId);
    visit.resolvedFlags[flagId] = note || "Acknowledged on site";
    visit.updatedAt = new Date().toISOString();
    saveVisits(visits);
    notifyVisitListeners(visitId, visit);
    return { resolved: true, flagId };
  },

  reopenFlag(visitId: string, flagId: string) {
    const { visits, visit } = findVisit(visitId);
    delete visit.resolvedFlags[flagId];
    visit.updatedAt = new Date().toISOString();
    saveVisits(visits);
    notifyVisitListeners(visitId, visit);
    return { resolved: false, flagId };
  },

  saveSignatures(visitId: string, entries: Array<{ itemId: string; signerRole: "User" | "Customer"; signerName: string; signatureData: string }>, userId: string) {
    const { visits, visit } = findVisit(visitId);
    const now = new Date().toISOString();
    for (const entry of entries || []) {
      const idx = visit.signatures.findIndex((s) => s.itemId === entry.itemId);
      const record: AuditSignatureEntry = {
        id: idx >= 0 ? visit.signatures[idx]!.id : `sig-${Date.now().toString(36)}-${entry.itemId.slice(0, 6)}`,
        itemId: entry.itemId,
        itemTitle: exampleChecklist.byId.get(entry.itemId)?.title ?? "Signature",
        signerRole: entry.signerRole,
        signerName: entry.signerName,
        signatureData: entry.signatureData,
        signedBy: userId || "anna",
        signedAt: now,
      };
      if (idx >= 0) visit.signatures[idx] = record;
      else visit.signatures.push(record);
    }
    visit.updatedAt = now;
    saveVisits(visits);
    notifyVisitListeners(visitId, visit);
    return { signatures: visit.signatures };
  },

  deleteSignature(visitId: string, itemId: string) {
    const { visits, visit } = findVisit(visitId);
    visit.signatures = visit.signatures.filter((s) => s.itemId !== itemId);
    visit.updatedAt = new Date().toISOString();
    saveVisits(visits);
    notifyVisitListeners(visitId, visit);
    return { deleted: true, itemId };
  },

  createUploadLink(visitId: string, payload: any) {
    const { visits, visit } = findVisit(visitId);
    const id = `lnk-${Date.now().toString(36)}`;
    const maxFiles = Math.max(1, Math.min(20, Number(payload?.maxFiles) || 5));
    const ttlHours = Math.max(1, Math.min(168, Number(payload?.ttlHours) || 48));
    const expiresAt = new Date(Date.now() + ttlHours * 3600_000).toISOString();
    const toPhone = payload?.toPhoneNumber ? String(payload.toPhoneNumber).trim() : null;
    const requestedInfo =
      payload?.requestedInfo ||
      "Please upload clear photos of the house connection box (HAK) and meter cabinet.";
    const link: StoredUploadLink = {
      id,
      requestedInfo,
      maxFiles,
      filesUploaded: 0,
      remainingFiles: maxFiles,
      expiresAt,
      toPhone,
      createdAt: new Date().toISOString(),
    };
    visit.uploadLinks.unshift(link);
    visit.updatedAt = new Date().toISOString();
    saveVisits(visits);
    notifyVisitListeners(visitId, visit);

    const baseUrl =
      typeof window !== "undefined"
        ? `${window.location.origin}${window.location.pathname}`
        : "https://reonic-onsite.demo";
    const uploadUrl = `${baseUrl}?visit=${encodeURIComponent(visitId)}&magic=${encodeURIComponent(id)}`;
    return {
      tokenId: id,
      token: id,
      uploadUrl,
      expiresAt,
      sms: toPhone
        ? {
            sent: true,
            provider: "Vonage (Demo)",
            to: toPhone,
            body: `Reonic Site Copilot: ${requestedInfo} Upload securely here: ${uploadUrl}`,
          }
        : {
            sent: false,
            provider: "Vonage (Demo)",
            preview: `Reonic Site Copilot: ${requestedInfo} Upload securely here: ${uploadUrl}`,
          },
    };
  },

  listUploadLinks(visitId: string) {
    const { visit } = findVisit(visitId);
    return { uploadLinks: visit.uploadLinks || [] };
  },

  revokeUploadLink(visitId: string, tokenId: string) {
    const { visits, visit } = findVisit(visitId);
    visit.uploadLinks = visit.uploadLinks.filter((l) => l.id !== tokenId);
    visit.updatedAt = new Date().toISOString();
    saveVisits(visits);
    notifyVisitListeners(visitId, visit);
    return { revoked: true, tokenId };
  },

  retryFailedJobs(visitId: string) {
    const { visits, visit } = findVisit(visitId);
    const retried = visit.jobs.failed;
    visit.jobs.done += retried;
    visit.jobs.failed = 0;
    visit.jobs.recentFailed = [];
    saveVisits(visits);
    notifyVisitListeners(visitId, visit);
    return { visitId, retriedCount: retried };
  },

  async research(query: string) {
    await new Promise((r) => setTimeout(r, 320));
    const q = String(query || "").toLowerCase();
    if (/asbestos|trgs|eternit|corrugated/.test(q)) {
      return {
        answer:
          "Under TRGS 519 (Hazardous Substances Ordinance), drilling or fastening PV roof hooks into corrugated asbestos-cement (Eternit) sheets is strictly prohibited. Certified specialist removal and disposal must happen prior to PV mounting.",
        results: [
          {
            title: "BAuA · TRGS 519 Asbestos Demolition, Renovation & Maintenance",
            url: "https://www.baua.de/DE/Angebote/Regelwerk/TRGS/TRGS-519.html",
          },
          {
            title: "DGUV Information 201-012 · Safe Handling of Asbestos-Cement Roofs",
            url: "https://publikationen.dguv.de/",
          },
        ],
      };
    }
    if (/meter|cabinet|screw|4100|hak|fuse/.test(q)) {
      return {
        answer:
          "VDE-AR-N 4100 requires a modern eHZ/3-point meter cabinet with SLS main switch, Type 1+2 surge protection (SPD), an APZ communications field, and 16 mm² wiring for continuous PV + heat pump loads. Legacy wooden boards or Diazed screw-fuse panels must be replaced (€2,500–€4,500).",
        results: [
          {
            title: "VDE FNN · VDE-AR-N 4100 Technical Connection Rules Low Voltage",
            url: "https://www.vde.com/de/fnn/arbeitsgebiete/tar/tar-niederspannung-vde-ar-n-4100",
          },
        ],
      };
    }
    if (/noise|neighbour|neighbor|lärm|5\s*m|3\.4/.test(q)) {
      return {
        answer:
          "TA Lärm limits night-time outdoor heat pump sound pressure to 40 dB(A) in general residential zones (35 dB(A) in pure residential areas) measured 0.5 m outside the nearest neighbor's openable bedroom window. Placements < 5 m require acoustic calculation or night-silent mode.",
        results: [
          {
            title: "Umweltbundesamt · TA Lärm Noise Protection Guidelines",
            url: "https://www.umweltbundesamt.de/themen/laerm/laermschutzrecht/ta-laerm",
          },
        ],
      };
    }
    if (/14a|enwg|control/.test(q)) {
      return {
        answer:
          "Per § 14a EnWG (effective Jan 2024), heat pumps and wallboxes > 4.2 kW must accept grid-operator dimming via EEBUS or relay contact in exchange for reduced grid fees (Module 1 flat annual rebate or Module 2 60% kWh reduction with separate meter).",
        results: [
          {
            title: "Bundesnetzagentur · § 14a EnWG Controllable Loads",
            url: "https://www.bundesnetzagentur.de/DE/Fachthemen/ElektrizitaetundGas/Netzzugang/14a/start.html",
          },
        ],
      };
    }
    return {
      answer:
        "Verify compliance with VDE-AR-N 4100 (grid & meter cabinet), DIN VDE 0100-712 (PV DC/AC protection), and DIN EN 378 / TA Lärm (heat pump refrigerant & acoustic clearances) before finalizing the installation quote.",
      results: [
        {
          title: "VDE · Residential PV & Heat Pump Installation Standards",
          url: "https://www.vde.com/de",
        },
      ],
    };
  },

  subscribeLiveEvents(visitId: string, { onSnapshot, onStatus }: { onSnapshot?: (s: any) => void; onStatus?: (s: string) => void } = {}) {
    let set = sseListeners.get(visitId);
    if (!set) {
      set = new Set();
      sseListeners.set(visitId, set);
    }
    const listener = (snap: any) => onSnapshot?.(snap);
    set.add(listener);
    const timer = setTimeout(() => {
      onStatus?.("connected");
    }, 30);
    return () => {
      clearTimeout(timer);
      set?.delete(listener);
      onStatus?.("closed");
    };
  },

  exportVisitMarkdown(visitId: string) {
    const { visit } = findVisit(visitId);
    const snap = computeSnapshot(visit);
    const lines: string[] = [];
    lines.push(`# Reonic Site Visit Handoff — ${snap.meta.customerName || visitId}`);
    lines.push("");
    lines.push(`- **Address:** ${snap.meta.siteAddress || "—"}`);
    lines.push(`- **Phone:** ${snap.meta.customerPhone || "—"}`);
    lines.push(`- **Scope:** ${(snap.meta.projectTags || []).join(", ") || "—"}`);
    lines.push(`- **Status:** ${snap.meta.status}`);
    lines.push(`- **Quote Ready:** ${snap.visit.summary.readyForQuote ? "YES" : "NO (open high-severity flags)"}`);
    lines.push(`- **Completion:** ${Math.round((snap.visit.summary.completionRate || 0) * 100)}% (${snap.visit.summary.filledCount} filled, ${snap.visit.summary.missingCount} missing, ${snap.visit.summary.conflictCount} conflicts)`);
    lines.push("");

    if (snap.meta.plannerNote) {
      lines.push("## Planner Handoff Note");
      lines.push(snap.meta.plannerNote);
      lines.push("");
    }

    lines.push("## Risk Flags & Blockers");
    if (snap.visit.flags.length === 0) {
      lines.push("_No open risk flags._");
    } else {
      for (const f of snap.visit.flags) {
        lines.push(`- **[${f.level.toUpperCase()}]${f.resolved ? " (RESOLVED)" : ""} ${f.title}** — ${f.text}`);
      }
    }
    lines.push("");

    lines.push("## Filled Checklist Items");
    for (const item of Object.values(snap.visit.items)) {
      if (item.status === "missing" || item.itemType === "Signature") continue;
      const val =
        item.displayValue !== undefined
          ? Array.isArray(item.displayValue)
            ? item.displayValue.join(", ")
            : String(item.displayValue)
          : typeof item.value === "object"
            ? JSON.stringify(item.value)
            : String(item.value ?? "");
      lines.push(`- **${item.title}** (${item.status}): ${val}`);
    }
    lines.push("");
    lines.push("## Signatures");
    if (snap.signatures.length === 0) {
      lines.push("_No signatures recorded yet._");
    } else {
      const roles = new Set(snap.signatures.map((s) => `${s.signerRole}: ${s.signerName}`));
      for (const r of roles) lines.push(`- ${r}`);
    }
    return lines.join("\n");
  },
};
