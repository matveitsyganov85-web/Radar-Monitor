'use strict';
(function(root) {
  function update(container, items, createCard, emptyText) {
    const win = container.ownerDocument.defaultView;
    const x = win.scrollX;
    const y = win.scrollY;
    const atTop = y <= 1;
    const readingResults = !atTop && container.getBoundingClientRect().top <= 0;
    const existing = new Map();
    const anchors = [];
    for (const card of container.children) {
      if (!card.dataset.key) continue;
      existing.set(card.dataset.key, card);
      if (readingResults) {
        const rect = card.getBoundingClientRect();
        if (rect.bottom > 0 && rect.top < win.innerHeight) anchors.push({ card, top: rect.top });
      }
    }
    const retained = new Set();
    let cursor = container.firstElementChild;
    for (const item of items) {
      const card = existing.get(item.key) || createCard(item);
      existing.set(item.key, card);
      if (retained.has(card)) continue;
      card.dataset.key = item.key;
      retained.add(card);
      if (card === cursor) cursor = cursor.nextElementSibling;
      else container.insertBefore(card, cursor);
    }
    for (const card of [...container.children]) if (!retained.has(card)) card.remove();
    if (!items.length) {
      const empty = container.ownerDocument.createElement('div');
      empty.className = 'empty'; empty.textContent = emptyText;
      container.append(empty);
    }
    // Keep the text being read in the same viewport position, even when a tall
    // result is inserted above it. At the top, keep the page at the top.
    const anchor = anchors.find(item => item.card.parentElement === container);
    const target = atTop ? 0 : anchor ? y + anchor.card.getBoundingClientRect().top - anchor.top : y;
    if (win.scrollY !== target || win.scrollX !== x) win.scrollTo({ left: x, top: target, behavior: 'instant' });
  }
  root.RadarResults = { update };
})(globalThis);
