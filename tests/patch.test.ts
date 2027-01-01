import { overrun, patchCases, stalePatch } from "./patchCases";
import { describe, expect, test } from "vite-plus/test";
import { applyEdits, documentEdits, locateHunks, parsePatch, type FilePatch } from "../src/patch";

const patch = [
  "# graphcal what-if: o/r @ main",
  "",
  "diff --git a/power_project/src/power_project/power_max.gcl b/power_project/src/power_project/power_max.gcl",
  "--- a/power_project/src/power_project/power_max.gcl",
  "+++ b/power_project/src/power_project/power_max.gcl",
  "@@ -1,4 +1,4 @@",
  " param a = 1.0;",
  "-param b = 2.0;",
  "+param b = 3.0;",
  " node c = @a + @b;",
  " node d = @c;",
  "diff --git a/f b/f",
  "--- a/f",
  "+++ b/f",
  "@@ -1,2 +1,4 @@",
  " a",
  "+x",
  "+y",
  " b",
  "\\ No newline at end of file",
  "",
].join("\n");

/** The files of a patch the test expects to parse. */
function files(text: string): FilePatch[] {
  const parsed = parsePatch(text);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.files;
}

describe("parsePatch", () => {
  test("reads files and hunks, recording the no-newline note", () => {
    const parsed = files(patch);
    expect(parsed.map((f) => f.path)).toEqual([
      "power_project/src/power_project/power_max.gcl",
      "f",
    ]);
    expect(parsed[0]?.hunks).toEqual([
      {
        oldStart: 1,
        oldLines: ["param a = 1.0;", "param b = 2.0;", "node c = @a + @b;", "node d = @c;"],
        newLines: ["param a = 1.0;", "param b = 3.0;", "node c = @a + @b;", "node d = @c;"],
      },
    ]);
    expect(parsed[1]?.hunks[0]?.newLines).toEqual(["a", "x", "y", "b"]);
    expect(parsePatch("nothing here")).toEqual({ ok: true, files: [] });
  });

  test.each([
    ["without a final newline", "--- a/f\n+++ b/f\n@@ -1 +1 @@\n-param n = 1;"],
    ["with a final newline", "--- a/f\n+++ b/f\n@@ -1 +1 @@\n-param n = 1;\n"],
    ["before the next file", "--- a/f\n+++ b/f\n@@ -1,2 +1,2 @@\n a\n-b\n--- a/g\n+++ b/g\n"],
  ])("refuses a hunk cut off %s instead of deleting its lines", (_, text) => {
    expect(parsePatch(text)).toMatchObject({ ok: false });
  });

  test.each([
    ["an extra removed line", "--- a/f\n+++ b/f\n@@ -1 +1 @@\n-a\n-b\n+c\n"],
    ["a line of no kind", "--- a/f\n+++ b/f\n@@ -1,2 +1,2 @@\n a\n?b\n"],
    ["a hunk without a file", "@@ -1 +1 @@\n-a\n+b\n"],
  ])("refuses %s", (_, text) => {
    expect(parsePatch(text)).toMatchObject({ ok: false });
  });

  test.each(["+c", "-c", " c", "--- stray", "+++ stray", "--- a/g\n+++ b/g"])(
    "refuses extra body line %j after both counts are met",
    (line) => {
      expect(parsePatch("--- a/f\n+++ b/f\n@@ -1 +1 @@\n-a\n+b\n" + line).ok).toBe(false);
    },
  );

  test("refuses extra body after a final newline marker", () => {
    expect(parsePatch(overrun).ok).toBe(false);
  });

  test.each(["", "diff --git a/f b/f\nindex 7898192..6178079 100644\n"])(
    "rejects mail-like overruns without mail headers after %j",
    (prefix) => {
      const body = prefix + "--- a/f\n+++ b/f\n@@ -1 +1 @@\n-a\n+b\n";
      expect(parsePatch(body + "-- \n").ok).toBe(false);
      expect(parsePatch(body + "-- \nExample\n+extra\n").ok).toBe(false);
      expect(parsePatch(body + "\n--part-42--\n").ok).toBe(false);
    },
  );

  test("rejects a closing boundary that does not match the mail header", () => {
    const mail =
      "From: A <a@example.org>\nSubject: Change\nContent-Type: multipart/mixed; boundary=x\n\n";
    const body = "--x\nContent-Type: text/x-patch\n\n--- a/f\n+++ b/f\n@@ -1 +1 @@\n-a\n+b\n";
    expect(parsePatch(mail + body + "\n--y--\n").ok).toBe(false);
  });

  test("allows headings, another file and a Git mail signature", () => {
    const first = "--- a/f\n+++ b/f\n@@ -1 +1 @@ title\n-a\n+b\n";
    const next = "--- a/g\n+++ b/g\n@@ -1 +1 @@\n-c\n+d\n";
    expect(files(first + "# next file\n" + next + "-- \n2.47.0\n")).toHaveLength(2);
  });

  test("reads a removed `-- x` line as the hunk's, not as the next file's header", () => {
    const text = "--- a/f\n+++ b/f\n@@ -1,3 +1,2 @@\n a\n--- x\n b\n@@ -10 +9 @@\n-c\n+d\n";
    expect(files(text)).toEqual([
      {
        path: "f",
        hunks: [
          { oldStart: 1, oldLines: ["a", "-- x", "b"], newLines: ["a", "b"] },
          { oldStart: 10, oldLines: ["c"], newLines: ["d"] },
        ],
      },
    ]);
  });

  test("reads an empty context line whose space was trimmed", () => {
    expect(files("--- a/f\n+++ b/f\n@@ -1,3 +1,3 @@\n a\n\n-b\n+c\n")[0]?.hunks).toEqual([
      { oldStart: 1, oldLines: ["a", "", "b"], newLines: ["a", "", "c"] },
    ]);
  });
});

describe("locateHunks", () => {
  test("applies a hunk where it says, and finds it again when lines moved", () => {
    const [file] = files(patch);
    if (!file) throw new Error("no patch");
    const text = "param a = 1.0;\nparam b = 2.0;\nnode c = @a + @b;\nnode d = @c;\n";
    const exact = locateHunks(text.split(/\r?\n/), file);
    expect(exact.failed).toBe(0);
    expect(applyEdits(text, exact.edits)).toBe(
      "param a = 1.0;\nparam b = 3.0;\nnode c = @a + @b;\nnode d = @c;\n",
    );
    const moved = `// a comment\n// another\n${text}`;
    const found = locateHunks(moved.split(/\r?\n/), file);
    expect(found.edits[0]?.start).toBe(2);
    expect(applyEdits(moved, found.edits)).toBe(
      "// a comment\n// another\nparam a = 1.0;\nparam b = 3.0;\nnode c = @a + @b;\nnode d = @c;\n",
    );
  });

  test("reports a hunk whose context is gone instead of guessing", () => {
    const [file] = files(patch);
    if (!file) throw new Error("no patch");
    const changed = "param a = 1.0;\nparam b = 2.5;\nnode c = @a + @b;\nnode d = @c;\n";
    expect(locateHunks(changed.split(/\r?\n/), file)).toEqual({ edits: [], failed: 1 });
  });

  test("keeps a file without a final newline as it is", () => {
    const file = files(patch)[1];
    if (!file) throw new Error("no patch");
    expect(applyEdits("a\nb", locateHunks(["a", "b"], file).edits)).toBe("a\nx\ny\nb");
  });
});

describe.each(["\n", "\r\n"])("document EOL %j", (eol) => {
  test("matches both hunks with a final newline", () => {
    const [file] = files("--- a/f\n+++ b/f\n@@ -1 +1 @@\n-a\n+A\n@@ -3 +3 @@\n-c\n+C\n");
    if (!file) throw new Error("no patch");
    const text = ["a", "b", "c", ""].join(eol);
    const lines = text.split(/\r?\n/);
    const result = locateHunks(lines, file);
    expect(result).toEqual({
      failed: 0,
      edits: [
        { start: 0, end: 1, lines: ["A"] },
        { start: 2, end: 3, lines: ["C"] },
      ],
    });
    expect(applyEdits(text, result.edits)).toBe(["A", "b", "C", ""].join(eol));
    expect(documentEdits(lines, result.edits, eol)).toEqual([
      { range: [0, 0, 1, 0], text: `A${eol}` },
      { range: [2, 0, 3, 0], text: `C${eol}` },
    ]);
  });

  test("appends before the final empty editor line without matching it as context", () => {
    const [file] = files("--- a/f\n+++ b/f\n@@ -1,0 +2 @@\n+x\n@@ -2 +3 @@\n-\n+y");
    if (!file) throw new Error("no patch");
    const lines = ["a", ""];
    const { edits, failed } = locateHunks(lines, file);
    expect(failed).toBe(1);
    expect(documentEdits(lines, edits, eol)).toEqual([{ range: [1, 0, 1, 0], text: `x${eol}` }]);
  });

  test.each([
    ["insert at start", "a", "@@ -0,0 +1 @@\n+x", [0, 0, 0, 0], "x\n"],
    ["insert between lines", "a\nb", "@@ -1,0 +2 @@\n+x", [1, 0, 1, 0], "x\n"],
    ["append", "ab", "@@ -1,0 +2 @@\n+x", [0, 2, 0, 2], "\nx"],
    ["insert into empty file", "", "@@ -0,0 +1 @@\n+x", [0, 0, 0, 0], "x"],
    ["delete first", "a\nb", "@@ -1 +0,0 @@\n-a", [0, 0, 1, 0], ""],
    ["delete last", "ab\nc", "@@ -2 +1,0 @@\n-c", [0, 2, 1, 1], ""],
    ["replace last", "a\nbc", "@@ -2 +2,2 @@\n-bc\n+x\n+y", [1, 0, 1, 2], "x\ny"],
    ["adjacent changes", "a\nb", "@@ -1 +1 @@\n-a\n+A\n@@ -2 +1,0 @@\n-b", [0, 0, 1, 1], "A"],
  ] as const)("%s without a final newline", (_, source, body, range, replacement) => {
    const [file] = files(`--- a/f\n+++ b/f\n${body}`.replaceAll("\n", "\r\n"));
    if (!file) throw new Error("no patch");
    const lines = source.split("\n");
    const { edits, failed } = locateHunks(lines, file);
    expect(failed).toBe(0);
    expect(documentEdits(lines, edits, eol)).toEqual([
      { range, text: replacement.replaceAll("\n", eol) },
    ]);
  });
});

test("does not reuse lines or move an insertion inside a previous hunk", () => {
  const [file] = files(
    "--- a/f\n+++ b/f\n@@ -1,2 +1 @@\n a\n-b\n@@ -2 +2 @@\n-b\n+B\n@@ -1,0 +2 @@\n+x",
  );
  if (!file) throw new Error("no patch");
  expect(locateHunks(["a", "b", "c"], file)).toEqual({
    edits: [{ start: 0, end: 2, lines: ["a"] }],
    failed: 2,
  });
});

test.each(patchCases)("$name", ({ source, diff, expected, eol }) => {
  const [file] = files(diff);
  if (!file) throw new Error("no patch");
  const { edits, failed } = locateHunks(source.split(/\r?\n/), file);
  expect(failed).toBe(0);
  expect(applyEdits(source, edits, eol)).toBe(expected);
});

test("a marked context line ends both sides", () => {
  expect(files(patch)[1]?.hunks[0]).toMatchObject({ oldNoNewline: true, newNoNewline: true });
});

test.each([
  "@@ -1 +1 @@\n\\ No newline at end of file\n-a\n+b",
  "@@ -1,2 +1 @@\n-a\n\\ No newline at end of file\n b",
  "@@ -1 +1 @@\n-a\n+b\n\\ No newline at end of file\n@@ -2 +2 @@\n-c\n+d",
])("rejects a misplaced marker in %j", (body) => {
  expect(parsePatch("--- a/f\n+++ b/f\n" + body).ok).toBe(false);
});

test.each(["a\n", "a\nc"])("requires the marked old line at unterminated EOF in %j", (source) => {
  const [file] = files(stalePatch);
  if (!file) throw new Error("no patch");
  expect(locateHunks(source.split("\n"), file)).toEqual({ edits: [], failed: 1 });
});
