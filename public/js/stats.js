(function () {
  const canvas = document.getElementById('statsChart');
  if (!canvas || !window.Chart) return;
  const stats = window.STATS_DATA;
  let labels = [];
  let values = [];
  if (window.STATS_PERIOD === 'annee') {
    labels = stats.monthly.map(function (row) { return String(row.month).padStart(2, '0'); });
    values = stats.monthly.map(function (row) { return row.revenue; });
  } else {
    labels = stats.series.payments.map(function (row) { return row.day; });
    values = stats.series.payments.map(function (row) { return row.total; });
    if (!labels.length) {
      labels = stats.series.appointments.map(function (row) { return row.day; });
      values = stats.series.appointments.map(function (row) { return row.n; });
    }
  }
  new Chart(canvas, {
    type: 'bar',
    data: {
      labels: labels.map(function (label) {
        return /^\d{4}-\d{2}-\d{2}$/.test(label) ? label.slice(8) + '/' + label.slice(5, 7) : label;
      }),
      datasets: [{ label: window.STATS_PERIOD === 'annee' ? 'Chiffre d’affaires mensuel' : 'Activité', data: values, backgroundColor: '#2f5f78' }],
    },
    options: {
      responsive: true,
      locale: 'fr-FR',
      plugins: { legend: { display: true } },
      scales: { y: { ticks: { callback: function (value) { return new Intl.NumberFormat('fr-FR').format(value); } } } },
    },
  });
})();
