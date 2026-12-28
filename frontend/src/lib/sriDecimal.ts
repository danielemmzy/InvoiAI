/**
 * Exact decimal arithmetic for the Supplier Reconciliation Intelligence family.
 *
 * The reconciliation boards put financial arithmetic on screen: an advance
 * allocation, a statement line difference, an accepted-delivery estimate. Every
 * one of those numbers is also computed by the service — the screen is only
 * allowed to show what exact arithmetic produces from the values the service
 * returned. Floating point is therefore not an option: `6000 - 3000` is exact,
 * and `0.1 + 0.2` must never render as `0.30000000000000004`.
 *
 * The value is carried as a decimal digit string plus a scale, so it is exact at
 * any precision and needs no language-level big-integer type (this project
 * targets ES2017). No value is ever rounded, and a value that is not an exact
 * decimal string is rejected rather than coerced.
 */

export interface ExactAmount {
  /** Absolute value as decimal digits, without leading zeros. */
  digits: string;
  /** Digits after the decimal point. */
  scale: number;
  negative: boolean;
}

const EXACT_DECIMAL = /^([+-]?)(\d+)(?:\.(\d+))?$/;

function trimLeadingZeros(digits: string): string {
  const trimmed = digits.replace(/^0+/, "");
  return trimmed === "" ? "0" : trimmed;
}

/** Parses an exact decimal string. `null` when the input is not one. */
export function parseExact(value: unknown): ExactAmount | null {
  if (typeof value !== "string") return null;
  const match = EXACT_DECIMAL.exec(value.trim());
  if (!match) return null;
  const [, sign, whole, fraction = ""] = match;
  const digits = trimLeadingZeros(`${whole}${fraction}`);
  return { digits, scale: fraction.length, negative: sign === "-" && digits !== "0" };
}

function padRight(digits: string, by: number): string {
  return by <= 0 ? digits : digits + "0".repeat(by);
}

function addDigits(a: string, b: string): string {
  const length = Math.max(a.length, b.length);
  const left = a.padStart(length, "0");
  const right = b.padStart(length, "0");
  const out: string[] = [];
  let carry = 0;
  for (let i = length - 1; i >= 0; i -= 1) {
    const sum = Number(left[i]) + Number(right[i]) + carry;
    out.unshift(String(sum % 10));
    carry = sum >= 10 ? 1 : 0;
  }
  if (carry > 0) out.unshift(String(carry));
  return trimLeadingZeros(out.join(""));
}

/** `a - b` for non-negative digit strings; the caller guarantees `a >= b`. */
function subtractDigits(a: string, b: string): string {
  const length = Math.max(a.length, b.length);
  const left = a.padStart(length, "0");
  const right = b.padStart(length, "0");
  const out: string[] = [];
  let borrow = 0;
  for (let i = length - 1; i >= 0; i -= 1) {
    let digit = Number(left[i]) - Number(right[i]) - borrow;
    if (digit < 0) {
      digit += 10;
      borrow = 1;
    } else {
      borrow = 0;
    }
    out.unshift(String(digit));
  }
  return trimLeadingZeros(out.join(""));
}

function multiplyDigits(a: string, b: string): string {
  if (a === "0" || b === "0") return "0";
  const result = new Array<number>(a.length + b.length).fill(0);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      const product = Number(a[i]) * Number(b[j]) + result[i + j + 1];
      result[i + j + 1] = product % 10;
      result[i + j] += Math.floor(product / 10);
    }
  }
  return trimLeadingZeros(result.join(""));
}

function compareDigits(a: string, b: string): number {
  if (a.length !== b.length) return a.length < b.length ? -1 : 1;
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function align(a: ExactAmount, b: ExactAmount): [string, string, number] {
  const scale = Math.max(a.scale, b.scale);
  return [padRight(a.digits, scale - a.scale), padRight(b.digits, scale - b.scale), scale];
}

/** Canonical decimal string: no trailing fraction zeros, no `-0`. */
export function formatExact(value: ExactAmount): string {
  const digits = trimLeadingZeros(value.digits);
  if (value.scale === 0) return value.negative && digits !== "0" ? `-${digits}` : digits;
  const padded = digits.padStart(value.scale + 1, "0");
  const whole = padded.slice(0, padded.length - value.scale);
  const fraction = padded.slice(padded.length - value.scale).replace(/0+$/, "");
  const body = fraction === "" ? whole : `${whole}.${fraction}`;
  return body === "0" ? "0" : `${value.negative ? "-" : ""}${body}`;
}

type Operand = string | ExactAmount;

function toExact(value: Operand): ExactAmount | null {
  return typeof value === "string" ? parseExact(value) : value;
}

/** Signed addition: keeps the sign of the larger magnitude. */
export function addExact(a: Operand, b: Operand): string | null {
  const left = toExact(a);
  const right = toExact(b);
  if (!left || !right) return null;
  const [x, y, scale] = align(left, right);
  if (left.negative === right.negative) {
    return formatExact({ digits: addDigits(x, y), scale, negative: left.negative });
  }
  const order = compareDigits(x, y);
  if (order === 0) return formatExact({ digits: "0", scale: 0, negative: false });
  const digits = order > 0 ? subtractDigits(x, y) : subtractDigits(y, x);
  return formatExact({ digits, scale, negative: order > 0 ? left.negative : right.negative });
}

export function subtractExact(a: Operand, b: Operand): string | null {
  const left = toExact(a);
  const right = toExact(b);
  if (!left || !right) return null;
  const [x, y, scale] = align(left, right);
  if (left.negative === right.negative) {
    const order = compareDigits(x, y);
    if (order === 0) return formatExact({ digits: "0", scale: 0, negative: false });
    const digits = order > 0 ? subtractDigits(x, y) : subtractDigits(y, x);
    // The sign of the larger magnitude wins: subtracting a positive from a
    // negative (or the reverse) yields a value of the larger operand's sign.
    const negative = order > 0 ? left.negative : !left.negative;
    return formatExact({ digits, scale, negative });
  }
  // Opposite signs add their magnitudes.
  return formatExact({ digits: addDigits(x, y), scale, negative: left.negative });
}

export function multiplyExact(a: Operand, b: Operand): string | null {
  const left = toExact(a);
  const right = toExact(b);
  if (!left || !right) return null;
  return formatExact({
    digits: multiplyDigits(left.digits, right.digits),
    scale: left.scale + right.scale,
    negative: left.negative !== right.negative && left.digits !== "0" && right.digits !== "0",
  });
}

/** -1, 0 or 1. `null` when either side is not an exact decimal. */
export function compareExact(a: Operand, b: Operand): number | null {
  const left = toExact(a);
  const right = toExact(b);
  if (!left || !right) return null;
  const [x, y] = align(left, right);
  if (left.negative !== right.negative) return left.negative ? -1 : 1;
  const order = compareDigits(x, y);
  return left.negative ? -order : order;
}

/** True when the string is an exact decimal (used for guards, never for math). */
export function isExactAmountString(value: unknown): value is string {
  return parseExact(value) !== null;
}

/**
 * The minor-unit precision of a currency code, used only to decide how a
 * figure is displayed. It never changes a stored value.
 */
export function minorUnitScale(currency: string | null | undefined): number {
  const code = typeof currency === "string" ? currency.trim().toUpperCase() : "";
  if (!/^[A-Z]{3}$/.test(code)) return 2;
  if (["JPY", "KRW", "VND", "CLP", "ISK", "HUF"].includes(code)) return 0;
  if (["BHD", "KWD", "OMR", "JOD", "TND"].includes(code)) return 3;
  return 2;
}

/**
 * Displays an exact amount with its currency. A missing amount or a missing
 * currency is stated as missing — never shown as zero and never defaulted to USD.
 */
export function renderExact(amount: unknown, currency: unknown): string {
  if (amount == null || String(amount).trim() === "") return "Not stated";
  const parsed = parseExact(amount);
  if (!parsed) return String(amount);
  const code = typeof currency === "string" ? currency.trim().toUpperCase() : "";
  if (!/^[A-Z]{3}$/.test(code)) return `${formatExact(parsed)} (currency not stated)`;
  return `${code} ${formatExact(parsed)}`;
}
