// Script clássico carregado pelo index.html. Recebe OverlayView (ver src/core/types.ts) via preload.
(() => {
  const api = window.overlay;
  const $ = (id) => document.getElementById(id);

  api.onView((view) => {
    const card = $('card');
    if (!view) {
      card.classList.add('hidden');
      return;
    }
    card.classList.remove('hidden', 'error');
    if (view.kind === 'error') card.classList.add('error');
    $('title').textContent = view.title;
    $('subtitle').textContent = view.subtitle;
    $('footer').textContent = view.footer;
    const body = $('body');
    body.replaceChildren();
    for (const r of view.rows) {
      const row = document.createElement('div');
      row.className = r.main ? 'row main' : 'row';
      const l = document.createElement('span');
      l.className = 'label';
      l.textContent = r.label;
      const v = document.createElement('span');
      v.className = 'value';
      v.textContent = r.value;
      row.append(l, v);
      body.append(row);
    }
  });
})();
