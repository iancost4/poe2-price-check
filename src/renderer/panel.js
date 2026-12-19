// Painel interativo de raros/mágicos. Recebe o PanelState (src/core/trade-panel.ts) do processo principal.
(() => {
  const api = window.panel;
  const $ = (id) => document.getElementById(id);
  let state = null;

  const send = (a) => api.action(a);
  $('close').onclick = () => send({ type: 'close' });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') send({ type: 'close' }); });
  $('retry').onclick = () => send({ type: 'retry' });
  $('exact').onclick = () => send({ type: 'mode', mode: 'exact' });
  $('broad').onclick = () => send({ type: 'mode', mode: 'broad' });
  $('instant').onchange = (e) => send({ type: 'instant', on: e.target.checked });

  function render(s) {
    state = s;
    $('title').textContent = s.title;
    $('subtitle').textContent = s.subtitle;
    $('exact').classList.toggle('active', s.mode === 'exact');
    $('broad').classList.toggle('active', s.mode === 'broad');
    $('instant').checked = s.instantBuyout;
    // Não recria os campos de mínimo enquanto o jogador digita (perderia o foco).
    const mods = $('mods');
    if (mods.children.length !== s.mods.length) {
      mods.replaceChildren();
      s.mods.forEach((m, i) => {
        const row = document.createElement('div');
        row.className = 'mod';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.onchange = () => send({ type: 'mod', index: i, enabled: cb.checked });
        const text = document.createElement('span');
        text.className = 'text';
        row.append(cb, text);
        if (m.value !== undefined) {
          const min = document.createElement('input');
          min.type = 'number';
          min.title = 'Mínimo (Enter para buscar)';
          min.onchange = () => send({ type: 'mod', index: i, min: min.value === '' ? null : Number(min.value) });
          row.append(min);
        }
        mods.append(row);
      });
    }
    s.mods.forEach((m, i) => {
      const row = mods.children[i];
      row.classList.toggle('off', !m.enabled);
      row.querySelector('input[type=checkbox]').checked = m.enabled;
      row.querySelector('.text').textContent = m.text;
      const min = row.querySelector('input[type=number]');
      if (min && document.activeElement !== min) min.value = m.min === undefined ? '' : String(m.min);
    });
    const est = $('estimate');
    est.replaceChildren();
    if (s.estimate) {
      const b = document.createElement('b');
      b.textContent = `≈ ${s.estimate.median}`;
      const r = document.createElement('span');
      r.className = 'rel';
      r.textContent = `  faixa ${s.estimate.min} – ${s.estimate.max} · confiança ${s.estimate.reliability} (pela quantidade de anúncios)`;
      est.append(b, r);
    }
    $('count').textContent =
      s.status === 'searching' ? 'Buscando…'
      : s.status === 'pending' ? 'Alterado — busco quando você parar de mexer…'
      : s.status === 'error' ? 'Busca não concluída'
      : `${s.listings.length} de ${s.total} anúncios (do mais barato)`;
    $('retry').classList.toggle('hidden', s.status !== 'error');
    $('message').textContent = s.message || '';
    const tbody = document.querySelector('#listings tbody');
    tbody.replaceChildren();
    for (const l of s.listings) {
      const tr = document.createElement('tr');
      for (const v of [l.price, l.account, l.listed]) {
        const td = document.createElement('td');
        td.textContent = v;
        tr.append(td);
      }
      tbody.append(tr);
    }
  }

  api.onState(render);
  api.ready().then((s) => s && render(s));
})();
