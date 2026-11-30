import type {
  ChecklistItemResult,
  ChecklistItemValue,
  PhotoAnalysis,
  PhotoQualityIssue,
  PhotoRetake,
} from "./contract.types.js";
import rawChecklistJson from "./checklist.example.en.json";

export type VisitStatus = "capturing" | "review" | "finalized";

export type ConditionalAction = {
  action: "show" | "hide";
  condition: {
    type: "partFilled";
    filled: boolean;
    itemId: string;
    partId: string;
  };
};

type RawPart = { id: string; text?: string; title?: string; description?: string; required?: boolean };
type RawItem = {
  id: string;
  type: string;
  title?: string;
  description?: string;
  required?: boolean;
  signingPersonType?: string;
  locksSegment?: boolean;
  parts?: RawPart[];
  conditionalAction?: ConditionalAction;
};
type RawSegment = { name?: string; conditionalAction?: ConditionalAction; items: RawItem[] };
type RawBlock = {
  name?: string;
  backgroundColor?: string;
  textColor?: string;
  conditionalAction?: ConditionalAction;
  segments: RawSegment[];
};
export type RawChecklist = { name?: string; type: string; blocks: RawBlock[] };

export interface SerializedChecklistPart {
  id: string;
  label: string;
  description: string;
  required: boolean;
}

export interface SerializedChecklistItem {
  id: string;
  type: string;
  title: string;
  description: string;
  required: boolean;
  signingPersonType?: string;
  locksSegment?: boolean;
  parts: SerializedChecklistPart[];
  conditionalAction?: ConditionalAction;
}

export interface SerializedChecklistSegment {
  name: string;
  conditionalAction?: ConditionalAction;
  items: SerializedChecklistItem[];
}

export interface SerializedChecklistBlock {
  name: string;
  backgroundColor?: string;
  textColor?: string;
  conditionalAction?: ConditionalAction;
  segments: SerializedChecklistSegment[];
}

export interface SerializedChecklist {
  name: string;
  type: string;
  blocks: SerializedChecklistBlock[];
}

export interface AuditSignatureEntry {
  id: string;
  itemId: string;
  itemTitle: string;
  signerRole: "User" | "Customer";
  signerName: string;
  signatureData: string;
  signedBy: string;
  signedAt: string;
}

export interface AuditVoiceNoteEntry {
  id: string;
  filename: string;
  mime: string | null;
  transcriptText: string | null;
  segments: Array<{ timeSeconds: number; text: string }> | null;
  createdBy: string;
  createdAt: string;
}

export interface AuditMessageEntry {
  id: string;
  sourceType: "email" | "sms" | "whatsapp" | "note";
  sender: string | null;
  subject: string | null;
  body: string;
  createdBy: string;
  createdAt: string;
}

export interface LivePendingPhoto {
  id: string;
  filename: string;
  mime: string;
  sizeBytes: number;
  createdAt: string;
  analyzed: boolean;
  quickCheck: { ok: boolean; problems: PhotoQualityIssue[]; message: string } | null;
  analysis: PhotoAnalysis | null;
  retake: PhotoRetake;
}

export interface VisitLiveMetadata {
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
}

export type FillableType = ChecklistItemResult["itemType"];
export type FillableItem = {
  id: string;
  type: FillableType;
  title: string;
  required: boolean;
  parts: { id: string; label: string; description: string }[];
  conditions?: ConditionalAction[];
};
export type Checklist = { name: string | undefined; type: string; items: FillableItem[]; byId: Map<string, FillableItem> };

const FILLABLE = new Set<string>(["Radio", "Checkbox", "Image", "Freetext", "Signature"]);

export function parseChecklist(raw: RawChecklist): Checklist {
  const items: FillableItem[] = [];
  for (const block of raw.blocks)
    for (const segment of block.segments)
      for (const it of segment.items) {
        if (!FILLABLE.has(it.type)) continue;
        const parts = (it.parts ?? []).map((p) => ({ id: p.id, label: p.text ?? p.title ?? p.id, description: p.description ?? "" }));
        const required = it.type === "Checkbox" || it.type === "Image"
          ? (it.parts ?? []).some((p) => p.required)
          : Boolean(it.required);
        const conditions = [block.conditionalAction, segment.conditionalAction, it.conditionalAction].filter(
          (c): c is ConditionalAction => Boolean(c),
        );
        items.push({
          id: it.id,
          type: it.type as FillableType,
          title: it.title ?? "",
          required,
          parts,
          ...(conditions.length ? { conditions } : {}),
        });
      }
  return { name: raw.name, type: raw.type, items, byId: new Map(items.map((i) => [i.id, i])) };
}

export function serializeChecklist(raw: RawChecklist): SerializedChecklist {
  const blocks = raw.blocks.map((b) => ({
    name: b.name ?? "Checklist",
    ...(b.backgroundColor ? { backgroundColor: b.backgroundColor } : {}),
    ...(b.textColor ? { textColor: b.textColor } : {}),
    ...(b.conditionalAction ? { conditionalAction: b.conditionalAction } : {}),
    segments: b.segments.map((s) => ({
      name: s.name ?? "Section",
      ...(s.conditionalAction ? { conditionalAction: s.conditionalAction } : {}),
      items: s.items.map((it) => ({
        id: it.id,
        type: it.type,
        title: it.title ?? "",
        description: it.description ?? "",
        required:
          it.type === "Checkbox" || it.type === "Image"
            ? (it.parts ?? []).some((p) => Boolean(p.required))
            : Boolean(it.required),
        ...(it.signingPersonType ? { signingPersonType: it.signingPersonType } : {}),
        ...(typeof it.locksSegment === "boolean" ? { locksSegment: it.locksSegment } : {}),
        parts: (it.parts ?? []).map((p) => ({
          id: p.id,
          label: p.text ?? p.title ?? p.id,
          description: p.description ?? "",
          required: Boolean(p.required),
        })),
        ...(it.conditionalAction ? { conditionalAction: it.conditionalAction } : {}),
      })),
    })),
  }));
  return {
    name: raw.name ?? "Site Visit Checklist",
    type: raw.type,
    blocks,
  };
}

function isPartFilled(
  item: Pick<ChecklistItemResult, "itemType" | "value"> | undefined,
  partId: string,
  itemHidden: boolean,
): boolean {
  if (!item || itemHidden) return false;
  if (item.itemType === "Radio") return item.value === partId;
  if (item.itemType === "Checkbox") return Array.isArray(item.value) && item.value.includes(partId);
  if (item.itemType === "Image") {
    if (!item.value || typeof item.value !== "object" || Array.isArray(item.value)) return false;
    return (item.value[partId]?.length ?? 0) > 0;
  }
  return false;
}

export function computeHiddenItemIds(
  checklist: { items: { id: string; conditions?: ConditionalAction[] }[] },
  items: Record<string, Pick<ChecklistItemResult, "itemType" | "value">>,
): Set<string> {
  const hidden = new Set<string>();
  for (const it of checklist.items) {
    if (!it.conditions || it.conditions.length === 0) continue;
    let visible = true;
    for (const ca of it.conditions) {
      const refHidden = hidden.has(ca.condition.itemId);
      const filled = isPartFilled(items[ca.condition.itemId], ca.condition.partId, refHidden);
      const holds = filled === ca.condition.filled;
      if (ca.action === "show" && !holds) {
        visible = false;
        break;
      }
      if (ca.action === "hide" && holds) {
        visible = false;
        break;
      }
    }
    if (!visible) hidden.add(it.id);
  }
  return hidden;
}

export const exampleChecklistRaw = rawChecklistJson as unknown as RawChecklist;
export const exampleChecklist: Checklist = parseChecklist(exampleChecklistRaw);

export function emptyValue(type: FillableType): ChecklistItemValue {
  if (type === "Checkbox") return [];
  if (type === "Image") return {};
  return null;
}

const ADVICE: Partial<Record<PhotoQualityIssue, string>> = {
  blurry: "the photo is blurry (hold still, tap to focus)",
  too_dark: "the photo is too dark (turn on a light or the flash)",
  overexposed: "the photo is overexposed (step out of direct light)",
  glare_reflection: "there is strong glare (change the angle)",
  finger_or_obstruction: "something covers part of the lens",
  cut_off: "part of the subject is cut off (step back)",
};

export function quickCheckMessage(problems: PhotoQualityIssue[]): string {
  if (problems.length === 0) return "";
  const parts = problems.map((p) => ADVICE[p] ?? p.replace(/_/g, " "));
  return `Please retake: ${parts.join("; ")}.`;
}

export function retakeFor(
  analysis: PhotoAnalysis,
  quick: { ok: boolean; problems: PhotoQualityIssue[] } | null,
): PhotoRetake {
  const geminiReasons = analysis.qualityOk ? [] : analysis.qualityIssues;
  const reasons = [...new Set([...(quick?.problems ?? []), ...geminiReasons])];
  const needed = (quick ? !quick.ok : false) || !analysis.qualityOk;
  return { needed, reasons, message: needed ? quickCheckMessage(reasons) || "Please retake this photo." : "" };
}
