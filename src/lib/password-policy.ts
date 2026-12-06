export const MIN_STRONG_PASSWORD_LENGTH = 8;

const COMMON_WEAK_PASSWORDS = new Set([
  'password',
  'password1',
  'password123',
  '123456',
  '1234567',
  '12345678',
  '123456789',
  'qwerty',
  'qwerty123',
  'admin123',
  'letmein',
  'welcome1',
  'changeme',
]);

/**
 * Checks whether a password matches well-known breached or trivial defaults.
 */
export function isCommonWeakPassword(password: string): boolean {
  return COMMON_WEAK_PASSWORDS.has(password.trim().toLowerCase());
}

/**
 * Enforces minimum length and character diversity for self-service password resets.
 */
export function validateStrongPassword(password: string): string | null {
  if (!password) {
    return 'Please enter a new password.';
  }
  if (password.length < MIN_STRONG_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_STRONG_PASSWORD_LENGTH} characters long.`;
  }
  if (!/[A-Za-z]/.test(password)) {
    return 'Password must include at least one letter.';
  }
  if (!/[\d\W_]/.test(password)) {
    return 'Password must include at least one number or symbol.';
  }
  if (isCommonWeakPassword(password)) {
    return 'Please choose a less predictable password.';
  }
  return null;
}
