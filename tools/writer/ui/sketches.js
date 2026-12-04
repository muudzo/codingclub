(() => {
  const listEl = document.getElementById('pending-sketches');
  const statusEl = document.getElementById('sketch-queue-status');
  if (!listEl || !statusEl) return;

  const SVG_NS = 'http://www.w3.org/2000/svg';

  function createSvgEl(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
  }

  function strokeSpec(s) {
    if (s.tool === 'pen') {
      if (s.points.length === 1) {
        return { tag: 'circle', attrs: { cx: s.points[0][0], cy: s.points[0][1], r: s.width / 2, fill: s.color } };
      }
      return {
        tag: 'path',
        attrs: { d: s.points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x} ${y}`).join(' '), fill: 'none', stroke: s.color, 'stroke-width': s.width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
      };
    }
    const [x1, y1] = s.from;
    const [x2, y2] = s.to;
    const strokeAttrs = { fill: 'none', stroke: s.color, 'stroke-width': s.width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
    if (s.tool === 'line') return { tag: 'line', attrs: { x1, y1, x2, y2, ...strokeAttrs } };
    if (s.tool === 'rect') {
      return { tag: 'rect', attrs: { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1), ...strokeAttrs } };
    }
    return { tag: 'circle', attrs: { cx: (x1 + x2) / 2, cy: (y1 + y2) / 2, r: Math.hypot(x2 - x1, y2 - y1) / 2, ...strokeAttrs } };
  }

  function renderSvg(strokes) {
    const svg = createSvgEl('svg', { viewBox: '0 0 800 500', 'aria-hidden': 'true' });
    svg.appendChild(createSvgEl('rect', { width: 800, height: 500, fill: '#f4f4f4' }));
    for (const s of strokes) {
      const { tag, attrs } = strokeSpec(s);
      svg.appendChild(createSvgEl(tag, attrs));
    }
    return svg;
  }

  async function csrfToken() {
    const res = await fetch('/write/api/session', { cache: 'no-store' });
    if (!res.ok) return null;
    const data = await res.json();
    return data.csrf || null;
  }

  async function moderate(id, action, card) {
    const token = await csrfToken();
    if (!token) {
      statusEl.textContent = 'Sign in again to review sketches.';
      return;
    }
    statusEl.textContent = action === 'approve' ? 'Publishing approved sketch...' : 'Removing sketch...';
    const res = await fetch(`/write/api/sketches/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-writer-csrf': token },
      body: JSON.stringify({ id }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      statusEl.textContent = body.error || 'Could not update sketch.';
      return;
    }
    card.remove();
    statusEl.textContent = action === 'approve' ? 'Sketch published to /sketch/.' : 'Sketch deleted.';
    if (!listEl.children.length) statusEl.textContent = 'No pending sketches.';
  }

  async function loadQueue() {
    try {
      const res = await fetch('/write/api/sketches', { cache: 'no-store' });
      if (!res.ok) return;
      const { sketches = [] } = await res.json();
      listEl.replaceChildren();
      if (!sketches.length) {
        statusEl.textContent = 'No pending sketches.';
        return;
      }
      statusEl.textContent = `${sketches.length} pending sketch${sketches.length === 1 ? '' : 'es'} to review.`;
      for (const item of sketches) {
        const li = document.createElement('li');
        li.className = 'sketch-queue-item';
        li.appendChild(renderSvg(item.strokes));

        const meta = document.createElement('p');
        meta.textContent = item.author ? `${item.title} — ${item.author}` : item.title;
        li.appendChild(meta);

        const actions = document.createElement('div');
        actions.className = 'sketch-queue-actions';
        const makeActionBtn = (label, className, action) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = className;
          btn.textContent = label;
          btn.addEventListener('click', () => moderate(item.id, action, li));
          return btn;
        };
        actions.append(
          makeActionBtn('Approve', 'primary', 'approve'),
          makeActionBtn('Delete', 'secondary', 'reject'),
        );
        li.appendChild(actions);
        listEl.appendChild(li);
      }
    } catch { /* ignore when offline */ }
  }

  loadQueue();
})();
