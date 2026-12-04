(function () {
  var form = document.getElementById('login');
  var err = document.getElementById('error');
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    err.hidden = true;
    var btn = form.querySelector('button');
    btn.disabled = true;
    fetch('/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ username: form.username.value, password: form.password.value })
    }).then(function (r) {
      return r.json().then(function (j) { return { ok: r.ok, j: j }; });
    }).then(function (res) {
      if (res.ok) { window.location.href = '/admin'; return; }
      err.textContent = res.j.error || 'Sign in failed.';
      err.hidden = false;
      btn.disabled = false;
    }).catch(function () {
      err.textContent = 'Could not reach the server.';
      err.hidden = false;
      btn.disabled = false;
    });
  });
})();
