/**
 * @oxog/env-lock - CLI Tool
 *
 * Command-line interface for encrypting and decrypting .env files.
 * `runCli()` runs one invocation in-process and returns the exit status;
 * src/cli.ts is the executable entry point that calls it.
 *
 * Commands:
 *   encrypt      - Encrypt .env file to .env.lock
 *   decrypt      - Decrypt .env.lock file to stdout
 *   generate-key - Print a new random key
 *   help         - Show help information
 *   version      - Print the version
 *
 * @author Ersin Koc
 * @license MIT
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { encrypt, decrypt, generateKey } from './crypto';
// Inlined at build time, so the CLI reports the version it was built from
import { version as VERSION } from '../package.json';

interface CliOptions {
  help?: boolean;
  version?: boolean;
  force?: boolean;
  key?: string;
  keyFile?: string;
  input?: string;
  output?: string;
}

/** Thrown by error() to end the current command with an exit status. */
class CliExit extends Error {
  constructor(public readonly status: number) {
    super(`exit ${status}`);
  }
}

/**
 * Validates file path to prevent path traversal attacks
 * @param filePath - File path to validate
 * @param mustExist - If true, path must exist (for symlink resolution)
 * @returns Validated absolute path
 * @throws If path is invalid or attempts traversal
 */
function validateFilePath(filePath: string, mustExist = false): string {
  // Normalize the path to resolve any . or .. segments
  const normalizedPath = path.normalize(filePath);

  // Reject paths with a ".." segment (parent directory). Names that merely start with
  // two dots, such as "..env", are ordinary files in the working directory.
  if (normalizedPath.split(/[\\/]/).includes('..')) {
    throw new Error('Path traversal detected: paths containing ".." are not allowed');
  }

  // Resolve to absolute path
  let resolvedPath = path.resolve(process.cwd(), normalizedPath);

  // If file must exist, resolve symlinks to get real path
  // This prevents symlink-based directory traversal attacks
  if (mustExist) {
    try {
      resolvedPath = fs.realpathSync(resolvedPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new Error(`File not found: ${filePath}`, { cause: err });
      }
      throw err;
    }
  } else {
    // For output files that don't exist yet, resolve symlinks in parent directory
    // to prevent symlink-based directory traversal attacks (HIGH-003 fix)
    const parentDir = path.dirname(resolvedPath);
    const fileName = path.basename(resolvedPath);
    try {
      const realParentDir = fs.realpathSync(parentDir);
      resolvedPath = path.join(realParentDir, fileName);
    } catch (err) {
      // Parent directory doesn't exist - writeFileSync will fail with ENOENT later
      // The resolved path stays as-is, which is safe since parent doesn't exist
    }
  }

  // Get real path of current working directory to handle symlinks in cwd itself
  const realCwd = fs.realpathSync(process.cwd());
  const cwdWithSep = realCwd + path.sep;
  const resolvedWithSep = resolvedPath + path.sep;

  // Ensure resolved path is within or equal to current working directory
  if (!resolvedWithSep.startsWith(cwdWithSep) && resolvedPath !== realCwd) {
    throw new Error(`Path must be within current directory: ${process.cwd()}`);
  }

  return resolvedPath;
}

// Constants
const SEPARATOR_LENGTH = 70;
const KEY_FORMAT_REGEX = /^[0-9a-fA-F]{64}$/;

const ANSI = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m',
};

/**
 * Colors are only used on an interactive terminal and never when NO_COLOR is
 * set, so piped or redirected output stays plain text.
 */
function useColor(stream: NodeJS.WriteStream): boolean {
  return Boolean(stream.isTTY) && !('NO_COLOR' in process.env);
}

/**
 * Validates encryption key format
 * @param key - Key to validate
 * @throws If key format is invalid
 */
function validateKeyFormat(key: string): void {
  if (!KEY_FORMAT_REGEX.test(key)) {
    throw new Error('Invalid key format. Key must be 64 hexadecimal characters (32 bytes)');
  }
}

/**
 * Writes a line to stdout (default) or stderr, colored on a terminal.
 */
function print(
  message: string,
  color: keyof typeof ANSI = 'reset',
  stream: NodeJS.WriteStream = process.stdout
): void {
  const text = useColor(stream) ? `${ANSI[color]}${message}${ANSI.reset}` : message;
  stream.write(`${text}\n`);
}

/**
 * Prints error message to stderr and exits with status 1
 */
function error(message: string): never {
  print(`✗ Error: ${message}`, 'red', process.stderr);
  throw new CliExit(1);
}

/**
 * Prints success message
 */
function success(message: string): void {
  print(`✓ ${message}`, 'green');
}

/**
 * Prints warning message to stderr
 */
function warn(message: string): void {
  print(`⚠ ${message}`, 'yellow', process.stderr);
}

/**
 * Prints info message
 */
function info(message: string): void {
  print(message, 'cyan');
}

/**
 * Shows help information
 */
function showHelp(): void {
  print(`\n@oxog/env-lock ${VERSION} - Secure environment variable encryption tool\n`, 'bright');

  console.log('USAGE:');
  console.log('  env-lock <command> [options]\n');

  console.log('COMMANDS:');
  console.log(
    '  encrypt [--key <key> | --key-file <file>] [--input <file>] [--output <file>] [--force]'
  );
  console.log('    Encrypt .env file to .env.lock');
  console.log('    Options:');
  console.log(
    '      --key, -k      Encryption key (hex). Default: OXOG_ENV_KEY, else a new key is generated'
  );
  console.log(
    '      --key-file     Read the key from a file (the key, or an OXOG_ENV_KEY=<key> line)'
  );
  console.log('      --input, -i    Input file path (default: .env)');
  console.log('      --output, -o   Output file path (default: .env.lock)');
  console.log('      --force, -f    Overwrite an output file that the key cannot decrypt');
  console.log('                     (another key, a new key, or not a lock file)');
  console.log('');
  console.log('  decrypt [--key <key> | --key-file <file>] [--input <file>]');
  console.log('    Decrypt .env.lock file and print to stdout');
  console.log('    Options:');
  console.log('      --key, -k      Decryption key (hex). Default: OXOG_ENV_KEY env var');
  console.log(
    '      --key-file     Read the key from a file (the key, or an OXOG_ENV_KEY=<key> line)'
  );
  console.log('      --input, -i    Input file path (default: .env.lock)');
  console.log('');
  console.log('  generate-key');
  console.log('    Generate a new random encryption key');
  console.log('');
  console.log('  help, --help, -h');
  console.log('    Show this help message');
  console.log('');
  console.log('  version, --version, -v');
  console.log('    Print the version\n');

  console.log('NOTES:');
  console.log('  A key passed with --key is visible in the process list and shell history;');
  console.log(
    '  prefer OXOG_ENV_KEY or --key-file. Errors go to stderr; exit status is 1 on failure.\n'
  );

  console.log('EXAMPLES:');
  console.log('  # Encrypt .env file (generates new key)');
  console.log('  env-lock encrypt');
  console.log('');
  console.log('  # Re-encrypt after editing .env (same key)');
  console.log('  OXOG_ENV_KEY=abcd1234... env-lock encrypt');
  console.log('');
  console.log('  # Decrypt and view contents');
  console.log('  OXOG_ENV_KEY=abcd1234... env-lock decrypt');
  console.log('');
  console.log('  # Generate a new key');
  console.log('  env-lock generate-key\n');

  console.log('For more information, visit: https://github.com/ersinkoc/env-lock\n');
}

const VALUE_OPTIONS: Record<string, 'key' | 'keyFile' | 'input' | 'output'> = {
  '--key': 'key',
  '-k': 'key',
  '--key-file': 'keyFile',
  '--input': 'input',
  '-i': 'input',
  '--output': 'output',
  '-o': 'output',
};

/**
 * Parses command-line arguments
 */
function parseArgs(args: string[]): { command: string | null; options: CliOptions } {
  const result: { command: string | null; options: CliOptions } = {
    command: null,
    options: {},
  };

  for (let i = 0; i < args.length; i++) {
    let arg = args[i]!;
    let inlineValue: string | undefined;

    // --option=value form
    const eq = arg.startsWith('--') ? arg.indexOf('=') : -1;
    if (eq !== -1) {
      inlineValue = arg.slice(eq + 1);
      arg = arg.slice(0, eq);
    }

    if (arg === '--help' || arg === '-h') {
      result.options.help = true;
    } else if (arg === '--version' || arg === '-v') {
      result.options.version = true;
    } else if (arg === '--force' || arg === '-f') {
      result.options.force = true;
    } else if (Object.prototype.hasOwnProperty.call(VALUE_OPTIONS, arg)) {
      let value = inlineValue;
      if (value === undefined) {
        i++;
        value = args[i];
        if (value === undefined || value.startsWith('-')) {
          error(`Option ${arg} requires a value`);
        }
      }
      if (value === '') {
        error(`Option ${arg} requires a value`);
      }
      result.options[VALUE_OPTIONS[arg]!] = value;
    } else if (arg.startsWith('-')) {
      error(`Unknown option: ${arg}\nRun 'env-lock help' for usage information`);
    } else if (result.command === null) {
      result.command = arg;
    } else {
      error(`Unexpected argument: ${arg}\nRun 'env-lock help' for usage information`);
    }
  }

  return result;
}

/**
 * Key file content: the bare key, or text holding one `OXOG_ENV_KEY=<key>` line
 * (what `env-lock generate-key > file` writes, or a .env-style key file).
 */
function keyFromFile(content: string): string {
  const bare = content.trim();
  if (KEY_FORMAT_REGEX.test(bare)) {
    return bare;
  }
  const keys = new Set(
    Array.from(
      content.matchAll(
        /^[ \t]*(?:export[ \t]+)?OXOG_ENV_KEY[ \t]*=[ \t]*([0-9a-fA-F]{64})[ \t]*\r?$/gm
      ),
      (match) => match[1]!
    )
  );
  // Anything else (no key line, or several different keys) is reported as an invalid key
  return keys.size === 1 ? [...keys][0]! : bare;
}

/**
 * Resolves the key from --key, --key-file or OXOG_ENV_KEY (in that order).
 */
function resolveKey(options: CliOptions): string | undefined {
  if (options.key && options.keyFile) {
    error('Use either --key or --key-file, not both');
  }
  if (options.keyFile) {
    let content: string;
    try {
      content = fs.readFileSync(options.keyFile, 'utf8');
    } catch (err) {
      error(`Failed to read key file (${(err as NodeJS.ErrnoException).code || 'UNKNOWN'})`);
    }
    // An empty key file must not fall through to "no key" (encrypt would generate a new one)
    if (!content.trim()) {
      error('Key file is empty');
    }
    return keyFromFile(content);
  }
  const key = options.key || process.env.OXOG_ENV_KEY;
  return key ? key.trim() : undefined;
}

/**
 * Writes a file atomically: the data goes to a temporary file in the same
 * directory, is flushed to disk, and then renamed over the target. A crash or
 * a full disk therefore leaves either the old file or the new one, never a
 * truncated mix. An existing target keeps its permission bits.
 */
function writeFileAtomic(filePath: string, data: string): void {
  let mode = 0o666; // reduced by the umask, like fs.writeFileSync
  try {
    mode = fs.statSync(filePath).mode & 0o777;
  } catch {
    // target does not exist yet
  }

  const tempPath = path.join(
    path.dirname(filePath),
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  );

  try {
    fs.writeFileSync(tempPath, data, { encoding: 'utf8', mode, flag: 'wx' });
    const fd = fs.openSync(tempPath, 'r+');
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tempPath, filePath);
  } catch (err) {
    try {
      fs.unlinkSync(tempPath);
    } catch {
      // temp file was never created or is already gone
    }
    throw err;
  }
}

/**
 * Encrypts .env file to .env.lock
 */
function commandEncrypt(options: CliOptions): void {
  // Validate paths to prevent path traversal attacks
  // Input must exist (for symlink resolution), output doesn't need to exist yet
  let inputPath: string, outputPath: string;
  try {
    inputPath = validateFilePath(options.input || '.env', true); // mustExist=true
    outputPath = validateFilePath(options.output || '.env.lock', false); // mustExist=false
  } catch (err) {
    error((err as Error).message);
  }

  if (inputPath === outputPath) {
    error('Input and output are the same file; refusing to replace the plaintext with ciphertext');
  }

  // Read input file
  let content: string;
  try {
    content = fs.readFileSync(inputPath, 'utf8');
  } catch (err) {
    // Sanitize error message to prevent information disclosure
    const errorCode = (err as NodeJS.ErrnoException).code || 'UNKNOWN';
    error(`Failed to read input file (${errorCode}). Check file permissions.`);
  }

  if (!content.trim()) {
    warn('Input file is empty');
  }

  // Get or generate encryption key
  let key = resolveKey(options);
  let isNewKey = false;

  if (key) {
    try {
      validateKeyFormat(key);
    } catch (err) {
      error((err as Error).message);
    }
  }

  // Never silently replace a lock file that the chosen key cannot open: that
  // would lose the only copy of secrets encrypted under another key.
  if (!options.force) {
    let existing: string | null = null;
    try {
      existing = fs.readFileSync(outputPath, 'utf8').trim();
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') {
        error(
          `Output file exists but cannot be read (${code || 'UNKNOWN'}). Use --force to overwrite it.`
        );
      }
    }
    if (existing) {
      if (!key) {
        error(
          `${options.output || '.env.lock'} already exists. Encrypting with a newly generated key would make it ` +
            'unreadable with the old key. Pass the existing key (OXOG_ENV_KEY, --key-file or --key), ' +
            'or use --force to replace it.'
        );
      }
      try {
        decrypt(existing, key);
      } catch {
        error(
          `${options.output || '.env.lock'} already exists and cannot be decrypted with this key ` +
            '(different key, or not a lock file). Use --force to overwrite it.'
        );
      }
    }
  }

  if (!key) {
    key = generateKey();
    isNewKey = true;
    info('No encryption key provided. Generated a new key.');
  }

  // Encrypt content
  let encrypted: string;
  try {
    encrypted = encrypt(content, key);
  } catch (err) {
    error(`Encryption failed: ${(err as Error).message}`);
  }

  // Write output file atomically
  try {
    writeFileAtomic(outputPath, encrypted);
  } catch (err) {
    // Sanitize error message to prevent information disclosure
    const errorCode = (err as NodeJS.ErrnoException).code || 'UNKNOWN';
    error(`Failed to write output file (${errorCode}). Check file permissions and disk space.`);
  }

  // Print success message
  success(`Encrypted ${inputPath} → ${outputPath}`);

  if (isNewKey) {
    print('\n' + '='.repeat(SEPARATOR_LENGTH), 'dim');
    print('IMPORTANT: Save this encryption key securely!', 'yellow');
    print('='.repeat(SEPARATOR_LENGTH), 'dim');
    print(`\nOXOG_ENV_KEY=${key}\n`, 'bright');
    print('='.repeat(SEPARATOR_LENGTH), 'dim');
    print('⚠ You will need this key to decrypt the .env.lock file.', 'yellow');
    print('⚠ Store it in a secure location (e.g., password manager, CI/CD secrets).', 'yellow');
    print('⚠ Without this key, the encrypted data cannot be recovered!', 'yellow');
    print('='.repeat(SEPARATOR_LENGTH) + '\n', 'dim');
  }
}

/**
 * Decrypts .env.lock file and prints to stdout
 */
function commandDecrypt(options: CliOptions): void {
  // Validate path to prevent path traversal attacks
  // Input must exist (for symlink resolution)
  let inputPath: string;
  try {
    inputPath = validateFilePath(options.input || '.env.lock', true); // mustExist=true
  } catch (err) {
    error((err as Error).message);
  }

  // Get decryption key
  const key = resolveKey(options);

  if (!key) {
    error(
      'Decryption key not provided. Set OXOG_ENV_KEY environment variable or use --key-file / --key'
    );
  }

  // Validate key format
  try {
    validateKeyFormat(key);
  } catch (err) {
    error((err as Error).message);
  }

  // Read encrypted file
  let encryptedContent: string;
  try {
    encryptedContent = fs.readFileSync(inputPath, 'utf8').trim();
  } catch (err) {
    // Sanitize error message to prevent information disclosure
    const errorCode = (err as NodeJS.ErrnoException).code || 'UNKNOWN';
    error(`Failed to read input file (${errorCode}). Check file permissions.`);
  }

  if (!encryptedContent) {
    error('Input file is empty');
  }

  // Decrypt content
  let decrypted: string;
  try {
    decrypted = decrypt(encryptedContent, key);
  } catch {
    error('Decryption failed: wrong key, or the file is corrupted or was modified');
  }

  // Print decrypted content to stdout
  process.stdout.write(decrypted.endsWith('\n') ? decrypted : `${decrypted}\n`);
}

/**
 * Generates a new encryption key
 */
function commandGenerateKey(): void {
  const key = generateKey();
  print('\n' + '='.repeat(SEPARATOR_LENGTH), 'dim');
  print('Generated new encryption key:', 'green');
  print('='.repeat(SEPARATOR_LENGTH), 'dim');
  print(`\nOXOG_ENV_KEY=${key}\n`, 'bright');
  print('='.repeat(SEPARATOR_LENGTH), 'dim');
  info('Save this key securely. You will need it to encrypt/decrypt your .env files.');
  print('='.repeat(SEPARATOR_LENGTH) + '\n', 'dim');
}

/**
 * Runs one CLI invocation and returns its exit status (0 success, 1 failure).
 * Output goes to process.stdout / process.stderr.
 *
 * @param args - Arguments after the program name (`process.argv.slice(2)`)
 */
export function runCli(args: string[]): number {
  try {
    main(args);
    return 0;
  } catch (err) {
    if (err instanceof CliExit) {
      return err.status;
    }
    throw err;
  }
}

function main(args: string[]): void {
  const { command, options } = parseArgs(args);

  if (options.help) {
    showHelp();
    return;
  }

  if (options.version) {
    console.log(VERSION);
    return;
  }

  if (command === null) {
    showHelp();
    return;
  }

  // Handle commands
  switch (command.toLowerCase()) {
    case 'encrypt':
      commandEncrypt(options);
      break;

    case 'decrypt':
      commandDecrypt(options);
      break;

    case 'generate-key':
    case 'genkey':
      commandGenerateKey();
      break;

    case 'help':
      showHelp();
      break;

    case 'version':
      console.log(VERSION);
      break;

    default:
      print(`✗ Error: Unknown command: ${command}\n`, 'red', process.stderr);
      showHelp();
      throw new CliExit(1);
  }
}
