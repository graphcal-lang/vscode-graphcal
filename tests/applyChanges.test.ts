import { overrun, patchCases, stalePatch } from "./patchCases";
import { beforeEach, expect, onTestFinished, test, vi } from "vite-plus/test";
import { reset, state, vscode } from "./vscodeMock";

vi.mock("vscode", async () => (await import("./vscodeMock")).vscode);

const { applyChangesFromClipboard } = await import("../src/applyChanges");

/** A one-file patch replacing `param n = 1;` by `param n = 2;`. */
function patch(path: string): string {
  return `--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-param n = 1;\n+param n = 2;\n`;
}

beforeEach(() => {
  reset();
});

test("applies a patch to the file it names under the workspace folder", async () => {
  state.folders = ["/work/project"];
  state.files.set("/work/project/src/main.gcl", "param n = 1;\n");
  state.clipboard = patch("src/main.gcl");
  await applyChangesFromClipboard();
  expect(state.files.get("/work/project/src/main.gcl")).toBe("param n = 2;\n");
});

test("refuses a patch whose path climbs out of the workspace", async () => {
  state.folders = ["/work/project"];
  state.files.set("/work/outside.gcl", "param n = 1;\n");
  state.clipboard = patch("../outside.gcl");
  await applyChangesFromClipboard();
  expect(state.files.get("/work/outside.gcl")).toBe("param n = 1;\n");
  expect(state.posted).toMatchObject([{ type: "error" }]);
});

test("changes nothing when one file of the patch may not be edited", async () => {
  state.folders = ["/work/project"];
  state.files.set("/work/project/src/main.gcl", "param n = 1;\n");
  state.clipboard = patch("src/main.gcl") + patch("/etc/main.gcl");
  await applyChangesFromClipboard();
  expect(state.files.get("/work/project/src/main.gcl")).toBe("param n = 1;\n");
});

test("does not choose between workspace folders that both have the file", async () => {
  state.folders = ["/work/a", "/work/b"];
  state.files.set("/work/a/src/main.gcl", "param n = 1;\n");
  state.files.set("/work/b/src/main.gcl", "param n = 1;\n");
  state.clipboard = patch("src/main.gcl");
  await applyChangesFromClipboard();
  expect(state.files.get("/work/a/src/main.gcl")).toBe("param n = 1;\n");
  expect(state.files.get("/work/b/src/main.gcl")).toBe("param n = 1;\n");
});

test("refuses a patch cut off before its new lines instead of deleting the old ones", async () => {
  state.folders = ["/work/project"];
  state.files.set("/work/project/src/main.gcl", "param n = 1;\n");
  state.clipboard = "--- a/src/main.gcl\n+++ b/src/main.gcl\n@@ -1 +1 @@\n-param n = 1;";
  await applyChangesFromClipboard();
  expect(state.files.get("/work/project/src/main.gcl")).toBe("param n = 1;\n");
  expect(state.posted).toMatchObject([{ type: "error" }]);
});

test.each(["\n", "\r\n"])(
  "uses document EOL %j across hunks without a final newline",
  async (eol) => {
    state.folders = ["/work/project"];
    const path = "/work/project/main.gcl";
    state.files.set(path, ["a", "b", "c"].join(eol));
    state.clipboard =
      "--- a/main.gcl\n+++ b/main.gcl\n@@ -1 +1,2 @@\n a\n+x\n@@ -3 +4,2 @@\n-c\n+y\n+z\n";
    await applyChangesFromClipboard();
    expect(state.files.get(path)).toBe(["a", "x", "b", "y", "z"].join(eol));
  },
);

test.each(["\n", "\r\n"])(
  "keeps the preceding EOL %j when deleting an unterminated last line",
  async (eol) => {
    state.folders = ["/work/project"];
    const path = "/work/project/main.gcl";
    state.files.set(path, `a${eol}b`);
    state.clipboard =
      "--- a/main.gcl\n+++ b/main.gcl\n@@ -2 +1,0 @@\n-b\n\\ No newline at end of file\n";
    await applyChangesFromClipboard();
    expect(state.files.get(path)).toBe(`a${eol}`);
  },
);

test.each(["\n", "\r\n"])("ignores an empty hunk at EOF with document EOL %j", async (eol) => {
  state.folders = ["/work/project"];
  const path = "/work/project/main.gcl";
  state.defaultEol = eol;
  state.files.set(path, "a");
  state.clipboard = "--- a/main.gcl\n+++ b/main.gcl\n@@ -1,0 +1,0 @@\n";
  await applyChangesFromClipboard();
  expect(state.files.get(path)).toBe("a");
});

test.each(patchCases)("$name", async ({ source, diff, expected, eol }) => {
  state.folders = ["/work"];
  state.defaultEol = eol;
  state.files.set("/work/f", source);
  state.clipboard = diff;
  await applyChangesFromClipboard();
  expect(state.files.get("/work/f")).toBe(expected);
});

test.each(["a\n", "a\nc"])("leaves a stale EOF match in %j untouched", async (source) => {
  state.folders = ["/work"];
  state.files.set("/work/f", source);
  state.clipboard = stalePatch;
  await applyChangesFromClipboard();
  expect(state.files.get("/work/f")).toBe(source);
  expect(state.posted).toMatchObject([{ message: expect.stringContaining("1 not found") }]);
});

test.each(["", patch("first")])(
  "rejects an overrun after %j without writing any file",
  async (prefix) => {
    state.folders = ["/work"];
    state.files.set("/work/first", "param n = 1;\n");
    state.files.set("/work/f", "a\r\nb");
    const before = new Map(state.files);
    const apply = vi.spyOn(vscode.workspace, "applyEdit");
    onTestFinished(() => apply.mockRestore());
    state.clipboard = prefix + overrun;
    await applyChangesFromClipboard();
    expect(state.files).toEqual(before);
    expect(apply).not.toHaveBeenCalled();
    expect(state.posted).toMatchObject([{ type: "error" }]);
  },
);
