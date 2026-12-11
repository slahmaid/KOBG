/* Meta Pixel (external file so the site's Content-Security-Policy allows it) */
// local previews never report to the shop's pixel (script.js only calls fbq if it exists)
if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) {
!function(f,b,e,v,n,t,s)
{if(f.fbq)return;n=f.fbq=function(){n.callMethod?
n.callMethod.apply(n,arguments):n.queue.push(arguments);
// a conversion (order, add to cart, sign-up…) loads the pixel at once so it is never lost
if(!n.callMethod&&arguments[0]==='track'&&/^(Purchase|AddToCart|InitiateCheckout|AddPaymentInfo|CompleteRegistration|Lead|Contact)$/.test(arguments[1]))f.kobgPxLoad&&f.kobgPxLoad()};
if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
n.queue=[];t=b.createElement(e);t.async=!0;
t.src=v;
// fetch fbevents.js (~100 KB, plus Meta's ~170 KB config script) at the visitor's first interaction (touch, scroll,
// click, key, mouse move), first conversion or shortly after load (below), never during the first paint: it kept the main thread busy (Total Blocking
// Time) and its own background requests, blocked by the site's CSP, logged console errors that cost the Lighthouse
// "Best practices" score. fbq() calls made before that wait in the queue above and are sent when it arrives.
var done=0,ev=['pointerdown','touchstart','keydown','scroll','wheel','mousemove'];
var go=function(){if(done)return;done=1;ev.forEach(function(x){f.removeEventListener(x,go,true)});
s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)};
f.kobgPxLoad=go;
ev.forEach(function(x){f.addEventListener(x,go,{capture:true,passive:true,once:true})});
// ...or, at the latest, ~2.5 s after the page has loaded, when the browser is idle (audit L5): visitors who read
// without touching the page are counted too, and the first paint is still free of it. go() runs once, whichever
// comes first, so there is one init and one PageView either way.
var idle=function(){setTimeout(function(){if(f.requestIdleCallback)f.requestIdleCallback(go,{timeout:2000});else go()},2500)};
if(b.readyState==='complete')idle();else f.addEventListener('load',idle,{once:true})}(window, document,'script',
'https://connect.facebook.net/en_US/fbevents.js');
fbq('set', 'autoConfig', false, '1671515294502023');
fbq('init', '1671515294502023');
// PageView on every shop page (home, categories, product pages, order page, info pages), so ads can land anywhere
// and "all website visitors" audiences are complete. No PageView where the <script> tag says data-pageview="off"
// (compte, merci — which sends only Purchase, from script.js — and 404). admin.html no longer loads the pixel. Nor on the old-address redirect
// stubs (they load assets/go.js and leave at once; the page they lead to sends its own PageView).
// Product pages also send ViewContent, from script.js.
var kobgMe = document.currentScript;
var kobgOff = kobgMe && kobgMe.getAttribute('data-pageview') === 'off';
var kobgStub = !!document.querySelector('script[src$="/assets/go.js"], script[src$="assets/go.js"]');
if (!kobgOff && !kobgStub) fbq('track', 'PageView');
}
