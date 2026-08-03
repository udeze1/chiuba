import { View, Text } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";

// A small, dependency-free renderer for exactly the markdown subset the
// Chiuba legal documents actually use (headings, a metadata line, bold,
// horizontal rules, bullet lists, one simple two-column table, and plain
// paragraphs) — verified against every doc in docs/legal/ before writing
// this. Deliberately not a general-purpose markdown library: the documents
// are fixed, known content, not arbitrary user input, so a precise, tiny
// parser is both sufficient and easier to trust than a new dependency.
//
// This renders content, never rewrites it — every word/sentence in the
// source .md files reaches the screen unchanged. The only "value add" is
// visual: **bold** becomes real bold text, and an unfilled [bracketed
// placeholder] (e.g. "[insert launch date]") is highlighted in the theme's
// warning color so a real placeholder is never mistaken for finished copy.

type Block =
  | { type: "h1"; text: string }
  | { type: "h2"; text: string }
  | { type: "meta"; text: string }
  | { type: "hr" }
  | { type: "list"; items: string[] }
  | { type: "table"; header: [string, string]; rows: [string, string][] }
  | { type: "p"; text: string };

function isTableRow(line: string): boolean {
  return line.trim().startsWith("|") && line.trim().endsWith("|");
}

function isTableSeparator(line: string): boolean {
  return /^\|[\s:-]+\|[\s:-]+\|$/.test(line.trim());
}

function splitTableRow(line: string): [string, string] {
  const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
  return [cells[0] ?? "", cells[1] ?? ""];
}

export function parseLegalMarkdown(markdown: string): Block[] {
  const lines = markdown.split("\n");
  const blocks: Block[] = [];
  let i = 0;
  let paragraphBuffer: string[] = [];
  let listBuffer: string[] = [];

  function flushParagraph() {
    if (paragraphBuffer.length > 0) {
      blocks.push({ type: "p", text: paragraphBuffer.join(" ") });
      paragraphBuffer = [];
    }
  }
  function flushList() {
    if (listBuffer.length > 0) {
      blocks.push({ type: "list", items: listBuffer });
      listBuffer = [];
    }
  }

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed === "") {
      flushParagraph();
      flushList();
      i++;
      continue;
    }
    if (trimmed === "---") {
      flushParagraph();
      flushList();
      blocks.push({ type: "hr" });
      i++;
      continue;
    }
    if (trimmed.startsWith("# ")) {
      flushParagraph();
      flushList();
      blocks.push({ type: "h1", text: trimmed.slice(2) });
      i++;
      continue;
    }
    if (trimmed.startsWith("## ")) {
      flushParagraph();
      flushList();
      blocks.push({ type: "h2", text: trimmed.slice(3) });
      i++;
      continue;
    }
    if (trimmed.startsWith("**Effective Date:**")) {
      flushParagraph();
      flushList();
      blocks.push({ type: "meta", text: trimmed });
      i++;
      continue;
    }
    if (isTableRow(trimmed)) {
      flushParagraph();
      flushList();
      const header = splitTableRow(trimmed);
      i++;
      if (i < lines.length && isTableSeparator(lines[i])) i++;
      const rows: [string, string][] = [];
      while (i < lines.length && isTableRow(lines[i].trim())) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      blocks.push({ type: "table", header, rows });
      continue;
    }
    if (trimmed.startsWith("- ")) {
      flushParagraph();
      listBuffer.push(trimmed.slice(2));
      i++;
      continue;
    }

    paragraphBuffer.push(trimmed);
    i++;
  }
  flushParagraph();
  flushList();
  return blocks;
}

// Splits inline "**bold**" and "[bracketed placeholder]" spans out of a
// plain string into styled Text fragments — reused across paragraph, list,
// and table-cell rendering below.
function InlineText({ text, style, tokens }: { text: string; style: object; tokens: ReturnType<typeof useTheme>["tokens"] }) {
  const parts = text.split(/(\*\*[^*]+\*\*|\[[^\]]+\])/g).filter((p) => p.length > 0);
  return (
    <Text style={style}>
      {parts.map((part, idx) => {
        if (part.startsWith("**") && part.endsWith("**")) {
          return (
            <Text key={idx} style={{ fontWeight: "700" }}>
              {part.slice(2, -2)}
            </Text>
          );
        }
        if (part.startsWith("[") && part.endsWith("]")) {
          return (
            <Text key={idx} style={{ color: tokens.warning, fontStyle: "italic" }}>
              {part}
            </Text>
          );
        }
        return <Text key={idx}>{part}</Text>;
      })}
    </Text>
  );
}

export function LegalMarkdownBody({ content }: { content: string }) {
  const { tokens } = useTheme();
  const blocks = parseLegalMarkdown(content);

  return (
    <View>
      {blocks.map((block, idx) => {
        switch (block.type) {
          case "h1":
            return (
              <Text key={idx} style={[typography.display, { fontSize: 26, color: tokens.primaryDark, marginBottom: 8 }]}>
                {block.text}
              </Text>
            );
          case "h2":
            return (
              <Text key={idx} style={[typography.sectionTitle, { color: tokens.textPrimary, marginTop: 24, marginBottom: 8 }]}>
                {block.text}
              </Text>
            );
          case "meta":
            return (
              <InlineText
                key={idx}
                text={block.text}
                tokens={tokens}
                style={[typography.secondaryBody, { color: tokens.textSecondary, marginBottom: 16 }]}
              />
            );
          case "hr":
            return <View key={idx} style={{ height: 1, backgroundColor: tokens.border, marginVertical: 20 }} />;
          case "list":
            return (
              <View key={idx} style={{ marginBottom: 12 }}>
                {block.items.map((item, i2) => (
                  <View key={i2} style={{ flexDirection: "row", marginBottom: 6 }}>
                    <Text style={[typography.body, { color: tokens.textPrimary, marginRight: 8 }]}>{"•"}</Text>
                    <InlineText text={item} tokens={tokens} style={[typography.body, { color: tokens.textPrimary, flex: 1, lineHeight: 21 }]} />
                  </View>
                ))}
              </View>
            );
          case "table":
            return (
              <View
                key={idx}
                style={{ borderRadius: 16, borderWidth: 1, borderColor: tokens.border, backgroundColor: tokens.card, padding: 4, marginBottom: 16 }}
              >
                {block.rows.map((row, i2) => (
                  <View
                    key={i2}
                    style={{
                      padding: 12,
                      borderBottomWidth: i2 === block.rows.length - 1 ? 0 : 1,
                      borderBottomColor: tokens.border,
                    }}
                  >
                    <InlineText
                      text={row[0]}
                      tokens={tokens}
                      style={[typography.cardTitle, { fontSize: 14, color: tokens.textPrimary, marginBottom: 4 }]}
                    />
                    <InlineText
                      text={row[1]}
                      tokens={tokens}
                      style={[typography.secondaryBody, { color: tokens.textSecondary }]}
                    />
                  </View>
                ))}
              </View>
            );
          case "p":
          default:
            return (
              <InlineText
                key={idx}
                text={block.text}
                tokens={tokens}
                style={[typography.body, { color: tokens.textPrimary, marginBottom: 12, lineHeight: 22 }]}
              />
            );
        }
      })}
    </View>
  );
}
