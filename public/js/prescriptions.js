(function () {
  const btn = document.getElementById('addRxItem');
  if (!btn) return;
  btn.addEventListener('click', function () {
    const wrap = document.getElementById('rxItems');
    const div = document.createElement('div');
    div.className = 'form-grid rx-item';
    div.innerHTML = '<label>Médicament <input name="medication"></label><label>Posologie <input name="dosage"></label><label>Durée <input name="duration"></label><label>Instructions <input name="instructions"></label>';
    wrap.appendChild(div);
  });
})();
