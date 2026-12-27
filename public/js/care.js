(function () {
  const teethInput = document.getElementById('teethInput');
  const chart = document.getElementById('dentalChart');
  const permanent = [
    [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28],
    [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38],
  ];
  const temporary = [
    [55, 54, 53, 52, 51, 61, 62, 63, 64, 65],
    [85, 84, 83, 82, 81, 71, 72, 73, 74, 75],
  ];

  function selectedTeeth() {
    return (teethInput.value || '').split(/[,\s]+/).filter(Boolean);
  }

  function renderChart() {
    if (!chart) return;
    chart.innerHTML = '';
    permanent.concat(temporary).forEach(function (row) {
      const line = document.createElement('div');
      line.className = 'tooth-row';
      row.forEach(function (num) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tooth' + (selectedTeeth().includes(String(num)) ? ' selected' : '');
        btn.textContent = num;
        btn.addEventListener('click', function () {
          const current = selectedTeeth();
          const value = String(num);
          const next = current.includes(value) ? current.filter(function (item) { return item !== value; }) : current.concat(value);
          teethInput.value = next.join(', ');
          renderChart();
        });
        line.appendChild(btn);
      });
      chart.appendChild(line);
    });
  }

  async function suggest(url, input, box, onPick) {
    const q = input.value.trim();
    if (q.length < 1) {
      box.innerHTML = '';
      return;
    }
    const response = await fetch(url + '?q=' + encodeURIComponent(q));
    const rows = await response.json();
    box.innerHTML = '';
    rows.forEach(function (row) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn';
      btn.textContent = row.code + ' — ' + row.label_fr;
      btn.addEventListener('click', function () { onPick(row); box.innerHTML = ''; });
      box.appendChild(btn);
    });
  }

  const icdSearch = document.getElementById('icdSearch');
  const ccamSearch = document.getElementById('ccamSearch');
  if (icdSearch) {
    icdSearch.addEventListener('input', function () {
      suggest('/api/cim10', icdSearch, document.getElementById('icdResults'), function (row) {
        document.getElementById('icdId').value = row.id;
        document.getElementById('icdCode').value = row.code + ' — ' + row.label_fr;
      });
    });
  }
  if (ccamSearch) {
    ccamSearch.addEventListener('input', function () {
      suggest('/api/ccam', ccamSearch, document.getElementById('ccamResults'), function (row) {
        const wrap = document.getElementById('selectedActs');
        const label = document.createElement('label');
        label.innerHTML = '<input type="checkbox" name="ccam_ids" value="' + row.id + '" checked> ' + row.code + ' — ' + row.label_fr;
        wrap.appendChild(label);
      });
    });
  }
  renderChart();
})();
