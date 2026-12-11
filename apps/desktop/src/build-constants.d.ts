/*
  The values the desktop's build writes into its code (vite.config.ts, define), which no server
  environment decides. The unit tests' config defines them too (vitest.config.ts).
*/

/**
 * The website's public origin, the server the shell talks to (build/server-origin.ts:
 * UNIIVERSE_SERVER_ORIGIN, http://127.0.0.1:3000 when unset), such as "https://uniiverse.example".
 */
declare const __UNIIVERSE_SERVER_ORIGIN__: string;
