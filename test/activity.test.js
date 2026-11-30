import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { KEEP_MS, createActivity, fingerprint } from "../src/activity.js";
import { runPcTool } from "../src/pc-tools.js";

/** A made-up PC (see pc-tools.test.js) with an activity log; trashed files are moved to a stand-in bin. */
function pc() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "buddy-act-"));
  const home = path.join(root, "Users", "sam");
  for (const d of ["Documents/Buddy", "AppData/Roaming/desktop-buddy"]) fs.mkdirSync(path.join(home, d), { recursive: true });
  const places = {
    home,
    workDir: path.join(home, "Documents", "Buddy"),
    buddyData: path.join(home, "AppData", "Roaming", "desktop-buddy"),
    systemRoot: path.join(root, "Windows"),
    programFiles: [path.join(root, "Program Files")],
    programData: path.join(root, "ProgramData"),
    usersDir: path.join(root, "Users"),
  };
  const bin = path.join(root, "bin");
  fs.mkdirSync(bin);
  const undoDir = path.join(places.buddyData, "undo");
  const log = path.join(places.buddyData, "activity.json");
  const make = () => createActivity({ file: log, undoDir, trash: async (f) => fs.renameSync(f, path.join(bin, path.basename(f))) });
  const activity = make();
  const ctx = { places, undoDir, ask: async () => true, status: () => {}, commands: true,
    record: (c) => activity.add({ ...c, from: "Buddy" }),
    writeWithUndo: (change, write) => activity.applyWrite({ ...change, from: "Buddy" }, write) };
  return { places, bin, log, undoDir, activity, make, ctx };
}

test("file writes stop before changing the target when the undo journal is locked", async () => {
  const { places, log, activity, ctx } = pc();
  fs.mkdirSync(log + ".tmp");
  const target = path.join(places.workDir, "existing.txt");
  fs.writeFileSync(target, "original");
  for (const [tool, input] of [
    ["write_file", { path: "new.txt", content: "new" }],
    ["write_file", { path: "existing.txt", content: "replacement" }],
    ["edit_file", { path: "existing.txt", old_text: "original", new_text: "edited" }],
  ]) {
    await assert.rejects(runPcTool(tool, input, ctx), /undo/i);
    assert.equal(fs.existsSync(path.join(places.workDir, "new.txt")), false);
    assert.equal(fs.readFileSync(target, "utf8"), "original");
    assert.equal(activity.list().length, 0);
  }
});

test("a write that fails leaves nothing to undo, unless it got as far as changing the file", () => {
  const { places, undoDir, activity } = pc();
  const file = path.join(places.workDir, "existing.txt");
  fs.writeFileSync(file, "original");
  fs.mkdirSync(undoDir, { recursive: true });
  const copy = path.join(undoDir, "existing-copy.txt");
  fs.copyFileSync(file, copy);
  const edit = { kind: "edited", summary: "Changed existing.txt", file, copy, from: "Buddy" };
  assert.throws(() => activity.applyWrite(edit, () => { throw new Error("locked"); }), /locked/);
  assert.deepEqual(activity.list(), [], "a write that never happened");
  // Someone else made the file first: Buddy's "created" never happened, and their file isn't Buddy's to undo.
  const theirs = path.join(places.workDir, "theirs.txt");
  fs.writeFileSync(theirs, "their work");
  const exists = () => { throw Object.assign(new Error("exists"), { code: "EEXIST" }); };
  assert.throws(() => activity.applyWrite({ kind: "created", summary: "Created theirs.txt", file: theirs, from: "Buddy" }, exists), /exists/);
  assert.deepEqual(activity.list(), []);
  assert.throws(() => activity.applyWrite(edit, () => { fs.writeFileSync(file, "half"); throw new Error("disk full"); }), /disk full/);
  assert.equal(activity.list().length, 1, "a write that changed the file can still be undone");
});

test("the user is told when a change can't be saved in Activity, but not for what can't be undone", () => {
  const { places, log, undoDir } = pc();
  let told = 0;
  const activity = createActivity({ file: log, undoDir, trash: async () => {}, onUndoSaveFailure: () => told++ });
  fs.mkdirSync(log + ".tmp");
  activity.add({ kind: "read", summary: "Read notes.txt", from: "Buddy" });
  assert.equal(told, 0);
  activity.add({ kind: "created", summary: "Created notes.txt", file: path.join(places.workDir, "notes.txt"), from: "Buddy" });
  assert.equal(told, 1);
});

test("after a crash the journal offers Undo only for a write that reached the target", async () => {
  const { places, log, make, ctx } = pc();
  const file = path.join(places.workDir, "existing.txt");
  fs.writeFileSync(file, "first");
  let prepared;
  const apply = ctx.writeWithUndo;
  ctx.writeWithUndo = (change, write) => apply(change, () => { prepared = fs.readFileSync(log); write(); });
  await runPcTool("edit_file", { path: "existing.txt", old_text: "first", new_text: "second" }, ctx);
  fs.writeFileSync(log, prepared);
  const resumed = make();
  assert.equal((await resumed.undo(resumed.list()[0].id)).ok, true);
  assert.equal(fs.readFileSync(file, "utf8"), "first");
  fs.writeFileSync(log, prepared);
  assert.deepEqual(make().list(), []);
  fs.writeFileSync(file, "later work");
  assert.deepEqual(make().list(), [], "an unapplied change cannot reappear on a later restart");
});

test("new meeting documents and legacy documents require confirmation before discarding unverified edits", async () => {
  const { places, activity, log, make } = pc();
  const file = path.join(places.workDir, "notes.docx");
  fs.writeFileSync(file, "original");
  const entry = activity.add({ kind: "document", file, summary: "Wrote meeting notes", from: "Buddy" });
  assert.equal(entry.after, fingerprint(file));
  fs.writeFileSync(file, "edited");
  assert.equal((await make().undo(entry.id)).changed, true);
  delete entry.after;
  fs.writeFileSync(log, JSON.stringify([entry]));
  const legacy = make();
  assert.equal((await legacy.undo(entry.id)).changed, true);
  assert.equal(fs.readFileSync(file, "utf8"), "edited");
  assert.equal((await legacy.undo(entry.id, { force: true })).ok, true);
});

test("undo restores the exact bytes of a file named from.txt", async () => {
  const { places, activity, ctx } = pc();
  const file = path.join(places.workDir, "from.txt");
  const original = Buffer.from([0, 255, 10, 13]);
  fs.writeFileSync(file, original);
  await runPcTool("write_file", { path: "from.txt", content: "replacement" }, ctx);
  assert.equal((await activity.undo(activity.list()[0].id)).ok, true);
  assert.deepEqual(fs.readFileSync(file), original);
});

test("a batch interrupted after its first copy can be undone after a restart", { timeout: 5000 }, async () => {
  const { places, activity, make, ctx } = pc();
  const source = path.join(places.home, "Pictures");
  fs.mkdirSync(source);
  for (const name of ["a.txt", "b.txt"]) fs.writeFileSync(path.join(source, name), name);
  const [first, second] = fs.readdirSync(source);
  let checkpoint = false;
  const record = ctx.record;
  ctx.record = change => {
    record(change);
    if (change.copying) {
      assert.equal(activity.list()[0].canUndo, false, "wait until a running copy stops");
      assert.deepEqual(make().list()[0].made.map(m => path.basename(m.file)), [first]);
      assert.equal(make().list()[0].canUndo, true);
      checkpoint = true;
    }
  };
  const dest = path.join(places.workDir, "copies");
  fs.mkdirSync(dest);
  fs.writeFileSync(path.join(dest, "mine.txt"), "mine");
  ctx.ask = async () => { fs.unlinkSync(path.join(source, second)); return true; };
  const result = await runPcTool("copy_files", { from: source, to: "copies" }, ctx);
  assert.match(result, /1 of 2/);
  assert.ok(checkpoint, "the first file was journaled before starting the second");
  const reopened = make();
  const [entry] = reopened.list();
  assert.deepEqual(entry.made.map(m => path.basename(m.file)), [first]);
  assert.equal((await reopened.undo(entry.id)).ok, true);
  assert.deepEqual(fs.readdirSync(dest), ["mine.txt"]);
});

test("a legacy from.txt backup containing its path cannot replace the user's current file", async () => {
  const { places, log, make } = pc();
  const file = path.join(places.workDir, "from.txt");
  const copy = path.join(places.buddyData, "undo", "old", "From.TXT");
  fs.mkdirSync(path.dirname(copy), { recursive: true });
  fs.writeFileSync(copy, file);
  fs.writeFileSync(file, "current contents");
  fs.writeFileSync(log, JSON.stringify([{ id: "old", at: new Date().toISOString(), from: "Buddy", kind: "replaced", summary: "Replaced from.txt", file, copy, after: fingerprint(file) }]));
  const reopened = make();
  assert.equal(reopened.list()[0].canUndo, false);
  assert.equal((await reopened.undo("old")).ok, false);
  assert.equal(fs.readFileSync(file, "utf8"), "current contents");
});

test("copying stops and reports when the undo journal cannot be saved", { timeout: 5000 }, async () => {
  const { places, log, activity, ctx } = pc();
  fs.mkdirSync(log + ".tmp");
  const source = path.join(places.home, "Pictures");
  fs.mkdirSync(source);
  for (const name of ["a.txt", "b.txt"]) fs.writeFileSync(path.join(source, name), name);
  const result = await runPcTool("copy_files", { from: source, to: "copies" }, ctx);
  assert.match(result, /1 of 2/);
  assert.match(result, /undo.*restart/i);
  assert.equal(activity.list()[0].canUndo, true, "undo is still available in this session");
});

test("what Buddy does is listed in plain words, newest first, with what can be undone", async () => {
  const { activity, ctx } = pc();
  await runPcTool("write_file", { path: "list.txt", content: "eggs" }, ctx);
  await runPcTool("edit_file", { path: "list.txt", old_text: "eggs", new_text: "eggs, milk" }, ctx);
  await runPcTool("run_powershell", { command: "'hi'", description: "Say hi" }, ctx);
  const list = activity.list();
  assert.deepEqual(list.map((e) => e.summary), ["Say hi", `Changed list.txt in ${path.join("Documents", "Buddy")}`, `Created list.txt in ${path.join("Documents", "Buddy")}`]);
  assert.deepEqual(list.map((e) => e.canUndo), [false, true, true], "commands can't be undone automatically; files can");
});

test("undo: a file Buddy made goes to the Recycle Bin; a changed one gets its old version back", async () => {
  const { places, bin, activity, ctx } = pc();
  const file = path.join(places.workDir, "plan.md");
  await runPcTool("write_file", { path: "plan.md", content: "v1" }, ctx);
  await runPcTool("write_file", { path: "plan.md", content: "v2" }, ctx);
  const [replaced, created] = activity.list();
  assert.deepEqual(await activity.undo(replaced.id), { ok: true, message: "plan.md is back as it was." });
  assert.equal(fs.readFileSync(file, "utf8"), "v1");
  assert.match((await activity.undo(replaced.id)).message, /already undone/);
  assert.equal((await activity.undo(created.id)).ok, true);
  assert.ok(!fs.existsSync(file));
  assert.equal(fs.readFileSync(path.join(bin, "plan.md"), "utf8"), "v1", "in the bin, not gone");
});

test("a file changed since Buddy changed it is only put back when the user says so again", async () => {
  const { places, activity, ctx } = pc();
  const file = path.join(places.workDir, "notes.txt");
  fs.writeFileSync(file, "mine");
  await runPcTool("edit_file", { path: "notes.txt", old_text: "mine", new_text: "buddy's" }, ctx);
  fs.writeFileSync(file, "buddy's, then mine again");
  const [edit] = activity.list();
  const first = await activity.undo(edit.id);
  assert.equal(first.ok, false);
  assert.equal(first.changed, true);
  assert.equal(fs.readFileSync(file, "utf8"), "buddy's, then mine again", "nothing lost without asking");
  assert.equal((await activity.undo(edit.id, { force: true })).ok, true);
  assert.equal(fs.readFileSync(file, "utf8"), "mine");
  const undoCopies = fs.readdirSync(path.join(places.buddyData, "undo"));
  assert.equal(undoCopies.length, 2, "the overwritten version was kept too, in case the undo was a mistake");
});

test("the log survives a restart, and forgets what's over a week old", async () => {
  const { log, make, ctx } = pc();
  await runPcTool("write_file", { path: "a.txt", content: "a" }, ctx);
  assert.equal(make().list().length, 1);
  const saved = JSON.parse(fs.readFileSync(log, "utf8"));
  saved[0].at = new Date(Date.now() - KEEP_MS - 1000).toISOString();
  fs.writeFileSync(log, JSON.stringify(saved));
  const later = make();
  later.add({ kind: "ran", summary: "Something new", from: "Buddy" });
  assert.deepEqual(later.list().map((e) => e.summary), ["Something new"]);
  fs.writeFileSync(log, "{ broken");
  assert.deepEqual(make().list(), [], "a damaged log starts over instead of failing");
});

test("an old version that's no longer kept is said so, and nothing changes", async () => {
  const { places, activity, ctx } = pc();
  await runPcTool("write_file", { path: "x.txt", content: "1" }, ctx);
  await runPcTool("write_file", { path: "x.txt", content: "2" }, ctx);
  const [replaced] = activity.list();
  fs.rmSync(path.join(places.buddyData, "undo"), { recursive: true, force: true });
  assert.equal(activity.list()[0].canUndo, false);
  assert.match((await activity.undo(replaced.id)).message, /no longer kept/);
  assert.equal(fs.readFileSync(path.join(places.workDir, "x.txt"), "utf8"), "2");
});

test("when an answer finishes, Buddy shows the files it made, not the ones it only changed", async () => {
  const { Brain, setBrainDefaults } = await import("../src/brain.js");
  const { useCapsStore } = await import("../src/providers.js");
  const docs = fs.mkdtempSync(path.join(os.tmpdir(), "buddy-docs-"));
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "buddy-data-"));
  fs.writeFileSync(path.join(docs, "old.txt"), "old");
  const call = (name, args) => ({ choices: [{ delta: { tool_calls: [{ index: 0, id: `c_${name}_${Math.random()}`, function: { name, arguments: JSON.stringify(args) } }] }, finish_reason: "tool_calls" }] });
  const text = (t) => ({ choices: [{ delta: { content: t }, finish_reason: "stop" }] });
  const realFetch = globalThis.fetch;
  setBrainDefaults({ model: "claude-opus-5-5", effort: "low", providerModels: { custom: "scripted" } });
  useCapsStore({}, () => {});
  const runWith = async (script) => {
    let i = 0;
    globalThis.fetch = async () => new Response(`data: ${JSON.stringify(script[i++] ?? text("Done."))}\n\ndata: [DONE]\n\n`, { status: 200 });
    const revealed = [];
    const brain = new Brain({ provider: "custom", baseURL: "http://127.0.0.1:9/v1", apiKey: "", point: async () => {}, confirm: async () => "allow", status: () => {}, documentsDir: docs, dataDir: data, reveal: (files) => revealed.push(files) });
    await brain.run(null, "go");
    return revealed;
  };
  try {
    assert.deepEqual(await runWith([call("write_file", { path: "Shopping list.txt", content: "eggs" }), text("Made your list.")]), [[path.join(fs.realpathSync.native(docs), "Shopping list.txt")]]);
    assert.deepEqual(await runWith([call("edit_file", { path: "old.txt", old_text: "old", new_text: "new" }), text("Changed it.")]), [], "changed files aren't opened");
    const two = await runWith([call("write_file", { path: "a.txt", content: "a" }), call("write_file", { path: "b.txt", content: "b" }), text("Made two.")]);
    assert.equal(two.length, 1, "shown once, at the end");
    assert.equal(two[0].length, 2);
  } finally {
    globalThis.fetch = realFetch;
    setBrainDefaults({ model: "claude-opus-5-5", effort: "medium" });
  }
});

test("undo copies over a week old are cleared on their own, without waiting for a new copy", async () => {
  const { pruneUndo } = await import("../src/activity.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "buddy-undo-"));
  const now = Date.now();
  for (const at of [now - KEEP_MS - 60_000, now - 3600_000]) fs.mkdirSync(path.join(dir, `${at}-abcde`));
  pruneUndo(dir, now);
  assert.deepEqual(fs.readdirSync(dir), [`${now - 3600_000}-abcde`]);
});

test("undoing a copy takes back exactly the files it made, keeps the folder's own files, and checks each copy", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "buddy-copyundo-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const folder = path.join(dir, "copies");
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "mine.txt"), "the user's own file, already here");
  const made = ["a.jpg", "b.jpg"].map((n) => {
    const file = path.join(folder, n);
    fs.writeFileSync(file, `copy of ${n}`);
    return { file, after: fingerprint(file) };
  });
  const binned = [];
  const log = createActivity({ file: path.join(dir, "activity.json"), undoDir: path.join(dir, "undo"), trash: async (f) => (binned.push(path.basename(f)), fs.rmSync(f)) });
  const e = log.add({ kind: "created", summary: "Copied 2 files into copies", from: "Buddy", file: folder, made });
  // One copy changed since: asks first.
  fs.appendFileSync(made[1].file, " (edited)");
  const first = await log.undo(e.id);
  assert.equal(first.changed, true);
  assert.deepEqual(binned, [], "nothing binned until the user says so");
  const forced = await log.undo(e.id, { force: true });
  assert.equal(forced.ok, true);
  assert.match(forced.message, /2 copies are in the Recycle Bin/);
  assert.deepEqual(binned.sort(), ["a.jpg", "b.jpg"]);
  assert.ok(fs.existsSync(path.join(folder, "mine.txt")), "the folder's own file stays");
});
