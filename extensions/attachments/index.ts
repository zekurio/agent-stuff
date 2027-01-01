import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { getCapabilities, hyperlink, Image } from "@earendil-works/pi-tui";
import type { ImageContent } from "@earendil-works/pi-ai";
import {
  CustomEditor,
  detectSupportedImageMimeTypeFromFile,
  type ExtensionAPI,
  resizeImage,
} from "@earendil-works/pi-coding-agent";
import {
  attachmentKind,
  mergePlaceholders,
  pathCandidates,
  PLACEHOLDER,
  type Segment,
} from "./placeholders.ts";

const PASTE_START = "\x1b[200~";
const PASTE_END = "\x1b[201~";
/** More dropped files than this are pasted as text. */
const MAX_FILES_PER_PASTE = 20;

// Key by the entire label so editing "Video" to "Image" cannot attach a movie
// as image data. Keep labels stable across history recalls and queued prompts.
type Attachments = Map<string, string>;

function isAttachment(path: string): boolean {
  if (!attachmentKind(path)) return false;
  try {
    const stats = statSync(path);
    return stats.isFile() && stats.size > 0;
  } catch {
    return false;
  }
}

const run = promisify(execFile);

async function thumbnail(path: string, signal: AbortSignal) {
  if (attachmentKind(path) === "Video") {
    const { stdout } = await run("ffmpeg", [
      "-nostdin", "-v", "error", "-protocol_whitelist", "file",
      "-format_whitelist", "mov,matroska,webm,avi,ogg", "-i", path,
      "-map", "0:V:0", "-frames:v", "1", "-vf", "scale=480:240:force_original_aspect_ratio=decrease",
      "-f", "image2pipe", "-vcodec", "mjpeg", "-",
    ], { encoding: "buffer", timeout: 5000, signal });
    return stdout.length ? { data: stdout.toString("base64"), mimeType: "image/jpeg" } : undefined;
  }

  const mime = await detectSupportedImageMimeTypeFromFile(path);
  if (!mime || signal.aborted) return;
  const bytes = await readFile(path, { signal });
  return resizeImage(bytes, mime, { maxWidth: 480, maxHeight: 240 });
}

type EditorArgs = ConstructorParameters<typeof CustomEditor>;

/** Editor's private segmenter. Every edit and cursor move goes through it. */
type Segmenter = (text: string, mode?: "grapheme" | "word") => Iterable<Segment>;

/**
 * Shows pasted and dropped files as [Image #N] or [Video #N] instead of their file paths.
 * Ctrl+V reaches insertTextAtCursor with the temp file Pi saved the clipboard
 * image to. Drag and drop arrives as a bracketed paste of the file's path.
 */
class AttachmentEditor extends CustomEditor {
  private readonly attachments: Attachments;
  private readonly colorAnchor: (label: string) => string;
  private bracketedPaste: string | undefined;
  private preview: { path: string; controller: AbortController; image?: Image } | undefined;

  constructor(attachments: Attachments, colorAnchor: (label: string) => string, ...args: EditorArgs) {
    super(...args);
    this.attachments = attachments;
    this.colorAnchor = colorAnchor;
    this.makePlaceholdersAtomic();
  }

  /**
   * Pi has no public hook for atomic markers, so this wraps the editor's
   * private segment(). If a Pi update renames it, placeholders fall back to
   * deleting one character at a time.
   */
  private makePlaceholdersAtomic(): void {
    const editor = this as unknown as { segment?: Segmenter };
    const base = editor.segment;
    if (typeof base !== "function") return;
    editor.segment = (text, mode) =>
      mergePlaceholders(
        text,
        base.call(this, text, mode),
        (label) => this.attachments.has(label),
        mode === "word",
      );
  }

  override render(width: number): string[] {
    const lines = super.render(width);
    const caps = getCapabilities();
    for (const [i, line] of lines.entries()) {
      lines[i] = line.replace(PLACEHOLDER, (label) => {
        const path = this.attachments.get(label);
        if (!path) return label;
        const anchor = this.colorAnchor(label);
        return caps.hyperlinks ? hyperlink(anchor, pathToFileURL(path).href) : anchor;
      });
    }

    return lines;
  }

  renderPreview(width: number): readonly string[] {
    const path = getCapabilities().images ? this.previewPath() : undefined;
    if (this.preview?.path !== path) {
      this.preview?.controller.abort();
      this.preview = path ? { path, controller: new AbortController() } : undefined;
      if (this.preview) void this.loadPreview(this.preview);
    }
    return this.preview?.image?.render(width) ?? [];
  }

  private previewPath(): string | undefined {
    const { line, col } = this.getCursor();
    const text = this.getLines()[line] ?? "";
    let path: string | undefined;
    for (const match of text.matchAll(PLACEHOLDER)) {
      if (match.index > col) break;
      const end = match.index + match[0].length;
      // Insertion normally leaves the cursor one space past the label.
      if (col <= end || (col === end + 1 && text[end] === " ")) {
        path = this.attachments.get(match[0]);
      }
    }
    return path;
  }

  private async loadPreview(preview: NonNullable<AttachmentEditor["preview"]>): Promise<void> {
    try {
      const thumb = await thumbnail(preview.path, preview.controller.signal);
      if (!thumb || this.preview !== preview) return;
      preview.image = new Image(thumb.data, thumb.mimeType, { fallbackColor: (s) => s }, {
        maxWidthCells: 40,
        maxHeightCells: 6,
      });
      this.tui.requestRender();
    } catch {
      // Previews are optional, including on machines without FFmpeg.
    }
  }

  override insertTextAtCursor(text: string): void {
    if (!this.insertAttachments(text)) super.insertTextAtCursor(text);
  }

  override handleInput(data: string): void {
    if (this.bracketedPaste === undefined) {
      const start = data.indexOf(PASTE_START);
      if (start === -1) {
        super.handleInput(data);
        return;
      }
      if (start > 0) super.handleInput(data.slice(0, start));
      this.bracketedPaste = "";
      data = data.slice(start + PASTE_START.length);
    }

    this.bracketedPaste += data;
    const end = this.bracketedPaste.indexOf(PASTE_END);
    if (end === -1) return;

    const content = this.bracketedPaste.slice(0, end);
    const rest = this.bracketedPaste.slice(end + PASTE_END.length);
    this.bracketedPaste = undefined;
    if (!this.insertAttachments(content)) {
      super.handleInput(PASTE_START + content + PASTE_END);
    }
    if (rest) this.handleInput(rest);
  }

  private insertAttachments(text: string): boolean {
    // Bash mode wants the real path.
    if (this.getText().trimStart().startsWith("!")) return false;

    const paths = pathCandidates(text).find(
      (candidate) => candidate.length <= MAX_FILES_PER_PASTE && candidate.every(isAttachment),
    );
    if (!paths) return false;

    const labels = paths.map((path) => {
      const label = `[${attachmentKind(path)} #${this.attachments.size + 1}]`;
      this.attachments.set(label, path);
      return label;
    }).join(" ");
    const { line, col } = this.getCursor();
    const current = this.getLines()[line] ?? "";
    const before = col > 0 && !/\s/.test(current[col - 1]!) ? " " : "";
    const after = /\s/.test(current[col] ?? "") ? "" : " ";
    super.insertTextAtCursor(before + labels + after);
    return true;
  }
}

export default function attachmentsExtension(pi: ExtensionAPI) {
  const attachments: Attachments = new Map();

  pi.on("session_start", (_event, ctx) => {
    if (!ctx.hasUI) return;
    const colorAnchor = (label: string) => ctx.ui.theme.fg("accent", label);
    let editor: AttachmentEditor | undefined;
    ctx.ui.setEditorComponent((...args) => {
      editor = new AttachmentEditor(attachments, colorAnchor, ...args);
      return editor;
    });
    ctx.ui.setWidget("attachments", () => ({
      render: (width) => editor?.renderPreview(width) ?? [],
      invalidate: () => {},
    }));
  });

  pi.on("input", async (event, ctx) => {
    if (event.source === "extension") return { action: "continue" };

    const attached: ImageContent[] = [];
    const videos: string[] = [];
    for (const label of new Set(event.text.match(PLACEHOLDER))) {
      const path = attachments.get(label);
      if (!path) continue;
      try {
        // Pi accepts image content but has no video content block. Give the
        // agent the local reference, never the preview as a substitute.
        if (attachmentKind(path) === "Video") {
          if (!isAttachment(path)) throw new Error("missing or empty video");
          videos.push(`${label} local video file: ${JSON.stringify(path)}`);
          continue;
        }
        const mimeType = await detectSupportedImageMimeTypeFromFile(path);
        if (!mimeType) throw new Error("unsupported image format");
        const data = (await readFile(path)).toString("base64");
        attached.push({ type: "image", mimeType, data });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        ctx.ui.notify(`${label} not attached: ${reason}`, "warning");
      }
    }
    if (!attached.length && !videos.length) return { action: "continue" };

    return {
      action: "transform",
      text: videos.length ? `${event.text}\n\n${videos.join("\n")}` : event.text,
      images: [...(event.images ?? []), ...attached],
    };
  });
}
