/*
  The test flavor's database worker: the release worker's body (src/platform/db-worker-body.ts), which
  here also applies the test migrations a test asks for (?migrations=, test-migrations.ts). The test
  start inputs start it (start-inputs.ts); the release build never holds it, nor the fixtures.
*/
import { startDbWorker, workerDeps } from "../platform/db-worker-body";
import { testMigrationList } from "./test-migrations";

startDbWorker(workerDeps(testMigrationList));
