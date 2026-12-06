import tls from 'node:tls';

interface NodeTlsWithSystemCA {
  getCACertificates?: (type: 'default' | 'system') => string[];
  setDefaultCACertificates?: (certs: string[]) => void;
}

let caInitialized = false;

/**
 * Ensures Node's default TLS trust store includes operating-system root CAs
 * alongside bundled CAs (needed on Windows / Node 22+ when --use-system-ca
 * is not passed on the command line). Never weakens TLS verification.
 */
export function ensureSystemCACerts(): void {
  if (caInitialized) return;
  caInitialized = true;

  try {
    const nodeTls = tls as unknown as NodeTlsWithSystemCA;
    if (
      typeof nodeTls.getCACertificates === 'function' &&
      typeof nodeTls.setDefaultCACertificates === 'function'
    ) {
      const bundled = nodeTls.getCACertificates('default');
      const system = nodeTls.getCACertificates('system');
      if (system.length > 0) {
        nodeTls.setDefaultCACertificates([...bundled, ...system]);
      }
    }
  } catch {
    // Continue safely with default bundled CAs if OS store lookup is unavailable
  }
}

/**
 * Test-only reset helper for deterministic unit tests.
 */
export function _resetSystemCACertsForTest(): void {
  caInitialized = false;
}
