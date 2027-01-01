# Graphcal Extension for VS Code

> [!WARNING]
> Graphcal is under active development. Expect breaking changes and bugs.

## Apply Changes from Clipboard

The command uses the document's LF or CRLF line endings. In a unified diff,
the no-newline marker applies to the preceding removed line, added line,
or both sides of a context line. Without markers, the command preserves the
existing ending. For an empty file, a Git diff with an index header adds the
final newline unless marked. A bare insertion into an empty file adds no
final newline.

If the web view emits just one ambiguous marker or omits a newline-only
change entirely, the extension cannot recover the missing information.
