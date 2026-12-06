import { beforeEach, describe, expect, it, vi } from 'vitest';

const getCACertificatesMock = vi.fn();
const setDefaultCACertificatesMock = vi.fn();

vi.mock('node:tls', () => ({
  default: {
    getCACertificates: getCACertificatesMock,
    setDefaultCACertificates: setDefaultCACertificatesMock,
  },
  getCACertificates: getCACertificatesMock,
  setDefaultCACertificates: setDefaultCACertificatesMock,
}));

describe('system-ca helper', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    const { _resetSystemCACertsForTest } = await import('@/lib/system-ca');
    _resetSystemCACertsForTest();
  });

  it('merges default bundled CAs with OS system CAs once', async () => {
    getCACertificatesMock.mockImplementation((kind: string) =>
      kind === 'system' ? ['SYS-CERT-1'] : ['DEF-CERT-1']
    );

    const { ensureSystemCACerts } = await import('@/lib/system-ca');
    ensureSystemCACerts();
    ensureSystemCACerts();

    expect(setDefaultCACertificatesMock).toHaveBeenCalledTimes(1);
    expect(setDefaultCACertificatesMock).toHaveBeenCalledWith([
      'DEF-CERT-1',
      'SYS-CERT-1',
    ]);
  });

  it('does not overwrite default CAs if OS store returns empty list', async () => {
    getCACertificatesMock.mockReturnValue([]);

    const { ensureSystemCACerts } = await import('@/lib/system-ca');
    ensureSystemCACerts();

    expect(setDefaultCACertificatesMock).not.toHaveBeenCalled();
  });
});
