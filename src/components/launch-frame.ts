/*
  The installed app's first frame on an iPhone (docs/MOBILE.md, "The installed app's cold launch").

  Opened cold from the Home Screen, iOS WebKit draws its first frames before it knows the screen's
  safe areas: every env(safe-area-inset-*) reads 0, and on iOS 26.5 the viewport is also short of
  the screen by the status bar (innerHeight 793 on an 852-point iPhone 16). A second or more later it
  measures again and the frame drops into place: the top bar out from under the clock, the tab bar
  down onto the screen's foot. Measured in the iOS Simulator on every cold launch (7 of 7), on 26.2
  and 26.5; CSS alone cannot tell, since the first frame's CSS sees only the wrong values.

  What the page can know in that first frame, without any device's figures:
    - screen.width and screen.height are the whole screen from the first frame;
    - the insets this same screen reported on an earlier launch, in this orientation, which this
      script keeps in localStorage (a layout convenience, docs/STANDARDS.md: browser storage);
  Nothing is guessed from a short viewport: in the Simulator, the first launch of a new Home Screen
  app can place its viewport below the status bar (top inset 0, viewport short by the bar), and a
  short viewport alone cannot tell that from one short at the screen's top (iOS 26.5, iOS 27).
  So the first launch after adding the app does nothing, and the next ones use what it reported.
  The root layout inlines LAUNCH_FRAME_SCRIPT first in <head>, so it runs before the first frame is
  drawn. It writes one <style> of two orientation blocks, each guarded by the full screen's width,
  so a narrower window is left alone: --screen-h (the screen's height) and --boot-safe-* (the
  remembered insets). --screen-h is written only where the viewport is known to start at the
  screen's top in that orientation (remembered as f:1): it was the full height, or, upright, iOS
  reported the status bar's inset (a viewport below the status bar reports a top inset of 0). iOS 27
  in the Simulator keeps the viewport short for seconds with the real insets reported, so the tab
  bar would sit a status bar above the screen's foot without it. Phones only (the screen's short
  side under 600 points): an iPad's installed app need not fill its screen, and its launch was
  never measured. globals.css takes each inset as the larger of env() and that value, and fixed
  things at the screen's foot add the viewport's shortfall, so the first frame is already the settled layout, and when iOS reports the real values nothing moves.
  Static CSS after that: a turn of the phone switches block by media query, with no script.

  It then keeps the remembered insets current: a hidden fixed box padded by the four env() insets is
  watched with a ResizeObserver (its size is the insets), and whenever iOS reports any inset for the
  full-width screen, the values are stored for that orientation. A side a reading gives as 0 keeps
  what is already known for it (a partial report while iOS is still measuring). An all-zero reading is never stored. An event, not a timer: no polling,
  no waiting, nothing hidden or delayed.

  Only the installed app on iOS (navigator.standalone, which only iOS Safari has): Android's
  installed apps report a viewport that excludes the system bars, so screen.height is not theirs.
  Any failure (storage blocked, an old browser) leaves the page exactly as it would be without it.
  A plain module, not a client one, so the server layout gets the string itself. The script writes
  localStorage itself (localStorage.setItem in the string), its key from device-storage.
*/

import { deviceBase } from "@/components/device-storage";

/** The localStorage key of the remembered insets: { s: "393x852@3", p: insets upright, l: insets sideways } (Settings → On this device lists and clears it). */
export const LAUNCH_INSETS_KEY = deviceBase("launch-insets");

export const LAUNCH_FRAME_SCRIPT = `(function(){try{var w=window,d=document,s=w.screen,K=${JSON.stringify(LAUNCH_INSETS_KEY)};if(w.navigator.standalone!==true||!s)return;var sw=Math.min(s.width,s.height),sh=Math.max(s.width,s.height);if(!(sw>0&&sh>0&&sw<600))return;var id=sw+"x"+sh+"@"+(w.devicePixelRatio||1),m={};try{m=JSON.parse(w.localStorage.getItem(K)||"{}")||{}}catch(e){}if(m.s!==id)m={s:id};var up=m.p,side=m.l;function px(n){n=+n;return n>0&&n<sh/4?Math.round(n*100)/100+"px":"0px"}function block(o,W,H,v,full){if(!v&&!full)return"";return"@media (orientation:"+o+") and (width:"+W+"px){:root{"+(full?"--screen-h:"+H+"px;":"")+(v?"--boot-safe-top:"+px(v.t)+";--boot-safe-right:"+px(v.r)+";--boot-safe-bottom:"+px(v.b)+";--boot-safe-left:"+px(v.l):"")+"}}"}var st=d.createElement("style");st.id="launch-frame";st.textContent=block("portrait",sw,sh,up,!!(up&&up.f))+block("landscape",sh,sw,side,!!(side&&side.f));d.head.appendChild(st);function watch(){var p=d.createElement("div");p.setAttribute("aria-hidden","true");p.dataset.launchProbe="";p.style.cssText="position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)";d.body.appendChild(p);function note(){var c=w.getComputedStyle(p),v={t:parseFloat(c.paddingTop)||0,r:parseFloat(c.paddingRight)||0,b:parseFloat(c.paddingBottom)||0,l:parseFloat(c.paddingLeft)||0};if(!(v.t||v.r||v.b||v.l))return;var o=w.matchMedia("(orientation: portrait)").matches?"p":"l";if(w.innerWidth!==(o==="p"?sw:sh))return;var old=m[o]||null;if(old){if(!v.t)v.t=+old.t||0;if(!v.r)v.r=+old.r||0;if(!v.b)v.b=+old.b||0;if(!v.l)v.l=+old.l||0}if(w.innerHeight===(o==="p"?sh:sw)||o==="p"&&v.t>0||old&&old.f)v.f=1;if(old&&old.t===v.t&&old.r===v.r&&old.b===v.b&&old.l===v.l&&old.f===v.f)return;m[o]=v;try{w.localStorage.setItem(K,JSON.stringify(m))}catch(e){}}if(w.ResizeObserver)new w.ResizeObserver(note).observe(p,{box:"border-box"});w.addEventListener("resize",note);note()}if(d.body)watch();else d.addEventListener("DOMContentLoaded",watch)}catch(e){}})();`;
