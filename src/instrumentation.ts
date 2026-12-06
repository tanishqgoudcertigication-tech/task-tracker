export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { ensureSystemCACerts } = await import('@/lib/system-ca');
    ensureSystemCACerts();
  }
}
