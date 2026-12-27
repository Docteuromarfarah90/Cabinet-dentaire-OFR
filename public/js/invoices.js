(function () {
  const add = document.getElementById('addInvoiceLine');
  const lines = document.getElementById('invoiceLines');
  if (!add || !lines) return;
  function bind(select) {
    select.addEventListener('change', function () {
      const option = select.selectedOptions[0];
      const row = select.closest('.invoice-line');
      if (!option || !row) return;
      row.querySelector('[name="description"]').value = option.dataset.label || '';
      row.querySelector('[name="unit_price"]').value = option.dataset.price || 0;
    });
  }
  lines.querySelectorAll('select[name="ccam_id"]').forEach(bind);
  add.addEventListener('click', function () {
    const clone = lines.firstElementChild.cloneNode(true);
    clone.querySelectorAll('input').forEach(function (input) {
      if (input.name === 'quantity') input.value = 1;
      else if (input.name === 'unit_price' || input.name === 'line_discount') input.value = 0;
      else input.value = '';
    });
    lines.appendChild(clone);
    bind(clone.querySelector('select'));
  });
})();
