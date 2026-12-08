export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { registerStartupOwners } = await import('./lib/forecast-owners.server.mjs');
    registerStartupOwners();
  }
}
