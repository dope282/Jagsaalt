// Зарын хуудасны "Үзлэгт бүртгүүлэх" форм
(() => {
  const form = document.getElementById('inq');
  if (!form) return;
  const msg = form.querySelector('.form-msg');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = form.querySelector('button');
    const data = Object.fromEntries(new FormData(form));
    data.no = form.dataset.no;
    btn.disabled = true; msg.className = 'form-msg'; msg.textContent = 'Илгээж байна…';
    try {
      const r = await fetch('/api/public/inquiry', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Алдаа гарлаа');
      form.reset();
      msg.className = 'form-msg ok'; msg.textContent = '✓ Баярлалаа! Агент тантай удахгүй холбогдоно.';
    } catch (err) {
      msg.className = 'form-msg err'; msg.textContent = err.message;
    } finally { btn.disabled = false; }
  });
})();
