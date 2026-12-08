export default {
  serverExternalPackages: ['@duckdb/node-api', '@duckdb/node-bindings'],
  devIndicators: false,
  turbopack: { root: import.meta.dirname },
  // The local-host proxy buffers request bodies; large CSV uploads go up to 200MB.
  experimental: { proxyClientMaxBodySize: '210mb' },
};
