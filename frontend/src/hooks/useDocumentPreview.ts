"use client";

/**
 * The one authorized source-document preview.
 *
 * The document's `source_document.url` is a signed link, not necessarily a file: a
 * failing or misconfigured endpoint can answer with JSON, and an `<iframe src>`
 * renders whatever arrives. That is how the invoice review and manual keying
 * compositions ended up showing `[]` in place of the invoice.
 *
 * So the preview is fetched once, its magic bytes decide whether it is a PDF or an
 * image, and only then is it handed to the viewer — as a blob URL owned by this
 * hook. Anything else becomes an explicit invalid/unavailable state, never a
 * preview that silently renders JSON.
 */

import { useEffect, useRef, useState } from "react";
import { client } from "@/api/client";
import { useAppStore } from "@/store/useAppStore";
import { isPreviewCurrent, previewIdentity, previewKey } from "@/lib/previewIdentity";

export type PreviewKind = "pdf" | "image";

export type PreviewState =
  | { status: "loading" }
  | { status: "ready"; kind: PreviewKind; url: string; byteLength: number }
  /** No authorized source exists for this document. */
  | { status: "absent" }
  /** The signed link expired and a fresh authorized read is required. */
  | { status: "expired" }
  /** The workspace answered, but not with a document. */
  | { status: "invalid"; detail: string }
  /** The read failed (network, permission, server). */
  | { status: "unavailable"; detail: string };

const PDF_MAGIC = "%PDF-";

function startsWithAscii(bytes: Uint8Array, ascii: string): boolean {
  if (bytes.length < ascii.length) return false;
  for (let i = 0; i < ascii.length; i += 1) if (bytes[i] !== ascii.charCodeAt(i)) return false;
  return true;
}

/**
 * Classify a preview answer by what it actually contains.
 *
 * The declared content type is evidence, but the bytes decide: a JSON error body or a
 * login page is not a document however it is labelled.
 */
export function classifyPreviewPayload(contentType: string | null | undefined, bytes: Uint8Array): { kind: PreviewKind | null; mime?: string; detail?: string } {
  const declared = String(contentType ?? "").toLowerCase();
  if (bytes.length === 0) return { kind: null, detail: "The workspace answered with an empty body." };
  if (startsWithAscii(bytes, PDF_MAGIC)) return { kind: "pdf", mime: "application/pdf" };
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { kind: "image", mime: "image/jpeg" }; // JPEG
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { kind: "image", mime: "image/png" }; // PNG
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) return { kind: "image", mime: "image/webp" }; // RIFF/WebP
  // An SVG is a real document image, so it is inspected as text rather than trusted by label.
  const head = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, 512)).trimStart();
  if ((head.startsWith("<?xml") || head.startsWith("<svg")) && head.includes("<svg")) return { kind: "image", mime: "image/svg+xml" };
  if (declared.includes("json")) return { kind: null, detail: "The workspace answered with JSON instead of a document." };
  if (declared.startsWith("text/")) return { kind: null, detail: "The workspace answered with text instead of a document." };
  return { kind: null, detail: "The workspace answered with content that is not a readable document." };
}

function isExpiredError(error: unknown): boolean {
  const status = Number((error as { response?: { status?: unknown } } | null)?.response?.status ?? NaN);
  return status === 401 || status === 403 || status === 410;
}

/**
 * Can this browser display a PDF inside an iframe?
 *
 * Chrome, Edge, Safari and Firefox ship an inline PDF viewer; a browser without one
 * (some kiosk/embedded builds, and headless capture environments) shows an empty
 * white box instead. That is not a document, so the caller is told and offers an
 * honest "open the file" affordance rather than a blank frame.
 */
export function canRenderPdfInline(): boolean {
  if (typeof navigator === "undefined") return true;
  const flag = (navigator as Navigator & { pdfViewerEnabled?: boolean }).pdfViewerEnabled;
  return flag !== false;
}

export interface UseDocumentPreviewOptions {
  /** The document this preview belongs to; a change invalidates the previous read. */
  documentId: string | null | undefined;
  source?: { url?: string | null; mime_type?: string | null; file_name?: string | null } | null;
  /** Bumping this re-requests the signed link (the caller refetched the document). */
  revision?: number;
}

export function useDocumentPreview({ documentId, source, revision = 0 }: UseDocumentPreviewOptions): {
  state: PreviewState;
  retry: () => void;
} {
  const url = source?.url ?? "";
  // The workspace owns the document. A preview is only ever valid for the workspace
  // and document it was read for: switching workspace while a read is in flight must
  // not let the previous tenant's document appear in the new one.
  const workspaceId = useAppStore((s) => s.activeWorkspace?.id ?? null);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; state: PreviewState } | null>(null);
  const objectUrl = useRef<string | null>(null);
  // One identity per read: a workspace switch, a document switch or a link refresh can
  // never reuse a stale answer.
  const identity = previewIdentity({ workspaceId, documentId, url, attempt, revision });
  const key = previewKey(identity);
  const bound = identity !== null;

  useEffect(() => {
    if (!bound) return;
    let cancelled = false;
    // Superseding a read cancels it: a late answer for document A must not even be
    // downloaded, let alone replace document B's preview.
    const controller = new AbortController();

    (async () => {
      try {
        const response = await client.get(url.replace(/^\/api\/bff/, ""), {
          responseType: "arraybuffer",
          signal: controller.signal,
        });
        if (cancelled || controller.signal.aborted) return;
        const bytes = new Uint8Array(response.data as ArrayBuffer);
        const verdict = classifyPreviewPayload(String(response.headers?.["content-type"] ?? ""), bytes);
        if (!verdict.kind) {
          setResult({ key, state: { status: "invalid", detail: verdict.detail || "The workspace answered with content that is not a readable document." } });
          return;
        }
        // A real MIME type from the bytes: `image/*` is not a valid Blob type and an <img>
        // handed a blob with it does not load (naturalWidth 0), which is exactly the
        // "preview shows nothing" defect this hook exists to prevent.
        const blob = new Blob([bytes], { type: verdict.mime ?? (verdict.kind === "pdf" ? "application/pdf" : "application/octet-stream") });
        const next = URL.createObjectURL(blob);
        // A URL created for a superseded read is released at once, never shown.
        if (cancelled || controller.signal.aborted) {
          URL.revokeObjectURL(next);
          return;
        }
        const previous = objectUrl.current;
        objectUrl.current = next;
        setResult({ key, state: { status: "ready", kind: verdict.kind, url: next, byteLength: bytes.length } });
        if (previous) URL.revokeObjectURL(previous);
      } catch (error) {
        // A cancelled read is not a failure: it says nothing about the document.
        if (cancelled || controller.signal.aborted) return;
        if (isExpiredError(error)) {
          setResult({ key, state: { status: "expired" } });
          return;
        }
        setResult({ key, state: { status: "unavailable", detail: "The authorized source preview could not be read." } });
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [bound, documentId, url, key]);

  // The viewer never keeps a URL for a document that is no longer on screen.
  useEffect(() => () => {
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = null;
  }, [key]);

  const state: PreviewState = !bound
    ? { status: "absent" }
    : result && isPreviewCurrent(result.key, key)
      ? result.state
      : { status: "loading" };

  return {
    state,
    // Retrying bumps the read identity, which aborts the read in flight and clears the
    // previous answer for this document.
    retry: () => setAttempt((value) => value + 1),
  };
}
