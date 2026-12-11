/*
  The release build's database worker: the shared body (db-worker-body.ts) with this build's
  migrations alone, whatever a window asks. The release start inputs start it (start-inputs.ts); the
  test flavor has its own (src/testing/db.worker.ts).
*/
import { startDbWorker } from "./db-worker-body";

startDbWorker();
