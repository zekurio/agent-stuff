import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import attachments from "../extensions/attachments/index.ts";

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "pi-attachments-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const video = join(dir, "bug report.MP4");
  const image = join(dir, "frame.png");
  writeFileSync(video, "not image data");
  writeFileSync(image, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64"));

  const handlers = {};
  const warnings = [];
  let editor;
  attachments({ on(name, handler) { handlers[name] = handler; } });
  const ctx = {
    hasUI: true,
    ui: {
      setEditorComponent(create) {
        editor = create({ requestRender() {} }, {}, { matches: () => false });
      },
      setWidget() {},
      notify(message) { warnings.push(message); },
    },
  };
  handlers.session_start({}, ctx);
  const submit = (text, images) => handlers.input({ source: "interactive", text, images }, ctx);
  return { editor, video, image, warnings, submit };
}

test("mixed drop keeps images inline and sends one local reference per video", async t => {
  const { editor, video, image, submit, warnings } = setup(t);
  editor.handleInput("\x1b[200~" + pathToFileURL(video).href);
  editor.handleInput("\n" + image + "\x1b[201~");
  assert.equal(editor.getText(), "[Video #1] [Image #2] ");
  const text = editor.getText() + "Compare with [Video #1]";
  const existing = { type: "image", mimeType: "image/png", data: "test" };
  const result = await submit(text, [existing]);
  assert.deepEqual(warnings, []);
  assert.equal(result.action, "transform");
  assert.equal(result.text, text + "\n\n[Video #1] local video file: " + JSON.stringify(video));
  assert.equal(result.images.length, 2);
  assert.equal(result.images[0], existing);
  assert.equal(result.images[1].mimeType, "image/png");
  assert.equal((await submit("[Image #1] [Video #2]")).action, "continue");
});

test("video labels are atomic, and removed files warn on submit", async t => {
  const { editor, video, submit, warnings } = setup(t);
  editor.insertTextAtCursor(video);
  const label = editor.getText().trim();
  assert.equal(label, "[Video #1]");
  editor.handleInput("\x7f");
  editor.handleInput("\x7f");
  assert.equal(editor.getText(), "");
  rmSync(video);
  assert.equal((await submit(label)).action, "continue");
  assert.match(warnings[0], /Video #1.*missing/);
});

test("bash mode keeps the original file path", t => {
  const { editor, video } = setup(t);
  editor.insertTextAtCursor("!open ");
  editor.insertTextAtCursor(video);
  assert.equal(editor.getText(), "!open " + video);
});
