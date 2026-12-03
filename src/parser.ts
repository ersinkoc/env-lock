/**
 * @oxog/env-lock - Environment File Parser
 *
 * Custom .env file parser with zero dependencies.
 * Handles KEY=VALUE pairs, comments, and quoted values.
 *
 * @author Ersin Koc
 * @license MIT
 */

/**
 * True when text[from..] is only whitespace, optionally followed by a # comment.
 */
function isTrailer(text: string, from: number): boolean {
  let i = from;
  while (i < text.length && (text[i] === ' ' || text[i] === '\t' || text[i] === '\r')) i++;
  return i === text.length || text[i] === '#';
}

/**
 * Finds the closing quote of a quoted value on one line. A quote only closes
 * the value when it is followed by nothing but whitespace or a `#` comment, so
 * values such as `"say "hi" now"` keep their inner quotes. Runs in linear time.
 *
 * @param text - Text after the opening quote
 * @param quote - `"` or `'`
 * @returns Index of the closing quote, or -1
 */
function findClosingQuote(text: string, quote: '"' | "'"): number {
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quote === '"' && char === '\\') {
      i++; // skip the escaped character
      continue;
    }
    if (char === quote && isTrailer(text, i + 1)) {
      return i;
    }
  }
  return -1;
}

/**
 * Parses .env file content into a key-value object
 *
 * Supports:
 * - KEY=VALUE format, with an optional `export ` prefix
 * - LF and CRLF line endings
 * - Comments starting with # (full line, or after a value)
 * - Single and double quoted values, followed by an optional # comment
 * - Empty lines
 * - Whitespace trimming
 * - Multiline values in double quotes
 * - Escape sequences in double quotes (\\n, \\r, \\t, \\", \\\\)
 *
 * Inline Comment Behavior:
 * - Unquoted values: Truncated at first # character (inline comment support)
 *   Example: KEY=value # comment  →  value
 *   WARNING: Values containing # must be quoted to preserve them
 *   Example: COLOR="#ff0000"  →  #ff0000
 * - Single quoted values: # characters are preserved literally
 * - Double quoted values: # characters are preserved literally
 *
 * @param content - The .env file content to parse
 * @returns Object containing parsed key-value pairs
 * @throws If a double-quoted value is not closed before EOF
 */
export function parse(content: string): Record<string, string> {
  if (!content || typeof content !== 'string') {
    return {};
  }

  const result: Record<string, string> = {};
  const lines = content.split(/\r?\n/);
  let i = 0;

  // nextClosing[j]: first line >= j holding a closing double quote (-1 if none).
  // Computed once, on first use, so malformed input cannot cause quadratic scans.
  let nextClosing: number[] | null = null;
  const findClosingLine = (from: number): number => {
    if (nextClosing === null) {
      nextClosing = new Array<number>(lines.length + 1);
      nextClosing[lines.length] = -1;
      for (let j = lines.length - 1; j >= 0; j--) {
        nextClosing[j] = findClosingQuote(lines[j]!, '"') !== -1 ? j : nextClosing[j + 1]!;
      }
    }
    return from < lines.length ? nextClosing[from]! : -1;
  };

  while (i < lines.length) {
    const line = lines[i]!.trim();

    // Skip empty lines and comments
    if (line === '' || line.startsWith('#')) {
      i++;
      continue;
    }

    // Find the first '=' to split key and value
    const equalIndex = line.indexOf('=');

    // Skip lines without '='
    if (equalIndex === -1) {
      i++;
      continue;
    }

    // Extract key (dropping a shell-style `export ` prefix) and value
    const key = line
      .substring(0, equalIndex)
      .trim()
      .replace(/^export\s+/, '');
    let value = line.substring(equalIndex + 1).trim();

    // Skip if key is empty
    if (key === '') {
      i++;
      continue;
    }

    const firstChar = value[0];

    if (firstChar === "'") {
      const close = findClosingQuote(value.substring(1), "'");
      if (close !== -1) {
        value = value.substring(1, close + 1);
      } else {
        // No closing quote: keep the value literally, minus any inline comment
        const commentIndex = value.indexOf('#');
        if (commentIndex !== -1) {
          value = value.substring(0, commentIndex).trim();
        }
      }
    } else if (firstChar === '"') {
      const rest = value.substring(1);
      const close = findClosingQuote(rest, '"');
      if (close !== -1) {
        value = unescapeValue(rest.substring(0, close));
      } else {
        // Multi-line value: everything up to the next line that closes the quote
        const j = findClosingLine(i + 1);
        if (j !== -1) {
          const closingLine = lines[j]!;
          const multilineLines = [
            rest,
            ...lines.slice(i + 1, j),
            closingLine.substring(0, findClosingQuote(closingLine, '"')),
          ];
          value = unescapeValue(multilineLines.join('\n'));
          i = j;
        } else if (rest.length > 0 && rest.endsWith('"')) {
          // Single line ending in an escaped quote (KEY="abc\\"): kept for compatibility
          value = unescapeValue(rest.substring(0, rest.length - 1));
        } else {
          throw new Error(`Unclosed double quote for key "${key}" at end of file`);
        }
      }
    } else {
      // Unquoted value - take everything up to first # (inline comment)
      const commentIndex = value.indexOf('#');
      if (commentIndex !== -1) {
        value = value.substring(0, commentIndex).trim();
      }
    }

    // defineProperty: a `__proto__` key is kept as data instead of hitting the prototype setter
    Object.defineProperty(result, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
    i++;
  }

  return result;
}

const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\' };

/**
 * Unescapes common escape sequences in double-quoted values
 * @param value - The value to unescape
 * @returns Unescaped value
 */
function unescapeValue(value: string): string {
  return value.replace(/\\([nrt"\\])/g, (_, char: string) => ESCAPES[char]!);
}

/**
 * Serializes a key-value object into .env file format
 *
 * @param obj - Object containing key-value pairs
 * @returns Serialized .env file content
 */
export function stringify(obj: Record<string, unknown>): string {
  if (!obj || typeof obj !== 'object') {
    return '';
  }

  const lines: string[] = [];

  for (const [key, value] of Object.entries(obj)) {
    // Skip keys that cannot be written as a single KEY=VALUE line (a newline
    // in a key would otherwise inject an extra variable)
    if (!key || /[=\r\n#]/.test(key) || key.trim() !== key) {
      continue;
    }

    // Convert value to string
    // eslint-disable-next-line @typescript-eslint/no-base-to-string -- documented: values are written with String()
    const stringValue = value === null || value === undefined ? '' : String(value);

    // Check if value needs quoting
    const needsQuotes =
      stringValue.includes('\n') ||
      stringValue.includes('\r') ||
      stringValue.includes('\t') ||
      stringValue.includes('"') ||
      stringValue.includes('\\') ||
      stringValue.includes('#') ||
      stringValue.includes(' ') ||
      stringValue.startsWith("'") ||
      // parse() trims unquoted values (String#trim also strips NBSP, \v, \f, BOM, ...)
      stringValue.trim() !== stringValue;

    if (needsQuotes) {
      // Escape special characters and wrap in double quotes
      const escaped = stringValue
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\n/g, '\\n')
        .replace(/\r/g, '\\r')
        .replace(/\t/g, '\\t');
      lines.push(`${key}="${escaped}"`);
    } else {
      lines.push(`${key}=${stringValue}`);
    }
  }

  return lines.join('\n');
}

/**
 * Both exports as one object, so `import parser from '@oxog/env-lock/src/parser'`
 * keeps working as it did when the package was CommonJS.
 */
const parser = {
  parse,
  stringify,
} as const;

export default parser;
