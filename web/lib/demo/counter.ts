/**
 * The visit counter of the hosted demo, run as an inline script in demo mode. It checks the address in the browser,
 * because some demo pages are built ahead of time, so a self-hosted server that turns demo mode on still loads nothing.
 *
 * The counter reports the address bar and every outside link that is clicked. In the demo both can hold what a
 * visitor typed (a job's posting link, a made-up address), so only our own pages and links leave the browser.
 */
export const DEMO_COUNTER_SCRIPT = `(function () {
  if (location.hostname !== 'demo.izipply.com') return;
  var send = navigator.sendBeacon.bind(navigator);
  var pages = /^\\/(?:(?:board|calendar|settings|trash|analytics(?:\\/efforts)?|jobs\\/new)|(?:en|de)(?:\\/(?:how-it-works|imprint|privacy|impressum|datenschutz))?)?$/;
  var links = /^(?:email$|izipply\\.com\\/|github\\.com\\/slimabbadi\\/izipply(?:\\/|$))/;
  navigator.sendBeacon = function (url, body) {
    if (url !== 'https://stats.slim-abbadi.com/e') return send(url, body);
    var said = JSON.parse(body);
    var path = said.page.split('#')[0];
    var page = pages.test(path) ? path : /^\\/jobs\\/[^/]+$/.test(path) ? '/jobs/[id]' : null;
    if (page === null || (said.event === 'link' && !links.test(said.target))) return true;
    said.page = page;
    return send(url, JSON.stringify(said));
  };
  var script = document.createElement('script');
  script.src = 'https://stats.slim-abbadi.com/v.js';
  script.dataset.site = 'izipply-demo';
  script.defer = true;
  document.head.appendChild(script);
})();`;
