// The web app reloads once when a deploy retires the server actions a page knew. The desktop's
// actions are part of the installed version, so this error does not occur there.
export function unstable_isUnrecognizedActionError(_error: unknown): boolean {
  return false;
}
