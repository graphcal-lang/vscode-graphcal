// A unified diff, as the Graphcal web view copies its what-if edits (and as
// `git diff` prints), parsed and located in a file's text. Pure functions:
// the command in applyChanges.ts turns the located hunks into workspace edits.

export interface Hunk {
  /** 1-based line in the old text where the hunk says it starts. */
  oldStart: number;
  /** The old side of the hunk: context and removed lines. */
  oldLines: string[];
  /** The new side: context and added lines. */
  newLines: string[];
  /** A marker on a context line applies to both sides. */
  oldNoNewline?: boolean;
  newNoNewline?: boolean;
}

export interface FilePatch {
  /** The path after `b/`. */
  path: string;
  hunks: Hunk[];
  /** A Git index header distinguishes a full diff from a bare clipboard patch. */
  gitIndex?: boolean;
}

const NO_NEWLINE = "\\ No newline at end of file";
const HUNK_HEAD = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

// Only a leading mail header can give a trailer meaning outside a hunk.
function mailTrailer(lines: string[]): string | undefined {
  const end = lines.findIndex(
    (line, i) => !(i === 0 && line.startsWith("From ")) && !/^(?:[\w-]+:|[ \t])/.test(line),
  );
  if (lines[end] !== "") return;
  const headers = lines.slice(0, end);
  if (!headers.some((line) => /^From: +\S/i.test(line))) return;
  if (!headers.some((line) => /^Subject: +\S/i.test(line))) return;
  const type = headers.find((line) => /^Content-Type: *multipart\//i.test(line));
  if (!type) return "-- ";
  const boundary = /; *boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(type);
  if (boundary) return `--${boundary[1] ?? boundary[2]}--`;
}

/** The files of a patch, or why the text is not a patch that can be applied as it is. */
export type ParsedPatch = { ok: true; files: FilePatch[] } | { ok: false; error: string };

/**
 * Every file's hunks in a unified diff; text before the first `diff --git` or
 * `---` is ignored. A hunk holds exactly the lines its header counts: one cut
 * short (a copy that lost its end) or overrunning is an error, never a
 * partial edit.
 */
export function parsePatch(text: string): ParsedPatch {
  const lines = text.split(/\r?\n/);
  // The newline ending the last line does not start another one.
  if (lines[lines.length - 1] === "") lines.pop();
  const trailer = mailTrailer(lines);
  const files: FilePatch[] = [];
  let current: FilePatch | null = null;
  let hunk: Hunk | null = null;
  /** The 1-based line of the open hunk's header, for errors. */
  let headLine = 0;
  /** How many old and new lines the open hunk still needs. */
  let missing = { old: 0, new: 0 };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === NO_NEWLINE) {
      return { ok: false, error: "unexpected newline marker at line " + (index + 1) };
    }
    if (hunk !== null) {
      // Inside a hunk its header's counts decide what a line is: removing a
      // line `-- x` reads `--- x`, which is not the next file's header.
      const mark = line === "" ? " " : line[0];
      const body = line.slice(1);
      if (mark === " " && missing.old > 0 && missing.new > 0) {
        hunk.oldLines.push(body);
        hunk.newLines.push(body);
        missing = { old: missing.old - 1, new: missing.new - 1 };
      } else if (mark === "-" && missing.old > 0) {
        hunk.oldLines.push(body);
        missing = { ...missing, old: missing.old - 1 };
      } else if (mark === "+" && missing.new > 0) {
        hunk.newLines.push(body);
        missing = { ...missing, new: missing.new - 1 };
      } else {
        return {
          ok: false,
          error: `line ${index + 1} does not fit the hunk that line ${headLine} announces`,
        };
      }
      if (lines[index + 1] === NO_NEWLINE) {
        index += 1;
        if ((mark !== "+" && missing.old) || (mark !== "-" && missing.new)) {
          return { ok: false, error: "premature newline marker at line " + (index + 1) };
        }
        if (mark !== "+") hunk.oldNoNewline = true;
        if (mark !== "-") hunk.newNoNewline = true;
      }
      if (missing.old === 0 && missing.new === 0) hunk = null;
      continue;
    }
    if (line.startsWith("diff --git ")) {
      current = null;
      continue;
    }
    if (current?.hunks.length && line === trailer) break;
    // Once both counts are met, another body line is an overrun. A paired
    // file header and Git's version footer can also occur without mail headers.
    if (current?.hunks.length && /^[-+ ]/.test(line)) {
      if (line === "-- " && /^\d+\.\d+\.\S+$/.test(lines[index + 1])) continue;
      const nextFile =
        line.startsWith("--- ") &&
        /^\+\+\+ .+/.test(lines[index + 1]) &&
        HUNK_HEAD.test(lines[index + 2]);
      if (!nextFile) {
        return { ok: false, error: "unexpected hunk body at line " + (index + 1) };
      }
    }
    if (line.startsWith("--- ")) {
      current = { path: "", hunks: [] };
      if (/^index [0-9a-f]+\.\.[0-9a-f]+(?: \d+)?$/.test(lines[index - 1])) {
        current.gitIndex = true;
      }
      files.push(current);
      continue;
    }
    const head = /^\+\+\+ (?:b\/)?(.+)$/.exec(line);
    if (head && current !== null && current.path === "" && current.hunks.length === 0) {
      current.path = head[1] ?? "";
      continue;
    }
    const at = HUNK_HEAD.exec(line);
    if (at) {
      if (current === null || current.path === "") {
        return { ok: false, error: `the hunk at line ${index + 1} has no file header before it` };
      }
      headLine = index + 1;
      missing = { old: Number(at[2] ?? "1"), new: Number(at[4] ?? "1") };
      const previous = current.hunks[current.hunks.length - 1];
      if (previous?.oldNoNewline || previous?.newNoNewline) {
        if (missing.old === 0 && missing.new === 0) continue;
        return { ok: false, error: "hunk after end of file at line " + headLine };
      }
      hunk = { oldStart: Number(at[1]), oldLines: [], newLines: [] };
      current.hunks.push(hunk);
      if (missing.old === 0 && missing.new === 0) hunk = null;
    }
    // Anything else between hunks (a heading, `index …`) is not the patch's.
  }
  if (hunk !== null) {
    return { ok: false, error: `the hunk at line ${headLine} is cut off` };
  }
  return { ok: true, files: files.filter((f) => f.path !== "" && f.hunks.length > 0) };
}

/** A replacement of lines `[start, end)` (0-based) of the original text. */
export interface LineEdit {
  start: number;
  end: number;
  lines: string[];
}

/** Where `hunk`'s old side matches in `lines`, nearest to where it says it is; -1 when nowhere. */
function locate(lines: readonly string[], hunk: Hunk, from: number): number {
  const marked = hunk.oldNoNewline || hunk.newNoNewline;
  // A zero-count old side names the line *before* the insertion. Without
  // context there is no other position to try.
  if (hunk.oldLines.length === 0) {
    if (marked && hunk.oldStart !== lines.length) return -1;
    return hunk.oldStart >= from && hunk.oldStart <= lines.length ? hunk.oldStart : -1;
  }
  const matches = (at: number): boolean => {
    if (at < 0 || at + hunk.oldLines.length > lines.length) return false;
    for (let k = 0; k < hunk.oldLines.length; k += 1) {
      if (lines[at + k] !== hunk.oldLines[k]) return false;
    }
    return true;
  };
  if (marked) {
    const at = lines.length - hunk.oldLines.length;
    return at >= from && matches(at) ? at : -1;
  }
  const want = hunk.oldStart - 1;
  for (let distance = 0; distance <= lines.length; distance += 1) {
    const below = want + distance;
    const above = want - distance;
    if (below >= from && matches(below)) return below;
    if (distance > 0 && above >= from && matches(above)) return above;
    if (above < from && below > lines.length) break;
  }
  return -1;
}

/**
 * The edits that apply `patch` to document lines, each on the original line numbers,
 * and how many hunks found no place. Hunks are matched in order, each after
 * the previous one, exactly on their old side (context included), nearest to
 * the line the hunk names.
 */
export function locateHunks(
  documentLines: readonly string[],
  patch: FilePatch,
): { edits: LineEdit[]; failed: number } {
  // A trailing EOL starts an empty editor line that is not a diff line.
  const lines =
    documentLines[documentLines.length - 1] === "" ? documentLines.slice(0, -1) : documentLines;
  const edits: LineEdit[] = [];
  let failed = 0;
  let from = 0;
  for (const hunk of patch.hunks) {
    if (hunk.oldLines.length === 0 && hunk.newLines.length === 0) continue;
    const at = locate(lines, hunk, from);
    if (at < 0 || (hunk.oldNoNewline && lines.length !== documentLines.length)) {
      failed += 1;
      continue;
    }
    // At a marked EOF replace through the last editor line. An old-only
    // marker leaves a terminated new side, even if only context survives.
    const end = hunk.newNoNewline ? documentLines.length : at + hunk.oldLines.length;
    const replacement = [...hunk.newLines];
    if (hunk.oldNoNewline && !hunk.newNoNewline) replacement.push("");
    edits.push({ start: at, end, lines: replacement });
    from = end;
  }
  // An empty document has no ending to preserve. Git terminates additions
  // unless marked, while bare clipboard patches historically omit the EOL.
  const last = edits[edits.length - 1];
  if (patch.gitIndex && lines.length === 0 && last?.end === 0) last.lines.push("");
  return { edits, failed };
}

/** Convert ordered line edits to VS Code range coordinates and replacement text. */
export function documentEdits(
  lines: readonly string[],
  edits: readonly LineEdit[],
  eol: string,
): { range: [number, number, number, number]; text: string }[] {
  // A deletion at EOF can consume the preceding newline. Combine touching
  // edits first so that newline never belongs to two ranges.
  const groups: LineEdit[] = [];
  for (const edit of edits) {
    const previous = groups[groups.length - 1];
    if (previous && previous.end === edit.start) {
      previous.end = edit.end;
      for (const line of edit.lines) previous.lines.push(line);
    } else {
      groups.push({ ...edit, lines: [...edit.lines] });
    }
  }
  return groups.map(({ start, end, lines: replacement }) => {
    const text = replacement.join(eol);
    if (end < lines.length) {
      const emptyFile = lines.length === 1 && lines[0] === "";
      const suffix = replacement.length > 0 && !emptyFile;
      return { range: [start, 0, end, 0], text: suffix ? text + eol : text };
    }
    const last = lines.length - 1;
    const column = lines[last].length;
    if (start === end) {
      return { range: [last, column, last, column], text: eol + text };
    }
    if (start > 0 && replacement.length === 0) {
      return { range: [start - 1, lines[start - 1].length, last, column], text };
    }
    return { range: [start, 0, last, column], text };
  });
}

/** `text` with the edits applied (for tests and non-editor uses). */
export function applyEdits(
  text: string,
  edits: readonly LineEdit[],
  eol = text.includes("\r\n") ? "\r\n" : "\n",
): string {
  // Use the command's ranges, measuring offsets in the original text so
  // untouched lines keep their own endings even in a mixed document.
  const lines = text.split(/\r?\n/);
  const offsets = [0];
  for (const match of text.matchAll(/\n/g)) offsets.push(match.index + 1);
  const ordered = [...edits].sort((a, b) => a.start - b.start);
  for (const edit of documentEdits(lines, ordered, eol).reverse()) {
    const [start, column, end, lastColumn] = edit.range;
    text =
      text.slice(0, offsets[start] + column) + edit.text + text.slice(offsets[end] + lastColumn);
  }
  return text;
}
