/** Types of scripts/webdriver-build.mjs, for its unit test. */
export declare const WRY_DEFAULT_ARGS: string;
export declare const WRY_VERSION: string;
export declare const DEVTOOLS_PORT_ARG: string;
export declare const CUT_FEATURE: string;
export declare function webdriverArgs(file: string): string[];
export declare function webdriverConfig(conf: unknown): { app: { windows: Array<Record<string, unknown> & { additionalBrowserArgs: string }> } };
