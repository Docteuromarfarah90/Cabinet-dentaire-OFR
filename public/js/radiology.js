(function () {
  const cfg = window.RADIO_VIEWER;
  if (!cfg) return;
  const canvas = document.getElementById('radioCanvas');
  const ctx = canvas.getContext('2d');
  const image = new Image();
  let tool = 'draw';
  let color = '#e74c3c';
  let zoom = 1;
  let brightness = 100;
  let contrast = 100;
  let annotations = Array.isArray(cfg.annotations) ? cfg.annotations : [];
  let current = null;

  function applyFilter() {
    canvas.style.filter = 'brightness(' + brightness + '%) contrast(' + contrast + '%)';
    canvas.style.transform = 'scale(' + zoom + ')';
    canvas.style.transformOrigin = 'top left';
  }

  function drawArrow(from, to) {
    const angle = Math.atan2(to.y - from.y, to.x - from.x);
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(to.x, to.y);
    ctx.lineTo(to.x - 12 * Math.cos(angle - 0.4), to.y - 12 * Math.sin(angle - 0.4));
    ctx.lineTo(to.x - 12 * Math.cos(angle + 0.4), to.y - 12 * Math.sin(angle + 0.4));
    ctx.closePath();
    ctx.fill();
  }

  function renderAnnotation(item) {
    ctx.strokeStyle = item.color;
    ctx.fillStyle = item.color;
    ctx.lineWidth = 2;
    if (item.type === 'draw') {
      ctx.beginPath();
      item.points.forEach(function (point, index) {
        if (index === 0) ctx.moveTo(point.x, point.y);
        else ctx.lineTo(point.x, point.y);
      });
      ctx.stroke();
    } else if (item.type === 'arrow') {
      drawArrow(item.from, item.to);
    } else if (item.type === 'circle') {
      ctx.beginPath();
      ctx.ellipse(item.x, item.y, Math.abs(item.w), Math.abs(item.h), 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (item.type === 'rect') {
      ctx.strokeRect(item.x, item.y, item.w, item.h);
    } else if (item.type === 'text') {
      ctx.font = '18px sans-serif';
      ctx.fillText(item.text, item.x, item.y);
    }
  }

  function redraw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    annotations.forEach(renderAnnotation);
    if (current) renderAnnotation(current);
    applyFilter();
  }

  function pos(event) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width ? canvas.width / rect.width : 1;
    const scaleY = rect.height ? canvas.height / rect.height : 1;
    return {
      x: (event.clientX - rect.left) * scaleX,
      y: (event.clientY - rect.top) * scaleY,
    };
  }

  image.onload = function () {
    canvas.width = image.width;
    canvas.height = image.height;
    redraw();
  };
  image.src = cfg.image;

  document.querySelectorAll('[data-tool]').forEach(function (btn) {
    btn.addEventListener('click', function () { tool = btn.dataset.tool; });
  });
  document.getElementById('annoColor').addEventListener('input', function (e) { color = e.target.value; });
  document.getElementById('annoZoom').addEventListener('input', function (e) { zoom = Number(e.target.value); applyFilter(); });
  document.getElementById('annoBrightness').addEventListener('input', function (e) { brightness = Number(e.target.value); applyFilter(); });
  document.getElementById('annoContrast').addEventListener('input', function (e) { contrast = Number(e.target.value); applyFilter(); });

  canvas.addEventListener('mousedown', function (event) {
    const point = pos(event);
    if (tool === 'text') {
      const text = prompt('Annotation');
      if (text) annotations.push({ type: 'text', text: text, x: point.x, y: point.y, color: color });
      redraw();
      return;
    }
    if (tool === 'draw') current = { type: 'draw', color: color, points: [point] };
    else current = { type: tool, color: color, from: point, to: point, x: point.x, y: point.y, w: 0, h: 0 };
  });
  canvas.addEventListener('mousemove', function (event) {
    if (!current) return;
    const point = pos(event);
    if (current.type === 'draw') current.points.push(point);
    else {
      current.to = point;
      current.w = point.x - current.x;
      current.h = point.y - current.y;
    }
    redraw();
  });
  window.addEventListener('mouseup', function () {
    if (!current) return;
    annotations.push(current);
    current = null;
    redraw();
  });

  document.getElementById('annoSave').addEventListener('click', async function () {
    const imageData = canvas.toDataURL('image/png');
    const response = await fetch(cfg.saveUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-CSRF-Token': cfg.csrf },
      body: JSON.stringify({ annotations: annotations, imageData: imageData, _csrf: cfg.csrf }),
    });
    if (response.ok) alert('Annotations enregistrées.');
    else alert('Enregistrement impossible.');
  });
})();
