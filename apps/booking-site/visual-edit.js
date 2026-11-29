(function () {
  var page = (location.pathname.split('/').pop() || 'index.html').replace(/\.html$/i, '') || 'index';
  if (page === 'admin' || page === 'login') return;
  var EDIT = new URLSearchParams(location.search).get('edit') === '1';
  var SKIP = '#servicesGrid,#portfolioGrid,#projectsGrid,#ticketList,#timeSlots,#chatLog,#eventsList,#bookingBody,.no-edit';
  function collect() {
    var list = [];
    document.querySelectorAll('[data-content]').forEach(function (e) { list.push(e); });
    document.querySelectorAll('h1,h2,h3,h4,p,a,button').forEach(function (e) {
      if (list.indexOf(e) >= 0) return;
      if (e.closest(SKIP) || e.closest('script,style,svg,select,option,input,textarea')) return;
      var direct = '';
      for (var i = 0; i < e.childNodes.length; i++) {
        var n = e.childNodes[i];
        if (n.nodeType === 3) direct += n.textContent;
      }
      if (!direct.trim()) return;
      list.push(e);
    });
    return list;
  }
  fetch('/api/site_content', { cache: 'no-store' })
    .then(function (r) { return r.json(); })
    .then(function (d) {
      var map = (d && d.content) || {};
      var els = collect();
      els.forEach(function (el, i) {
        var key = el.getAttribute('data-content') || ('e' + i);
        el.setAttribute('data-vkey', key);
        var saved = map['p:' + page + ':' + key];
        if (typeof saved === 'string' && saved.trim()) el.textContent = saved;
        if (!EDIT) return;
        el.setAttribute('contenteditable', 'true');
        el.spellcheck = false;
        el.addEventListener('input', function () {
          try { parent.postMessage({ type: 'zs-page-edit', page: page, key: key, value: el.textContent }, '*'); } catch (_) {}
        });
        el.addEventListener('click', function (ev) { if (el.tagName === 'A') ev.preventDefault(); });
      });
      if (EDIT) {
        var st = document.createElement('style');
        st.textContent = 'body.zs-edit [data-vkey]{outline:1px dashed rgba(226,186,200,.6);outline-offset:3px;cursor:text}body.zs-edit [data-vkey]:focus{outline:2px solid #e2bac8;background:rgba(226,186,200,.08)}';
        document.head.appendChild(st);
        document.body.classList.add('zs-edit');
      }
    })
    .catch(function () {});
})();
