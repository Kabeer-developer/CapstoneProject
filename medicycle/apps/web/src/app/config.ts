/** The /debug diagnostics page is available in dev builds, or when explicitly enabled. */
export const DEBUG_ENABLED: boolean = import.meta.env.DEV || import.meta.env.VITE_ENABLE_DEBUG === 'true';
