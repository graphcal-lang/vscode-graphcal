// Hunk bodies from git diff with default context and -U0. The clipboard
// transport's line endings are independent of the document's.
const note = "\\ No newline at end of file";

export const patchCases = [
  ["delete with context", "a\nb", "@@ -1,2 +1 @@\n a\n-b\n" + note, "a\n"],
  ["delete without context", "a\nb", "@@ -2 +1,0 @@\n-b\n" + note, "a\n"],
  ["append with context", "a\n", "@@ -1 +1,2 @@\n a\n+b\n" + note, "a\nb"],
  ["append without context", "a\n", "@@ -1,0 +2 @@\n+b\n" + note, "a\nb"],
  ["add final newline", "a", "@@ -1 +1 @@\n-a\n" + note + "\n+a", "a\n"],
  ["remove final newline", "a\n", "@@ -1 +1 @@\n-a\n+a\n" + note, "a"],
  ["replace and terminate", "a", "@@ -1 +1 @@\n-a\n" + note + "\n+b", "b\n"],
  ["replace and trim", "a\n", "@@ -1 +1 @@\n-a\n+b\n" + note, "b"],
  ["both sides", "a", "@@ -1 +1 @@\n-a\n" + note + "\n+b\n" + note, "b"],
  ["context on both sides", "a\nb", "@@ -1,2 +1,2 @@\n-a\n+x\n b\n" + note, "x\nb"],
  ["delete to empty", "a", "@@ -1 +0,0 @@\n-a\n" + note, ""],
  ["insert into empty", "", "@@ -0,0 +1,2 @@\n+a\n+b\n" + note, "a\nb"],
  ["bare insertion", "", "@@ -0,0 +1 @@\n+a", "a"],
  ["Git insertion", "", "@@ -0,0 +1 @@\n+a", "a\n", "index e69de29..7898192 100644\n"],
  ["Git blank line", "", "@@ -0,0 +1 @@\n+", "\n", "index e69de29..8b13789 100644\n"],
  ["empty hunk", "a", "@@ -1,0 +1,0 @@", "a"],
  ["unmarked replacement", "a", "@@ -1 +1 @@\n-a\n+b", "b"],
  ["adjacent deletion", "a\nb", "@@ -1 +1 @@\n-a\n+x\n@@ -2 +1,0 @@\n-b\n" + note, "x\n"],
  ["adjacent insertion", "a\n", "@@ -1 +1 @@\n-a\n+x\n@@ -1,0 +2 @@\n+b\n" + note, "x\nb"],
].flatMap(([name, source, body, expected, header = ""]) =>
  ["\n", "\r\n"].map((eol) => ({
    name: name + (eol === "\n" ? " LF" : " CRLF"),
    eol,
    source: source.replaceAll("\n", eol),
    expected: expected.replaceAll("\n", eol),
    diff: header + "--- a/f\n+++ b/f\n" + body + "\n",
  })),
);

export const stalePatch = "--- a/f\n+++ b/f\n@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b\n";

patchCases.push({
  name: "preserve untouched line endings in a mixed document",
  source: "a\r\nb\nc\n",
  diff: "--- a/f\n+++ b/f\n@@ -2 +2 @@\n-b\n+B\n",
  eol: "\r\n",
  expected: "a\r\nB\r\nc\n",
});

export const overrun = "--- a/f\n+++ b/f\n@@ -1,2 +1 @@\n a\n-b\n" + note + "\n+c\n";

const mail = "From: Example <example@example.org>\nSubject: [PATCH] Change\n";
const diff =
  "diff --git a/f b/f\nindex 7898192..6178079 100644\n--- a/f\n+++ b/f\n@@ -1 +1 @@\n-a\n+b\n";

patchCases.push(
  {
    name: "ignore a phone number in a mail signature",
    source: "a\n",
    diff: mail + "\n" + diff + "-- \nExample\n+1 202 555 0100\n",
    eol: "\n",
    expected: "b\n",
  },
  {
    name: "accept the closing boundary of an inline patch",
    source: "a\n",
    diff:
      mail +
      'MIME-Version: 1.0\nContent-Type: multipart/mixed; boundary="part-42"\n\n' +
      "--part-42\nContent-Type: text/x-patch\n\n" +
      diff +
      "\n--part-42--\n\n",
    eol: "\n",
    expected: "b\n",
  },
);
