/*
  The installation's time zone setting, NEXT_PUBLIC_UNIIVERSE_TIME_ZONE (an IANA name), read here and
  nowhere else. Next writes its value into the build wherever it is set. format.ts asks this module
  each time it writes a date and applies its own rule to the answer: blank or unset means Sydney, a
  name the runtime does not know means UTC.

  One read, so that the desktop can take the zone from the server's word instead, as it already takes
  whether Riot is set up (docs/2.0/decisions/0013-platform-differences.md). The desktop's build holds
  no value from the website's environment, so until the server's word reaches it, it writes dates in
  the default zone. src/server/riot/configured.test.ts holds every other module to this one.
*/
export function timeZoneSetting(): string | undefined {
  return process.env.NEXT_PUBLIC_UNIIVERSE_TIME_ZONE;
}
