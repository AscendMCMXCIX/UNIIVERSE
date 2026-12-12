/*
  The values the desktop's build writes into its code (vite.config.ts, define), which no server
  environment decides. The unit tests' config defines them too (vitest.config.ts).
*/

/**
 * The website's public origin, the server the shell talks to (build/server-origin.ts:
 * UNIIVERSE_SERVER_ORIGIN, http://127.0.0.1:3000 when unset), such as "https://uniiverse.example".
 */
declare const __UNIIVERSE_SERVER_ORIGIN__: string;

/**
 * The installation's name (build/installation-name.ts; Q4), "UNIIVERSE": what the app calls itself
 * where Branding cannot be read, such as a signed-out start's sign-in and privacy notice (Q2).
 */
declare const __UNIIVERSE_INSTALLATION_NAME__: string;
