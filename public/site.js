// Shows "Recent partnerships" only when there are Won deals you've chosen to publish from the portal.
(function () {
  var section = document.getElementById('partnerships');
  var list = document.getElementById('partnership-list');
  if (!section || !window.fetch) return;
  fetch('/partnerships.json', { credentials: 'omit' })
    .then(function (r) { return r.ok ? r.json() : []; })
    .then(function (rows) {
      if (!Array.isArray(rows) || !rows.length) return;
      rows.forEach(function (p) {
        var li = document.createElement('li');
        var who = document.createElement('span');
        who.className = 'who';
        who.textContent = p.athlete_event || '';
        var brand = document.createElement('span');
        brand.className = 'brand';
        brand.textContent = p.brand;
        if (p.athlete_event) { li.appendChild(who); li.appendChild(document.createTextNode(' with ')); }
        li.appendChild(brand);
        list.appendChild(li);
      });
      section.hidden = false;
    })
    .catch(function () {});
})();
