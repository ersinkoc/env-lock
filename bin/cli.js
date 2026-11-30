#!/usr/bin/env node

/**
 * @oxog/env-lock - CLI Tool
 *
 * Command-line interface for encrypting and decrypting .env files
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

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { encrypt, decrypt, generateKey } = require('../src/crypto');

/**
 * Validates file path to prevent path traversal attacks
 * @param {string} filePath - File path to validate
 * @param {boolean} mustExist - If true, path must exist (for symlink resolution)
 * @returns {string} Validated absolute path
 * @throws {Error} If path is invalid or attempts traversal
 */
function validateFilePath(filePath, mustExist = false) {
  // Normalize the path to resolve any . or .. segments
  const normalizedPath = path.normalize(filePath);

  // Reject paths that escape current directory using ..
  // This checks if the normalized path tries to go up beyond current directory
  if (normalizedPath.startsWith('..') || normalizedPath.includes(path.sep + '..')) {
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
      if (err.code === 'ENOENT') {
        throw new Error(`File not found: ${filePath}`);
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
const { version: VERSION } = require('../package.json');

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
 * @param {NodeJS.WriteStream} stream
 * @returns {boolean}
 */
function useColor(stream) {
  return Boolean(stream.isTTY) && !('NO_COLOR' in process.env);
}

/**
 * Validates encryption key format
 * @param {string} key - Key to validate
 * @throws {Error} If key format is invalid
 */
function validateKeyFormat(key) {
  if (!KEY_FORMAT_REGEX.test(key)) {
    throw new Error('Invalid key format. Key must be 64 hexadecimal characters (32 bytes)');
  }
}

/**
 * Writes a line to stdout (default) or stderr, colored on a terminal.
 * @param {string} message
 * @param {keyof typeof ANSI} [color]
 * @param {NodeJS.WriteStream} [stream]
 */
function print(message, color = 'reset', stream = process.stdout) {
  const text = useColor(stream) ? `${ANSI[color]}${message}${ANSI.reset}` : message;
  stream.write(`${text}\n`);
}

/**
 * Prints error message to stderr and exits with status 1
 * @returns {never}
 */
function error(message) {
  print(`✗ Error: ${message}`, 'red', process.stderr);
  process.exit(1);
}

/**
 * Prints success message
 */
function success(message) {
  print(`✓ ${message}`, 'green');
}

/**
 * Prints warning message to stderr
 */
function warn(message) {
  print(`⚠ ${message}`, 'yellow', process.stderr);
}

/**
 * Prints info message
 */
function info(message) {
  print(message, 'cyan');
}

/**
 * Shows help information
 */
function showHelp() {
  print(`\n@oxog/env-lock ${VERSION} - Secure environment variable encryption tool\n`, 'bright');

  console.log('USAGE:');
  console.log('  env-lock <command> [options]\n');

  console.log('COMMANDS:');
  console.log('  encrypt [--key <key> | --key-file <file>] [--input <file>] [--output <file>] [--force]');
  console.log('    Encrypt .env file to .env.lock');
  console.log('    Options:');
  console.log('      --key, -k      Encryption key (hex). Default: OXOG_ENV_KEY, else a new key is generated');
  console.log('      --key-file     Read the key from a file (whitespace is trimmed)');
  console.log('      --input, -i    Input file path (default: .env)');
  console.log('      --output, -o   Output file path (default: .env.lock)');
  console.log('      --force, -f    Overwrite an output file that the key cannot decrypt');
  console.log('                     (another key, a new key, or not a lock file)');
  console.log('');
  console.log('  decrypt [--key <key> | --key-file <file>] [--input <file>]');
  console.log('    Decrypt .env.lock file and print to stdout');
  console.log('    Options:');
  console.log('      --key, -k      Decryption key (hex). Default: OXOG_ENV_KEY env var');
  console.log('      --key-file     Read the key from a file (whitespace is trimmed)');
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
  console.log('  prefer OXOG_ENV_KEY or --key-file. Errors go to stderr; exit status is 1 on failure.\n');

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

const VALUE_OPTIONS = {
  '--key': 'key',
  '-k': 'key',
  '--key-file': 'keyFile',
  '--input': 'input',
  '-i': 'input',
  '--output': 'output',
  '-o': 'output'
};

/**
 * Parses command-line arguments
 */
function parseArgs(args) {
  const result = {
    command: null,
    options: {}
  };

  for (let i = 0; i < args.length; i++) {
    let arg = args[i];
    let inlineValue;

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
      result.options[VALUE_OPTIONS[arg]] = value;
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
 * Resolves the key from --key, --key-file or OXOG_ENV_KEY (in that order).
 * @returns {string | undefined}
 */
function resolveKey(options) {
  if (options.key && options.keyFile) {
    error('Use either --key or --key-file, not both');
  }
  if (options.keyFile) {
    try {
      return fs.readFileSync(options.keyFile, 'utf8').trim();
    } catch (err) {
      error(`Failed to read key file (${err.code || 'UNKNOWN'})`);
    }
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
function writeFileAtomic(filePath, data) {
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
function commandEncrypt(options) {
  // Validate paths to prevent path traversal attacks
  // Input must exist (for symlink resolution), output doesn't need to exist yet
  let inputPath, outputPath;
  try {
    inputPath = validateFilePath(options.input || '.env', true);  // mustExist=true
    outputPath = validateFilePath(options.output || '.env.lock', false);  // mustExist=false
  } catch (err) {
    error(err.message);
  }

  if (inputPath === outputPath) {
    error('Input and output are the same file; refusing to replace the plaintext with ciphertext');
  }

  // Read input file
  let content;
  try {
    content = fs.readFileSync(inputPath, 'utf8');
  } catch (err) {
    // Sanitize error message to prevent information disclosure
    const errorCode = err.code || 'UNKNOWN';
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
      error(err.message);
    }
  }

  // Never silently replace a lock file that the chosen key cannot open: that
  // would lose the only copy of secrets encrypted under another key.
  if (!options.force) {
    let existing = null;
    try {
      existing = fs.readFileSync(outputPath, 'utf8').trim();
    } catch (err) {
      if (err.code !== 'ENOENT') {
        error(`Output file exists but cannot be read (${err.code || 'UNKNOWN'}). Use --force to overwrite it.`);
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
  let encrypted;
  try {
    encrypted = encrypt(content, key);
  } catch (err) {
    error(`Encryption failed: ${err.message}`);
  }

  // Write output file atomically
  try {
    writeFileAtomic(outputPath, encrypted);
  } catch (err) {
    // Sanitize error message to prevent information disclosure
    const errorCode = err.code || 'UNKNOWN';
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
function commandDecrypt(options) {
  // Validate path to prevent path traversal attacks
  // Input must exist (for symlink resolution)
  let inputPath;
  try {
    inputPath = validateFilePath(options.input || '.env.lock', true);  // mustExist=true
  } catch (err) {
    error(err.message);
  }

  // Get decryption key
  const key = resolveKey(options);

  if (!key) {
    error('Decryption key not provided. Set OXOG_ENV_KEY environment variable or use --key-file / --key');
  }

  // Validate key format
  try {
    validateKeyFormat(key);
  } catch (err) {
    error(err.message);
  }

  // Read encrypted file
  let encryptedContent;
  try {
    encryptedContent = fs.readFileSync(inputPath, 'utf8').trim();
  } catch (err) {
    // Sanitize error message to prevent information disclosure
    const errorCode = err.code || 'UNKNOWN';
    error(`Failed to read input file (${errorCode}). Check file permissions.`);
  }

  if (!encryptedContent) {
    error('Input file is empty');
  }

  // Decrypt content
  let decrypted;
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
function commandGenerateKey() {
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
 * Main CLI entry point
 */
function main() {
  const args = process.argv.slice(2);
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
      process.exit(1);
  }
}

// Run CLI
main();
