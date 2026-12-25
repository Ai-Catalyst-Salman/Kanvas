import type { NumberFormat } from "./schema";

/**
 * Batch 10: the Sheets formula engine. A bounded tokenizer + recursive-descent
 * parser + evaluator in plain TypeScript: no eval, no new Function, no
 * dynamic code of any kind (CSP stays without 'unsafe-eval').
 *
 * Cells store their raw text; a cell whose text starts with "=" is a formula.
 * Values are computed on demand (render / export) and never written back, so
 * the document keeps the formulas.
 *
 * Supported: numbers, "strings", TRUE / FALSE, A1 / $A$1 references and
 * A1:B9 ranges (case-insensitive), + - * / ^ & (concatenate), unary -, postfix
 * %, comparisons = <> < <= > >=, and SUM, AVERAGE (AVG), MIN, MAX, COUNT,
 * COUNTA, ROUND, ABS, IF, CONCAT (CONCATENATE). Errors: #DIV/0!, #CYCLE!,
 * #REF!, #NAME?, #VALUE!, #ERR!.
 */

export type SheetErrorCode = "#DIV/0!" | "#CYCLE!" | "#REF!" | "#NAME?" | "#VALUE!" | "#ERR!";
export interface SheetError {
  err: SheetErrorCode;
}
export type CellValue = number | string | boolean | SheetError;

export const isError = (v: unknown): v is SheetError => typeof v === "object" && v !== null && "err" in v;
const E = (err: SheetErrorCode): SheetError => ({ err });

/** DoS bounds: long or deep formulas and huge ranges fail with #ERR! instead of freezing the tab. */
export const LIMITS = { formulaChars: 1000, tokens: 400, nodes: 500, depth: 48, rangeCells: 5000, args: 64 } as const;

/**
 * Batch 16: per-evaluation bounds. `refDepth` caps how many formula cells sit
 * on the JS stack at once (a 2,600-cell reference chain used to overflow it);
 * deeper chains are resolved in segments, so their values stay exact.
 * `steps` caps cell reads per evaluation (range amplification) before #ERR!.
 */
export const EVAL_LIMITS = { refDepth: 200, steps: 500_000, resumes: 4096 } as const;

/** Thrown (internally) when a reference chain is deeper than EVAL_LIMITS.refDepth. */
class DeepChain {
  readonly key: number;
  constructor(key: number) {
    this.key = key;
  }
}

// ---------------------------------------------------------------- references

/** "A" -> 0, "Z" -> 25, "AA" -> 26. */
export function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
/** 0 -> "A", 26 -> "AA". */
export function colName(i: number): string {
  let s = "";
  let n = i + 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
export const cellName = (r: number, c: number) => `${colName(c)}${r + 1}`;

interface Ref {
  r: number;
  c: number;
  absR: boolean;
  absC: boolean;
}
const REF_RE = /^(\$?)([A-Za-z]{1,2})(\$?)(\d{1,4})$/;
function parseRef(s: string): Ref | null {
  const m = REF_RE.exec(s);
  if (!m) return null;
  return { absC: !!m[1], c: colIndex(m[2]), absR: !!m[3], r: Number(m[4]) - 1 };
}
const refText = (x: Ref) => `${x.absC ? "$" : ""}${colName(x.c)}${x.absR ? "$" : ""}${x.r + 1}`;

// ---------------------------------------------------------------- tokens

type Tok =
  | { t: "num"; v: number; s: number; e: number }
  | { t: "str"; v: string; s: number; e: number }
  | { t: "ref"; v: string; s: number; e: number }
  | { t: "id"; v: string; s: number; e: number }
  | { t: "err"; v: SheetErrorCode; s: number; e: number }
  | { t: "op"; v: string; s: number; e: number };

class ParseError extends Error {}

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const push = (tok: Tok) => {
    out.push(tok);
    if (out.length > LIMITS.tokens) throw new ParseError("too many tokens");
  };
  while (i < src.length) {
    const ch = src[i];
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i++;
      continue;
    }
    const s = i;
    if (/[0-9.]/.test(ch)) {
      const m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(src.slice(i));
      if (!m) throw new ParseError("bad number");
      i += m[0].length;
      push({ t: "num", v: Number(m[0]), s, e: i });
      continue;
    }
    if (ch === '"') {
      let v = "";
      i++;
      for (;;) {
        if (i >= src.length) throw new ParseError("unterminated string");
        if (src[i] === '"') {
          if (src[i + 1] === '"') {
            v += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        v += src[i++];
      }
      push({ t: "str", v, s, e: i });
      continue;
    }
    if (ch === "#") {
      const m = /^#(DIV\/0!|CYCLE!|REF!|NAME\?|VALUE!|ERR!)/i.exec(src.slice(i));
      if (!m) throw new ParseError("bad error literal");
      i += m[0].length;
      push({ t: "err", v: m[0].toUpperCase() as SheetErrorCode, s, e: i });
      continue;
    }
    if (/[A-Za-z$_]/.test(ch)) {
      const m = /^\$?[A-Za-z_][A-Za-z0-9_.]*\$?\d*/.exec(src.slice(i));
      const word = m![0];
      i += word.length;
      if (REF_RE.test(word)) push({ t: "ref", v: word, s, e: i });
      else if (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(word)) push({ t: "id", v: word.toUpperCase(), s, e: i });
      else throw new ParseError("bad reference");
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === "<>" || two === "<=" || two === ">=") {
      i += 2;
      push({ t: "op", v: two, s, e: i });
      continue;
    }
    if ("+-*/^&%=<>(),:".includes(ch)) {
      i++;
      push({ t: "op", v: ch, s, e: i });
      continue;
    }
    throw new ParseError(`unexpected ${ch}`);
  }
  return out;
}

// ---------------------------------------------------------------- AST

export type Node =
  | { k: "num"; v: number }
  | { k: "str"; v: string }
  | { k: "bool"; v: boolean }
  | { k: "err"; v: SheetErrorCode }
  | { k: "ref"; ref: Ref }
  | { k: "range"; a: Ref; b: Ref }
  | { k: "neg"; x: Node }
  | { k: "pct"; x: Node }
  | { k: "bin"; op: string; a: Node; b: Node }
  | { k: "call"; name: string; args: Node[] };

/** Parse a formula body (without the leading "="). Throws ParseError on bad input or when a bound is exceeded. */
export function parseFormula(body: string): Node {
  if (body.length > LIMITS.formulaChars) throw new ParseError("formula too long");
  const toks = tokenize(body);
  let p = 0;
  let nodes = 0;
  const node = <T extends Node>(n: T): T => {
    if (++nodes > LIMITS.nodes) throw new ParseError("formula too large");
    return n;
  };
  const peek = () => toks[p];
  const isOp = (v: string) => peek()?.t === "op" && peek()!.v === v;
  const expect = (v: string) => {
    if (!isOp(v)) throw new ParseError(`expected ${v}`);
    p++;
  };
  const guard = (d: number) => {
    if (d > LIMITS.depth) throw new ParseError("formula too deep");
  };

  function comparison(d: number): Node {
    guard(d);
    let a = concat(d + 1);
    while (peek()?.t === "op" && ["=", "<>", "<", "<=", ">", ">="].includes(String(peek()!.v))) {
      const op = toks[p++].v as string;
      a = node({ k: "bin", op, a, b: concat(d + 1) });
    }
    return a;
  }
  function concat(d: number): Node {
    guard(d);
    let a = additive(d + 1);
    while (isOp("&")) {
      p++;
      a = node({ k: "bin", op: "&", a, b: additive(d + 1) });
    }
    return a;
  }
  function additive(d: number): Node {
    guard(d);
    let a = term(d + 1);
    while (isOp("+") || isOp("-")) {
      const op = toks[p++].v as string;
      a = node({ k: "bin", op, a, b: term(d + 1) });
    }
    return a;
  }
  function term(d: number): Node {
    guard(d);
    let a = power(d + 1);
    while (isOp("*") || isOp("/")) {
      const op = toks[p++].v as string;
      a = node({ k: "bin", op, a, b: power(d + 1) });
    }
    return a;
  }
  function power(d: number): Node {
    guard(d);
    const a = unary(d + 1);
    if (isOp("^")) {
      p++;
      return node({ k: "bin", op: "^", a, b: power(d + 1) });
    }
    return a;
  }
  function unary(d: number): Node {
    guard(d);
    if (isOp("-")) {
      p++;
      return node({ k: "neg", x: unary(d + 1) });
    }
    if (isOp("+")) {
      p++;
      return unary(d + 1);
    }
    return postfix(d + 1);
  }
  function postfix(d: number): Node {
    let x = primary(d + 1);
    while (isOp("%")) {
      p++;
      x = node({ k: "pct", x });
    }
    return x;
  }
  function primary(d: number): Node {
    guard(d);
    const tk = toks[p++];
    if (!tk) throw new ParseError("unexpected end");
    switch (tk.t) {
      case "num":
        return node({ k: "num", v: tk.v });
      case "str":
        return node({ k: "str", v: tk.v });
      case "err":
        return node({ k: "err", v: tk.v });
      case "ref": {
        const a = parseRef(tk.v)!;
        if (isOp(":")) {
          p++;
          const nb = toks[p++];
          if (!nb || nb.t !== "ref") throw new ParseError("bad range");
          return node({ k: "range", a, b: parseRef(nb.v)! });
        }
        return node({ k: "ref", ref: a });
      }
      case "id": {
        if (isOp("(")) {
          p++;
          const args: Node[] = [];
          if (!isOp(")")) {
            for (;;) {
              args.push(comparison(d + 1));
              if (args.length > LIMITS.args) throw new ParseError("too many arguments");
              if (isOp(",")) {
                p++;
                continue;
              }
              break;
            }
          }
          expect(")");
          return node({ k: "call", name: tk.v, args });
        }
        if (tk.v === "TRUE" || tk.v === "FALSE") return node({ k: "bool", v: tk.v === "TRUE" });
        return node({ k: "err", v: "#NAME?" });
      }
      case "op":
        if (tk.v === "(") {
          const x = comparison(d + 1);
          expect(")");
          return x;
        }
        throw new ParseError(`unexpected ${tk.v}`);
    }
  }

  const root = comparison(0);
  if (p !== toks.length) throw new ParseError("trailing input");
  return root;
}

// ---------------------------------------------------------------- literals

/** A typed (non-formula) cell: numbers accept ₹ / $ / thousands separators / %. */
export function literalValue(raw: string): CellValue {
  const t = raw.trim();
  if (!t) return "";
  if (/^(true|false)$/i.test(t)) return /^true$/i.test(t);
  const m = /^(-)?\s*[₹$€£]?\s*(-)?([0-9][0-9,]*\.?[0-9]*|\.[0-9]+)\s*(%)?$/.exec(t);
  if (m && (!m[3].includes(",") || /^[0-9]{1,3}(,[0-9]{2,3})*(\.[0-9]*)?$/.test(m[3]))) {
    let n = Number(m[3].replace(/,/g, ""));
    if (!Number.isFinite(n)) return t;
    if (m[1] || m[2]) n = -n;
    return m[4] ? n / 100 : n;
  }
  return t;
}

// ---------------------------------------------------------------- evaluation

export interface SheetEval {
  value(r: number, c: number): CellValue;
  rows: number;
  cols: number;
}

const toNum = (v: CellValue): number | SheetError => {
  if (isError(v)) return v;
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v === "") return 0;
  const n = literalValue(v);
  return typeof n === "number" ? n : E("#VALUE!");
};
const toText = (v: CellValue): string | SheetError => (isError(v) ? v : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : typeof v === "number" ? numberText(v) : v);
const truthy = (v: CellValue): boolean | SheetError => {
  if (isError(v)) return v;
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (v === "") return false;
  if (/^(true|false)$/i.test(v)) return /^true$/i.test(v);
  return E("#VALUE!");
};
/** Shortest plain rendering of a number (floating noise such as 0.30000000000000004 removed). */
export function numberText(n: number): string {
  if (!Number.isFinite(n)) return "#VALUE!";
  return String(Math.round(n * 1e10) / 1e10);
}

/**
 * Evaluate a grid of raw cell texts. Values are computed lazily and memoized;
 * a cell that (directly or indirectly) refers to itself is #CYCLE!.
 */
export function evaluateSheet(cells: readonly (readonly string[])[]): SheetEval {
  const rows = cells.length;
  const cols = cells[0]?.length ?? 0;
  const memo = new Map<number, CellValue>();
  const visiting = new Set<number>();
  const asts = new Map<number, Node | null>();
  // Batch 16: one shared result per identical range (=SUM(A1:M100) in 1,000 cells read it once).
  const ranges = new Map<string, CellValue[]>();
  const rangeNumbers = new Map<string, number[] | SheetError>();
  let depth = 0;
  let steps = 0;
  let cycleHits = 0;

  const cellValue = (r: number, c: number): CellValue => {
    if (r < 0 || c < 0 || r >= rows || c >= cols) return E("#REF!");
    const key = r * 4096 + c;
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    if (++steps > EVAL_LIMITS.steps) return E("#ERR!");
    if (visiting.has(key)) {
      cycleHits++;
      return E("#CYCLE!");
    }
    const raw = cells[r][c] ?? "";
    if (!raw.startsWith("=")) {
      const v = literalValue(raw);
      memo.set(key, v);
      return v;
    }
    if (depth >= EVAL_LIMITS.refDepth) throw new DeepChain(key);
    depth++;
    visiting.add(key);
    let v: CellValue;
    try {
      let ast = asts.get(key);
      if (ast === undefined) {
        try {
          ast = parseFormula(raw.slice(1));
        } catch {
          ast = null;
        }
        asts.set(key, ast);
      }
      v = ast ? evalNode(ast) : E("#ERR!");
      // A bare range ("=A1:A3") shows its first cell.
    } finally {
      visiting.delete(key);
      depth--;
    }
    // Anything that touched a cycle on the way is itself part of it (or depends on it).
    memo.set(key, v);
    return v;
  };

  const rangeValues = (a: Ref, b: Ref): CellValue[] | SheetError => {
    const r0 = Math.min(a.r, b.r);
    const r1 = Math.max(a.r, b.r);
    const c0 = Math.min(a.c, b.c);
    const c1 = Math.max(a.c, b.c);
    if ((r1 - r0 + 1) * (c1 - c0 + 1) > LIMITS.rangeCells) return E("#ERR!");
    if (r1 >= rows || c1 >= cols) return E("#REF!");
    const rk = `${r0},${c0},${r1},${c1}`;
    const cached = ranges.get(rk);
    if (cached) return cached;
    // Every uncached range read is charged in full, memo hits included.
    steps += (r1 - r0 + 1) * (c1 - c0 + 1);
    if (steps > EVAL_LIMITS.steps) return E("#ERR!");
    const cyclesBefore = cycleHits;
    const out: CellValue[] = [];
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push(cellValue(r, c));
    if (steps > EVAL_LIMITS.steps) return E("#ERR!");
    // Only cycle-free reads are shared: a #CYCLE! seen mid-evaluation is specific to that stack.
    if (cycleHits === cyclesBefore) ranges.set(rk, out);
    return out;
  };

  /** Flatten function arguments: ranges expand to their cells (flagged so COUNT / SUM skip text in ranges). */
  const flatArgs = (args: Node[]): { v: CellValue; fromRange: boolean }[] | SheetError => {
    const out: { v: CellValue; fromRange: boolean }[] = [];
    for (const a of args) {
      if (a.k === "range") {
        const vs = rangeValues(a.a, a.b);
        if (isError(vs)) return vs;
        for (const v of vs) out.push({ v, fromRange: true });
      } else if (a.k === "ref") out.push({ v: cellValue(a.ref.r, a.ref.c), fromRange: true });
      else out.push({ v: evalNode(a), fromRange: false });
    }
    return out;
  };

  const numbersOf = (args: Node[]): number[] | SheetError => {
    // Batch 16: SUM / AVERAGE / MIN / MAX over one shared range reuse its numbers (no per-cell re-flattening).
    const one = args.length === 1 && args[0].k === "range" ? args[0] : null;
    const rk = one ? `${Math.min(one.a.r, one.b.r)},${Math.min(one.a.c, one.b.c)},${Math.max(one.a.r, one.b.r)},${Math.max(one.a.c, one.b.c)}` : "";
    if (one) {
      const hit = rangeNumbers.get(rk);
      if (hit) return hit;
    }
    const ns = numbersOfUncached(args);
    if (one && ranges.has(rk)) rangeNumbers.set(rk, ns);
    return ns;
  };

  const numbersOfUncached = (args: Node[]): number[] | SheetError => {
    const flat = flatArgs(args);
    if (isError(flat)) return flat;
    const ns: number[] = [];
    for (const { v, fromRange } of flat) {
      if (isError(v)) return v;
      if (typeof v === "number") ns.push(v);
      else if (fromRange) continue; // text / blanks / booleans inside ranges are ignored (spreadsheet rule)
      else {
        const n = toNum(v);
        if (isError(n)) return n;
        ns.push(n);
      }
    }
    return ns;
  };

  function call(name: string, args: Node[]): CellValue {
    switch (name) {
      case "SUM": {
        const ns = numbersOf(args);
        return isError(ns) ? ns : ns.reduce((a, b) => a + b, 0);
      }
      case "AVERAGE":
      case "AVG": {
        const ns = numbersOf(args);
        if (isError(ns)) return ns;
        return ns.length ? ns.reduce((a, b) => a + b, 0) / ns.length : E("#DIV/0!");
      }
      case "MIN":
      case "MAX": {
        const ns = numbersOf(args);
        if (isError(ns)) return ns;
        if (!ns.length) return 0;
        return name === "MIN" ? Math.min(...ns) : Math.max(...ns);
      }
      case "COUNT": {
        const flat = flatArgs(args);
        if (isError(flat)) return flat;
        return flat.filter(({ v, fromRange }) => typeof v === "number" || (!fromRange && !isError(v) && typeof toNum(v) === "number")).length;
      }
      case "COUNTA": {
        const flat = flatArgs(args);
        if (isError(flat)) return flat;
        return flat.filter(({ v }) => v !== "").length;
      }
      case "ROUND": {
        if (args.length < 1 || args.length > 2) return E("#VALUE!");
        const x = toNum(evalNode(args[0]));
        const d = args[1] ? toNum(evalNode(args[1])) : 0;
        if (isError(x)) return x;
        if (isError(d)) return d;
        const k = 10 ** Math.max(-10, Math.min(10, Math.trunc(d)));
        return Math.sign(x) * (Math.round(Math.abs(x) * k + 1e-9) / k);
      }
      case "ABS": {
        if (args.length !== 1) return E("#VALUE!");
        const x = toNum(evalNode(args[0]));
        return isError(x) ? x : Math.abs(x);
      }
      case "IF": {
        if (args.length < 2 || args.length > 3) return E("#VALUE!");
        const t = truthy(evalNode(args[0]));
        if (isError(t)) return t;
        return t ? evalNode(args[1]) : args[2] ? evalNode(args[2]) : false;
      }
      case "CONCAT":
      case "CONCATENATE": {
        const flat = flatArgs(args);
        if (isError(flat)) return flat;
        let s = "";
        for (const { v } of flat) {
          const t = toText(v);
          if (isError(t)) return t;
          s += t;
          if (s.length > 5000) return E("#VALUE!");
        }
        return s;
      }
      default:
        return E("#NAME?");
    }
  }

  function evalNode(n: Node): CellValue {
    switch (n.k) {
      case "num":
        return n.v;
      case "str":
        return n.v;
      case "bool":
        return n.v;
      case "err":
        return E(n.v);
      case "ref":
        return cellValue(n.ref.r, n.ref.c);
      case "range": {
        const vs = rangeValues(n.a, n.b);
        return isError(vs) ? vs : (vs[0] ?? "");
      }
      case "neg": {
        const x = toNum(evalNode(n.x));
        return isError(x) ? x : -x;
      }
      case "pct": {
        const x = toNum(evalNode(n.x));
        return isError(x) ? x : x / 100;
      }
      case "call":
        return call(n.name, n.args);
      case "bin": {
        const a = evalNode(n.a);
        const b = evalNode(n.b);
        if (isError(a)) return a;
        if (isError(b)) return b;
        if (n.op === "&") {
          const s = `${toText(a)}${toText(b)}`;
          return s.length > 5000 ? E("#VALUE!") : s;
        }
        if (["=", "<>", "<", "<=", ">", ">="].includes(n.op)) {
          const na = typeof a === "number" ? a : typeof a === "string" && a !== "" ? literalValue(a) : a === "" ? 0 : a;
          const nb = typeof b === "number" ? b : typeof b === "string" && b !== "" ? literalValue(b) : b === "" ? 0 : b;
          let cmp: number;
          if (typeof na === "number" && typeof nb === "number") cmp = na - nb;
          else {
            const sa = String(toText(a)).toLowerCase();
            const sb = String(toText(b)).toLowerCase();
            cmp = sa < sb ? -1 : sa > sb ? 1 : 0;
          }
          switch (n.op) {
            case "=":
              return cmp === 0;
            case "<>":
              return cmp !== 0;
            case "<":
              return cmp < 0;
            case "<=":
              return cmp <= 0;
            case ">":
              return cmp > 0;
            default:
              return cmp >= 0;
          }
        }
        const x = toNum(a);
        const y = toNum(b);
        if (isError(x)) return x;
        if (isError(y)) return y;
        switch (n.op) {
          case "+":
            return x + y;
          case "-":
            return x - y;
          case "*":
            return x * y;
          case "/":
            return y === 0 ? E("#DIV/0!") : x / y;
          case "^": {
            const r = x ** y;
            return Number.isFinite(r) ? r : E("#VALUE!");
          }
        }
        return E("#ERR!");
      }
    }
  }

  /**
   * Batch 16: never recurse past refDepth formula cells. When a chain is deeper,
   * the cell where it stopped is evaluated first (on a fresh stack) and the
   * outer cell is retried: same values, bounded stack, no RangeError.
   */
  const value = (r: number, c: number): CellValue => {
    const pending: [number, number][] = [[r, c]];
    let resumes = 0;
    while (pending.length) {
      const [pr, pc] = pending[pending.length - 1];
      try {
        cellValue(pr, pc);
        pending.pop();
      } catch (e) {
        depth = 0;
        visiting.clear();
        // Every pending cell depends on the failing chain: settle them all at once (memoized, so no re-walks).
        const settle = (err: SheetError) => {
          for (const [a, b] of pending) memo.set(a * 4096 + b, err);
          return err;
        };
        if (!(e instanceof DeepChain) || ++resumes > EVAL_LIMITS.resumes) return settle(E("#ERR!"));
        // A chain longer than refDepth that comes back to a cell still pending is a cycle.
        if (pending.some(([a, b]) => a * 4096 + b === e.key)) return settle(E("#CYCLE!"));
        pending.push([Math.floor(e.key / 4096), e.key % 4096]);
      }
    }
    return cellValue(r, c);
  };

  return { value, rows, cols };
}

/** One-off evaluation of a formula against a grid (tests, the formula bar preview). */
export function evaluateFormula(formula: string, cells: readonly (readonly string[])[] = [[""]]): CellValue {
  const grid = cells.map((r) => [...r]);
  grid.push([formula.startsWith("=") ? formula : `=${formula}`, ...Array(Math.max(0, (grid[0]?.length ?? 1) - 1)).fill("")]);
  return evaluateSheet(grid).value(grid.length - 1, 0);
}

// ---------------------------------------------------------------- display formats

/** Indian digit grouping: 125000 -> "1,25,000". */
export function groupIndian(intDigits: string): string {
  if (intDigits.length <= 3) return intDigits;
  const last3 = intDigits.slice(-3);
  const rest = intDigits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${rest},${last3}`;
}
const groupWestern = (intDigits: string) => intDigits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

function fixed(n: number, decimals: number, group: (s: string) => string): string {
  const neg = n < 0;
  const [i, f] = Math.abs(n).toFixed(decimals).split(".");
  return `${neg ? "-" : ""}${group(i)}${f ? `.${f}` : ""}`;
}

/** Excel serial day (1900 system) or ISO text -> DD-MM-YYYY. */
function formatDate(v: CellValue): string {
  if (typeof v === "number" && Number.isFinite(v)) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
    return `${String(d.getUTCDate()).padStart(2, "0")}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${d.getUTCFullYear()}`;
  }
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim()) : null;
  return m ? `${m[3]}-${m[2]}-${m[1]}` : String(toText(v));
}

/** How a value is shown in a cell (canvas, SVG / PDF / PPTX exports). Errors show their code. */
export function formatValue(v: CellValue, format: NumberFormat = "plain"): string {
  if (isError(v)) return v.err;
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (format === "date") return formatDate(v);
  if (typeof v !== "number") return v;
  switch (format) {
    case "number":
      return fixed(v, 2, groupWestern);
    case "integer":
      return fixed(Math.round(v), 0, groupWestern);
    case "percent":
      return `${numberText(Math.round(v * 10000) / 100)}%`;
    case "currency_inr": {
      const s = fixed(v, 2, groupIndian);
      return s.startsWith("-") ? `-₹${s.slice(1)}` : `₹${s}`;
    }
    case "currency_usd": {
      const s = fixed(v, 2, groupWestern);
      return s.startsWith("-") ? `-$${s.slice(1)}` : `$${s}`;
    }
    case "compact": {
      const a = Math.abs(v);
      const [d, suf] = a >= 1e9 ? [1e9, "B"] : a >= 1e6 ? [1e6, "M"] : a >= 1e3 ? [1e3, "K"] : [1, ""];
      return `${numberText(Math.round((v / d) * 10) / 10)}${suf}`;
    }
    default:
      return numberText(v);
  }
}

/** Display grid for a Sheet: evaluated + formatted text per cell. */
export function sheetDisplay(cells: readonly (readonly { text: string; format?: NumberFormat }[])[]): string[][] {
  const ev = evaluateSheet(cells.map((r) => r.map((c) => c.text)));
  return cells.map((row, r) => row.map((cell, c) => (cell.text.startsWith("=") || cell.format ? formatValue(ev.value(r, c), cell.format) : cell.text)));
}

// ---------------------------------------------------------------- reference shifting

/**
 * Rewrite references after inserting (delta 1) or deleting (delta -1) the
 * row / column at 0-based index `at`, like a spreadsheet: references after it
 * move, ranges spanning it grow or shrink, references to a deleted cell
 * become #REF!. Text inside "strings" is untouched. Unparseable formulas are
 * returned unchanged.
 */
export function shiftFormula(text: string, axis: "row" | "col", at: number, delta: 1 | -1): string {
  if (!text.startsWith("=")) return text;
  const body = text.slice(1);
  let toks: Tok[];
  try {
    toks = tokenize(body);
  } catch {
    return text;
  }
  const key = axis === "row" ? "r" : "c";
  const moveOne = (x: Ref): Ref | null => {
    const v = x[key];
    if (delta === 1) return v >= at ? { ...x, [key]: v + 1 } : x;
    if (v === at) return null;
    return v > at ? { ...x, [key]: v - 1 } : x;
  };
  let out = "";
  let last = 0;
  for (let i = 0; i < toks.length; i++) {
    const tk = toks[i];
    if (tk.t !== "ref") continue;
    const isRange = toks[i + 1]?.t === "op" && toks[i + 1].v === ":" && toks[i + 2]?.t === "ref";
    if (isRange) {
      const a = parseRef(tk.v)!;
      const bTok = toks[i + 2];
      const b = parseRef(String(bTok.v))!;
      let lo = Math.min(a[key], b[key]);
      let hi = Math.max(a[key], b[key]);
      if (delta === 1) {
        if (lo >= at) lo++;
        if (hi >= at) hi++;
      } else {
        if (lo > at) lo--;
        if (hi >= at) hi--;
      }
      const repl = hi < lo ? "#REF!" : `${refText({ ...a, [key]: a[key] <= b[key] ? lo : hi })}:${refText({ ...b, [key]: a[key] <= b[key] ? hi : lo })}`;
      out += body.slice(last, tk.s) + repl;
      last = bTok.e;
      i += 2;
    } else {
      const m = moveOne(parseRef(tk.v)!);
      out += body.slice(last, tk.s) + (m ? refText(m) : "#REF!");
      last = tk.e;
    }
  }
  return `=${out}${body.slice(last)}`;
}

/** Rewrite every reference of a formula; `fn` returns the new reference or null (#REF!). Ranges map both corners. */
function rewriteRefs(text: string, fn: (x: Ref) => Ref | null): string {
  if (!text.startsWith("=")) return text;
  const body = text.slice(1);
  let toks: Tok[];
  try {
    toks = tokenize(body);
  } catch {
    return text;
  }
  let out = "";
  let last = 0;
  for (let i = 0; i < toks.length; i++) {
    const tk = toks[i];
    if (tk.t !== "ref") continue;
    const isRange = toks[i + 1]?.t === "op" && toks[i + 1].v === ":" && toks[i + 2]?.t === "ref";
    if (isRange) {
      const bTok = toks[i + 2];
      const a = fn(parseRef(String(tk.v))!);
      const b = fn(parseRef(String(bTok.v))!);
      out += body.slice(last, tk.s) + (a && b ? `${refText(a)}:${refText(b)}` : "#REF!");
      last = bTok.e;
      i += 2;
    } else {
      const m = fn(parseRef(String(tk.v))!);
      out += body.slice(last, tk.s) + (m ? refText(m) : "#REF!");
      last = tk.e;
    }
  }
  return `=${out}${body.slice(last)}`;
}

/** References follow moved rows / columns: `order[newIndex] = oldIndex` (row / column reorder). */
export function remapFormula(text: string, axis: "row" | "col", order: readonly number[]): string {
  const key = axis === "row" ? "r" : "c";
  const where = new Map(order.map((old, i) => [old, i]));
  return rewriteRefs(text, (x) => {
    const n = where.get(x[key]);
    return n === undefined ? x : { ...x, [key]: n };
  });
}

/** Copy semantics (sort, fill): relative references move by (dr, dc); absolute ones stay. Off-grid = #REF!. */
export function offsetFormula(text: string, dr: number, dc: number): string {
  return rewriteRefs(text, (x) => {
    const r = x.absR ? x.r : x.r + dr;
    const c = x.absC ? x.c : x.c + dc;
    return r < 0 || c < 0 || r > 9998 || c > 675 ? null : { ...x, r, c };
  });
}

/** Shift every formula of a grid (Sheet row / column insert or delete). */
export function shiftGrid<T extends { text: string }>(cells: T[][], axis: "row" | "col", at: number, delta: 1 | -1): T[][] {
  return cells.map((row) => row.map((c) => (c.text.startsWith("=") ? { ...c, text: shiftFormula(c.text, axis, at, delta) } : c)));
}

// ---------------------------------------------------------------- CSV

/** Characters that make spreadsheet apps treat a CSV cell as a formula (DDE / CSV injection). */
// Batch 16: also after leading whitespace / control characters ("  =cmd|…", "\n=HYPERLINK(…)"), which some
// importers trim, and the full-width ＝ ＋ － ＠ forms.
const INJECTION = /^[\s\u0000-\u001f]*[=+\-@\uff1d\uff0b\uff0d\uff20]|^[\t\r\n]/;

/** Neutralize a cell for CSV export: a leading ' stops Excel / Sheets / LibreOffice evaluating it. */
export function neutralizeCsvCell(s: string): string {
  return INJECTION.test(s) ? `'${s}` : s;
}

/** RFC 4180 CSV; `guard` (default on) neutralizes formula-looking cells. */
export function toCsv(grid: readonly (readonly string[])[], opts: { guard?: boolean } = {}): string {
  const guard = opts.guard ?? true;
  return grid
    .map((row) =>
      row
        .map((raw) => {
          const s = guard ? neutralizeCsvCell(raw) : raw;
          return /[",\n\r]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
        })
        .join(","),
    )
    .join("\r\n");
}

/** Numbers as plain values (no grouping / currency) so an exported CSV re-imports cleanly. */
export function sheetValuesForCsv(cells: readonly (readonly { text: string }[])[]): string[][] {
  const ev = evaluateSheet(cells.map((r) => r.map((c) => c.text)));
  return cells.map((row, r) => row.map((cell, c) => (cell.text.startsWith("=") ? (() => {
    const v = ev.value(r, c);
    return isError(v) ? v.err : typeof v === "number" ? numberText(v) : String(toText(v));
  })() : cell.text)));
}
