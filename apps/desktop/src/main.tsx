import "./platform/globals";
import "./styles.css";
import { start, showStartFailure } from "./platform/start";

/*
  The desktop client's entry (index.html): the globals the web's shared code expects come first,
  before any web-app module evaluates; then the start (src/platform/start.ts), the same in both
  flavors.
*/
start().catch(showStartFailure);
