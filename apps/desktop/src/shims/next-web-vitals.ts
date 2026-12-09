// Field metrics are a web deployment's measurement (POST /api/vitals); the desktop does not send them.
export function useReportWebVitals(_report: (metric: unknown) => void): void {}
