import type { EmbeddedFontRef, RenderContext } from "./context";

/**
 * Word obfuscates embedded fonts (ECMA-376 Part 1, 17.8.1): the first 32
 * bytes are XOR-ed with the font key GUID read backwards. Undo it to get the
 * original TrueType/OpenType file.
 */
export function deobfuscateFont(data: Uint8Array, fontKey: string): Uint8Array | null {
  const hex = fontKey.replace(/[{}-]/g, "");
  if (!/^[0-9a-f]{32}$/i.test(hex) || data.length < 32) return null;
  const key = new Uint8Array(16);
  for (let index = 0; index < 16; index += 1) {
    key[index] = Number.parseInt(hex.slice(30 - index * 2, 32 - index * 2), 16);
  }
  const result = new Uint8Array(data);
  for (let index = 0; index < 32; index += 1) result[index] = result[index]! ^ key[index % 16]!;
  return result;
}

function fontKind(data: Uint8Array): { extension: string; mediaType: string } | null {
  const tag = String.fromCharCode(data[0] ?? 0, data[1] ?? 0, data[2] ?? 0, data[3] ?? 0);
  if (tag === "\u0000\u0001\u0000\u0000" || tag === "true") return { extension: "ttf", mediaType: "font/ttf" };
  if (tag === "OTTO") return { extension: "otf", mediaType: "font/otf" };
  return null;
}

/** Adds embedded fonts as resources and returns their @font-face rules. */
export async function embedFonts(ctx: RenderContext, fontTablePart: string | null, refs: EmbeddedFontRef[]): Promise<string[]> {
  if (!fontTablePart || refs.length === 0) return [];
  const relationships = await ctx.opc.relationships(fontTablePart);
  const rules: string[] = [];
  for (const ref of refs) {
    const relationship = relationships.get(ref.relationshipId);
    if (!relationship || relationship.external) continue;
    const raw = await ctx.opc.bytes(relationship.target);
    if (!raw) continue;
    const data = ref.fontKey ? deobfuscateFont(raw, ref.fontKey) : raw;
    const kind = data ? fontKind(data) : null;
    if (!data || !kind) {
      ctx.warnings.add(`Fonte incorporada ilegivel: ${ref.name}.`);
      continue;
    }
    const href = `fonts/docx-font-${String(ctx.stats.embeddedFonts + 1).padStart(2, "0")}.${kind.extension}`;
    ctx.resources.push({ href, mediaType: kind.mediaType, data });
    ctx.stats.embeddedFonts += 1;
    rules.push(`@font-face{font-family:"${ref.name.replace(/"/g, "")}";src:url("../${href}");font-weight:${ref.weight};font-style:${ref.style}}`);
  }
  return rules;
}
