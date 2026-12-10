(function(){
  var P='0cde4a6c0b12443282a990b8b09b2d4d', G='cc4f7400c3a84293b957b60e0971796e';
  var t=/(^|\.)pages\.dev$/i.test(location.hostname)?P:G;
  var b=document.createElement('script');
  b.type='module';
  b.src='https://static.cloudflareinsights.com/beacon.min.js';
  b.setAttribute('data-cf-beacon',JSON.stringify({token:t}));
  document.body.appendChild(b);
  var A=[].slice.call(document.querySelectorAll('a[href]')).filter(function(a){return /medoria\.apk$/.test(a.getAttribute('href')||'');});
  A.forEach(function(a){a.setAttribute('href','https://medoria.pages.dev/dl');});
  if(!A.length) return;
  var e=document.createElement('div');
  e.id='dl-count'; e.hidden=true;
  e.style.cssText='margin:8px 0 0;font-size:15px;opacity:.85';
  var host=A[0];
  host.parentNode.insertBefore(e,host.nextSibling);
  fetch('https://medoria.pages.dev/dl-count',{cache:'no-store'}).then(function(r){return r.json();}).then(function(d){
    if(d && typeof d.downloads==='number'){ e.textContent='\u0646\u064f\u0632\u0651\u0644 '+d.downloads+' \u0645\u0631\u0629'; e.hidden=false; }
  }).catch(function(){});
})();
