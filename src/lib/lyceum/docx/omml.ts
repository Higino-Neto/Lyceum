import { attr, child, children, descendants, escapeHtml, val } from "./xml";

/**
 * Office Math (OMML) → MathML Core. Covers every OMML construct Word's
 * equation editor produces; unknown elements degrade to their children so no
 * text is lost.
 */

const MATHML_NS = "http://www.w3.org/1998/Math/MathML";

/** Combining accents (as OMML stores them) → spacing characters MathML wants. */
const ACCENTS: Record<string, string> = {
  "̀": "`", "́": "´", "̂": "^", "̃": "~", "̄": "¯", "̅": "‾",
  "̆": "˘", "̇": "˙", "̈": "¨", "̊": "˚", "̌": "ˇ", "⃗": "→",
  "⃖": "←", "⃡": "↔", "⃐": "↼", "⃑": "⇀", "̿": "‗",
};

const OPERATOR = /[+\-−±∓×÷·∙∘=≠≈≡≤≥<>≪≫∝∼≅∈∉∋⊂⊃⊆⊇∩∪∧∨¬→←↔⇒⇐⇔↦∀∃∄∂∇∑∏∐∫∬∭∮∴∵…⋯⋮⋱!?,;:()[\]{}|‖/\\%'′″‴⟨⟩⌈⌉⌊⌋*^_~&@#]/;

function wrap(tag: string, content: string, attributes = ""): string {
  return `<${tag}${attributes}>${content}</${tag}>`;
}

function asRow(parts: string[]): string {
  return parts.length === 1 ? parts[0]! : wrap("mrow", parts.join(""));
}

interface RunStyle {
  normal: boolean;
  variant?: string;
}

function runStyle(run: Element): RunStyle {
  const rPr = child(run, "rPr");
  const normal = Boolean(child(rPr, "nor"));
  const style = val(rPr, "sty");
  const script = val(rPr, "scr");
  let variant: string | undefined;
  if (script === "double-struck") variant = "double-struck";
  else if (script === "fraktur") variant = style === "b" ? "bold-fraktur" : "fraktur";
  else if (script === "script") variant = style === "b" ? "bold-script" : "script";
  else if (script === "sans-serif") variant = style === "b" ? "bold-sans-serif" : style === "i" ? "sans-serif-italic" : "sans-serif";
  else if (script === "monospace") variant = "monospace";
  else if (style === "p") variant = "normal";
  else if (style === "b") variant = "bold";
  else if (style === "bi") variant = "bold-italic";
  return { normal, variant };
}

/** Splits math text into identifiers, numbers and operators like Word does. */
function tokenize(text: string, style: RunStyle): string[] {
  if (style.normal) return [wrap("mtext", escapeHtml(text))];
  const tokens: string[] = [];
  const variant = style.variant ? ` mathvariant="${style.variant}"` : "";
  const pattern = /(\d+(?:[.,]\d+)*)|(\s+)|(.)/gsu;
  let match: RegExpExecArray | null;
  let letters = "";
  const flushLetters = () => {
    if (!letters) return;
    // Upright multi-letter runs (sty="p") read as one name: "sin", "max", "km".
    if (style.variant === "normal" && [...letters].length > 1) {
      tokens.push(wrap("mi", escapeHtml(letters)));
    } else {
      for (const letter of letters) tokens.push(wrap("mi", escapeHtml(letter), variant));
    }
    letters = "";
  };
  while ((match = pattern.exec(text))) {
    if (match[1]) {
      flushLetters();
      tokens.push(wrap("mn", escapeHtml(match[1]), style.variant && style.variant !== "normal" ? variant : ""));
    } else if (match[2]) {
      flushLetters();
      // Spaces in OMML are visible gaps.
      tokens.push(`<mspace width="${(match[2].length * 0.25).toFixed(2)}em"/>`);
    } else if (match[3]) {
      const character = match[3];
      if (OPERATOR.test(character) || /[←-⋿⨀-⫿]/u.test(character)) {
        flushLetters();
        tokens.push(wrap("mo", escapeHtml(character)));
      } else {
        letters += character;
      }
    }
  }
  flushLetters();
  return tokens;
}

function textOf(element: Element | undefined): string {
  if (!element) return "";
  return descendants(element, "t").map((node) => node.textContent ?? "").join("");
}

function convertChildren(element: Element | undefined): string[] {
  if (!element) return [];
  const parts: string[] = [];
  for (const node of children(element)) {
    const converted = convertNode(node);
    if (converted) parts.push(converted);
  }
  return parts;
}

/** Converts an argument container (m:e, m:num, m:sub...) to one MathML element. */
function argument(element: Element | undefined): string {
  const parts = convertChildren(element);
  if (parts.length === 0) return "<mrow></mrow>";
  return asRow(parts);
}

function prop(element: Element, propsName: string, name: string): string | undefined {
  return val(child(element, propsName), name);
}

function hidden(element: Element, propsName: string, name: string): boolean {
  const node = child(child(element, propsName), name);
  if (!node) return false;
  const value = attr(node, "val");
  return value === undefined || value === "1" || value === "on" || value === "true";
}

function operator(text: string, extra = ""): string {
  return wrap("mo", escapeHtml(text), extra);
}

function convertNode(node: Element): string {
  switch (node.localName) {
    case "r": {
      const text = textOf(node);
      if (!text) return "";
      const tokens = tokenize(text, runStyle(node));
      return tokens.join("");
    }
    case "f": {
      const type = prop(node, "fPr", "type");
      const numerator = argument(child(node, "num"));
      const denominator = argument(child(node, "den"));
      if (type === "lin") return wrap("mrow", `${numerator}${operator("/")}${denominator}`);
      if (type === "skw") return wrap("mfrac", numerator + denominator, ' bevelled="true"');
      if (type === "noBar") return wrap("mfrac", numerator + denominator, ' linethickness="0"');
      return wrap("mfrac", numerator + denominator);
    }
    case "sSup":
      return wrap("msup", argument(child(node, "e")) + argument(child(node, "sup")));
    case "sSub":
      return wrap("msub", argument(child(node, "e")) + argument(child(node, "sub")));
    case "sSubSup":
      return wrap("msubsup", argument(child(node, "e")) + argument(child(node, "sub")) + argument(child(node, "sup")));
    case "sPre":
      return wrap("mmultiscripts", `${argument(child(node, "e"))}<mprescripts/>${argument(child(node, "sub"))}${argument(child(node, "sup"))}`);
    case "rad": {
      const base = argument(child(node, "e"));
      const degree = child(node, "deg");
      if (hidden(node, "radPr", "degHide") || !degree || convertChildren(degree).length === 0) return wrap("msqrt", base);
      return wrap("mroot", base + argument(degree));
    }
    case "nary": {
      const symbol = prop(node, "naryPr", "chr") ?? "∫";
      const location = prop(node, "naryPr", "limLoc") ?? (symbol === "∫" || symbol === "∬" || symbol === "∭" || symbol === "∮" ? "subSup" : "undOvr");
      const subHidden = hidden(node, "naryPr", "subHide");
      const supHidden = hidden(node, "naryPr", "supHide");
      const op = operator(symbol, ' largeop="true" movablelimits="false"');
      const sub = argument(child(node, "sub"));
      const sup = argument(child(node, "sup"));
      let head: string;
      if (subHidden && supHidden) head = op;
      else if (location === "undOvr") {
        if (subHidden) head = wrap("mover", op + sup);
        else if (supHidden) head = wrap("munder", op + sub);
        else head = wrap("munderover", op + sub + sup);
      } else if (subHidden) head = wrap("msup", op + sup);
      else if (supHidden) head = wrap("msub", op + sub);
      else head = wrap("msubsup", op + sub + sup);
      return wrap("mrow", head + argument(child(node, "e")));
    }
    case "d": {
      const properties = child(node, "dPr");
      const begin = child(properties, "begChr") ? attr(child(properties, "begChr"), "val") ?? "" : "(";
      const end = child(properties, "endChr") ? attr(child(properties, "endChr"), "val") ?? "" : ")";
      const separator = child(properties, "sepChr") ? attr(child(properties, "sepChr"), "val") ?? "" : "|";
      const items = children(node, "e").map((element) => argument(element));
      const inner = items.join(separator ? operator(separator, ' separator="true"') : "");
      return wrap("mrow", `${begin ? operator(begin, ' fence="true" stretchy="true"') : ""}${inner}${end ? operator(end, ' fence="true" stretchy="true"') : ""}`);
    }
    case "m": {
      const rows = children(node, "mr").map((row) => wrap("mtr", children(row, "e").map((cell) => wrap("mtd", argument(cell))).join("")));
      return wrap("mtable", rows.join(""));
    }
    case "eqArr": {
      const rows = children(node, "e").map((row) => wrap("mtr", wrap("mtd", argument(row))));
      return wrap("mtable", rows.join(""), ' columnalign="left"');
    }
    case "func":
      return wrap("mrow", `${argument(child(node, "fName"))}<mo>⁡</mo>${argument(child(node, "e"))}`);
    case "acc": {
      const raw = prop(node, "accPr", "chr") ?? "̂";
      const accent = ACCENTS[raw] ?? raw;
      return wrap("mover", argument(child(node, "e")) + operator(accent, ' stretchy="true"'), ' accent="true"');
    }
    case "bar": {
      const position = prop(node, "barPr", "pos") ?? "bot";
      return position === "top"
        ? wrap("mover", argument(child(node, "e")) + operator("¯", ' stretchy="true"'), ' accent="true"')
        : wrap("munder", argument(child(node, "e")) + operator("_", ' stretchy="true"'), ' accentunder="true"');
    }
    case "groupChr": {
      const symbol = prop(node, "groupChrPr", "chr") ?? "⏟";
      const position = prop(node, "groupChrPr", "pos") ?? "bot";
      const op = operator(symbol, ' stretchy="true"');
      return position === "top" ? wrap("mover", argument(child(node, "e")) + op) : wrap("munder", argument(child(node, "e")) + op);
    }
    case "limLow":
      return wrap("munder", argument(child(node, "e")) + argument(child(node, "lim")));
    case "limUpp":
      return wrap("mover", argument(child(node, "e")) + argument(child(node, "lim")));
    case "borderBox":
      return wrap("menclose", argument(child(node, "e")), ' notation="box"');
    case "box":
      return argument(child(node, "e"));
    case "phant": {
      const show = prop(node, "phantPr", "show");
      return show === "1" || show === "on" ? argument(child(node, "e")) : wrap("mphantom", argument(child(node, "e")));
    }
    case "oMath":
      return asRow(convertChildren(node));
    case "e":
    case "num":
    case "den":
    case "sub":
    case "sup":
    case "deg":
    case "lim":
    case "fName":
      return argument(node);
    // Properties, control properties and WordprocessingML bookkeeping.
    case "rPr":
    case "ctrlPr":
    case "oMathParaPr":
    case "bookmarkStart":
    case "bookmarkEnd":
    case "proofErr":
      return "";
    default: {
      if (/Pr$/.test(node.localName)) return "";
      const parts = convertChildren(node);
      return parts.length ? asRow(parts) : "";
    }
  }
}

/** Linear text of an equation, used as alttext and for search/word counts. */
export function ommlLinearText(element: Element): string {
  return textOf(element).replace(/\s+/g, " ").trim();
}

export function ommlToMathml(element: Element, display: "inline" | "block"): string {
  const body = element.localName === "oMath" ? convertChildren(element) : [convertNode(element)];
  const alttext = ommlLinearText(element);
  const displayAttribute = display === "block" ? ' display="block"' : "";
  return `<math xmlns="${MATHML_NS}"${displayAttribute}${alttext ? ` alttext="${escapeHtml(alttext)}"` : ""}>${asRow(body.filter(Boolean))}</math>`;
}

/** Justification of an m:oMathPara (left/right/center/centerGroup). */
export function mathParaJustification(element: Element): string | undefined {
  return val(child(element, "oMathParaPr"), "jc");
}
